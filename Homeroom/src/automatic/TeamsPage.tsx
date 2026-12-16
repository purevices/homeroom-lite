import { useEffect, useRef, useState } from "react";
import { AnimatePresence, motion, useReducedMotion } from "motion/react";
import { CircleCheck, Clock, MicOff, RotateCw, Link2 } from "lucide-react";
import { errorFor, sendDesktopRequest, type DesktopState } from "../components/classbell/desktop";
import { Button } from "../components/hr/Button";
import { Card } from "../components/hr/Card";
import { EmptyState } from "../components/hr/EmptyState";
import { Input } from "../components/hr/Input";
import { isMeetingLink } from "./links";
import { CLASSES as classes } from "./status";
import styles from "./Pages.module.css";

type Props = {
  desktop: DesktopState | null;
  joining: string | null;
  onJoin: (name: string) => void;
};

export function TeamsPage({ desktop, joining, onJoin }: Props) {
  const [editing, setEditing] = useState<string | null>(null);
  const [savingId, setSavingId] = useState<string | null>(null);
  const [saveFailed, setSaveFailed] = useState(false);
  const saves = useRef(0);
  const [draft, setDraft] = useState("");
  const [touched, setTouched] = useState(false);
  const [practice, setPractice] = useState("");
  const [practiceSent, setPracticeSent] = useState(false);
  const reduceMotion = useReducedMotion();
  const linked = desktop?.linkedSubjects ?? [];
  const draftValid = isMeetingLink(draft);
  const catchUp = desktop?.catchUpMinutes ?? 15;
  const error = errorFor(desktop, "links");

  // Close the form only once the host says the link was stored; on failure keep what was pasted.
  const result = desktop?.linkResult;
  useEffect(() => {
    if (!savingId || result?.id !== savingId) return;
    setSavingId(null);
    if (result.ok) setEditing(null);
    else setSaveFailed(true);
  }, [result, savingId]);

  const startEdit = (name: string) => {
    setEditing(name);
    setDraft("");
    setTouched(false);
    setSaveFailed(false);
  };
  const save = (name: string) => {
    setTouched(true);
    if (!draftValid) return;
    const id = `link-${Date.now()}-${++saves.current}`;
    // Hosts that never report linkResult (the macOS app) get the old close-right-away behavior.
    if (desktop?.linkResult === undefined) {
      sendDesktopRequest({ action: "saveLink", subject: name, value: draft.trim(), id });
      setEditing(null);
      return;
    }
    setSavingId(id);
    setSaveFailed(false);
    sendDesktopRequest({ action: "saveLink", subject: name, value: draft.trim(), id });
  };

  return (
    <div className={styles.page}>
      <div className={styles.pageHead}>
        <p className={styles.pageLine}>
          {desktop
            ? `${linked.length} of ${classes.length} classes have a meeting link.`
            : "Connecting to Homeroom…"}
        </p>
      </div>

      <div className={styles.columns}>
        <Card
          title="Class links"
          helper="Homeroom opens these at class time. Paste the link from the class's Teams meeting invite."
        >
          {desktop && linked.length === 0 && (
            <EmptyState
              icon={<Link2 />}
              heading="No class links yet"
              line="Add the Teams link for each class and Homeroom will join for you."
            />
          )}
          <ul className={styles.links}>
            {classes.map((item) => {
              const Icon = item.icon;
              const hint = desktop?.linkHints?.[item.name];
              const isLinked = linked.includes(item.name);
              const isEditing = editing === item.name;
              return (
                <li key={item.name} className={styles.link} data-editing={isEditing || undefined}>
                  <span className={styles.linkIcon}>
                    <Icon aria-hidden />
                  </span>
                  <span className={styles.linkText}>
                    <span className={styles.linkName}>{item.name}</span>
                    <span className={styles.linkHint} data-missing={!isLinked || undefined}>
                      {isLinked ? (hint ?? "Link saved") : "No link yet"}
                    </span>
                  </span>
                  <span className={styles.linkActions}>
                    {!isEditing && (
                      <Button
                        size="sm"
                        variant="ghost"
                        isDisabled={!desktop?.settingsAvailable}
                        onClick={() => startEdit(item.name)}
                      >
                        {isLinked ? "Change" : "Add link"}
                      </Button>
                    )}
                    <Button
                      size="sm"
                      variant={isLinked ? "secondary" : "ghost"}
                      isDisabled={!desktop || !isLinked}
                      isLoading={joining === item.name}
                      onClick={() => onJoin(item.name)}
                    >
                      Join
                    </Button>
                  </span>
                  <AnimatePresence initial={false}>
                    {isEditing && (
                      <motion.form
                        className={styles.linkEdit}
                        initial={reduceMotion ? false : { opacity: 0, height: 0 }}
                        animate={{ opacity: 1, height: "auto" }}
                        exit={reduceMotion ? {} : { opacity: 0, height: 0 }}
                        transition={{ duration: 0.2 }}
                        onSubmit={(e) => {
                          e.preventDefault();
                          save(item.name);
                        }}
                      >
                        <Input
                          autoFocus
                          label={`${item.name} Teams link`}
                          isLabelHidden
                          placeholder="https://teams.microsoft.com/l/meetup-join/…"
                          value={draft}
                          onChange={(e) => {
                            setDraft(e.target.value);
                            setSaveFailed(false);
                          }}
                          onBlur={() => draft && setTouched(true)}
                          error={
                            touched && !draftValid
                              ? "That isn't a Teams meeting link. Copy the Join link from the class's Teams invite."
                              : saveFailed
                                ? (error ?? "Couldn't save this link. Try again.")
                                : undefined
                          }
                        />
                        <Button
                          type="submit"
                          size="md"
                          variant="primary"
                          isDisabled={!draft}
                          isLoading={!!savingId}
                        >
                          Save
                        </Button>
                        <Button
                          size="md"
                          variant="ghost"
                          isDisabled={!!savingId}
                          onClick={() => setEditing(null)}
                        >
                          Cancel
                        </Button>
                      </motion.form>
                    )}
                  </AnimatePresence>
                </li>
              );
            })}
          </ul>
          {error && !saveFailed && (
            <p role="alert" className={styles.error}>
              {error}
            </p>
          )}
        </Card>

        <div className={styles.stack}>
          <Card title="How joining works">
            <ul className={styles.facts}>
              <li className={styles.fact}>
                <Clock aria-hidden />
                <span>
                  <strong>At class time</strong>, or up to {catchUp} minutes late if your PC was
                  asleep.
                </span>
              </li>
              <li className={styles.fact}>
                <MicOff aria-hidden />
                <span>
                  <strong>Mic and camera off</strong> before it asks to join.
                </span>
              </li>
              <li className={styles.fact}>
                <RotateCw aria-hidden />
                <span>
                  <strong>Tries again</strong> up to 4 times, 30 seconds apart, if Teams doesn't
                  answer.
                </span>
              </li>
              <li className={styles.fact}>
                <CircleCheck aria-hidden />
                <span>
                  <strong>Keep Windows unlocked</strong> so it can press Join in Teams.
                </span>
              </li>
            </ul>
          </Card>

          <Card title="Practice run" helper="Opens a meeting without touching your timetable.">
            <form
              className={styles.row}
              onSubmit={(e) => {
                e.preventDefault();
                if (!isMeetingLink(practice)) return;
                sendDesktopRequest({ action: "practice", value: practice.trim() });
                setPracticeSent(true);
              }}
            >
              <Input
                label="Practice Teams link"
                isLabelHidden
                placeholder="Paste any Teams meeting link"
                value={practice}
                onChange={(e) => {
                  setPractice(e.target.value);
                  setPracticeSent(false);
                }}
                error={
                  practice && !isMeetingLink(practice) ? "Not a Teams meeting link" : undefined
                }
                helper={practiceSent ? "Opening Teams…" : undefined}
              />
              <Button
                type="submit"
                variant="secondary"
                isDisabled={!desktop || !isMeetingLink(practice)}
              >
                Test
              </Button>
            </form>
          </Card>
        </div>
      </div>
    </div>
  );
}
