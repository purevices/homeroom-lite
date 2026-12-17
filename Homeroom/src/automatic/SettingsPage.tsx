import { errorFor, sendDesktopRequest, type DesktopState } from "../components/classbell/desktop";
import { Button } from "../components/hr/Button";
import { Card } from "../components/hr/Card";
import { Switch } from "../components/hr/Switch";
import type { ThemeId } from "./themes";
import { ThemePicker } from "./ThemePicker";
import { EffectsSettings } from "./EffectsSettings";
import { SoundSettings } from "./SoundSettings";
import { uiSound } from "./audio/sounds";
import { PowerKeys } from "./PowerKeys";
import { checkForUpdate, installUpdate, useUpdate, VERSION } from "./update";
import styles from "./Pages.module.css";

type Props = { desktop: DesktopState | null; theme: ThemeId; onTheme: (theme: ThemeId) => void };

export function SettingsPage({ desktop, theme, onTheme }: Props) {
  const disabled = !desktop?.settingsAvailable;
  const error = errorFor(desktop, "general");
  const update = useUpdate();
  const updating = desktop?.updating ?? false;
  return (
    <div className={styles.page}>
      <div className={styles.columns}>
        <Card
          title="Theme"
          helper="Each theme has its own scene on the Home card and a lighter layer across the whole window. Tune them below."
        >
          <ThemePicker theme={theme} onTheme={onTheme} />
          <EffectsSettings theme={theme} />
        </Card>

        <div className={styles.stack}>
          <Card title="General">
            <div className={styles.switches}>
              <Switch
                label="Auto-join classes"
                helper="Open Teams by itself at class time."
                isChecked={desktop?.autoJoin ?? false}
                isDisabled={disabled}
                onChange={(enabled) => {
                  uiSound(enabled ? "on" : "off");
                  sendDesktopRequest({ action: "setAutoJoin", enabled });
                }}
              />
              <Switch
                label={desktop?.platform === "macos" ? "Start at login" : "Start with Windows"}
                helper="Run quietly in the tray after you sign in."
                isChecked={desktop?.startup ?? false}
                isDisabled={disabled}
                onChange={(enabled) => {
                  uiSound(enabled ? "on" : "off");
                  sendDesktopRequest({ action: "setStartup", enabled });
                }}
              />
            </div>
            {error && (
              <p role="alert" className={styles.error}>
                {error}
              </p>
            )}
          </Card>
          <SoundSettings />
          <Card title="Powers" helper="Right-click anywhere for the wheel, or press 1 to 7.">
            <PowerKeys />
          </Card>
          <Card title="About">
            <div className={styles.about}>
              <span>Homeroom Lite {VERSION}</span>
              <span>Grade 9 Orosa · Qatar time (UTC+3)</span>
              <span>Closing the window keeps it running in the tray.</span>
            </div>
            <div className={styles.update}>
              <p className={styles.updateText} role="status">
                {update.state === "available"
                  ? `Homeroom ${update.version} is out. Updating closes Homeroom for a moment and opens it again.`
                  : update.state === "current"
                    ? "You have the latest version."
                    : update.state === "checking"
                      ? "Checking GitHub for a newer version…"
                      : update.state === "error"
                        ? "Couldn’t reach GitHub. Check your internet and try again."
                        : "Homeroom checks for a newer version by itself."}
              </p>
              {update.state === "available" ? (
                <Button
                  variant="primary"
                  size="sm"
                  isLoading={updating}
                  isDisabled={!desktop}
                  onClick={installUpdate}
                >
                  {updating ? "Updating…" : `Update to ${update.version}`}
                </Button>
              ) : (
                <Button
                  size="sm"
                  isLoading={update.state === "checking"}
                  onClick={() => void checkForUpdate()}
                >
                  Check for updates
                </Button>
              )}
            </div>
          </Card>
        </div>
      </div>
    </div>
  );
}
