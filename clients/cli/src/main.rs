//! Headless CLI client for Telemic Protocol v2 (`recv` and `send`).

use anyhow::{bail, Context, Result};
use std::sync::{Arc, Mutex};
use std::time::Duration;
use telemic_core::audio::LoopbackDriverSink;
use telemic_core::protocol::PairingTarget;
use telemic_core::receiver::{PcmSinkFn, Receiver, ReceiverConfig, DEFAULT_PAGE_URL};
use telemic_core::sender::{Sender, SenderConfig};

fn usage() -> ! {
    eprintln!(
        "usage:\n  \
         telemic-cli recv [--port PORT] [--name NAME] [--state-dir DIR] [--wav OUT.wav] [--no-driver] [--page URL]\n  \
         telemic-cli send <PAIRING_URL> [--tone HZ] [--seconds N] [--frame-ms 10|20]"
    );
    std::process::exit(2);
}

#[tokio::main]
async fn main() -> Result<()> {
    let mut args = std::env::args().skip(1);
    match args.next().as_deref() {
        Some("recv") => run_recv(args).await,
        Some("send") => run_send(args).await,
        _ => usage(),
    }
}

async fn run_recv(mut args: impl Iterator<Item = String>) -> Result<()> {
    let mut cfg = ReceiverConfig {
        port: None,
        receiver_name: "Telemic CLI".into(),
        receiver_version: None,
        state_dir: None,
        page_url: DEFAULT_PAGE_URL.into(),
        approved_tokens: Default::default(),
    };
    let mut wav_path: Option<String> = None;
    let mut use_driver = true;

    while let Some(arg) = args.next() {
        match arg.as_str() {
            "--port" => cfg.port = Some(args.next().context("--port needs a value")?.parse()?),
            "--name" => cfg.receiver_name = args.next().context("--name needs a value")?,
            "--state-dir" => cfg.state_dir = Some(args.next().context("--state-dir needs a path")?),
            "--wav" => wav_path = Some(args.next().context("--wav needs a path")?),
            "--no-driver" => use_driver = false,
            "--page" => cfg.page_url = args.next().context("--page needs a URL")?,
            _ => bail!("unknown flag: {arg}"),
        }
    }

    let driver = if use_driver {
        Some(Mutex::new(LoopbackDriverSink::connect()?))
    } else {
        None
    };
    let wav: Arc<Mutex<Option<hound::WavWriter<std::io::BufWriter<std::fs::File>>>>> =
        Arc::new(Mutex::new(None));
    let wav_sink = wav.clone();
    let sink: PcmSinkFn = Arc::new(move |pcm: &[f32]| {
        if let Some(d) = &driver {
            d.lock().unwrap().write_pcm(pcm);
        }
        if let Some(writer) = wav_sink.lock().unwrap().as_mut() {
            for &s in pcm {
                let _ = writer.write_sample(s);
            }
        }
    });

    let receiver = Receiver::start(cfg, sink).await?;
    if let Some(p) = &wav_path {
        let writer = match hound::WavWriter::create(
            p,
            hound::WavSpec {
                channels: 1,
                sample_rate: 48_000,
                bits_per_sample: 32,
                sample_format: hound::SampleFormat::Float,
            },
        ) {
            Ok(w) => w,
            Err(e) => {
                receiver.stop_and_wait().await;
                return Err(e.into());
            }
        };
        *wav.lock().unwrap() = Some(writer);
    }
    let snap = receiver.snapshot();
    println!("Telemic CLI receiver listening on UDP {} (Protocol v2)", snap.port);
    if let Some(first) = snap.pairing_urls.first() {
        let qr = qrcode::QrCode::new(first.as_bytes())?;
        println!(
            "\n{}",
            qr.render::<qrcode::render::unicode::Dense1x2>()
                .quiet_zone(true)
                .build()
        );
    }
    println!("Pairing links:");
    for u in &snap.pairing_urls {
        println!("  {u}");
    }

    tokio::signal::ctrl_c().await?;
    receiver.stop_and_wait().await;
    if let Some(writer) = wav.lock().unwrap().take() {
        writer.finalize()?;
    }
    Ok(())
}

async fn run_send(mut args: impl Iterator<Item = String>) -> Result<()> {
    let url = args.next().context("missing pairing URL")?;
    let mut tone_hz: f32 = 440.0;
    let mut seconds: u64 = 5;
    let mut frame_ms: u8 = 10;
    while let Some(arg) = args.next() {
        match arg.as_str() {
            "--tone" => tone_hz = args.next().context("--tone needs Hz")?.parse()?,
            "--seconds" => seconds = args.next().context("--seconds needs N")?.parse()?,
            "--frame-ms" => frame_ms = args.next().context("--frame-ms needs 10|20")?.parse()?,
            _ => bail!("unknown flag: {arg}"),
        }
    }
    let target = PairingTarget::parse(&url)?;
    let sender = Sender::connect(SenderConfig {
        addr: target.addr,
        path: format!("/v2/t/{}", target.token),
        cert_hash: target.cert_hash,
        cert_hashes: Vec::new(),
        device_id: format!("telemic-cli-{}", telemic_core::cert::random_token_b64url()),
        device_name: "Telemic CLI".into(),
        client: "cli".into(),
        version: env!("CARGO_PKG_VERSION").into(),
        frame_ms,
    })
    .await?;

    let frame_samples = (frame_ms as usize) * 48;
    let total_frames = (seconds * 1000) / (frame_ms as u64);
    let mut phase = 0.0f32;
    let mut tick = tokio::time::interval(Duration::from_millis(frame_ms as u64));
    for _ in 0..total_frames {
        tick.tick().await;
        let mut pcm = vec![0.0f32; frame_samples];
        for s in &mut pcm {
            *s = (phase * 2.0 * std::f32::consts::PI).sin() * 0.25;
            phase += tone_hz / 48_000.0;
        }
        sender.push_pcm(&pcm);
    }
    tokio::time::sleep(Duration::from_millis(100)).await;
    let st = sender.status();
    println!("sent {} packets, state={:?}, rtt_ms={:?}", st.sent_packets, st.link_state, st.rtt_ms);
    sender.disconnect();
    Ok(())
}
