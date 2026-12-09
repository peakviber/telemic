use crate::cert::{generate_self_signed, random_token_b64url};
use anyhow::{Context, Result};
use base64::{engine::general_purpose::URL_SAFE_NO_PAD as B64, Engine};
use serde::{Deserialize, Serialize};
use std::fs::{self, File, OpenOptions};
use std::io::Write;
use std::path::{Path, PathBuf};
use std::time::{SystemTime, UNIX_EPOCH};
use wtransport::tls::{Certificate, CertificateChain, PrivateKey};
use wtransport::Identity;

const IDENTITY_FILE: &str = "receiver-identity.json";
pub const ROTATE_AFTER: i64 = 6 * 24 * 60 * 60;
pub const MAX_AGE: i64 = 12 * 24 * 60 * 60;

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
enum RotationAction {
    Keep,
    Rotate,
    Regenerate,
}

fn rotation_action(current_created_at: i64, next_created_at: i64, now: i64) -> RotationAction {
    if now < current_created_at || now < next_created_at {
        return RotationAction::Regenerate;
    }
    let current_age = now.saturating_sub(current_created_at);
    let next_age = now.saturating_sub(next_created_at);
    if next_age >= MAX_AGE {
        RotationAction::Regenerate
    } else if next_age >= ROTATE_AFTER || current_age >= MAX_AGE {
        RotationAction::Rotate
    } else {
        RotationAction::Keep
    }
}

pub(crate) struct CertificateIdentity {
    pub(crate) identity: Identity,
    pub(crate) cert_hash: [u8; 32],
    pub(crate) created_at: i64,
}

impl CertificateIdentity {
    fn from_identity(identity: Identity, created_at: i64) -> Self {
        let cert_hash = *identity.certificate_chain().as_slice()[0].hash().as_ref();
        Self {
            identity,
            cert_hash,
            created_at,
        }
    }

    fn generated(created_at: i64) -> Result<Self> {
        Ok(Self::from_identity(
            generate_self_signed()?.identity,
            created_at,
        ))
    }

    fn to_record(&self) -> Result<CertificateRecord> {
        let cert = self
            .identity
            .certificate_chain()
            .as_slice()
            .first()
            .context("identity has no certificate")?;
        Ok(CertificateRecord {
            cert_pem: cert.to_pem(),
            private_key_pem: self.identity.private_key().to_secret_pem(),
            created_at: self.created_at,
        })
    }

    fn from_record(record: CertificateRecord) -> Result<Self> {
        let cert_pem = pem::parse(record.cert_pem).context("parse certificate PEM")?;
        anyhow::ensure!(
            cert_pem.tag() == "CERTIFICATE",
            "unexpected certificate PEM label"
        );
        let cert = Certificate::from_der(cert_pem.into_contents()).context("parse certificate")?;

        let key_pair =
            rcgen::KeyPair::from_pem(&record.private_key_pem).context("parse private key")?;
        let (_, parsed_cert) = x509_parser::parse_x509_certificate(cert.der())
            .context("parse certificate public key")?;
        anyhow::ensure!(
            parsed_cert.public_key().subject_public_key.data == key_pair.public_key_raw(),
            "private key does not match certificate"
        );
        let key_pem = pem::parse(record.private_key_pem).context("parse private key PEM")?;
        anyhow::ensure!(
            key_pem.tag() == "PRIVATE KEY",
            "unexpected private key PEM label"
        );
        anyhow::ensure!(!key_pem.contents().is_empty(), "empty private key");
        let key = PrivateKey::from_der_pkcs8(key_pem.into_contents());
        Ok(Self::from_identity(
            Identity::new(CertificateChain::single(cert), key),
            record.created_at,
        ))
    }
}

#[derive(Deserialize, Serialize)]
struct CertificateRecord {
    cert_pem: String,
    private_key_pem: String,
    created_at: i64,
}

