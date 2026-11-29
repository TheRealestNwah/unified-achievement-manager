# macOS builds

The Electron app now has a native Apple Silicon (`arm64`) build target. Intel Macs are not supported. Every GitHub Release includes the Apple Silicon `.dmg` next to the Windows installer (see `.github/workflows/release.yml`). They are unsigned and have not been tested on real Mac hardware; the README says so.

## Build and install

On a Mac, install Node.js 22, then run `npm ci` in both `server/` and `desktop/`. From `desktop/`, run `npm run dist:mac`. Build on an Apple Silicon Mac: the staged PostgreSQL binaries match the build host. Do not pass an alternate architecture or attempt a universal or Intel build.

The output is `desktop/release/Unified-Achievement-Manager-<version>-mac-<arch>.dmg` and `.zip`. PR CI and the release workflow build the arm64 package; only the `.dmg` is attached to a release. Open the DMG and drag the app into Applications, then launch it there.

Builds are unsigned and unnotarized (there's no paid Apple developer account). macOS blocks the first launch of each downloaded copy; approve it under System Settings → Privacy & Security → Open Anyway. Do not disable Gatekeeper globally. Automatic updates are disabled on Mac; **Check now** opens the latest GitHub Release. Signed releases and update metadata are future work.

## Mac behavior and data

- The application menu provides About, Hide and Quit; Edit and Window use native Mac menus.
- Closing the window keeps the app and background sync running. Click its Dock icon to reopen; use Cmd+Q to quit and stop PostgreSQL.
- **Show menu bar icon** adds quick sync, update and quit actions. **Start at login** uses macOS login items; approval may be needed under System Settings → General → Login Items. Unsigned previews may require adding the app there manually.
- Data lives in `~/Library/Application Support/Unified Achievement Manager`. File → Open Data Folder and Open Log File reveal it. Deleting the app preserves data.
- Backups contain physical PostgreSQL files. Treat them as same-platform backups; copying a Windows backup or data folder to a Mac is not a supported migration. To move between Windows and a Mac, use **File → Export for Another Computer…** and **File → Import from Another Computer…** (see [operations.md](operations.md#backing-up-and-moving-to-a-new-pc)).

## Validation

PR CI and the release workflow mount the native DMG, copy the packaged app to a scratch installation, boot a fresh private PostgreSQL database and dashboard, check close/Dock activation, quit cleanly, relaunch with the same database identity, then remove the app and verify data remains. Tests use isolated empty data with no platform logins. That is all the testing a Mac build gets before release.

## Known limitations

- Not tested on real Mac hardware, and no oldest-supported-macOS check (CI runs macOS 15).
- Not signed or notarized, so first launch needs a manual approval, and there is no signed auto-update or `latest-mac.yml`.
- Untested on real Macs: Steam sign-in, PSN/GOG token persistence, other platform syncs, notifications, Discord, native dialogs, backup/restore and Windows-to-Mac export/import, menu-bar appearance, keyboard shortcuts, VoiceOver, Dock behavior, login-item approval, and crash recovery.
- Intel Macs are not supported.

Reports from real Mac users are the main way these get found: open an issue.
