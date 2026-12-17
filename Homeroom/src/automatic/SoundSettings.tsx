import { useRef } from "react";
import { Volume2 } from "lucide-react";
import { Button } from "../components/hr/Button";
import { Card } from "../components/hr/Card";
import { Slider } from "../components/hr/Slider";
import { Switch } from "../components/hr/Switch";
import { muteSounds, previewPower, setSoundLevels, uiSound, useSoundLevels } from "./audio/sounds";
import type { Channel } from "./audio/player";
import styles from "./Pages.module.css";

const samples = ["water", "fire", "ice", "wind", "lightning", "void", "rewind"] as const;

export function SoundSettings() {
  const levels = useSoundLevels();
  const next = useRef(0);
  const last = useRef(-Infinity);
  const adjust = (channel: Channel, level: number) => {
    setSoundLevels({ [channel]: level });
    const now = performance.now();
    if (!level || now - last.current < 160) return;
    last.current = now;
    if (channel === "ui") uiSound("tap");
    else previewPower("water");
  };
  const preview = () => {
    uiSound("tap");
    previewPower(samples[next.current]!);
    next.current = (next.current + 1) % samples.length;
  };
  return (
    <Card
      title="Sound"
      actions={<Switch label="Mute" isCompact isChecked={!levels.enabled} onChange={muteSounds} />}
    >
      <div className={styles.switches}>
        <Slider label="Interface (%)" value={levels.ui} onChange={(v) => adjust("ui", v)} />
        <Slider label="Powers (%)" value={levels.powers} onChange={(v) => adjust("powers", v)} />
        <Button
          data-own-sound=""
          size="sm"
          icon={<Volume2 aria-hidden />}
          isDisabled={!levels.enabled || !(levels.ui || levels.powers)}
          onClick={preview}
        >
          Preview sounds
        </Button>
      </div>
    </Card>
  );
}