#[derive(Deserialize, Serialize)]
struct IdentityRecord {
    pairing_token: String,
    current: CertificateRecord,
    next: CertificateRecord,
}

pub(crate) struct IdentityStore {
    state_file: Option<PathBuf>,
    pub(crate) pairing_token: String,
    pub(crate) current: CertificateIdentity,
    pub(crate) next: CertificateIdentity,
}

impl IdentityStore {
    pub(crate) fn load_or_create(state_dir: Option<&Path>) -> Result<Self> {
        Self::load_at(state_dir, unix_time()?)
    }

    pub(crate) fn load_at(state_dir: Option<&Path>, now: i64) -> Result<Self> {
        let state_file = state_dir.map(|dir| dir.join(IDENTITY_FILE));
        let loaded = if let Some(path) = state_file.as_deref() {
            match fs::read(path) {
                Ok(contents) => serde_json::from_slice::<IdentityRecord>(&contents)
                    .ok()
                    .and_then(|record| Self::from_record(record, state_file.clone(), now).ok()),
                Err(error) if error.kind() == std::io::ErrorKind::NotFound => None,
                Err(error) => return Err(error).context("read receiver identity"),
            }
        } else {
            None
        };

        let mut store = match loaded {
            Some(store) => store,
            None => Self::fresh(state_file, now)?,
        };
        store.apply_policy_at(now)?;
        store.save()?;
        Ok(store)
    }

    fn fresh(state_file: Option<PathBuf>, now: i64) -> Result<Self> {
        Ok(Self {
            state_file,
            pairing_token: random_token_b64url(),
            current: CertificateIdentity::generated(now)?,
            next: CertificateIdentity::generated(now)?,
        })
    }

    fn from_record(record: IdentityRecord, state_file: Option<PathBuf>, now: i64) -> Result<Self> {
        anyhow::ensure!(!record.pairing_token.is_empty(), "empty pairing token");
        let current = CertificateIdentity::from_record(record.current)?;
        let next = CertificateIdentity::from_record(record.next)?;
        anyhow::ensure!(
            current.cert_hash != next.cert_hash,
            "duplicate stored certificates"
        );
        anyhow::ensure!(
            current.created_at >= 0
                && current.created_at <= now
                && next.created_at >= current.created_at
                && next.created_at <= now
                && next.created_at.saturating_sub(current.created_at) <= MAX_AGE,
            "invalid certificate creation times"
        );
        Ok(Self {
            state_file,
            pairing_token: record.pairing_token,
            current,
            next,
        })
    }

    pub(crate) fn cert_hashes(&self) -> [String; 2] {
        [
            B64.encode(self.current.cert_hash),
            B64.encode(self.next.cert_hash),
        ]
    }

    pub(crate) fn cert_hashes_valid_until(&self) -> i64 {
        self.next.created_at.saturating_add(MAX_AGE)
    }

    fn apply_policy_at(&mut self, now: i64) -> Result<bool> {
        match rotation_action(self.current.created_at, self.next.created_at, now) {
            RotationAction::Keep => Ok(false),
            RotationAction::Rotate => {
                self.current =
                    std::mem::replace(&mut self.next, CertificateIdentity::generated(now)?);
                Ok(true)
            }
            RotationAction::Regenerate => {
                self.current = CertificateIdentity::generated(now)?;
                self.next = CertificateIdentity::generated(now)?;
                Ok(true)
            }
        }
    }

    pub(crate) fn apply_policy_now(&mut self) -> Result<bool> {
        self.apply_policy_at(unix_time()?)
    }

