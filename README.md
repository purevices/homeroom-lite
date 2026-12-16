# Homeroom Lite

**Never miss a Teams class again.** Homeroom Lite sits in your Windows tray and joins each Grade 9 Orosa class in Microsoft Teams on time, with your microphone and camera off.

**[Download for Windows](https://github.com/purevices/homeroom-lite/releases/latest/download/Homeroom-Lite-Setup.msi)** · [all releases](https://github.com/purevices/homeroom-lite/releases) · Windows 10 or 11, 64-bit · free

---

## Lite or full?

Lite only joins. It **never writes in the meeting chat**: the code that did isn't in this app, so if your teacher takes attendance in the chat, you type it yourself. Everything else is the same.

|                                        | Homeroom Lite | [Homeroom Orosa](https://github.com/purevices/homeroom) |
| -------------------------------------- | ------------- | ------------------------------------------------------- |
| Joins classes on time, mic and cam off | Yes           | Yes                                                     |
| Themes, powers and the dashboard       | Yes           | Yes                                                     |
| Update button                          | Yes           | Yes                                                     |
| Posts an attendance line in the chat   | **No**        | Yes                                                     |

They install side by side with separate settings. Don't leave both running, or both will try to join your classes.

## What it does

- **Joins on time.** At each class's start time it opens the saved Teams meeting with your microphone and camera off. If Teams is slow, it tries again, up to four times, 30 seconds apart.
- **Knows the timetable.** The Grade 9 Orosa schedule is built in, on Qatar time (UTC+3). The installer comes with the saved class links.
- **Stays out of the way.** Close the window and it keeps running in the tray. Turn on **Start with Windows** and you never have to think about it again.
- **Looks good doing it.** A dark dashboard with your week, today's classes and what's next, plus ten animated themes: Rain, Fire, Snow, Aurora, Fireflies, Sakura, Ocean, Storm, Night Sky and Desert.

### Powers

Right-click anywhere on the dashboard to open the power wheel, or press **1** to **7**. Then play with the window:

| Power     | What it does                                                      |
| --------- | ----------------------------------------------------------------- |
| Fire      | Hold to burn. Buttons catch, char and spread to their neighbours. |
| Lightning | Click to strike. Bolts land where you point.                      |
| Water     | Hold to spray. Puts out fire, with steam.                         |
| Ice       | Hold to freeze. Frost creeps across buttons.                      |
| Rewind    | Hold to undo marks, scorch and frost.                             |
| Wind      | Hold to blow. Blows out burning buttons and fans the Fire theme.  |
| Void      | Hold to pull in. A small black hole at the cursor.                |

**Right-click** fires the power's alt-fire, and holding the button charges a burst. **G** awakens the power, and in the Fire theme the whole window burns. **H** shows every control, **Alt** lets you click the app under a power, and **0** or **Esc** turns it off. The powers respect Windows' "reduce motion" setting.

## Install

1. Download **[Homeroom-Lite-Setup.msi](https://github.com/purevices/homeroom-lite/releases/latest/download/Homeroom-Lite-Setup.msi)**.
2. Run it. It installs for your account only, so it doesn't ask for an admin password.
3. Windows may show **"Windows protected your PC"** because the installer isn't signed. Click **More info**, then **Run anyway**.
4. Open **Homeroom Lite** from the Start menu.

When a new version is out, a green **Update** button appears at the top right. Click it and Homeroom installs the update and opens again. You can also use **Check for updates** in Settings. Updating keeps your settings. To remove it, go to **Settings → Apps → Installed apps → Homeroom Lite → Uninstall**.

### Before your first class

- Sign in to the **Teams desktop app** with your school account.
- Keep Windows **unlocked** at class time, so Homeroom can press Join.
- On the **Teams** page, check that every class has its link. Paste in any that are missing.
- To practice, copy a Teams meeting link and choose **Test Teams link from clipboard** from the tray icon.

## Questions

**It didn't join a class.** A class can be auto-joined for 15 minutes after it starts. Check that the class has a link on the **Teams** page and that auto-join isn't paused in the tray. The log is in `%LOCALAPPDATA%\Homeroom Lite Data\logs\homeroom.log`.

**There's no class today.** Add the date to `calendar.local.json` (below) and it won't join anything that day.

**Where are my settings?** In `%LOCALAPPDATA%\Homeroom Lite Data\preferences.json`. Links you save in the app win over the built-in ones. If the file is damaged, it's restored from `preferences.json.bak`.

### Days off and early dismissal

Create `calendar.local.json` in `%LOCALAPPDATA%\Homeroom Lite Data`:

```json
{
  "NoClassDates": ["2026-12-25", "2027-01-01"],
  "EarlyDismissal": { "2026-12-18": "12:00" }
}
```

Dates are `yyyy-MM-dd` and times are 24-hour. A class that starts after an early-dismissal time is not joined.

## Build from source

You need Node.js and Rust with the MSVC toolchain. WebView2 already comes with Windows.

```powershell
cd Homeroom; npm install; cd ..
powershell -NoProfile -ExecutionPolicy Bypass -File .\build-homeroom-rust.ps1
```

This writes `dist\Homeroom Lite\Homeroom.exe`, one file with the dashboard inside it, and runs its self-test. Close any running copy first. To build the installer (WiX 3.14 in `dist\homeroom-build\wix3141`), run:

```powershell
powershell -NoProfile -ExecutionPolicy Bypass -File .\build-homeroom-msi.ps1 -Version 1.0.0
```

Add `-IncludeMeetingLinks` to put `meeting-links.local.json` in the installer. Anyone who has the installer can then read those links.

Useful checks:

- `Homeroom.exe --self-test` checks the schedule, retry policy, preference recovery, calendar overrides and link validation.
- `Homeroom.exe --verify-desktop <file.txt>` opens the dashboard at its desktop size, steps through every day and page, and writes the result to the file.
- `cd Homeroom; npx vitest run` runs the dashboard tests.

### How it's made

| Part                                                 | Where                                                           |
| ---------------------------------------------------- | --------------------------------------------------------------- |
| Rust host: window, tray, scheduler, Teams automation | `host/src/`                                                     |
| Dashboard: Vite, React 19, TypeScript                | `Homeroom/src/automatic/`                                       |
| Themes and powers (WebGL2 and Canvas)                | `Homeroom/src/automatic/scenes/`                                |
| Shared components and design tokens                  | `Homeroom/src/components/hr/`, `Homeroom/src/styles/tokens.css` |

---

Made for Grade 9 Orosa by [purevices](https://github.com/purevices).
