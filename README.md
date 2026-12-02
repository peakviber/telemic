<p align="center">
  <img src="brand/logo.png" width="96" alt="Telemic icon">
</p>

<h1 align="center">Telemic</h1>

<p align="center"><b>Use one Mac's microphone on another Mac</b>, over Tailscale or your local network.</p>

## Install

On **both** Macs (macOS 13+, Apple silicon or Intel):

```bash
brew install --cask peakviber/tap/telemic
```

Or download the [DMG](https://telemic.peakviber.com/download) and drag Telemic to Applications. It lives in the menu bar.

## Use it in 3 steps

1. **Receiver** (the Mac that gets the mic): choose **Receive**, then **Install driver**. A new microphone called **Telemic** appears.
2. **Sender** (the Mac with the real mic): choose **Send**, then pick the receiver from **Nearby receivers** (or type its address). Turn the mic on.
3. **Receiver**: click **Allow** for the new sender. Done — pick **Telemic** as the input in any app.

## FAQ

- **Tailscale or local network?** Either. On the same Wi‑Fi it just works; across networks, use Tailscale. The receiver can limit itself to Tailnet devices (**⋯** menu).
- **Latency?** About 30–100 ms, depending on the network. Fine for calls and dictation.
- **Privacy?** Audio is end-to-end encrypted. A sender only gets in after you allow it; compare the **fingerprint** on both Macs to be sure.
- **Updates?** Automatic. Or **⋯ → Check for Updates…**

## More

- Website: [telemic.peakviber.com](https://telemic.peakviber.com)
- License: [MIT](LICENSE)
