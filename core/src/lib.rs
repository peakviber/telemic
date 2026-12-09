pub mod audio;
pub mod cert;
pub mod ffi;
pub mod identity_store;
pub mod jitter;
pub mod playout;
pub mod protocol;
pub mod receiver;
pub mod sender;

#[cfg(test)]
mod e2e_tests {
    use crate::identity_store::{IdentityStore, MAX_AGE};
    use crate::protocol::{LinkState, PairingTarget};
    use crate::receiver::{Receiver, ReceiverConfig};
    use crate::sender::{Sender, SenderConfig};
    use std::fs;
    use std::path::PathBuf;
    use std::sync::{Arc, Mutex};
    use std::time::Duration;

    struct TestDir(PathBuf);

    impl TestDir {
        fn new() -> Self {
            let path = std::env::temp_dir().join(format!(
                "telemic-e2e-{}-{}",
                std::process::id(),
                crate::cert::random_token_b64url()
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

    #[tokio::test]
    async fn sender_to_receiver_end_to_end() {
        let fake_now = 1_700_000_000;
        let received = Arc::new(Mutex::new(Vec::<f32>::new()));
        let recv_sink = received.clone();
        let receiver = Receiver::start_at(
            ReceiverConfig {
                port: Some(0),
                receiver_name: "Test Mac".into(),
                receiver_version: Some("9.9.9-alpha.1".into()),
                ..Default::default()
            },
            Arc::new(move |pcm| {
                recv_sink.lock().unwrap().extend_from_slice(pcm);
            }),
            fake_now,
        )
        .await
        .expect("receiver start");

        let snap = receiver.snapshot();
        assert_eq!(snap.cert_hashes.len(), 2);
        assert_eq!(snap.cert_hashes[0], snap.cert_hash);
        assert_eq!(
            snap.cert_hashes_valid_until,
            fake_now + crate::identity_store::MAX_AGE
        );
        let local_url = snap
            .pairing_urls
            .iter()
            .find(|u| u.contains("127.0.0.1"))
            .expect("loopback pairing url");
        let target = PairingTarget::parse(local_url).expect("parse pairing url");

        let sender = Sender::connect(SenderConfig {
            addr: target.addr.clone(),
            path: format!("/v2/t/{}", target.token),
            cert_hash: target.cert_hash,
            cert_hashes: Vec::new(),
            device_id: "550e8400-e29b-41d4-a716-446655440000".into(),
            device_name: "Test Sender".into(),
            client: "cli".into(),
            version: "1.0.0".into(),
            frame_ms: 10,
        })
        .await
        .expect("sender connect");

        // Push 300 ms of 440 Hz sine wave (30 frames of 10 ms).
        let total = 480 * 30;
        let mut phase = 0.0f32;
        for chunk in 0..30 {
            let mut frame = vec![0.0f32; 480];
            for s in &mut frame {
                *s = (phase * 2.0 * std::f32::consts::PI).sin() * 0.5;
                phase += 440.0 / 48_000.0;
            }
            sender.push_pcm(&frame);
            if chunk % 5 == 0 {
                tokio::time::sleep(Duration::from_millis(15)).await;
            }
        }
        tokio::time::sleep(Duration::from_millis(250)).await;

        let st = sender.status();
        assert!(st.connected);
        assert_eq!(st.link_state, Some(LinkState::Active));
        assert_eq!(st.receiver_name.as_deref(), Some("Test Mac"));
        assert_eq!(st.receiver_version.as_deref(), Some("9.9.9-alpha.1"));
        assert_eq!(st.cert_hashes, snap.cert_hashes);
        assert_eq!(
            st.cert_hashes_valid_until,
            Some(snap.cert_hashes_valid_until)
        );
        assert!(st.device_token.is_some(), "expected issued device_token");
        assert!(st.sent_packets >= 25);

        let samples = received.lock().unwrap().clone();
        assert!(
            samples.len() >= 4800,
            "expected >= 100ms decoded PCM, got {}",
            samples.len()
        );
        let rms = (samples.iter().map(|x| x * x).sum::<f32>() / samples.len() as f32).sqrt();
        assert!(rms > 0.1, "expected non-silent decoded audio, rms={rms}");

        // Reconnect using the issued device_token via /v2/d/<device_token>.
        let dt = st.device_token.unwrap();
        sender.disconnect();
        tokio::time::sleep(Duration::from_millis(50)).await;

        let sender2 = Sender::connect(SenderConfig {
            addr: target.addr,
            path: format!("/v2/d/{dt}"),
            cert_hash: target.cert_hash,
            cert_hashes: Vec::new(),
            device_id: "550e8400-e29b-41d4-a716-446655440000".into(),
            device_name: "Test Sender".into(),
            client: "cli".into(),
            version: "1.0.0".into(),
            frame_ms: 10,
        })
        .await
        .expect("reconnect with device_token");
        tokio::time::sleep(Duration::from_millis(100)).await;
        assert_eq!(sender2.status().link_state, Some(LinkState::Active));

        sender2.disconnect();
        receiver.stop();
        assert!(total > 0);
    }

    #[test]
    fn receiver_config_without_version_uses_default() {
        let config: ReceiverConfig = serde_json::from_str(
            r#"{"port":0,"receiver_name":"Legacy","page_url":"https://send.telemic.app/"}"#,
        )
        .expect("deserialize legacy receiver config");
        assert_eq!(config.receiver_version, None);
        assert_eq!(config.state_dir, None);
    }

    #[tokio::test]
    async fn persisted_identity_survives_receiver_restart() {
        let dir = TestDir::new();
        let config = || ReceiverConfig {
            port: Some(0),
            state_dir: Some(dir.0.to_string_lossy().into_owned()),
            ..Default::default()
        };
        let first = Receiver::start(config(), Arc::new(|_| {}))
            .await
            .expect("first receiver start");
        let first_snapshot = first.snapshot();
        first.stop_and_wait().await;
        drop(first);
        tokio::time::sleep(Duration::from_millis(50)).await;

        let second = Receiver::start(config(), Arc::new(|_| {}))
            .await
            .expect("second receiver start");
        let second_snapshot = second.snapshot();
        assert_eq!(second_snapshot.cert_hashes, first_snapshot.cert_hashes);
        assert_eq!(second_snapshot.pairing_token, first_snapshot.pairing_token);
        second.stop_and_wait().await;
    }

    #[tokio::test]
    async fn forgetting_peer_rotates_and_persists_pairing_token() {
        let dir = TestDir::new();
        let receiver = Receiver::start(
            ReceiverConfig {
                port: Some(0),
                state_dir: Some(dir.0.to_string_lossy().into_owned()),
                ..Default::default()
            },
            Arc::new(|_| {}),
        )
        .await
        .expect("receiver start");
        let before = receiver.snapshot();
        let target = before
            .pairing_urls
            .iter()
            .find(|url| url.contains("127.0.0.1"))
            .and_then(|url| PairingTarget::parse(url).ok())
            .expect("local pairing target");
        let sender = Sender::connect(SenderConfig {
            addr: target.addr.clone(),
            path: format!("/v2/t/{}", before.pairing_token),
            cert_hash: target.cert_hash,
            cert_hashes: Vec::new(),
            device_id: "forgotten-pairing-token-test".into(),
            device_name: "Forgotten Pairing Token Test".into(),
            client: "test".into(),
            version: "1.0".into(),
            frame_ms: 10,
        })
        .await
        .expect("sender connects with initial pairing token");
        for _ in 0..50 {
            if sender.status().link_state == Some(LinkState::Active) {
                break;
            }
            tokio::time::sleep(Duration::from_millis(10)).await;
        }
        assert_eq!(sender.status().link_state, Some(LinkState::Active));

        receiver.forget("forgotten-pairing-token-test");
        let after = receiver.snapshot();
        assert_ne!(after.pairing_token, before.pairing_token);
        assert_ne!(after.pairing_urls, before.pairing_urls);
        let now = std::time::SystemTime::now()
            .duration_since(std::time::UNIX_EPOCH)
            .unwrap()
            .as_secs() as i64;
        let reloaded = IdentityStore::load_at(Some(&dir.0), now).unwrap();
        assert_eq!(reloaded.pairing_token, after.pairing_token);

        sender.disconnect();
        let old_token_result = Sender::connect(SenderConfig {
            addr: target.addr,
            path: format!("/v2/t/{}", before.pairing_token),
            cert_hash: target.cert_hash,
            cert_hashes: Vec::new(),
            device_id: "old-pairing-token-test".into(),
            device_name: "Old Pairing Token Test".into(),
            client: "test".into(),
            version: "1.0".into(),
            frame_ms: 10,
        })
        .await;
        assert!(
            old_token_result.is_err(),
            "forgotten pairing token must not open a session"
        );
        receiver.stop_and_wait().await;
    }

    #[tokio::test]
    async fn sender_pinned_to_rotated_next_certificate_connects() {
        let dir = TestDir::new();
        let now = std::time::SystemTime::now()
            .duration_since(std::time::UNIX_EPOCH)
            .unwrap()
            .as_secs() as i64;
        let mut identity = IdentityStore::load_at(Some(&dir.0), now).unwrap();
        let old_next_hash = identity.next.cert_hash;
        let old_next_hash_b64 = identity.cert_hashes()[1].clone();
        let pairing_token = identity.pairing_token.clone();
        identity.age_current_for_test(MAX_AGE);
        identity.save().unwrap();

        let receiver = Receiver::start(
            ReceiverConfig {
                port: Some(0),
                state_dir: Some(dir.0.to_string_lossy().into_owned()),
                ..Default::default()
            },
            Arc::new(|_| {}),
        )
        .await
        .expect("receiver start with aged identity");
        let snapshot = receiver.snapshot();
        assert_eq!(snapshot.cert_hashes[0], old_next_hash_b64);

        let sender = Sender::connect(SenderConfig {
            addr: snapshot
                .pairing_urls
                .iter()
                .find(|url| url.contains("127.0.0.1"))
                .and_then(|url| PairingTarget::parse(url).ok())
                .expect("local pairing target")
                .addr,
            path: format!("/v2/t/{pairing_token}"),
            cert_hash: Some(old_next_hash),
            cert_hashes: Vec::new(),
            device_id: "rotated-cert-test".into(),
            device_name: "Rotated Cert Test".into(),
            client: "test".into(),
            version: "1.0".into(),
            frame_ms: 10,
        })
        .await
        .expect("sender pinned only to old next cert should connect");
        tokio::time::sleep(Duration::from_millis(50)).await;
        let status = sender.status();
        assert!(status.connected);
        assert_eq!(status.cert_hashes.len(), 2);
        assert_eq!(status.cert_hashes[0], old_next_hash_b64);
        assert_eq!(
            status.cert_hashes_valid_until,
            Some(snapshot.cert_hashes_valid_until)
        );
        sender.disconnect();
        receiver.stop_and_wait().await;
    }

    #[test]
    fn legacy_sender_config_and_status_deserialize_without_certificate_fields() {
        let config: SenderConfig = serde_json::from_str(
            r#"{"addr":"127.0.0.1:47810","path":"/v2/pair","device_id":"id","device_name":"name","client":"test","version":"1","frame_ms":10}"#,
        )
        .expect("deserialize legacy sender config");
        assert!(config.cert_hash.is_none());
        assert!(config.cert_hashes.is_empty());

        let status: crate::protocol::ServerMsg = serde_json::from_str(
            r#"{"type":"status","state":"active","receiver_name":"Legacy","receiver_version":"1.0"}"#,
        )
        .expect("deserialize legacy status");
        match status {
            crate::protocol::ServerMsg::Status {
                cert_hashes,
                cert_hashes_valid_until,
                ..
            } => {
                assert!(cert_hashes.is_empty());
                assert_eq!(cert_hashes_valid_until, None);
            }
            _ => panic!("expected status message"),
        }
    }
}
