pub mod audio;
pub mod cert;
pub mod ffi;
pub mod jitter;
pub mod playout;
pub mod protocol;
pub mod receiver;
pub mod sender;

#[cfg(test)]
mod e2e_tests {
    use crate::protocol::{LinkState, PairingTarget};
    use crate::receiver::{Receiver, ReceiverConfig};
    use crate::sender::{Sender, SenderConfig};
    use std::sync::{Arc, Mutex};
    use std::time::Duration;

    #[tokio::test]
    async fn sender_to_receiver_end_to_end() {
        let received = Arc::new(Mutex::new(Vec::<f32>::new()));
        let recv_sink = received.clone();
        let receiver = Receiver::start(
            ReceiverConfig {
                port: Some(0),
                receiver_name: "Test Mac".into(),
                receiver_version: Some("9.9.9-alpha.1".into()),
                ..Default::default()
            },
            Arc::new(move |pcm| {
                recv_sink.lock().unwrap().extend_from_slice(pcm);
            }),
        )
        .await
        .expect("receiver start");

        let snap = receiver.snapshot();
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
        assert!(st.device_token.is_some(), "expected issued device_token");
        assert!(st.sent_packets >= 25);

        let samples = received.lock().unwrap().clone();
        assert!(samples.len() >= 4800, "expected >= 100ms decoded PCM, got {}", samples.len());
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
    }
}
