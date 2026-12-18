# Homeroom Lite

Windows tray app for Grade 9 Orosa students (Qatar). At each class time it joins the Teams meeting with mic and camera off. It never writes in the meeting chat. The host is Rust (`host/`) and the dashboard is React in WebView2 (`Homeroom/src/automatic/`). Between classes the dashboard has animated themes and "powers" (fire, water, ice…) that wreck its own buttons.

It is the full app, `purevices/homeroom` (local `../homeroom`), minus the chat. The user runs the full app day to day; Lite is for other students.

## Commands

From `Homeroom/`:

- Typecheck: `npx tsc --noEmit -p .`
- Tests: `npx vitest run` (runs in Node, no DOM); one file: `npx vitest run src/automatic/scenes/burn.test.ts`
- Lint: `npx eslint src/automatic`
- Format: `npx prettier --write <files you touched>` (100 columns)
- After adding or renaming a CSS module class: `node dev/css-types.mjs`
- Dashboard screenshots with a fake host: `node dev/shoot.mjs <out folder>`
- Rebuild the sound bank: `node dev/sounds.mjs <raw folder>` (needs ffmpeg; also rewrites `audio/clips.ts`)

From the repo root:

- App: `powershell -NoProfile -ExecutionPolicy Bypass -File .\build-homeroom-rust.ps1 -OutputFolder 'homeroom-build/<name>'` (runs `--self-test` itself)
- Then: `dist/homeroom-build/<name>/Homeroom.exe --verify-desktop <report file>`; it must exit 0
- Installer: `build-homeroom-msi.ps1 -Version <v> -AppFolder 'dist/homeroom-build/<name>' -IncludeMeetingLinks`
- After checks and the installer build: rename the built `Homeroom.exe` to `Homeroom.exe.off`, so Lite doesn't run on the user's PC next to the full app.

## Gotchas

- `shoot.mjs` uses headless Edge with software rendering, so it only shows the 2D fallback of the powers. To see the GPU look or time performance, use installed Chrome off-screen with a temp profile.
- Powers draw with WebGL2 (`scenes/PowerGpu.ts`); the old 2D canvas is the fallback when WebGL2 or float textures are missing. A visual change to one usually needs the same change in the other.
- `Homeroom/src/automatic/scenes/`, `audio/` and `Homeroom/dev/sounds.mjs` must stay the same text in both repos. Make the change in one, copy it across, and check with `diff -rq --strip-trailing-cr`.
- Lite has its own name, data folder, installer upgrade code and update address, so it installs next to the full app. Keep those separate when copying code over.
- `host/Cargo.lock` uses CRLF line endings, so exact-string edits fail. Edit it with a regex that allows `\r?\n`.
- The version number lives in 4 files: `Homeroom/src/automatic/update.ts`, `host/Cargo.toml`, `host/Cargo.lock`, `README.md`.
- `bank.mp3` is inlined into the bundle as base64; a test fails if it passes 2.5 MB.
- Settings and logs live in `%LOCALAPPDATA%\Homeroom Lite Data\`; `logs\homeroom.log` is the first place to look when joining fails.
- No Python on this machine. Write helper scripts in Node.

## Boundaries

Always:

- Keep Lite chat-free: no chat drafting, posting or message settings in the host or the dashboard. Port joining fixes from the full app without its chat code.
- Use only CC0 sounds, and add each one to `audio/CREDITS.md`.
- Keep effects at 60 fps, lightning under 3 flashes a second with no full-window flash, and calm mode showing end states only.
- Commit as `git -c user.name=purevices -c user.email=248665083+purevices@users.noreply.github.com commit …`, ending the message with a `Co-Authored-By:` line for each AI that did the work.

Ask first:

- Any commit, push, release or tag. The user says "ship it" when they want one.
- Any UI change they didn't ask for. Effects work stays inside `scenes/` and `audio/`.
- Any new dependency.

Don't:

- Commit `meeting-links.local.json`; installers get the links through `-IncludeMeetingLinks`.
- Put personal info in web requests; use generic names.
- Edit `Homeroom/src/components/liquid-glass/` (vendored) or `Homeroom/src/components/classbell/`; extend a component in `components/hr/` instead.
- Change Windows or Edge policies.

## Pointers

- UI work: read `CLAUDE.md` (design system, tokens, Avoid list) and `Homeroom/src/components/hr/README.md` first.
- Joining: `host/src/teams.rs` (UI Automation) and `host/src/policy.rs` (timing, retries).
- Dashboard to host messages: handled in `host/src/main.rs`; the fake host for dev is `Homeroom/dev/mock-webview.ts`.

## Done means

- `tsc`, `vitest` and `eslint` pass, and touched files are formatted.
- For host or UI changes: the build passes `--self-test`, `--verify-desktop` exits 0, Home fits 1240 × 940 without scrolling, and the built exe is renamed `.off`.
- Shared folders match the full app's repo.
