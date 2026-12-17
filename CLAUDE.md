# Homeroom Lite

Homeroom Lite is a Windows tray app for Grade 9 Orosa students that joins each Teams class on time, mic and camera off.

It is the full app (purevices/homeroom) without the meeting chat. **Lite never writes in the Teams chat: do not add chat drafting, posting or message settings here.** The dashboard is `Homeroom/src/automatic/`.

## Stack

- Framework: Vite + React 19 + TypeScript for the dashboard (`Homeroom/`), shown in WebView2 by a Rust host (`host/src/*.rs`, built with `build-homeroom-rust.ps1`). Lite has its own name, data folder, installer upgrade code and update address, so it lives beside the full app; keep them separate.
- Styling: CSS modules. Tokens live in `Homeroom/src/styles/tokens.css`. After adding or renaming a class, run `node Homeroom/dev/css-types.mjs` so TypeScript knows it.
- Components live in `Homeroom/src/components/hr/`, one per file, PascalCase. Conventions are in `Homeroom/src/components/hr/README.md`.
- Icons: lucide-react. Do not add an icon library.
- No new dependencies without asking.

## Design system

Use these tokens. Never use raw hex or arbitrary values. If a value is not in `Homeroom/src/styles/tokens.css`, it does not exist. Dark only. Layout follows Root: top bar, icon rail, class list, main panel, status panel; resizable, panels float when narrow.

- Accent: one neutral, slightly see-through gray glass in every theme (iOS style): `--accent` fills primary actions and the current selection, `--accent-line` outlines a selection, `--accent-solid` draws thin marks (progress, the rail bar). Primary buttons, class tiles and the hero cover are plain CSS glass (`--accent` over `--glass-blur`): live liquid glass redrew on every mouse move and lagged. Only Switch and Slider still use the vendored MIT engine in `components/liquid-glass/`; do not edit those files. Themes set only `--scene-accent` (light in their scenes) and `--hero-tint`: Rain (default), Fire, Snow, Aurora, Fireflies, Sakura, Ocean, Storm, Night Sky, Desert.
- Neutrals: `--bg`, `--panel`, `--surface`, `--surface-hover`, `--surface-active`, `--text`, `--text-dim`, `--text-faint`, `--border`.
- Type: Inter for everything. Scale: 13 / 15 / 17 / 22 / 28 / 40 px, plus 56 px for the hero title only. Weights 400 and 600 only. Emphasis comes from size and weight, not color.
- Spacing: 4 px base. Use 8 / 12 / 16 / 24 / 32 / 48 / 64.
- Radius: 10 px controls, 18 px cards, pill for round buttons and chips. Nothing else.
- Motion: springs. Presses, toggles and panels use `--spring` / `--spring-smooth` over `--duration-spring`, and presses scale with `--press`.
- Shadows: one subtle shadow for floating elements only. Cards sit on borders, not shadows.
- Existing components to reuse instead of reinventing: Button, Switch, Card, Input, Segmented, EmptyState. Need a variant? Extend the component; do not create a parallel one.
- First build in a new project: `components/` may hold only its README. That is expected. Create the basic components the screen needs (the list in `components/README.md`) from the tokens, tell me which ones you created, and reuse them from then on.

## References before design

Before designing any screen from scratch:

1. Find 5 to 10 shipped screens for the pattern (onboarding, settings, empty state, checkout, paywall), from a connected reference library or the links and screenshots I give you. For web sections as code use 21st.dev.
2. Write a short brief: what these screens share, what the best one does differently, what to reuse here.
3. Then design. Cite which references shaped each decision.

If no reference library is connected and you have no links, say so and ask before inventing a layout.

## Skills

Use these when they are installed. If one is missing, say so and carry on without it.

- `frontend-design` for every screen you build.
- `design-taste-frontend` (Taste Skill) for websites and landing pages.
- Impeccable (`/impeccable critique`, `/impeccable audit`, `/impeccable polish`) to review and polish.

## How to work

- Read the job first. Ask what the screen is for and who uses it at what moment before proposing a layout.
- First pass rough, then small specific passes. Do not rewrite everything when I ask for one change.
- The window is a fixed desktop size: the dashboard renders at 1240 × 940 CSS px and must fit without scrolling on Home. Preview with `node Homeroom/dev/shoot.mjs <out folder>` (fake bridge in `Homeroom/dev/mock-webview.ts`), and run `Homeroom.exe --verify-desktop <file>` on a real build.
- Every interactive element has hover, focus-visible, active, disabled, and loading states. Every list has empty, loading, and error.
- Real content, not lorem ipsum. Invent realistic names, numbers, dates.
- When done, review the screen against the Design system and Avoid sections (with `/impeccable critique` if installed) and fix the most important problems before reporting back.

## Avoid

My starter defaults, written to stop the looks AI falls back on. If your brand does one of these on purpose, delete that line.

- Decorative gradients, glow, and purple-to-blue anything. Glass is the house material (see Accent), not decoration: no extra frosted layers beyond the tokens. Exception: the theme effects layer (`Homeroom/src/automatic/scenes/`: hero scenes and the window-wide ambient layer) may use gradients and glow, since that is what rain, fire and light look like.
- Oversized hero headings (over 56 px) and centered walls of text.
- Low-contrast gray text under 4.5:1. Check it.
- Color as the only signal for state or hierarchy.
- Cards inside cards inside cards. A grid of identical rounded cards for content that is not a set of equal things.
- Numbered markers (01, 02, 03) on anything that is not a real sequence.
- One word in a headline picked out in a different color or italic.
- The same fade-up entrance on every section. One deliberate moment, or none.
- Emoji in UI copy. Sparkle icons on anything AI-related.
- Filler words in UI copy: seamless, powerful, effortless, unlock, supercharge.
- New components when one exists.
- Changing the design system to make a screen easier.

## Files

- `Homeroom/src/styles/tokens.css` is the source of truth for tokens.
- Screens go in `Homeroom/src/automatic/`. Shared UI in `Homeroom/src/components/hr/`. Do not put styles in page files.
- Read `Homeroom/src/components/hr/README.md` before adding a component.
- Keep `Homeroom.exe --self-test` passing. Never commit `meeting-links.local.json`.

## Definition of done

- Uses only tokens, and components from `components/`.
- Passes the Avoid list.
- Fits the 1240 × 940 window; `--verify-desktop` passes.
- All states present.
- Reviewed against this file, the most important problems fixed.
