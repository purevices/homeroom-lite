import { ArrowDownToLine, Loader2, Minus, Video, Volume2, VolumeX, X } from "lucide-react";
import { muteSounds, useSoundLevels } from "./audio/sounds";
import { sendDesktopRequest, type DesktopState } from "../components/classbell/desktop";
import { Badge } from "../components/hr/Badge";
import { Logo } from "./Logo";
import { CLASSES, type Page } from "./status";
import { installUpdate, useUpdate, useUpdateChecks } from "./update";
import styles from "./TopBar.module.css";

type Props = {
  desktop: DesktopState | null;
  page: Page;
  onNavigate: (page: Page) => void;
  isSideOpen: boolean;
  onToggleSide: () => void;
};

/** The window's top strip. Empty space drags the window (see desktop.html). */
export function TopBar({ desktop, page, onNavigate, isSideOpen, onToggleSide }: Props) {
  const linked = desktop?.linkedSubjects.length ?? 0;
  const missing = desktop
    ? CLASSES.filter((c) => !desktop.linkedSubjects.includes(c.name)).length
    : 0;
  const autoJoin = desktop?.autoJoin ?? false;
  useUpdateChecks();
  const update = useUpdate();
  const updating = desktop?.updating ?? false;
  const { enabled } = useSoundLevels();
  const soundLabel = enabled ? "Mute sound effects" : "Unmute sound effects";

  return (
    <header className={styles.bar}>
      <button
        type="button"
        className={styles.tab}
        onClick={() => onNavigate("home")}
        aria-current={page === "home" ? "page" : undefined}
        title="Today"
      >
        <Logo className={styles.tabLogo} />
        <span className={styles.tabText}>
          <span className={styles.tabTitle}>Grade 9 Orosa</span>
          <span className={styles.tabMeta}>
            <span className={styles.dot} data-on={autoJoin || undefined} aria-hidden />
            {!desktop ? "Connecting…" : autoJoin ? "Auto-join on" : "Auto-join paused"}
            {desktop && (
              <span className={styles.sep}>
                {linked} of {CLASSES.length} links
              </span>
            )}
          </span>
        </span>
      </button>

      <span className={styles.drag} aria-hidden />

      <div className={styles.group} role="group" aria-label="Shortcuts">
        {update.state === "available" && (
          <button
            type="button"
            className={styles.update}
            title={`Homeroom ${update.version} is out. Update closes Homeroom for a moment and opens it again.`}
            aria-label={updating ? `Updating to ${update.version}` : `Update to ${update.version}`}
            aria-busy={updating || undefined}
            disabled={updating || !desktop}
            onClick={installUpdate}
          >
            {updating ? (
              <Loader2 className={styles.spin} aria-hidden />
            ) : (
              <ArrowDownToLine aria-hidden />
            )}
            <span>{updating ? "Updating…" : "Update"}</span>
          </button>
        )}
        <button
          type="button"
          className={styles.icon}
          aria-label={missing ? `Teams links, ${missing} missing` : "Teams links"}
          title="Teams links"
          aria-current={page === "teams" ? "page" : undefined}
          onClick={() => onNavigate("teams")}
        >
          <Video aria-hidden />
          {missing > 0 && (
            <Badge variant="count" className={styles.count}>
              {missing}
            </Badge>
          )}
        </button>
        <button
          type="button"
          className={styles.icon}
          aria-label={soundLabel}
          title={soundLabel}
          data-own-sound=""
          onClick={() => muteSounds(enabled)}
        >
          {enabled ? <Volume2 aria-hidden /> : <VolumeX aria-hidden />}
        </button>
        <button
          type="button"
          className={styles.avatar}
          aria-label={isSideOpen ? "Hide status panel" : "Show status panel"}
          aria-expanded={isSideOpen}
          aria-controls="status-panel"
          title="Status"
          onClick={onToggleSide}
        >
          <Logo />
          <span className={styles.avatarDot} data-on={autoJoin || undefined} aria-hidden />
        </button>
      </div>

      {desktop && !desktop.nativeFrame && (
        <div className={styles.window} role="group" aria-label="Window controls">
          <button
            type="button"
            aria-label="Minimize"
            title="Minimize"
            onClick={() => sendDesktopRequest({ action: "minimizeWindow" })}
          >
            <Minus aria-hidden />
          </button>
          <button
            type="button"
            aria-label={desktop.platform === "macos" ? "Close to menu bar" : "Close to tray"}
            title="Close to tray"
            onClick={() => sendDesktopRequest({ action: "closeWindow" })}
          >
            <X aria-hidden />
          </button>
        </div>
      )}
    </header>
  );
}