    pub(crate) fn save(&self) -> Result<()> {
        let Some(path) = self.state_file.as_deref() else {
            return Ok(());
        };
        let dir = path
            .parent()
            .context("receiver identity path has no parent")?;
        fs::create_dir_all(dir).context("create receiver state directory")?;

        let record = IdentityRecord {
            pairing_token: self.pairing_token.clone(),
            current: self.current.to_record()?,
            next: self.next.to_record()?,
        };
        let contents = serde_json::to_vec_pretty(&record)?;
        let temp_path = dir.join(format!(
            ".receiver-identity-{}-{}.tmp",
            std::process::id(),
            random_token_b64url()
        ));
        let result = (|| -> Result<()> {
            let mut options = OpenOptions::new();
            options.write(true).create_new(true);
            #[cfg(unix)]
            {
                use std::os::unix::fs::OpenOptionsExt;
                options.mode(0o600);
            }
            let mut file = options
                .open(&temp_path)
                .context("create temporary identity file")?;
            #[cfg(unix)]
            {
                use std::os::unix::fs::PermissionsExt;
                file.set_permissions(fs::Permissions::from_mode(0o600))
                    .context("set identity file permissions")?;
            }
            file.write_all(&contents)
                .context("write temporary identity file")?;
            file.sync_all().context("sync temporary identity file")?;
            drop(file);
            fs::rename(&temp_path, path).context("replace receiver identity file")?;
            if let Ok(directory) = File::open(dir) {
                let _ = directory.sync_all();
            }
            Ok(())
        })();
        if result.is_err() {
            let _ = fs::remove_file(&temp_path);
        }
        result
    }

    pub(crate) fn duplicate(&self) -> Self {
        Self {
            state_file: self.state_file.clone(),
            pairing_token: self.pairing_token.clone(),
            current: CertificateIdentity::from_identity(
                self.current.identity.clone_identity(),
                self.current.created_at,
            ),
            next: CertificateIdentity::from_identity(
                self.next.identity.clone_identity(),
                self.next.created_at,
            ),
        }
    }

    #[cfg(test)]
    pub(crate) fn age_current_for_test(&mut self, seconds: i64) {
        self.current.created_at -= seconds;
    }
}

