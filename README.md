<div align="center">

# Homeroom Lite

**Joins your Grade 9 Orosa Teams classes for you, on time, with your mic and camera off.**

### [Download for Windows](https://github.com/purevices/homeroom-lite/releases/latest/download/Homeroom-Lite-Setup.msi)

Free · Windows 10 or 11 (64-bit) · [All versions](https://github.com/purevices/homeroom-lite/releases)

<img src="docs/home.jpg" alt="Homeroom Lite on a Wednesday: Math is live, with the rest of the day's classes below" width="820">

</div>

## What it does

- **Joins on time.** It opens each class in Teams when it starts. If Teams is slow, it tries again, up to 4 times.
- **Mic and camera off.** Always, before it asks to join.
- **Knows your schedule.** The Grade 9 Orosa timetable is built in, and the installer comes with the links for 9 of the 10 subjects.
- **Runs in the background.** Close the window and it stays in the tray by the clock.

> [!IMPORTANT]
> **Lite never types in the Teams chat.** If your teacher takes attendance there, type "present" yourself. If you want that done for you, get the full app, [Homeroom Orosa](https://github.com/purevices/homeroom).

## Install

1. **[Download the installer](https://github.com/purevices/homeroom-lite/releases/latest/download/Homeroom-Lite-Setup.msi)** and open it.
2. If Windows says **"Windows protected your PC"**, click **More info**, then **Run anyway**. It says that because the installer isn't signed.
3. Open **Homeroom Lite** from the Start menu.
4. In **Settings**, turn on **Start with Windows** so it's always ready.

**Before your first class**

- Sign in to the **Teams desktop app** with your school account.
- Leave your PC on and **unlocked** at class time.
- Open the **Teams** page in Homeroom and add the **Homeroom** class link. It's the only one that doesn't come with the installer.

When there's a new version, a green **Update** button shows up at the top. Click it and you're done.

## Themes and powers

There are ten animated themes: Rain, Fire, Snow, Aurora, Fireflies, Sakura, Ocean, Storm, Night Sky and Desert. You can also mess with the window while you wait for class.

<div align="center">
<img src="docs/fire.jpg" alt="The Fire theme, with flames climbing the window and burning the class list" width="820">
</div>

**Right-click** anywhere to pick a power, or press its number:

| Key | Power     | What it does                                              |
| :-: | --------- | --------------------------------------------------------- |
|  1  | Fire      | Hold to burn. Buttons catch fire and it spreads.          |
|  2  | Lightning | Click to strike.                                          |
|  3  | Water     | Hold to spray. Puts out fires.                            |
|  4  | Ice       | Hold to freeze things.                                    |
|  5  | Rewind    | Hold to undo the damage.                                  |
|  6  | Wind      | Hold to blow. Puts out buttons, but feeds the Fire theme. |
|  7  | Void      | Hold to open a black hole at your cursor.                 |

With a power on: **right-click** for its special shot, **G** to awaken it, **H** to see every control, and **Esc** to turn it off.

Powers mix when you use one on what another left behind. Burn something and blow on it for a fire tornado, strike burning buttons for ball lightning, soak buttons and freeze them, or spray water before lightning so it chains. There are 18 combos to find.

Each power has its own sound. Hold to hear it build, then release when the ring fills. Use the speaker in the top bar to mute everything. In **Settings → Sound**, adjust **Interface** and **Powers** separately or click **Preview sounds** to hear each power in turn.

## Help

**It didn't join my class.** Check that your PC was on and unlocked, that the class has a link on the **Teams** page, and that **Auto-join** is on. It can still join up to 15 minutes after class starts.

**Can I use Lite and the full app together?** You can install both, but only run one. Otherwise both try to join your classes.

**How do I uninstall it?** Go to Windows **Settings → Apps → Installed apps → Homeroom Lite → Uninstall**.

<details>
<summary><b>Days off and early dismissal</b></summary>

<br>

Create a file named `calendar.local.json` in `%LOCALAPPDATA%\Homeroom Lite Data`, then restart Homeroom Lite:

```json
{
  "NoClassDates": ["2026-12-25", "2027-01-01"],
  "EarlyDismissal": { "2026-12-18": "12:00" }
}
```

It won't join anything on those dates, or any class that starts after an early dismissal. Dates are `yyyy-MM-dd` and times are 24-hour, Qatar time.

</details>

<details>
<summary><b>Where settings and logs are</b></summary>

<br>

- Settings: `%LOCALAPPDATA%\Homeroom Lite Data\preferences.json`
- Log: `%LOCALAPPDATA%\Homeroom Lite Data\logs\homeroom.log`

</details>

<details>
<summary><b>Build it yourself</b></summary>

<br>

You need Node.js and Rust with the MSVC toolchain.

```powershell
cd Homeroom; npm install; cd ..
powershell -NoProfile -ExecutionPolicy Bypass -File .\build-homeroom-rust.ps1
```

This makes `dist\Homeroom Lite\Homeroom.exe` and runs its self-test. To make the installer, put WiX 3.14 in `dist\homeroom-build\wix3141` and run:

```powershell
powershell -NoProfile -ExecutionPolicy Bypass -File .\build-homeroom-msi.ps1 -Version 1.4.1
```

Add `-IncludeMeetingLinks` to include your `meeting-links.local.json`. Anyone with that installer can read those links.

The app that runs in the tray is Rust (`host/src/`). The dashboard is React and TypeScript (`Homeroom/src/automatic/`).

</details>

---

<div align="center">

## Contributors

[purevices](https://github.com/purevices) created Homeroom for Grade 9 Orosa.

[OpenAI Codex](https://openai.com/codex/) contributed sound design, implementation and tests.

The sounds are real recordings shared on Freesound: [sound credits](Homeroom/src/automatic/audio/CREDITS.md).

</div>
