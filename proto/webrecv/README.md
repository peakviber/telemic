# telemic-webrecv (prototype)

Receives audio from [send.telemic.app](../../web-send) over WebTransport,
decodes Opus and feeds the Telemic virtual microphone driver
(`127.0.0.1:47811`), so it shows up as the **Telemic** mic on this Mac.

```sh
brew install cmake               # needed to build libopus
cargo run --release              # prints a QR code and links
cargo run --release -- --wav out.wav --no-driver   # record to a file instead
```

Quit the Telemic app's receiver first; both write to the same driver port.

- Listens on UDP 47812 (`--port`). Make sure the sender can reach that port.
- Each start makes a new self-signed certificate (valid 14 days, the
  WebTransport maximum) and token, so old links stop working.
- Gaps are filled from the redundant frames in each packet, then Opus PLC.
  There is no extra jitter buffer yet; the driver's 40 ms prebuffer is the
  only buffer.