fn unix_time() -> Result<i64> {
    SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .context("system clock is before Unix epoch")?
        .as_secs()
        .try_into()
        .context("system time exceeds supported range")
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::fs;

    struct TestDir(PathBuf);

    impl TestDir {
        fn new() -> Self {
            let path = std::env::temp_dir().join(format!(
                "telemic-identity-test-{}-{}",
                std::process::id(),
                random_token_b64url()
            ));
            fs::create_dir_all(&path).unwrap();
            Self(path)
        }
    }

    impl Drop for TestDir {
        fn drop(&mut self) {
            let _ = fs::remove_dir_all(&self.0);
        }
    }

    #[test]
    fn fresh_store_is_private_and_reload_preserves_identity() {
        let dir = TestDir::new();
        let now = 1_000_000;
        let store = IdentityStore::load_at(Some(&dir.0), now).unwrap();
        let file = dir.0.join(IDENTITY_FILE);
        assert!(file.is_file());
        assert_ne!(store.current.cert_hash, store.next.cert_hash);
        #[cfg(unix)]
        {
            use std::os::unix::fs::PermissionsExt;
            assert_eq!(
                fs::metadata(&file).unwrap().permissions().mode() & 0o777,
                0o600
            );
        }

        let hashes = store.cert_hashes();
        let pairing_token = store.pairing_token.clone();
        let reloaded = IdentityStore::load_at(Some(&dir.0), now).unwrap();
        assert_eq!(reloaded.cert_hashes(), hashes);
        assert_eq!(reloaded.pairing_token, pairing_token);
    }

    #[test]
    fn six_day_rotation_promotes_next_and_preserves_pairing_token() {
        let dir = TestDir::new();
        let now = 1_000_000;
        let mut store = IdentityStore::load_at(Some(&dir.0), now).unwrap();
        let old_next = store.next.cert_hash;
        let pairing_token = store.pairing_token.clone();

        assert!(store.apply_policy_at(now + ROTATE_AFTER).unwrap());
        assert_eq!(store.current.cert_hash, old_next);
        assert_ne!(store.next.cert_hash, old_next);
        assert_eq!(store.pairing_token, pairing_token);
        assert_eq!(
            store.cert_hashes_valid_until(),
            now + ROTATE_AFTER + MAX_AGE
        );
    }

    #[test]
    fn twelve_day_expiration_regenerates_both_certificates() {
        let dir = TestDir::new();
        let now = 1_000_000;
        let mut store = IdentityStore::load_at(Some(&dir.0), now).unwrap();
        let old_hashes = [store.current.cert_hash, store.next.cert_hash];
        let pairing_token = store.pairing_token.clone();

        assert!(store.apply_policy_at(now + MAX_AGE).unwrap());
        assert!(!old_hashes.contains(&store.current.cert_hash));
        assert!(!old_hashes.contains(&store.next.cert_hash));
        assert_ne!(store.current.cert_hash, store.next.cert_hash);
        assert_eq!(store.pairing_token, pairing_token);
    }

    #[test]
    fn corrupt_store_is_regenerated() {
        let dir = TestDir::new();
        let now = 1_000_000;
        let store = IdentityStore::load_at(Some(&dir.0), now).unwrap();
        let old_hashes = store.cert_hashes();
        let old_token = store.pairing_token;
        fs::write(dir.0.join(IDENTITY_FILE), b"not json").unwrap();

        let regenerated = IdentityStore::load_at(Some(&dir.0), now).unwrap();
        assert_ne!(regenerated.cert_hashes(), old_hashes);
        assert_ne!(regenerated.pairing_token, old_token);
    }

    #[test]
    fn missing_state_directory_keeps_ephemeral_identity_pair() {
        let first = IdentityStore::load_at(None, 1_000_000).unwrap();
        let second = IdentityStore::load_at(None, 1_000_001).unwrap();
        assert_ne!(first.cert_hashes(), second.cert_hashes());
        assert_ne!(first.pairing_token, second.pairing_token);
        assert_ne!(first.current.cert_hash, first.next.cert_hash);
    }

    #[test]
    fn rotation_policy_uses_age_boundaries() {
        assert_eq!(
            rotation_action(100, 100, 100 + ROTATE_AFTER - 1),
            RotationAction::Keep
        );
        assert_eq!(
            rotation_action(100, 100, 100 + ROTATE_AFTER),
            RotationAction::Rotate
        );
        assert_eq!(
            rotation_action(100, 100, 100 + MAX_AGE),
            RotationAction::Regenerate
        );
        assert_eq!(
            rotation_action(100, 100 + ROTATE_AFTER, 100 + ROTATE_AFTER + MAX_AGE),
            RotationAction::Regenerate
        );
        assert_eq!(
            rotation_action(100, 100 + 11 * 24 * 60 * 60, 100 + MAX_AGE),
            RotationAction::Rotate
        );
        assert_eq!(
            rotation_action(
                100,
                100 + ROTATE_AFTER,
                100 + ROTATE_AFTER + ROTATE_AFTER - 1
            ),
            RotationAction::Keep
        );
        assert_eq!(
            rotation_action(100, 100 + ROTATE_AFTER, 99),
            RotationAction::Regenerate
        );
    }

    #[test]
    fn rotation_waits_until_next_has_been_advertised_for_six_days() {
        let dir = TestDir::new();
        let now = 1_000_000;
        let mut store = IdentityStore::load_at(Some(&dir.0), now).unwrap();

        assert!(store.apply_policy_at(now + ROTATE_AFTER).unwrap());
        let hashes_after_rotation = store.cert_hashes();
        let hour = 60 * 60;
        for elapsed in (ROTATE_AFTER + hour..MAX_AGE).step_by(hour as usize) {
            assert!(!store.apply_policy_at(now + elapsed).unwrap());
            assert_eq!(store.cert_hashes(), hashes_after_rotation);
        }
    }

    #[test]
    fn six_day_next_remains_current_until_its_twelve_day_expiry() {
        let dir = TestDir::new();
        let now = 1_000_000;
        let mut store = IdentityStore::load_at(Some(&dir.0), now).unwrap();

        store.apply_policy_at(now + ROTATE_AFTER).unwrap();
        let advertised_next = store.next.cert_hash;
        let advertised_expiry = store.next.created_at + MAX_AGE;
        assert_eq!(store.cert_hashes_valid_until(), advertised_expiry);

        assert!(store.apply_policy_at(now + MAX_AGE).unwrap());
        assert_eq!(store.current.cert_hash, advertised_next);
        assert_ne!(store.next.cert_hash, advertised_next);
    }

    #[test]
    fn missed_rotation_promotes_next_then_rotates_again_at_current_max_age() {
        let dir = TestDir::new();
        let now = 1_000_000;
        let mut store = IdentityStore::load_at(Some(&dir.0), now).unwrap();

        assert!(store.apply_policy_at(now + ROTATE_AFTER).unwrap());
        let next_from_first_rotation = store.next.cert_hash;
        let missed_rotation = now + ROTATE_AFTER + 11 * 24 * 60 * 60;

        assert!(store.apply_policy_at(missed_rotation).unwrap());
        assert_eq!(store.current.cert_hash, next_from_first_rotation);
        let next_from_missed_rotation = store.next.cert_hash;

        assert!(store
            .apply_policy_at(missed_rotation + 24 * 60 * 60)
            .unwrap());
        assert_eq!(store.current.cert_hash, next_from_missed_rotation);
    }

    #[test]
    fn hourly_rotation_simulation_preserves_pins_for_sixty_days() {
        let now = 1_000_000;
        let mut store = IdentityStore::load_at(None, now).unwrap();
        let hour = 60 * 60;
        let day = 24 * 60 * 60;
        let sixty_days = 60 * day;
        let mut rotations = Vec::new();
        let mut advertised_next = vec![(store.next.cert_hash, store.next.created_at + MAX_AGE)];
        let mut saved_pin_sets = vec![(
            [store.current.cert_hash, store.next.cert_hash],
            store.cert_hashes_valid_until(),
        )];

        for elapsed in (0..=sixty_days).step_by(hour as usize) {
            let timestamp = now + elapsed;
            let previous_next = store.next.cert_hash;
            let previous_next_created_at = store.next.created_at;
            if store.apply_policy_at(timestamp).unwrap() {
                assert_eq!(store.current.cert_hash, previous_next);
                assert_eq!(store.current.created_at, previous_next_created_at);
                rotations.push(timestamp);
            }

            let current_age = timestamp - store.current.created_at;
            assert!((0..=MAX_AGE).contains(&current_age));
            assert!(current_age < 14 * day);

            if !advertised_next
                .iter()
                .any(|(hash, _)| *hash == store.next.cert_hash)
            {
                advertised_next.push((store.next.cert_hash, store.cert_hashes_valid_until()));
            }

            let pins = [store.current.cert_hash, store.next.cert_hash];
            let valid_until = store.cert_hashes_valid_until();
            if saved_pin_sets
                .last()
                .is_none_or(|(previous_pins, previous_until)| {
                    *previous_pins != pins || *previous_until != valid_until
                })
            {
                saved_pin_sets.push((pins, valid_until));
            }

            for (hash, expiry) in &advertised_next {
                if timestamp < *expiry {
                    assert!(
                        *hash == store.current.cert_hash || *hash == store.next.cert_hash,
                        "advertised next hash expired early at {timestamp}"
                    );
                }
            }
            for (pins, expiry) in &saved_pin_sets {
                if timestamp < *expiry {
                    assert!(
                        pins.contains(&store.current.cert_hash),
                        "last-seen pins no longer connect at {timestamp}"
                    );
                }
            }
        }

        let expected_rotations = (1..=10)
            .map(|rotation| now + rotation * 6 * day)
            .collect::<Vec<_>>();
        assert_eq!(rotations, expected_rotations);
    }
}
