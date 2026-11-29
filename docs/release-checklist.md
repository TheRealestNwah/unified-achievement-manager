# Release checklist

A green CI run is required, but it doesn't replace the live checks below. **Do not create or push a release tag, or publish a GitHub Release, until the release owner explicitly approves it.**

## Before the release candidate

- [ ] Every 1.0 issue is closed, and every PR is linked to an issue and carries the repository's established label.
- [ ] `master` is clean and current, and its CI is green: server lint/typecheck/unit/integration/embedded-PostgreSQL tests, the `desktop` typecheck, and the `windows-installer` job, including its install → launch → uninstall smoke test.
- [ ] `npm audit --omit=dev` in `server/` and `desktop/`. Review any remaining advisory rather than suppressing it.
- [ ] `desktop/package.json` and `server/package.json` versions match the version being released.
- [ ] Nothing to download by hand: pushing the tag runs the Release workflow, which rebuilds the Windows installer and the Apple Silicon Mac DMG from the tagged commit, smoke-tests both, and publishes the release.

## Installer smoke test (on a real Windows machine, not a dev checkout)

- [ ] **Fresh install:** with no `%APPDATA%\Unified Achievement Manager`, run the installer. The SmartScreen "unrecognized app" prompt is expected while the build is unsigned. The install completes without an admin prompt, and the Start menu and desktop shortcuts exist.
- [ ] **First run:** the loading screen appears, then "name your profile". A blank name is refused. After naming it you land on the dashboard with "Connect your first platform". Quit and relaunch: straight back to the dashboard, no sign-in.
- [ ] **Steam:** Settings → Platforms → Steam → Connect asks for the Steam Web API key first. A mistyped key and a made-up key are both rejected, and a real key is accepted. Steam's page then opens inside the app, and you land back on the dashboard with Steam connected and syncing. Disconnect Steam, then connect it again.
- [ ] **No Steam:** on a fresh profile, connect only Xbox or PSN. Everything works without a Steam key.
- [ ] **Existing data:** install over a copy that was set up with Steam sign-in. It opens straight to the same library with Steam still connected, and no first-run screen.
- [ ] **Platforms:** link one account on each platform. External links (xbl.io, PSN token page, GOG login, RetroAchievements settings) open in the system browser. Sync each twice and confirm the second sync doesn't duplicate games, achievements, ownership, or unlocks.
- [ ] **Everyday features:** find/review matches, link games, set a cover via URL and via upload, and export JSON and CSV (the save dialog appears).
- [ ] **Disconnect/reconnect** one platform, then **delete the profile**. The confirmation dialog requires `DELETE`, private data is gone, and uploaded overrides are removed.
- [ ] **Single instance:** launching a second copy focuses the first window instead.
- [ ] **Clean quit:** after closing the window, no `Unified Achievement Manager.exe` or bundled `postgres.exe` remains in Task Manager.
- [ ] **Crash recovery:** end `Unified Achievement Manager.exe` in Task Manager, then relaunch. It starts normally.
- [ ] **Uninstall/reinstall:** uninstall. The program folder is gone and `%APPDATA%\Unified Achievement Manager` remains. Reinstall, and the data is still there.
- [ ] **Upgrade** (from 1.0.1 onward): install the previous release, add data, then install the candidate over it. Data and the profile survive, with no first-run screen.
- [ ] **Auto-update** (from 1.0.1 onward): with the previous release installed and the candidate published, Settings → Desktop app → Check now finds it, downloads it, and "Restart now" relaunches on the new version with data and the profile intact. Repeat with "Later" and confirm it installs on quit.
- [ ] **Your own PostgreSQL untouched:** on a machine that also runs a separately installed PostgreSQL, install, crash-recover, and uninstall without affecting it.

## Publishing (only after explicit approval)

- [ ] Push the tag (`v<version>`, matching the version in both `package.json` files; the workflow checks). The Release workflow (`.github/workflows/release.yml`) publishes a full (not draft or pre-release) GitHub Release with `Unified-Achievement-Manager-Setup-<version>.exe`, its `.blockmap`, `latest.yml` and `Unified-Achievement-Manager-<version>-mac-arm64.dmg` attached. Installed Windows copies auto-update from the latest release's `latest.yml`, which is why the release is created with every file already attached.
- [ ] The release notes start with a standard install block, which includes the macOS disclaimer: **Mac builds are not tested on real hardware and are unsigned.** The workflow adds it. Edit the generated notes afterwards to add what's new.
- [ ] If the Mac job failed, the release is published with Windows only. Fix the cause, then run the Release workflow by hand (Actions → Release → Run workflow) with the tag to attach the Mac DMG.
- [ ] Record the commit and the Release workflow run in the release notes.
- [ ] Branch cleanup happens only after PRs are merged.

## macOS

Mac builds ship with every release but get no hands-on testing (see [macOS builds](macos.md)). Don't list a Mac feature as verified in release notes unless someone tried it on a real Mac.

## Rollback

Users keep their data folder across uninstalls, so a bad release is rolled back by pointing people at the previous installer: uninstall, then install the older version. Changes to `db/schema.sql` must stay backward compatible within 1.x so an older version can still open a newer data folder. Never ship anything that regenerates `secrets.json`.
