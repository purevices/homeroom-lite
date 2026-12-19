import { useEffect, useSyncExternalStore } from "react";
import { sendDesktopRequest } from "../components/classbell/desktop";

// Updates: Homeroom asks GitHub for the latest release now and then. When it is newer than this copy
// and has an installer, the top bar shows a green Update button; clicking it has the host download
// the MSI, run it and reopen Homeroom (host/src/update.rs).

export const VERSION = "1.4.1";

const LATEST = "https://api.github.com/repos/purevices/homeroom-lite/releases/latest";
/** Looked again this often while Homeroom runs, and when the window comes back after this long. */
const EVERY_MS = 6 * 60 * 60_000;
const STALE_MS = 60 * 60_000;

export type Update =
  | { state: "idle" | "checking" | "current" | "error" }
  | { state: "available"; version: string; url: string; notes: string };

let update: Update = { state: "idle" };
let checkedAt = 0;
const listeners = new Set<() => void>();

function set(next: Update) {
  update = next;
  for (const f of listeners) f();
}

/** a > b, for versions like 2.10.1 (a leading v is ignored). */
export function newer(a: string, b: string) {
  const parts = (v: string) =>
    v
      .replace(/^v/i, "")
      .split(".")
      .map((n) => parseInt(n, 10) || 0);
  const x = parts(a);
  const y = parts(b);
  for (let i = 0; i < Math.max(x.length, y.length); i++) {
    const d = (x[i] ?? 0) - (y[i] ?? 0);
    if (d) return d > 0;
  }
  return false;
}

type Release = {
  tag_name?: string;
  body?: string;
  assets?: { name?: string; browser_download_url?: string }[];
};

/** Asks GitHub whether there is a newer Homeroom. Quietly: a failed check only shows in Settings. */
export async function checkForUpdate() {
  if (update.state === "checking") return;
  const before = update;
  set({ state: "checking" });
  checkedAt = Date.now();
  try {
    const response = await fetch(LATEST, { headers: { Accept: "application/vnd.github+json" } });
    if (!response.ok) throw new Error(`GitHub answered ${response.status}`);
    const release = (await response.json()) as Release;
    const version = (release.tag_name ?? "").replace(/^v/i, "");
    const msi = release.assets?.find((a) => a.name?.toLowerCase().endsWith(".msi"));
    if (version && msi?.browser_download_url && newer(version, VERSION))
      set({
        state: "available",
        version,
        url: msi.browser_download_url,
        notes: release.body ?? "",
      });
    else set({ state: "current" });
  } catch {
    // Offline: keep showing an update already found.
    set(before.state === "available" ? before : { state: "error" });
  }
}

/** Downloads and runs the installer; Homeroom closes and reopens updated. */
export function installUpdate() {
  if (update.state === "available")
    sendDesktopRequest({ action: "installUpdate", value: update.url });
}

function subscribe(f: () => void) {
  listeners.add(f);
  return () => {
    listeners.delete(f);
  };
}

const get = () => update;

/** Checks for updates while mounted (inside the app only). Mounted once, by the top bar. */
export function useUpdateChecks() {
  useEffect(() => {
    const inApp = !!(window as Window & { chrome?: { webview?: unknown } }).chrome?.webview;
    // Dev previews: #update=2.9.0 shows that version as available.
    const fake = new URLSearchParams(location.hash.slice(1)).get("update");
    if (fake) {
      set({
        state: "available",
        version: fake,
        url: `https://github.com/purevices/homeroom-lite/releases/download/v${fake}/Homeroom-Lite-${fake}-windows-x64.msi`,
        notes: "",
      });
      return undefined;
    }
    if (!inApp) return undefined;
    const first = window.setTimeout(() => void checkForUpdate(), 4000);
    const every = window.setInterval(() => void checkForUpdate(), EVERY_MS);
    const onVisible = () => {
      if (document.visibilityState === "visible" && Date.now() - checkedAt > STALE_MS)
        void checkForUpdate();
    };
    document.addEventListener("visibilitychange", onVisible);
    return () => {
      window.clearTimeout(first);
      window.clearInterval(every);
      document.removeEventListener("visibilitychange", onVisible);
    };
  }, []);
}

/** The latest update check. */
export function useUpdate() {
  return useSyncExternalStore(subscribe, get, get);
}
