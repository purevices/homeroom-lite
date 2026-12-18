import type { PowerKind } from "../scenes/powers";
import { Bank, type Take } from "./bank";
import type { Clip } from "./clips";
import { compose, matter, type Cue, type Layer } from "./recipes";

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

export type Voice = {
  /** Every recording in this sound that has not finished yet. */
  sources: Set<AudioBufferSourceNode>;
  gain: GainNode;
  pan: StereoPannerNode;
  channel: Channel;
  cue: Cue;
  held: boolean;
  /** Named loops inside the sound whose level is turned separately (a roar under the crackle). */
  layers?: Map<string, GainNode>;
};

/** One looping recording inside a continuous sound. */
export type Bed = {
  clip: Clip;
  gain: number;
  name?: string;
  rate?: number;
  pan?: number;
  /** Speed it slides to while it plays, for a pass that drops in pitch. */
  glide?: number;
};

/** A held sound has two beds and its crackles: plenty, but never an unbounded pile. */
const MOST = 36;

function output(ctx: AudioContext) {
  const limiter = ctx.createDynamicsCompressor();
  // Only there for the rare pile-up. Any lower and it would blunt every snap.
  limiter.threshold.value = -3;
  limiter.knee.value = 0;
  limiter.ratio.value = 20;
  limiter.attack.value = 0.001;
  limiter.release.value = 0.08;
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
  readonly bank = new Bank();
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
      void this.bank.load();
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
  play(channel: Channel, cue: Cue, volume: number, rate = 1, pan = 0): Voice | undefined {
    if (!this.active || !this.device || !this.levels[channel] || document.hidden) return;
    const { ctx } = this.device;
    // When waking our own idle device, queue directly on the audio thread. Painting
    // a heavy scene can delay the resume promise well past the tap that woke it.
    if (ctx.state !== "running" && !(this.resting && this.starting)) {
      if (this.starting) {
        const at = performance.now();
        void this.starting.then(() => {
          if (ctx.state === "running" && performance.now() - at < 150)
            this.play(channel, cue, volume, rate, pan);
        });
      }
      return;
    }
    const voice = this.voice(channel, cue, volume, pan, false);
    if (voice) this.add(voice, compose(cue), rate);
    return voice;
  }

  /** Starts silent: the caller turns it up and adds crackle while the button stays down. */
  hold(power: PowerKind, pan: number): Voice | undefined {
    if (!this.active || !this.levels.powers || document.hidden) return;
    if (this.device?.ctx.state !== "running") return;
    const voice = this.voice("powers", power, 0, pan, true);
    if (!voice) return;
    const { bed, bedGain } = matter[power];
    // The same bed twice, from different places: wide, and the loop never lines up.
    for (const side of [-0.6, 0.6]) {
      const take = this.bank.draw(bed);
      if (take) this.start(voice, take, 0, bedGain * 0.7, side < 0 ? 0.97 : 1.04, side, true);
    }
    // Fire has a low roar under its crackle that only comes up as the hold charges.
    if (power === "fire") this.layer(voice, { clip: "fire-roar", gain: 0, name: "roar" });
    return voice;
  }

  /** A continuous sound made only of loops, each turned up and down by name. */
  loop(channel: Channel, cue: Cue, beds: Bed[], pan: number): Voice | undefined {
    if (!this.active || !this.levels[channel] || document.hidden) return;
    if (this.device?.ctx.state !== "running") return;
    const voice = this.voice(channel, cue, 1, pan, true);
    if (!voice) return;
    for (const bed of beds) this.layer(voice, bed);
    return voice;
  }

  private layer(voice: Voice, bed: Bed) {
    const take = this.bank.draw(bed.clip);
    if (!take) return;
    const { gain, source } = this.start(
      voice,
      take,
      0,
      bed.gain,
      bed.rate ?? 1,
      bed.pan ?? 0,
      true,
    );
    (voice.layers ??= new Map()).set(bed.name ?? bed.clip, gain);
    if (bed.glide) source.playbackRate.setTargetAtTime(bed.glide, gain.context.currentTime, 0.35);
  }

  /** Turns one named loop of a sound up or down, smoothly. */
  level(voice: Voice, name: string, gain: number, tau = 0.08) {
    const node = voice.layers?.get(name);
    node?.gain.setTargetAtTime(gain, node.context.currentTime, tau);
  }

  /** Adds recordings to a sound that is already playing. */
  add(voice: Voice, layers: Layer[], rate = 1) {
    for (const layer of layers) {
      if (voice.sources.size >= MOST) return;
      const take = this.bank.draw(layer.clip);
      if (take) this.start(voice, take, layer.at, layer.gain, layer.rate * rate, layer.pan);
    }
  }

  private voice(channel: Channel, cue: Cue, volume: number, pan: number, held: boolean) {
    if (!this.device || !this.bank.ready) return;
    if (this.voices.size >= 10) {
      const oldest = [...this.voices].find((v) => !v.held);
      if (oldest) this.fade(oldest);
    }
    const { ctx } = this.device;
    const gain = ctx.createGain();
    const position = ctx.createStereoPanner();
    gain.gain.value = volume;
    position.pan.value = pan;
    gain.connect(position).connect(this.device[channel]);
    const voice: Voice = {
      ...{ channel, cue, gain, pan: position },
      sources: new Set(),
      held,
    };
    this.voices.add(voice);
    clearTimeout(this.idle);
    return voice;
  }

  private start(
    voice: Voice,
    take: Take,
    at: number,
    level: number,
    rate: number,
    side: number,
    loop = false,
  ) {
    const ctx = voice.gain.context;
    const source = ctx.createBufferSource();
    const gain = ctx.createGain();
    const position = ctx.createStereoPanner();
    source.buffer = take.buffer;
    source.playbackRate.value = rate;
    gain.gain.value = level;
    position.pan.value = side;
    source.connect(gain).connect(position).connect(voice.gain);
    source.onended = () => {
      source.disconnect();
      gain.disconnect();
      position.disconnect();
      voice.sources.delete(source);
      if (voice.sources.size) return;
      voice.gain.disconnect();
      voice.pan.disconnect();
      this.voices.delete(voice);
      this.rest();
    };
    voice.sources.add(source);
    if (loop) {
      source.loop = true;
      source.loopStart = take.start;
      source.loopEnd = take.start + take.length;
      source.start(0, take.start + Math.random() * take.length);
    } else source.start(ctx.currentTime + at, take.start, take.length);
    return { gain, source };
  }

  fade(voice: Voice, tau?: number) {
    if (!this.voices.delete(voice)) return;
    const now = voice.gain.context.currentTime;
    // Let go of a hold and it dies down; a cut-off one-shot just gets out of the way.
    const slow = tau ?? (voice.held ? 0.05 : 0.012);
    voice.gain.gain.setTargetAtTime(0, now, slow);
    for (const source of voice.sources) source.stop(now + slow * 7);
  }

  stop(channel: Channel, ending = "") {
    for (const v of this.voices) {
      if (v.channel === channel && v.cue.endsWith(ending)) this.fade(v);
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
  }
}
