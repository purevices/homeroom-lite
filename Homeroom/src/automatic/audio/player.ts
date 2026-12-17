import { RATE, renderCue, type Cue } from "./foley";

export type Channel = "ui" | "powers";
export type Levels = Record<Channel, number> & { enabled: boolean };
const KEY = "homeroom.automatic.sound.v1";
const defaults: Levels = { enabled: true, ui: 40, powers: 45 };

function readLevels(): Levels {
  try {
    const saved = JSON.parse(localStorage.getItem(KEY) ?? "null");
    const percent = (v: number, fallback: number) =>
      Number.isFinite(v) ? Math.max(0, Math.min(100, Math.round(v))) : fallback;
    return {
      enabled: saved?.enabled !== false,
      ui: percent(saved?.ui, defaults.ui),
      powers: percent(saved?.powers, defaults.powers),
    };
  } catch {
    return defaults;
  }
}

type Voice = {
  source: AudioBufferSourceNode;
  gain: GainNode;
  pan: StereoPannerNode;
  channel: Channel;
  cue: Cue;
};

function output(ctx: AudioContext) {
  const limiter = ctx.createDynamicsCompressor();
  limiter.threshold.value = -10;
  limiter.knee.value = 5;
  limiter.ratio.value = 10;
  limiter.attack.value = 0.003;
  limiter.release.value = 0.14;
  limiter.connect(ctx.destination);
  const ui = ctx.createGain();
  const powers = ctx.createGain();
  ui.connect(limiter);
  powers.connect(limiter);
  return { ctx, ui, powers };
}

/** One audio device per dashboard, opened on a real gesture and put to sleep when idle. */
export class Player {
  levels = readLevels();
  private device?: ReturnType<typeof output>;
  private buffers = new Map<string, AudioBuffer>();
  private voices = new Set<Voice>();
  private idle = 0;
  private active = false;
  private starting: Promise<void> | null = null;
  private resting = false;

  configure(next: Levels) {
    this.levels = next;
    try {
      localStorage.setItem(KEY, JSON.stringify(next));
    } catch {
      // Private storage still allows changing the mix for this session.
    }
    if (!next.enabled || (!next.ui && !next.powers)) this.quiet();
    else this.unlock();
    this.mix();
  }

  private mix() {
    if (!this.device) return;
    const { ctx, ui, powers } = this.device;
    const { enabled } = this.levels;
    ui.gain.setTargetAtTime(enabled ? this.levels.ui / 100 : 0, ctx.currentTime, 0.008);
    powers.gain.setTargetAtTime(enabled ? this.levels.powers / 100 : 0, ctx.currentTime, 0.008);
    if (!this.levels.ui) this.stop("ui");
    if (!this.levels.powers) this.stop("powers");
  }

  unlock() {
    const { enabled, ui, powers } = this.levels;
    if (!enabled || (!ui && !powers) || document.hidden || !window.AudioContext) return;
    try {
      if (!this.device) {
        this.device = output(new AudioContext({ latencyHint: "interactive" }));
        // The very first tap should start at the saved level, even at 1%.
        this.device.ui.gain.value = ui / 100;
        this.device.powers.gain.value = powers / 100;
      }
      this.active = true;
      const { ctx } = this.device;
      if (ctx.state !== "running" && !this.starting) {
        this.starting = ctx
          .resume()
          .catch(() => {})
          .finally(() => {
            this.resting = false;
            this.starting = null;
          });
      }
      this.rest();
    } catch {
      // Audio may be unavailable or disabled by the webview. Controls still work.
      this.active = false;
    }
  }

  private rest() {
    clearTimeout(this.idle);
    if (this.voices.size || !this.device) return;
    this.idle = window.setTimeout(() => {
      this.resting = this.device?.ctx.state === "running";
      void this.device?.ctx.suspend().catch(() => {});
    }, 5000);
  }

  /** Keep the first tap when the device needs a moment to wake, never replay stale input. */
  play(
    channel: Channel,
    cue: Cue,
    volume: number,
    rate = 1,
    pan = 0,
    loop = false,
  ): Voice | undefined {
    if (!this.active || !this.device || !this.levels[channel] || document.hidden) return;
    const { ctx } = this.device;
    // When waking our own idle device, queue directly on the audio thread. Painting
    // a heavy scene can delay the resume promise well past the tap that woke it.
    if (ctx.state !== "running" && !(this.resting && this.starting)) {
      if (this.starting && !loop) {
        const at = performance.now();
        void this.starting.then(() => {
          if (ctx.state === "running" && performance.now() - at < 150)
            this.play(channel, cue, volume, rate, pan);
        });
      }
      return;
    }
    try {
      const key = loop ? cue + "-loop" : cue;
      let buffer = this.buffers.get(key);
      if (!buffer) {
        const samples = renderCue(cue, loop);
        buffer = ctx.createBuffer(1, samples.length, RATE);
        buffer.copyToChannel(samples, 0);
        this.buffers.set(key, buffer);
      }
      if (this.voices.size >= 10) {
        const oldest = [...this.voices].find((v) => !v.source.loop);
        if (oldest) this.fade(oldest);
      }
      const source = ctx.createBufferSource();
      const gain = ctx.createGain();
      const position = ctx.createStereoPanner();
      source.buffer = buffer;
      source.loop = loop;
      source.playbackRate.value =
        rate * (loop || cue === "rise" ? 1 : 0.969 + 0.062 * Math.random());
      position.pan.value = pan;
      gain.gain.value = loop ? 0 : volume;
      source.connect(gain).connect(position).connect(this.device[channel]);
      const voice = { channel, cue, source, gain, pan: position };
      source.onended = () => {
        source.disconnect();
        gain.disconnect();
        position.disconnect();
        this.voices.delete(voice);
        this.rest();
      };
      clearTimeout(this.idle);
      source.start(0, loop ? Math.random() * buffer.duration : 0);
      this.voices.add(voice);
      return voice;
    } catch {
      this.rest();
      return;
    }
  }

  fade(voice: Voice) {
    if (!this.voices.delete(voice)) return;
    const now = voice.source.context.currentTime;
    voice.gain.gain.setTargetAtTime(0, now, 0.012);
    voice.source.stop(now + 0.08);
  }

  stop(channel: Channel, cue?: Cue) {
    for (const v of this.voices) {
      if (v.channel === channel && (!cue || v.cue === cue)) this.fade(v);
    }
  }

  quiet() {
    this.active = false;
    for (const v of this.voices) this.fade(v);
    this.rest();
  }

  close() {
    this.quiet();
    clearTimeout(this.idle);
    void this.device?.ctx.close().catch(() => {});
    delete this.device;
    this.resting = false;
    this.starting = null;
    this.buffers.clear();
  }
}
