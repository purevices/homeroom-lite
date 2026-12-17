import { Play, Settings, Video } from "lucide-react";
import { sendDesktopRequest, type DesktopState } from "../components/classbell/desktop";
import { Button } from "../components/hr/Button";
import { Switch } from "../components/hr/Switch";
import { uiSound } from "./audio/sounds";
import { Equalizer } from "./Equalizer";
import { Logo } from "./Logo";
import { fromNow, type Slot } from "./schedule";
import { CLASSES, dayLabel, plan, type Page } from "./status";
import styles from "./SidePanel.module.css";

type Props = {
  id: string;
  now: Date;
  live: Slot | null;
  next: Slot;
  desktop: DesktopState | null;
  joining: string | null;
  onJoin: (name: string) => void;
  onNavigate: (page: Page) => void;
};

/** Who you are, whether auto-join is on, and the class that matters right now. */
export function SidePanel({ id, now, live, next, desktop, joining, onJoin, onNavigate }: Props) {
  const featured = live ?? next;
  const hasLink = desktop?.linkedSubjects.includes(featured.item.name) ?? false;
  const autoJoin = desktop?.autoJoin ?? false;
  const progress = live
    ? (now.getTime() - live.start.getTime()) / (live.end.getTime() - live.start.getTime())
    : 0;

  return (
    <aside id={id} className={styles.panel} aria-label="Status">
      <div className={styles.profile}>
        <span className={styles.avatar}>
          <Logo />
          <span className={styles.dot} data-on={autoJoin || undefined} aria-hidden />
        </span>
        <h2 className={styles.name}>Grade 9 Orosa</h2>
        <span className={styles.pill}>{desktop ? "Joins only" : "Connecting…"}</span>
      </div>

      <div className={styles.box}>
        <Switch
          label="Auto-join"
          helper={autoJoin ? "Opens each class on time" : "Paused. Nothing opens by itself."}
          isChecked={autoJoin}
          isDisabled={!desktop?.settingsAvailable}
          onChange={(enabled) => {
            uiSound(enabled ? "on" : "off");
            sendDesktopRequest({ action: "setAutoJoin", enabled });
          }}
        />
      </div>

      <span className={styles.rule} aria-hidden />

      <nav className={styles.links} aria-label="Shortcuts">
        <button type="button" className={styles.link} onClick={() => onNavigate("teams")}>
          <Video aria-hidden />
          <span>Teams links</span>
          <span className={styles.linkMeta}>
            {desktop ? `${desktop.linkedSubjects.length} of ${CLASSES.length}` : "…"}
          </span>
        </button>
        <button type="button" className={styles.link} onClick={() => onNavigate("settings")}>
          <Settings aria-hidden />
          <span>Settings</span>
        </button>
      </nav>

      <section
        className={styles.now}
        data-live={!!live || undefined}
        aria-label={live ? "Live now" : "Up next"}
      >
        <p className={styles.eyebrow}>
          {live && <Equalizer />}
          {live ? "Live now" : `Up next, ${dayLabel(now, next.day)}`}
        </p>
        <p className={styles.nowName}>{featured.item.name}</p>
        <p className={styles.nowTime}>
          {featured.item.start}–{featured.item.end} ·{" "}
          {live
            ? `ends ${fromNow(live.end.getTime() - now.getTime())}`
            : `starts ${fromNow(next.start.getTime() - now.getTime())}`}
        </p>
        {live && (
          <span
            className={styles.progress}
            role="progressbar"
            aria-label="Class progress"
            aria-valuemin={0}
            aria-valuemax={100}
            aria-valuenow={Math.round(progress * 100)}
          >
            <span
              className={styles.fill}
              style={{ transform: `scaleX(${Math.min(1, Math.max(0, progress))})` }}
            />
          </span>
        )}
        <p className={styles.plan} role="status">
          {plan(desktop, next, now)}
        </p>
        <Button
          variant="primary"
          icon={<Play fill="currentColor" aria-hidden />}
          isLoading={joining === featured.item.name}
          isDisabled={!desktop || !hasLink}
          title={hasLink ? undefined : "No Teams link saved for this class"}
          onClick={() => onJoin(featured.item.name)}
          className={styles.join}
        >
          {hasLink ? `Join ${featured.item.name}` : "No link yet"}
        </Button>
      </section>
    </aside>
  );
}
