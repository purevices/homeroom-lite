import { useEffect, useState } from "react";

export type DesktopState = {
  joining?: boolean;
  platform?: "windows" | "macos";
  /** The host draws a normal Windows title bar, so the page hides its own window buttons. */
  nativeFrame?: boolean;
  startup: boolean;
  subjects?: string[];
  linkHints?: Record<string, string>;
  settingsError: string | null;
  /** Which page the error belongs to. Hosts that leave it out show it everywhere. */
  settingsErrorScope?: "general" | "links" | null;
  /** The outcome of the latest saveLink that carried an id. */
  linkResult?: { id: string; ok: boolean } | null;
  catchUpMinutes?: number;
  autoJoin: boolean;
  settingsAvailable: boolean;
  status: string | null;
  linkedSubjects: string[];
  /** An update is downloading, or its installer is starting (Windows host). */
  updating?: boolean;
};

type Request =
  | {
      action: "state" | "ready" | "minimizeWindow" | "closeWindow" | "clearError";
    }
  | { action: "saveLink"; subject: string; value: string; id?: string }
  | { action: "setAutoJoin" | "setStartup"; enabled: boolean }
  | { action: "joinClass"; value: string; micOn: boolean; cameraOn: boolean }
  | { action: "practice"; value: string }
  | { action: "installUpdate"; value: string };

type WebView = {
  postMessage(request: Request): void;
  addEventListener(type: "message", handler: (event: MessageEvent<DesktopState>) => void): void;
  removeEventListener(type: "message", handler: (event: MessageEvent<DesktopState>) => void): void;
};

function webView() {
  return (window as Window & { chrome?: { webview?: WebView } }).chrome?.webview;
}

export function sendDesktopRequest(request: Request) {
  webView()?.postMessage(request);
}

/** The settings error, if it belongs on this page. */
export function errorFor(
  desktop: DesktopState | null,
  scope: NonNullable<DesktopState["settingsErrorScope"]>,
) {
  if (!desktop?.settingsError) return null;
  const owner = desktop.settingsErrorScope;
  return !owner || owner === scope ? desktop.settingsError : null;
}

export function useDesktopState() {
  const [state, setState] = useState<DesktopState | null>(null);
  useEffect(() => {
    const view = webView();
    if (!view) return;

    const update = (event: MessageEvent<DesktopState>) => setState(event.data);
    view.addEventListener("message", update);
    const refresh = () => view.postMessage({ action: "state" });
    refresh();
    const interval = window.setInterval(refresh, 1000);
    return () => {
      window.clearInterval(interval);
      view.removeEventListener("message", update);
    };
  }, []);
  return state;
}
