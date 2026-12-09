# Release Telemic for macOS

Use `peakviber/telemic` for all release operations. The [Release workflow](../.github/workflows/release.yml) signs with Developer ID, builds the DMG, notarizes and staples it, and signs the Sparkle update. You don't need local signing credentials.

## Channels and versions

- **Stable** is the default for apps installed from a Stable DMG. It receives only Stable updates. The website's download and the Homebrew cask also track Stable.
- **Alpha** is the default for apps installed from an Alpha DMG. It receives both channels and installs the newest eligible build. In Telemic's **More → Update Channel** menu, select **Alpha (automatic builds)** or **Stable**. Switching back to Stable does not downgrade an installed Alpha; Sparkle waits for a newer Stable build. The app explains this and offers the latest Stable DMG from the shared Sparkle feed, if available.

Each part of `X.Y.Z` must be in `0…999`. The marketing version is `X.Y.Z` for Stable and `X.Y.Z-alpha.N` for Alpha. Sparkle orders builds by the integer `X × 10¹² + Y × 10⁹ + Z × 10⁶ + T`. For Stable, `T = 999999`; for Alpha, `T = N` (1–999998). For example, `1.0.0-alpha.1` is build `1000000000001`, and `1.0.0` is build `1000000999999`.

## Ship a Stable release

1. Confirm CI passed for the commit you want to ship on `main`. Choose the next version `X.Y.Z` and write its release notes in Markdown. Only the notes **above the first standalone `---`** show in Sparkle's update window. Put GitHub-only install instructions below it.
2. Publish the release in one command (substitute the version, notes file, and commit SHA). Do not mark it as a draft or prerelease.

   ```sh
   gh release create vX.Y.Z --repo peakviber/telemic --title "Telemic X.Y.Z" --notes-file release-notes.md --target <main-commit-sha>
   ```

3. Wait for the **Release** workflow started by the release event to succeed. It attaches `Telemic-X.Y.Z.dmg`, `Telemic.dmg`, and `appcast.xml`, publishes the shared feed, and updates the Homebrew cask if this is the latest release and the tap deploy key is configured.
4. Verify the assets and feed as described below. A published GitHub release can be visible before its workflow finishes; the release is not ready until the signed assets and feed are available.

## Alpha builds are automatic

No release creation or version bookkeeping is needed. Pushes to `main` that change macOS code, `core/`, or the Release workflow build the pushed commit. Queued builds or reruns are skipped if newer commits on `main` change any of those paths; docs-only changes do not invalidate a build. The rolling [Telemic Alpha prerelease](https://github.com/peakviber/telemic/releases/tag/alpha) keeps the newest three Alpha DMGs. Its tag moves to the last build, and its Sparkle notes link to the commit. Alpha never updates Homebrew or the legacy feed.

The Alpha base is the largest of the version in [the app's Info.plist](../clients/macos/App/Info.plist), the latest Stable version plus one patch, and the existing Alpha feed base. For instance, shipping `1.0.0` starts `1.0.1-alpha.1` for the next build unless the plist or feed already points higher. If the Alpha counter runs out, the workflow advances the patch and starts at `alpha.1`; a patch overflow carries to the minor (and then major). To start work on a new minor or major, change only `CFBundleShortVersionString` in that plist to the new base (e.g. `1.1.0`); the workflow sets both version fields in each build.

## Rebuild or force a build

Run the workflow on `main` with the existing Stable tag to rebuild its DMG:

```sh
gh workflow run release.yml --repo peakviber/telemic --ref main -f tag=vX.Y.Z
```

To force an Alpha build from the current head of `main`:

```sh
gh workflow run release.yml --repo peakviber/telemic --ref main -f alpha=true
```

## Verify and troubleshoot

```sh
gh run list --repo peakviber/telemic --workflow release.yml
gh release view vX.Y.Z --repo peakviber/telemic --json assets,isPrerelease
gh release view alpha --repo peakviber/telemic --json assets,isPrerelease
curl -fsSL https://telemic.app/updates/macos/appcast.xml
```

- Check that Stable is not a prerelease and Alpha is, and that the expected versioned DMG is attached. In the shared feed, match the item version and enclosure URL to the build and attached DMG, and check that the enclosure has a `sparkle:edSignature`. Only the Alpha item has `<sparkle:channel>alpha</sparkle:channel>`, and it is omitted when Stable is newer. In a signed copy of Telemic, select the desired channel and choose **Check for Updates…**.
- Older clients read `https://github.com/peakviber/telemic/releases/latest/download/appcast.xml`. Keep attaching the single-item `appcast.xml` to Stable releases so they can upgrade.
- If notarization fails, inspect the **Build, notarize, sign the update feed** step. It prints Apple’s rejection log when available. Check that the Developer ID certificate and configured notarization credentials are current; fix the reported issue and rebuild the tag or force Alpha as appropriate. Do not publish an unsigned or unnotarized substitute.
- If the shared feed is missing or stale, check the feed steps and confirm that `updates:macos/appcast.xml` exists. The workflow creates the orphan `updates` branch on first publish using its `contents: write` token. Check that repository rules allow the workflow to write it and that the website's redirect is deployed from `main`. Re-run the workflow after fixing the cause; don't edit or force-push the feed branch by hand.
