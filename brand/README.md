# Brand assets

`telemic.svg` is the master icon. Everything else here, plus the app's icon and menu bar
images, is generated from it — don't edit the outputs by hand:

```bash
swift brand/make-assets.swift
```

| Output | Use |
|---|---|
| `clients/macos/App/Resources/AppIcon.icns` | app icon, all sizes |
| `clients/macos/App/Resources/MenuBar/*.png` | menu bar template images, one per state (see `menubar-preview.png`) |
| `logo.png` | README logo, 512 px |
| `web/favicon.svg`, `favicon.ico`, `favicon-32.png` | favicons |
| `web/apple-touch-icon.png`, `web/icon-512.png` | home-screen / manifest icons |
| `web/og-image.png` | Open Graph card, 1200×630 |

Needs macOS 14+ (to read SVG) and nothing else. Text is set in Inter (`fonts/Inter-Bold.ttf`, `Inter-Medium.ttf`; SIL OFL, see `fonts/Inter-LICENSE.txt`), never the system font.

The DMG installer window isn't generated here: `clients/macos/make-dmg.sh` draws its background for each
release with `clients/macos/dmg/background.swift` (white, an arrow, and a "Telemic <version> by peakviber"
footer in Inter) and lays the window out with `dmgbuild` (`clients/macos/dmg/settings.py`). See
`clients/macos/dmg/preview.png`.
