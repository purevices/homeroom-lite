import type { PowerKind } from "../scenes/powers";

// Short, dry sounds made locally. A strike excites a few damped resonances, a brush
// filters noise through a band of frequencies. Keep the transients round, even for bolts.
export type UiCue = "tap" | "step" | "on" | "off" | "open" | "theme";
export type Cue = UiCue | PowerKind | "cast" | "ready" | "rise" | "land";
export const RATE = 32000;
const TAU = 2 * Math.PI;
const lengths: Record<Cue, number> = {
  tap: 0.14,
  step: 0.09,
  on: 0.19,
  off: 0.18,
  open: 0.26,
  theme: 0.38,
  cast: 0.29,
  ready: 0.45,
  rise: 0.92,
  land: 0.64,
  fire: 0.61,
  water: 0.52,
  ice: 0.78,
  lightning: 0.51,
  wind: 0.57,
  void: 0.78,
  rewind: 0.61,
};

/** Each clip is rendered once, then individual plays vary in pitch and position. */
export function renderCue(cue: Cue, loop = false) {
  const duration = loop ? 2.4 : lengths[cue];
  const pcm = new Float32Array(Math.round(RATE * duration));
  let seed = 7127;
  const random = () => {
    seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0;
    return seed / 4294967296;
  };

  // Seconds, Hz, relative amplitude. The pitch settles fastest at the beginning.
  function note(at: number, length: number, hz: number, volume: number, end = hz, attack = 0.003) {
    const start = Math.round(at * RATE);
    const n = Math.min(pcm.length - start, Math.round(length * RATE));
    let phase = 0;
    for (let i = 0; i < n; i++) {
      const t = i / n;
      phase += (TAU / RATE) * (end + (hz - end) * (1 - t) ** 4);
      const env = Math.min(1, i / (RATE * attack)) * (1 - t) ** 4;
      pcm[start + i]! += volume * env * Math.sin(phase);
    }
  }

  // Band-pass noise, with a smooth swell peaking at a fraction of its length.
  function brush(at: number, length: number, hz: number, volume: number, peak = 0.1, q = 0.8) {
    const start = Math.round(at * RATE);
    const n = Math.min(pcm.length - start, Math.round(length * RATE));
    const w = (TAU * hz) / RATE;
    const a = Math.sin(w) / (2 * q);
    const b = (2 * Math.cos(w)) / (1 + a);
    const c = (1 - a) / (1 + a);
    let y1 = 0,
      y2 = 0,
      x1 = 0,
      x2 = 0;
    const gain = volume * Math.sqrt(a / (1 + a));
    for (let i = 0; i < n; i++) {
      const x = random() * 2 - 1;
      const y = x - x2 + b * y1 - c * y2;
      x2 = x1;
      x1 = x;
      y2 = y1;
      y1 = y;
      const t = i / n;
      const u = t < peak ? t / peak : (1 - t) / (1 - peak);
      pcm[start + i]! += y * gain * u * u * (3 - 2 * u);
    }
  }

  function key(at: number, hz: number, level: number) {
    note(at, 0.11, hz * 1.14, level, hz, 0.0022);
    note(at, 0.053, hz * 2.56, level * 0.33, hz * 2.36, 0.0015);
    note(at + 0.005, 0.076, hz * 0.72, level * 0.38);
    brush(at, 0.028, 1040, level * 0.41);
    brush(at + 0.002, 0.023, 2330, level * 0.12);
  }

  const scatter = (count: number, grain: (at: number, value: number) => void) => {
    for (let i = 0; i < count; i++) {
      const t = random();
      grain(t * duration * (loop ? 1 : 0.72), (0.3 + random() * 0.7) * (loop ? 1 : 1 - t));
    }
  };
  switch (cue) {
    case "tap":
      key(0, 201, 1);
      key(0.04, 305, 0.31);
      break;
    case "step":
      key(0, 369, 0.6);
      break;
    case "on":
    case "off": {
      const up = cue === "on";
      key(0, up ? 201 : 325, 0.69);
      brush(0, 0.075, 590, 0.13, 0.5);
      key(0.054, up ? 338 : 182, 1);
      break;
    }
    case "open":
      key(0, 237, 0.72);
      brush(0, 0.23, 480, 0.27, 0.32);
      brush(0.03, 0.15, 1250, 0.09, 0.36);
      note(0.042, 0.19, 323, 0.34, 362);
      break;
    case "theme":
    case "ready":
      key(0, 296, 0.64);
      note(0.007, 0.32, 587, 0.48);
      note(cue === "ready" ? 0.089 : 0.035, 0.31, cue === "ready" ? 1175 : 880, 0.29);
      brush(0, 0.22, 1510, 0.12, 0.28);
      break;
    case "cast":
      brush(0, 0.23, 820, 0.8, 0.31);
      brush(0.035, 0.22, 290, 1, 0.34);
      note(0.028, 0.2, 378, 0.72, 106, 0.014);
      break;
    case "rise":
      for (let i = 0; i < 6; i++) note(i * 0.127, 0.36, 880 / 2 ** (i / 5), 0.31);
      pcm.reverse();
      brush(0, 0.91, 210, 0.52, 0.87);
      brush(0.14, 0.77, 890, 0.19, 0.85);
      brush(0, 0.9, 425, 0.43, 0.91);
      break;
    case "land":
      note(0, 0.54, 172, 0.95, 65, 0.009);
      note(0.01, 0.35, 260, 0.45, 131);
      brush(0, 0.61, 135, 0.65);
      brush(0, 0.32, 770, 0.16);
      break;
    case "fire":
      brush(0, duration, 174, 0.46, loop ? 0.5 : 0.14);
      brush(0, duration, 540, 0.11);
      if (!loop) {
        key(0, 248, 0.4);
        brush(0.08, 0.043, 920, 0.74);
        brush(0.23, 0.031, 1460, 0.51);
      }
      scatter(loop ? 52 : 17, (at, v) => {
        brush(at, 0.011 + random() * 0.025, 1140 + random() * 1400, v * 0.92);
        note(at, 0.047, 450 + random() * 480, v * 0.67, 220, 0.001);
      });
      break;
    case "water":
      brush(0, duration, 1020, 0.14, 0.2);
      if (!loop) {
        note(0, 0.14, 332, 0.92, 493);
        note(0.076, 0.129, 592, 0.49, 829);
        note(0.182, 0.124, 827, 0.22, 1024);
      }
      scatter(loop ? 62 : 15, (at, v) => {
        const hz = 315 + random() * 870;
        note(at, 0.056 + random() * 0.086, hz, v * 0.53, hz * 1.22);
        brush(at, 0.045, 1740, v * 0.12);
      });
      break;
    case "ice":
      brush(0, duration, 2100, 0.064, 0.21, 1.5);
      if (!loop) {
        key(0, 445, 0.52);
        note(0, 0.72, 785, 0.54);
        note(0.053, 0.64, 1318, 0.29);
        note(0.14, 0.57, 1568, 0.17);
      }
      scatter(loop ? 30 : 9, (at, v) => {
        const hz = [785, 1046, 1318, 1568, 2093][Math.floor(random() * 5)]!;
        note(at, 0.18, hz, v * 0.27);
        brush(at, 0.041, 2850, v * 0.13);
      });
      break;
    case "wind":
      brush(0, duration, 365, 1, 0.35, 2.1);
      brush(duration * 0.1, duration * 0.9, 790, 0.33, 0.43, 3.1);
      brush(0, duration * 0.74, 1650, 0.13, 0.22);
      brush(duration * 0.28, duration * 0.72, 260, 0.62, 0.34, 3.5);
      break;
    case "lightning":
      brush(0, duration, 117, 0.95, 0.19);
      if (!loop) {
        brush(0, 0.073, 1570, 0.89);
        note(0, 0.18, 334, 0.64, 95);
      }
      scatter(loop ? 50 : 10, (at, v) => {
        brush(at, 0.026, 2300, v * 0.49);
        brush(at + 0.007, 0.043, 630, v * 0.66);
      });
      break;
    case "void":
      brush(0, duration, 128, 0.47, 0.43, 2);
      brush(0, duration * 0.8, 650, 0.08, 0.62);
      note(0, duration, 174, 0.86, 74, 0.029);
      note(0.023, duration, 261, 0.43, 111, 0.052);
      note(0.047, duration, 348, 0.27, 148, 0.064);
      break;
    case "rewind":
      brush(0, duration, 760, 0.11, 0.28);
      for (let i = 0; i < (loop ? 14 : 4); i++) {
        const at = i * (loop ? 0.16 : 0.122);
        key(at, 335 + (i % 4) * 62, 0.52);
        note(at, 0.29, 785 / 2 ** ((i % 4) / 3), 0.43);
      }
      pcm.reverse();
      break;
  }

  if (loop) {
    // Overlapping grains keep the bed moving, including across its loop boundary.
    const hz = {
      fire: 290,
      water: 940,
      ice: 1620,
      wind: 405,
      lightning: 210,
      void: 120,
      rewind: 540,
    }[cue as PowerKind];
    const texture = cue === "ice" || cue === "rewind" || cue === "water" ? 0.15 : 0.39;
    scatter(14, (at, v) => brush(at, 0.67, hz * (0.65 + random()), v * texture, 0.5));
  }
  // A couple of close reflections, then match the loudest 25 ms across materials.
  let energy = 0,
    loudest = 0;
  let warm = 0;
  for (let i = 0; i < pcm.length; i++) {
    warm += 0.48 * (pcm[i]! - warm);
    pcm[i] = warm;
    if (i >= 431) pcm[i]! += pcm[i - 431]! * 0.14;
    if (i >= 739) pcm[i]! -= pcm[i - 739]! * 0.085;
    energy += pcm[i]! ** 2;
    if (i >= 800) energy -= pcm[i - 800]! ** 2;
    loudest = Math.max(loudest, energy);
  }
  const scale = 0.18 / Math.sqrt(loudest / 800);
  for (let i = 0; i < pcm.length; i++) pcm[i] = 0.56 * Math.tanh((pcm[i]! * scale) / 0.56);
  if (loop) {
    const overlap = RATE * 0.25;
    const end = pcm.length - overlap;
    for (let i = 0; i < overlap; i++) {
      const a = (Math.PI / 2) * (i / overlap);
      pcm[i] = pcm[end + i]! * Math.cos(a) + pcm[i]! * Math.sin(a);
    }
    return pcm.subarray(0, end);
  }
  for (let i = 0; i < 128; i++) pcm[pcm.length - 1 - i]! *= i / 128;
  return pcm;
}
