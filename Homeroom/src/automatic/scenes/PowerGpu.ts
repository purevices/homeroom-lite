import { PROGRAMS, type ProgramName } from "./gpuShaders";
import type { Scorch } from "./burn";
import { whenIdle } from "./frames";

// Draws the powers on the graphics card, on one see-through canvas over the window. The engine
// (PowerEngine.ts) decides everything that happens; each frame it fills the lists here and calls
// render(). Nothing is ever read back.
//
// Fire, smoke and steam are one small gas simulation, so they push, shade and put out each other. Burnt,
// wet and frozen elements are drawn as lit surfaces from the cells in burn.ts over textures baked once.
// Where there is no real graphics card create() gives null and the engine draws with sprites instead.

type Tex = { x: WebGLTexture; fb: WebGLFramebuffer; w: number; h: number };
type Pair = { a: Tex; b: Tex };
type Uniform = number | readonly number[];
type Program = { p: WebGLProgram; at: Map<string, WebGLUniformLocation> };

/** Sizes of the baked sheets (CSS px) and of the atlases for cells and words. */
const SHEET = [1024, 640] as const;
const ATLAS = [1024, 512] as const;
const WORDS = 2048;
/** The gas kept for rewinding: layers, layers a second, and their size. */
const PAST = 72;
const PAST_RATE = 12;
const PAST_W = 192;
/** The gas is let go this long after it was last fed, s. */
const LINGER = 6;
/** Quality steps: cells across, pressure passes, most canvas px per CSS px. */
const TIERS = [
  { grid: 256, passes: 20, scale: 1.5 },
  { grid: 192, passes: 12, scale: 0.8 },
  { grid: 128, passes: 8, scale: 0.55 },
] as const;

/** A list of things to draw in one call: sixteen numbers each. */
export class Batch {
  data = new Float32Array(16 * 64);
  count = 0;
  add(
    x0: number,
    y0: number,
    x1: number,
    y1: number,
    a: number,
    b: number,
    c: number,
    d: number,
    e = 0,
    f = 0,
    g = 0,
    h = 0,
    i = 0,
    j = 0,
    k = 0,
    l = 0,
  ) {
    let o = this.count * 16;
    if (o + 16 > this.data.length) {
      const more = new Float32Array(this.data.length * 2);
      more.set(this.data);
      this.data = more;
    }
    const t = this.data;
    t[o++] = x0;
    t[o++] = y0;
    t[o++] = x1;
    t[o++] = y1;
    t[o++] = a;
    t[o++] = b;
    t[o++] = c;
    t[o++] = d;
    t[o++] = e;
    t[o++] = f;
    t[o++] = g;
    t[o++] = h;
    t[o++] = i;
    t[o++] = j;
    t[o++] = k;
    t[o] = l;
    this.count++;
  }
}

/** Packs boxes into a texture in rows. */
class Shelf {
  private x = 0;
  private y = 0;
  private row = 0;
  constructor(
    private w: number,
    private h: number,
  ) {}
  take(w: number, h: number): [number, number] | null {
    if (w > this.w) return null;
    if (this.x + w > this.w) {
      this.x = 0;
      this.y += this.row;
      this.row = 0;
    }
    if (this.y + h > this.h) return null;
    const at: [number, number] = [this.x, this.y];
    this.x += w;
    this.row = Math.max(this.row, h);
    return at;
  }
  clear() {
    this.x = this.y = this.row = 0;
  }
}

type Slot = {
  cell: [number, number];
  a: Uint8Array;
  b: Uint8Array;
  word: [number, number] | null;
  text: string;
  off: [number, number];
  sent: number;
};

export type Surface = {
  el: HTMLElement;
  shape: HTMLElement;
  box: DOMRect;
  radius: number;
  s: Scorch;
};

export type Look = {
  still?: boolean;
  dt: number;
  w: number;
  h: number;
  dpr: number;
  wind: readonly [number, number];
  /** Where the void is (x, y) and its size, px; nothing lives inside it. */
  sink: readonly [number, number, number] | null;
  /** Rewinding: the brush (x, y, reach) and how fast time runs back. */
  back: readonly [number, number, number, number] | null;
};

export type Hole = {
  x: number;
  y: number;
  /** The shadow's radius, px. */
  core: number;
  feed: number;
  charge: number;
};

export class PowerGpu {
  /** Pushes and feeds for the gas. */
  readonly push = new Batch();
  readonly feed = new Batch();
  /** Sparks, drops, snow; and the streams and drops that make up liquid water. */
  readonly bits = new Batch();
  readonly streams = new Batch();
  /** Lightning: the thin lines, and the light they throw on things. */
  readonly arcs = new Batch();
  readonly glows = new Batch();
  readonly panels = new Batch();
  readonly whirls = new Batch();
  readonly holes = new Batch();
  /** The graphics card went away: draw with sprites from now on. */
  lost = false;

  private programs = {} as Record<ProgramName, Program>;
  private waiting: [ProgramName, WebGLProgram][] = [];
  private parallel: { COMPLETION_STATUS_KHR: number } | null;
  private idle = false;
  private plain!: WebGLVertexArrayObject;
  private many!: WebGLVertexArrayObject;
  private buffer!: WebGLBuffer;
  private sheets: { c: Tex; d: Tex; fb: WebGLFramebuffer; beads: Tex; ice: Tex } | null = null;
  private baked = 0;
  private relief: Tex | null = null;
  private noise!: Tex;
  private bend!: Tex;
  private cellsA!: Tex;
  private cellsB!: Tex;
  private words!: Tex;
  private cellShelf = new Shelf(ATLAS[0], ATLAS[1]);
  private wordShelf = new Shelf(WORDS, WORDS);
  private slots = new Map<Scorch, Slot>();
  private gas: {
    v: Pair;
    s: Pair;
    p: Pair;
    div: Tex;
    curl: Tex;
    mask: Tex;
    light: Pair;
    w: number;
    h: number;
    past: { x: WebGLTexture; fb: WebGLFramebuffer };
  } | null = null;
  private exposure: Tex | null = null;
  private liquid: Tex | null = null;
  private tier: number;
  private width = 0;
  private height = 0;
  private scale = 1;
  /** Time the gas has run, and since it was last fed, s. */
  private t = 0;
  private hungry = LINGER;
  /** Rewinding: layers kept, the newest, since the last was kept, and how far back we are (s). */
  private kept = 0;
  private newest = -1;
  private sinceKept = 0;
  private backBy = 0;
  private blank = true;

  /** Null where there is no WebGL2, no float targets or no real graphics card. */
  static create(canvas: HTMLCanvasElement): PowerGpu | null {
    try {
      const gl = canvas.getContext("webgl2", {
        alpha: true,
        premultipliedAlpha: true,
        antialias: false,
        depth: false,
        stencil: false,
        powerPreference: "high-performance",
        failIfMajorPerformanceCaveat: true,
      });
      if (!gl || !gl.getExtension("EXT_color_buffer_float")) return null;
      const info = gl.getExtension("WEBGL_debug_renderer_info");
      const card = String(gl.getParameter(info ? info.UNMASKED_RENDERER_WEBGL : gl.RENDERER) ?? "");
      // A software renderer would use every core and still stutter.
      if (/swiftshader|llvmpipe|basic render|software/i.test(card)) return null;
      const small = /intel|uhd|iris|adreno|mali|radeon\(tm\) graphics|vega \d/i.test(card);
      return new PowerGpu(gl, canvas, small ? 1 : 0);
    } catch (error) {
      console.error("Powers on the graphics card:", error);
      return null;
    }
  }

  private constructor(
    private gl: WebGL2RenderingContext,
    private canvas: HTMLCanvasElement,
    tier: number,
  ) {
    this.tier = tier;
    this.parallel = gl.getExtension("KHR_parallel_shader_compile");
    if (!this.parallel) whenIdle(() => (this.idle = true), 500);
    canvas.addEventListener("webglcontextlost", this.onLost);
    for (const name of Object.keys(PROGRAMS) as ProgramName[]) {
      const p = gl.createProgram()!;
      const [vertex, fragment] = PROGRAMS[name];
      for (const [type, source] of [
        [gl.VERTEX_SHADER, vertex],
        [gl.FRAGMENT_SHADER, fragment],
      ] as const) {
        const shader = gl.createShader(type)!;
        gl.shaderSource(shader, source);
        gl.compileShader(shader);
        gl.attachShader(p, shader);
        gl.deleteShader(shader);
      }
      gl.linkProgram(p);
      this.waiting.push([name, p]);
    }
  }

  private onLost = (event: Event) => {
    event.preventDefault();
    this.lost = true;
  };

  /** Gets ready a little at a time, without holding up a frame. Call until it says true. */
  ready(): boolean {
    if (this.lost) return false;
    if (this.sheets && this.baked >= BAKES) return true;
    const gl = this.gl;
    if (this.waiting.length) {
      const key = this.parallel?.COMPLETION_STATUS_KHR;
      const done = key ? this.waiting.every(([, p]) => gl.getProgramParameter(p, key)) : this.idle;
      if (!done) return false;
      for (const [name, p] of this.waiting) {
        if (!gl.getProgramParameter(p, gl.LINK_STATUS)) {
          const why = gl
            .getAttachedShaders(p)
            ?.map((s) => gl.getShaderInfoLog(s))
            .join(" ");
          console.error(`Powers on the graphics card: ${name}:`, why, gl.getProgramInfoLog(p));
          this.lost = true;
          return false;
        }
        const at = new Map<string, WebGLUniformLocation>();
        const n = gl.getProgramParameter(p, gl.ACTIVE_UNIFORMS) as number;
        for (let i = 0; i < n; i++) {
          const u = gl.getActiveUniform(p, i)!.name;
          at.set(u, gl.getUniformLocation(p, u)!);
        }
        this.programs[name] = { p, at };
      }
      this.waiting = [];
      this.setUp();
      return false;
    }
    this.bake();
    return false;
  }

  private setUp() {
    const gl = this.gl;
    this.plain = gl.createVertexArray()!;
    this.many = gl.createVertexArray()!;
    this.buffer = gl.createBuffer()!;
    gl.bindVertexArray(this.many);
    gl.bindBuffer(gl.ARRAY_BUFFER, this.buffer);
    for (let i = 0; i < 4; i++) {
      gl.enableVertexAttribArray(i);
      gl.vertexAttribPointer(i, 4, gl.FLOAT, false, 64, i * 16);
      gl.vertexAttribDivisor(i, 1);
    }
    gl.pixelStorei(gl.UNPACK_ALIGNMENT, 1);
    this.noise = this.makeNoise();
    this.bend = this.makeBend();
    this.cellsA = this.tex("RGBA8", ATLAS[0], ATLAS[1]);
    this.cellsB = this.tex("RGBA8", ATLAS[0], ATLAS[1]);
    this.words = this.tex("RG8", WORDS, WORDS);
    const k = Math.min(1.5, Math.max(1, window.devicePixelRatio || 1));
    const w = Math.round(SHEET[0] * k);
    const h = Math.round(SHEET[1] * k);
    const c = this.tex("RGBA8", w, h);
    const d = this.tex("RGBA8", w, h);
    const fb = gl.createFramebuffer()!;
    gl.bindFramebuffer(gl.FRAMEBUFFER, fb);
    gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_2D, c.x, 0);
    gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT1, gl.TEXTURE_2D, d.x, 0);
    gl.drawBuffers([gl.COLOR_ATTACHMENT0, gl.COLOR_ATTACHMENT1]);
    this.sheets = { c, d, fb, beads: this.tex("RGBA8", w, h), ice: this.tex("RGBA8", w, h) };
  }

  /** One strip of the charcoal sheet a call (it is the dearest thing here), then the beads and the ice. */
  private bake() {
    const gl = this.gl;
    const s = this.sheets!;
    const n = this.baked++;
    if (n === 0) {
      this.relief = this.tex("RGBA16F", s.c.w, s.c.h);
      this.full("relief", this.relief, {}, { uSize: SHEET });
    }
    if (n < STRIPS) {
      const y0 = Math.floor((s.c.h * n) / STRIPS);
      const y1 = Math.floor((s.c.h * (n + 1)) / STRIPS);
      gl.enable(gl.SCISSOR_TEST);
      gl.scissor(0, y0, s.c.w, y1 - y0);
      this.full("bake", { ...s.c, fb: s.fb }, { tH: this.relief! }, { uSize: SHEET });
      gl.disable(gl.SCISSOR_TEST);
    } else if (n === STRIPS) this.full("beads", s.beads, {}, { uSize: SHEET });
    else {
      this.drop(this.relief!);
      this.relief = null;
      gl.bindTexture(gl.TEXTURE_2D, s.ice.x);
      gl.texSubImage2D(
        gl.TEXTURE_2D,
        0,
        0,
        0,
        gl.RGBA,
        gl.UNSIGNED_BYTE,
        iceSheet(s.ice.w, s.ice.h),
      );
    }
  }

  /** Fewer cells and pixels, for a computer that is not keeping up. */
  lower() {
    if (this.tier >= TIERS.length - 1) return;
    this.tier++;
    this.freeGas();
    this.width = 0;
  }

  /** Sizes the canvas to the window. */
  private fit(w: number, h: number, dpr: number) {
    const scale = Math.min(dpr, TIERS[this.tier]!.scale);
    if (w === this.width && h === this.height && scale === this.scale) return;
    const moved = w !== this.width || h !== this.height;
    this.width = w;
    this.height = h;
    this.scale = scale;
    this.canvas.width = Math.round(w * scale);
    this.canvas.height = Math.round(h * scale);
    for (const t of [this.exposure, this.liquid]) if (t) this.drop(t);
    this.exposure = this.liquid = null;
    if (moved) this.freeGas();
  }

  /** Whether the gas is still moving, so the layer must keep drawing. */
  get busy() {
    return this.hungry < LINGER;
  }

  /** Keeps an element's cells and words on the card, up to date, and puts it in the list to draw. */
  private surfaces(list: readonly Surface[], now: number, out: Batch) {
    const gl = this.gl;
    const live = new Set(list.map((t) => t.s));
    for (const s of this.slots.keys()) if (!live.has(s)) this.slots.delete(s);
    for (let round = 0; round < 2; round++) {
      out.count = 0;
      let full = false;
      for (const t of list) {
        const { s, box } = t;
        let slot = this.slots.get(s);
        if (!slot) {
          const cell = this.cellShelf.take(s.cols, s.rows);
          if (!cell) {
            full = true;
            break;
          }
          slot = {
            cell,
            a: new Uint8Array(s.cols * s.rows * 4),
            b: new Uint8Array(s.cols * s.rows * 4),
            word: null,
            text: "",
            off: [
              Math.random() * Math.max(0, SHEET[0] - s.width),
              Math.random() * Math.max(0, SHEET[1] - s.height),
            ],
            sent: -1e9,
          };
          this.slots.set(s, slot);
        }
        if (s.send(slot.a, slot.b, now - slot.sent)) {
          slot.sent = now;
          for (const [tex, data] of [
            [this.cellsA, slot.a],
            [this.cellsB, slot.b],
          ] as const) {
            gl.bindTexture(gl.TEXTURE_2D, tex.x);
            gl.texSubImage2D(
              gl.TEXTURE_2D,
              0,
              slot.cell[0],
              slot.cell[1],
              s.cols,
              s.rows,
              gl.RGBA,
              gl.UNSIGNED_BYTE,
              data,
            );
          }
        }
        const k = this.density;
        if (t.shape === t.el) {
          const text = t.el.textContent || "-";
          if (text !== slot.text) {
            const w = Math.ceil(box.width * k);
            const h = Math.ceil(box.height * k);
            const word = slot.word ?? this.wordShelf.take(w, h);
            if (word) {
              slot.text = text;
              slot.word = word;
              gl.bindTexture(gl.TEXTURE_2D, this.words.x);
              gl.texSubImage2D(
                gl.TEXTURE_2D,
                0,
                word[0],
                word[1],
                gl.RG,
                gl.UNSIGNED_BYTE,
                wordsOf(t.el, box, w, h, k),
              );
            } else full = true;
          }
        }
        out.add(
          box.left,
          box.top,
          box.width,
          box.height,
          slot.cell[0],
          slot.cell[1],
          s.cols,
          s.rows,
          slot.off[0],
          slot.off[1],
          t.radius,
          t.shape === t.el ? 0 : 1,
          slot.word?.[0] ?? 0,
          slot.word?.[1] ?? 0,
          slot.word ? k : 0,
          slot.word ? k : 0,
        );
      }
      if (!full || round) break;
      // No room left among what has come and gone: start the atlases over with what is here now.
      this.slots.clear();
      this.cellShelf.clear();
      this.wordShelf.clear();
    }
  }

  private get density() {
    return Math.min(2, Math.max(1, window.devicePixelRatio || 1));
  }

  private tiles = new Batch();

  /** Draws the void on the cursor's canvas, so it stays right under the hand. */
  drawHole(art: CanvasRenderingContext2D, hole: Hole, look: Pick<Look, "w" | "h" | "dpr">) {
    this.fit(look.w, look.h, look.dpr);
    const gl = this.gl;
    const size = Math.min(hole.core * 10, look.w, look.h);
    const b = new Batch();
    b.add(0, 0, size, size, (hole.core * size) / (hole.core * 10), -0.3, hole.feed, hole.charge);
    this.clear(null);
    this.each("hole", b, null, { tH: this.bend }, { time: this.clock }, "over");
    gl.flush();
    const px = size * this.scale;
    const s = hole.core * 10;
    art.globalAlpha = 1;
    art.globalCompositeOperation = "source-over";
    art.drawImage(this.canvas, 0, 0, px, px, hole.x - s / 2, hole.y - s / 2, s, s);
    this.blank = false;
  }

  /** Time for things that only need to keep turning. */
  private get clock() {
    return (performance.now() / 1000) % 600;
  }

  render(list: readonly Surface[], look: Look) {
    const { w, h, dt } = look;
    const gl = this.gl;
    this.fit(w, h, look.dpr);
    this.surfaces(list, performance.now() / 1000, this.tiles);
    const alight = list.some((t) => t.s.burning > 0 || t.s.steaming);
    const back = look.back && this.kept > 0 ? look.back : null;
    if (look.still) this.hungry = LINGER;
    else if (this.feed.count || alight || back) this.hungry = 0;
    else this.hungry += dt;
    const gas = this.hungry < LINGER;
    if (gas) {
      this.simulate(Math.min(0.033, dt), look, back);
    } else if (this.gas && this.t > 0) {
      // Gone quiet: start clean next time (small numbers keep the noise sharp).
      this.t = 0;
      for (const t of [this.gas.v.a, this.gas.s.a, this.gas.light.a]) this.clear(t);
    }
    const lit = this.glows.count > 0;
    if (lit && !gas) {
      if (!this.gas) this.makeGas();
      this.clear(this.gas!.light.a);
    }
    if (lit) this.each("arc", this.glows, this.gas!.light.a, {}, {}, "add");
    const light = this.gas?.light.a ?? this.black;
    const drops = this.streams.count > 0;
    const bolts = this.arcs.count > 0;
    if (drops) {
      this.liquid ??= this.tex(
        "R16F",
        Math.max(1, this.canvas.width >> 1),
        Math.max(1, this.canvas.height >> 1),
      );
      this.clear(this.liquid);
      this.each(
        "stream",
        this.streams,
        this.liquid,
        { tN: this.noise },
        { time: this.clock },
        "add",
      );
    }
    if (bolts) {
      this.exposure ??= this.tex("R16F", this.canvas.width, this.canvas.height);
      this.clear(this.exposure);
      this.each("arc", this.arcs, this.exposure, {}, {}, "add");
    }
    const something =
      gas ||
      drops ||
      bolts ||
      lit ||
      this.tiles.count ||
      this.bits.count ||
      this.holes.count ||
      this.whirls.count;
    if (!something && this.blank) return this.empty();
    this.clear(null);
    this.blank = !something;
    if ((gas || lit) && this.panels.count)
      this.each("panel", this.panels, null, { tL: light }, {}, "over");
    if (this.tiles.count) {
      const s = this.sheets!;
      this.each(
        "surface",
        this.tiles,
        null,
        {
          tA: this.cellsA,
          tB: this.cellsB,
          tC: s.c,
          tD: s.d,
          tW: s.beads,
          tI: s.ice,
          tT: this.words,
          tN: this.noise,
          tL: light,
        },
        { atlas: ATLAS, sheet: SHEET, words: [WORDS, WORDS], time: this.clock },
        "over",
      );
    }
    if (gas) {
      const g = this.gas!;
      gl.enable(gl.BLEND);
      gl.blendFunc(gl.ONE, gl.ONE_MINUS_SRC_ALPHA);
      this.full(
        "gas",
        null,
        { tS: g.s.a, tV: g.v.a, tL: g.light.a, tN: this.noise },
        { uSize: [w, h], time: this.t },
      );
    }
    const time = this.clock;
    if (this.whirls.count)
      this.each("whirl", this.whirls, null, { tN: this.noise }, { time }, "over");
    if (drops) {
      gl.enable(gl.BLEND);
      gl.blendFunc(gl.ONE, gl.ONE_MINUS_SRC_ALPHA);
      const l = this.liquid!;
      this.full(
        "liquid",
        null,
        { tW: l, tN: this.noise, tL: light },
        { px: [1 / l.w, 1 / l.h], uSize: [w, h], time },
      );
    }
    if (this.bits.count) this.each("bit", this.bits, null, {}, {}, "over");
    if (this.holes.count) this.each("hole", this.holes, null, { tH: this.bend }, { time }, "over");
    if (bolts) {
      gl.enable(gl.BLEND);
      gl.blendFunc(gl.ONE, gl.ONE_MINUS_SRC_ALPHA);
      this.full("bolt", null, { tE: this.exposure! }, {});
    }
    gl.disable(gl.BLEND);
    this.empty();
  }

  /** The lists start over every frame. */
  private empty() {
    for (const b of [
      this.push,
      this.feed,
      this.bits,
      this.streams,
      this.arcs,
      this.glows,
      this.panels,
      this.whirls,
      this.holes,
    ])
      b.count = 0;
  }

  private simulate(dt: number, look: Look, back: Look["back"]) {
    if (!this.gas) this.makeGas();
    const g = this.gas!;
    const gl = this.gl;
    const { noise } = this;
    this.t += dt;
    const uSize = [look.w, look.h];
    const px = [1 / g.w, 1 / g.h];
    const time = this.t;
    gl.disable(gl.BLEND);
    this.clear(g.mask);
    if (this.tiles.count)
      this.each(
        "mask",
        this.tiles,
        g.mask,
        { tA: this.cellsA, tB: this.cellsB },
        { atlas: ATLAS },
        null,
      );
    this.full("curl", g.curl, { tV: g.v.a }, { px });
    this.full(
      "vel",
      g.v.b,
      { tV: g.v.a, tS: g.s.a, tC: g.curl, tN: noise },
      { px, uSize, dt, time, wind: [look.wind[0], -look.wind[1]] },
    );
    flip(g.v);
    if (this.push.count) this.each("push", this.push, g.v.a, {}, {}, "mix");
    this.full("div", g.div, { tV: g.v.a, tS: g.s.a }, { px, cell: look.w / g.w });
    const passes = TIERS[this.tier]!.passes;
    for (let i = 0; i < passes; i++) {
      this.full("jac", g.p.b, { tP: g.p.a, tD: g.div }, { px });
      flip(g.p);
    }
    this.full("grad", g.v.b, { tP: g.p.a, tV: g.v.a, tS: g.s.a }, { px });
    flip(g.v);
    const k = look.sink;
    this.full(
      "dye",
      g.s.b,
      { tV: g.v.a, tS: g.s.a, tM: g.mask, tN: noise },
      {
        px: [1 / g.s.a.w, 1 / g.s.a.h],
        uSize,
        dt,
        time,
        hole: k ? [k[0], look.h - k[1], k[2], 0] : [0, 0, 0, 0],
      },
    );
    flip(g.s);
    if (this.feed.count) {
      const f = this.feed;
      for (let i = 0; i < f.count; i++) for (let j = 8; j < 12; j++) f.data[i * 16 + j]! *= dt;
      this.each("feed", f, g.s.a, { tN: noise }, { time }, "add");
    }
    if (back) {
      // What the gas did, shown again the other way round, under the brush.
      this.backBy += dt * back[3];
      const at = Math.max(0, Math.min(this.kept - 1, this.backBy * PAST_RATE));
      const i = Math.floor(at);
      const layer = (n: number) => (this.newest - Math.min(this.kept - 1, n) + PAST * 2) % PAST;
      gl.activeTexture(gl.TEXTURE0);
      this.full(
        "replay",
        g.s.b,
        { tS: g.s.a },
        {
          la: layer(i),
          lb: layer(i + 1),
          f: at - i,
          k: [back[0], look.h - back[1], back[2], 0],
          uSize,
        },
        g.past.x,
      );
      flip(g.s);
    } else {
      if (this.backBy > 0) {
        // Those moments are undone now.
        const n = Math.min(this.kept, Math.floor(this.backBy * PAST_RATE));
        this.newest = (this.newest - n + PAST * 2) % PAST;
        this.kept -= n;
        this.backBy = 0;
      }
      this.sinceKept += dt;
      if (this.sinceKept >= 1 / PAST_RATE) {
        this.sinceKept = 0;
        this.newest = (this.newest + 1) % PAST;
        this.kept = Math.min(PAST, this.kept + 1);
        gl.bindFramebuffer(gl.FRAMEBUFFER, g.past.fb);
        gl.framebufferTextureLayer(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, g.past.x, 0, this.newest);
        const tall = Math.round((PAST_W * look.h) / look.w);
        this.full("copy", { x: g.past.x, fb: g.past.fb, w: PAST_W, h: tall }, { tS: g.s.a }, {});
      }
    }
    this.full("glow", g.light.a, { tS: g.s.a }, {});
    for (const r of [1, 3]) {
      this.full("blur", g.light.b, { tI: g.light.a }, { d: [r / g.light.a.w, 0] });
      this.full("blur", g.light.a, { tI: g.light.b }, { d: [0, r / g.light.a.h] });
    }
  }

  // ---- Plumbing. ----

  private makeGas() {
    const gl = this.gl;
    const w = TIERS[this.tier]!.grid;
    const ratio = this.height / this.width;
    const h = Math.max(8, Math.round(w * ratio));
    const pair = (f: Format, pw: number, ph: number, sharp = false): Pair => ({
      a: this.tex(f, pw, ph, sharp),
      b: this.tex(f, pw, ph, sharp),
    });
    const x = gl.createTexture()!;
    gl.bindTexture(gl.TEXTURE_2D_ARRAY, x);
    gl.texStorage3D(gl.TEXTURE_2D_ARRAY, 1, gl.RGBA16F, PAST_W, Math.round(PAST_W * ratio), PAST);
    for (const k of [gl.TEXTURE_MIN_FILTER, gl.TEXTURE_MAG_FILTER])
      gl.texParameteri(gl.TEXTURE_2D_ARRAY, k, gl.LINEAR);
    for (const k of [gl.TEXTURE_WRAP_S, gl.TEXTURE_WRAP_T])
      gl.texParameteri(gl.TEXTURE_2D_ARRAY, k, gl.CLAMP_TO_EDGE);
    this.kept = 0;
    this.newest = -1;
    this.gas = {
      w,
      h,
      v: pair("RG16F", w, h),
      s: pair("RGBA16F", w * 2, h * 2),
      p: pair("R16F", w, h, true),
      div: this.tex("R16F", w, h, true),
      curl: this.tex("R16F", w, h, true),
      mask: this.tex("RGBA8", 310, Math.round(310 * ratio)),
      light: pair("RGBA16F", 155, Math.round(155 * ratio)),
      past: { x, fb: gl.createFramebuffer()! },
    };
  }

  private freeGas() {
    const g = this.gas;
    if (!g) return;
    for (const t of [g.v, g.s, g.p, g.light]) {
      this.drop(t.a);
      this.drop(t.b);
    }
    for (const t of [g.div, g.curl, g.mask]) this.drop(t);
    this.gl.deleteTexture(g.past.x);
    this.gl.deleteFramebuffer(g.past.fb);
    this.gas = null;
    this.kept = 0;
    this.sinceKept = this.backBy = 0;
    this.hungry = LINGER;
  }

  private drop(t: Tex) {
    this.gl.deleteTexture(t.x);
    this.gl.deleteFramebuffer(t.fb);
  }

  private blackTex: Tex | null = null;
  /** No light: for drawing cold things before there has been any fire. */
  private get black() {
    if (!this.blackTex) {
      this.blackTex = this.tex("RGBA8", 1, 1);
      this.clear(this.blackTex);
    }
    return this.blackTex;
  }

  private tex(format: Format, w: number, h: number, sharp = false, wrap = false): Tex {
    const gl = this.gl;
    const x = gl.createTexture()!;
    gl.bindTexture(gl.TEXTURE_2D, x);
    gl.texStorage2D(gl.TEXTURE_2D, 1, gl[format], w, h);
    const f = sharp ? gl.NEAREST : gl.LINEAR;
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, f);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, f);
    const edge = wrap ? gl.REPEAT : gl.CLAMP_TO_EDGE;
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, edge);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, edge);
    const fb = gl.createFramebuffer()!;
    gl.bindFramebuffer(gl.FRAMEBUFFER, fb);
    gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_2D, x, 0);
    return { x, fb, w, h };
  }

  private clear(to: Tex | null) {
    const gl = this.gl;
    gl.bindFramebuffer(gl.FRAMEBUFFER, to?.fb ?? null);
    gl.clearColor(0, 0, 0, 0);
    gl.clear(gl.COLOR_BUFFER_BIT);
  }

  private use(
    name: ProgramName,
    to: Tex | null,
    textures: Record<string, Tex>,
    uniforms: Record<string, Uniform>,
  ) {
    const gl = this.gl;
    const { p, at } = this.programs[name];
    gl.useProgram(p);
    let unit = 0;
    for (const key in textures) {
      const u = at.get(key);
      if (!u) continue;
      gl.activeTexture(gl.TEXTURE0 + unit);
      gl.bindTexture(gl.TEXTURE_2D, textures[key]!.x);
      gl.uniform1i(u, unit++);
    }
    for (const key in uniforms) {
      const u = at.get(key);
      if (!u) continue;
      const v = uniforms[key]!;
      if (typeof v === "number") gl.uniform1f(u, v);
      else if (v.length === 2) gl.uniform2f(u, v[0]!, v[1]!);
      else gl.uniform4f(u, v[0]!, v[1]!, v[2]!, v[3]!);
    }
    gl.bindFramebuffer(gl.FRAMEBUFFER, to?.fb ?? null);
    gl.viewport(0, 0, to?.w ?? this.canvas.width, to?.h ?? this.canvas.height);
    return unit;
  }

  /** Runs a shader over the whole of `to` (the canvas if null). */
  private full(
    name: ProgramName,
    to: Tex | null,
    textures: Record<string, Tex>,
    uniforms: Record<string, Uniform>,
    past?: WebGLTexture,
  ) {
    const gl = this.gl;
    const unit = this.use(name, to, textures, uniforms);
    if (past) {
      gl.activeTexture(gl.TEXTURE0 + unit);
      gl.bindTexture(gl.TEXTURE_2D_ARRAY, past);
      gl.uniform1i(this.programs[name].at.get("tH")!, unit);
    }
    if (to) gl.disable(gl.BLEND);
    gl.bindVertexArray(this.plain);
    gl.drawArrays(gl.TRIANGLES, 0, 3);
  }

  /** Draws every item of a list in one call. */
  private each(
    name: ProgramName,
    list: Batch,
    to: Tex | null,
    textures: Record<string, Tex>,
    uniforms: Record<string, Uniform>,
    blend: "over" | "add" | "mix" | null,
  ) {
    const gl = this.gl;
    this.use(name, to, textures, { uSize: [this.width, this.height], ...uniforms });
    gl.bindVertexArray(this.many);
    gl.bindBuffer(gl.ARRAY_BUFFER, this.buffer);
    gl.bufferData(gl.ARRAY_BUFFER, list.data.subarray(0, list.count * 16), gl.STREAM_DRAW);
    if (blend) {
      gl.enable(gl.BLEND);
      if (blend === "mix") gl.blendFunc(gl.SRC_ALPHA, gl.ONE_MINUS_SRC_ALPHA);
      else gl.blendFunc(gl.ONE, blend === "add" ? gl.ONE : gl.ONE_MINUS_SRC_ALPHA);
    } else gl.disable(gl.BLEND);
    gl.drawArraysInstanced(gl.TRIANGLE_STRIP, 0, 4, list.count);
    gl.disable(gl.BLEND);
  }

  /** Four channels of soft noise that repeats, with smaller copies so fine uses do not shimmer. */
  private makeNoise(): Tex {
    const gl = this.gl;
    const n = 256;
    const d = new Uint8Array(n * n * 4);
    let seed = 7;
    const r = () => (seed = (seed * 16807) % 2147483647) / 2147483647;
    for (let c = 0; c < 4; c++) {
      const f = new Float32Array(n * n);
      let amp = 1;
      let total = 0;
      for (const s of [8, 16, 32, 64, 128]) {
        const g = Float32Array.from({ length: s * s }, r);
        for (let y = 0; y < n; y++)
          for (let x = 0; x < n; x++) {
            const u = (x / n) * s;
            const v = (y / n) * s;
            const i = u | 0;
            const j = v | 0;
            let a = u - i;
            let b = v - j;
            a = a * a * (3 - 2 * a);
            b = b * b * (3 - 2 * b);
            const i1 = (i + 1) % s;
            const j1 = (j + 1) % s;
            f[y * n + x]! +=
              amp *
              ((g[j * s + i]! * (1 - a) + g[j * s + i1]! * a) * (1 - b) +
                (g[j1 * s + i]! * (1 - a) + g[j1 * s + i1]! * a) * b);
          }
        total += amp;
        amp *= 0.55;
      }
      for (let i = 0; i < n * n; i++)
        d[i * 4 + c] = Math.max(0, Math.min(255, ((f[i]! / total - 0.5) * 1.75 + 0.5) * 255));
    }
    const x = gl.createTexture()!;
    gl.bindTexture(gl.TEXTURE_2D, x);
    gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA8, n, n, 0, gl.RGBA, gl.UNSIGNED_BYTE, d);
    gl.generateMipmap(gl.TEXTURE_2D);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR_MIPMAP_LINEAR);
    return { x, fb: null as unknown as WebGLFramebuffer, w: n, h: n };
  }

  /** How light bends round the void: for each distance it passes at, how close it is after each angle
   *  (Schwarzschild, u'' = -u + 1.5 u^2, u = hole radius over distance). */
  private makeBend(): Tex {
    const gl = this.gl;
    const n = 256;
    const d = new Float32Array(n * n);
    const f = (u: number) => -u + 1.5 * u * u;
    const steps = 6;
    const h = (2 * Math.PI) / n / steps;
    for (let j = 0; j < n; j++) {
      let u = 0;
      let v = n / (14 * (j + 0.5));
      let gone = -1;
      for (let i = 0; i < n; i++) {
        d[j * n + i] = gone >= 0 ? gone : u;
        for (let k = 0; k < steps && gone < 0; k++) {
          v += (h / 2) * f(u);
          u += h * v;
          v += (h / 2) * f(u);
          if (u >= 1) gone = 1;
          else if (u <= 0) gone = 0;
        }
      }
    }
    const t = this.tex("R16F", n, n);
    gl.bindTexture(gl.TEXTURE_2D, t.x);
    gl.texSubImage2D(gl.TEXTURE_2D, 0, 0, 0, n, n, gl.RED, gl.FLOAT, d);
    return t;
  }

  dispose() {
    this.canvas.removeEventListener("webglcontextlost", this.onLost);
    this.lost = true;
    if (!this.gl.isContextLost()) this.gl.getExtension("WEBGL_lose_context")?.loseContext();
  }
}

type Format = "RGBA8" | "RG8" | "RGBA16F" | "RG16F" | "R16F";
const STRIPS = 4;
const BAKES = STRIPS + 2;

function flip(p: Pair) {
  const t = p.a;
  p.a = p.b;
  p.b = t;
}

/** The ice sheet: frost feathers in red, cracks in green (brighter where they face the lamp) and the
 *  faces beside them in blue. Drawn once. */
function iceSheet(w: number, h: number) {
  const c = document.createElement("canvas");
  c.width = w;
  c.height = h;
  const g = c.getContext("2d")!;
  g.fillStyle = "rgb(0,0,0)";
  g.fillRect(0, 0, w, h);
  g.scale(w / SHEET[0], h / SHEET[1]);
  g.globalCompositeOperation = "lighter";
  g.lineCap = "round";
  const rand = (a: number, b: number) => a + Math.random() * (b - a);
  // Fern frost: a curving spine with side branches at about 60 degrees, each with its own.
  const fern = (x: number, y: number, a: number, length: number, depth: number, turn: number) => {
    const step = depth ? 2.4 : 3.2;
    const n = Math.floor(length / step);
    let px = x;
    let py = y;
    for (let i = 0; i < n; i++) {
      const u = i / n;
      a += turn * step + rand(-0.05, 0.05);
      const qx = px + Math.cos(a) * step;
      const qy = py + Math.sin(a) * step;
      g.globalAlpha = (0.62 - 0.18 * depth) * (1 - u * 0.6) * rand(0.6, 1);
      g.lineWidth = (depth === 0 ? 1.1 : depth === 1 ? 0.8 : 0.55) * (1 - u * 0.5);
      g.beginPath();
      g.moveTo(px, py);
      g.lineTo(qx, qy);
      g.stroke();
      px = qx;
      py = qy;
      if (depth < 2 && i % (depth ? 2 : 1) === 0) {
        const side =
          length * (depth ? 0.2 : 0.26) * Math.sin(Math.PI * Math.min(1, u * 0.85 + 0.2));
        if (side > 2.5)
          fern(
            px,
            py,
            a + (i % 4 < 2 ? 1 : -1) * rand(0.85, 1.1),
            side * rand(0.6, 1.1),
            depth + 1,
            turn * 2,
          );
      }
    }
  };
  g.strokeStyle = "rgb(255,0,0)";
  for (let i = 0; i < 70; i++)
    fern(
      rand(0, SHEET[0]),
      rand(0, SHEET[1]),
      rand(0, Math.PI * 2),
      rand(45, 130),
      0,
      rand(-0.012, 0.012),
    );
  g.fillStyle = "rgb(255,0,0)";
  for (let i = 0; i < 26000; i++) {
    g.globalAlpha = Math.random() ** 2 * 0.5;
    const s = rand(0.5, 1.4);
    g.fillRect(rand(0, SHEET[0]), rand(0, SHEET[1]), s, s);
  }
  // Cracks: long ones first, and later ones that stop where they meet them, as real breaks do.
  const lines: [number, number, number, number][] = [];
  const meet = (x0: number, y0: number, x1: number, y1: number) => {
    let t = 1;
    for (const [a, b, p, q] of lines) {
      const d = (x1 - x0) * (q - b) - (y1 - y0) * (p - a);
      if (Math.abs(d) < 1e-6) continue;
      const s = ((a - x0) * (q - b) - (b - y0) * (p - a)) / d;
      const r = ((a - x0) * (y1 - y0) - (b - y0) * (x1 - x0)) / d;
      if (s > 0.02 && s < t && r >= 0 && r <= 1) t = s;
    }
    return t;
  };
  for (let i = 0; i < 230; i++) {
    let x = rand(0, SHEET[0]);
    let y = rand(0, SHEET[1]);
    let a = rand(0, Math.PI * 2);
    const n = i < 34 ? 16 : 5;
    const wide = i < 34 ? 1.5 : 0.8;
    const mine: typeof lines = [];
    for (let k = 0; k < n; k++) {
      a += rand(-0.22, 0.22);
      const step = rand(10, 26);
      let qx = x + Math.cos(a) * step;
      let qy = y + Math.sin(a) * step;
      const t = meet(x, y, qx, qy);
      qx = x + (qx - x) * t;
      qy = y + (qy - y) * t;
      const face = Math.abs(Math.sin(a) * 0.55 - Math.cos(a) * 0.83);
      const thin = wide * (1 - (k / n) * 0.75);
      g.strokeStyle = "rgb(0,255,0)";
      g.globalAlpha = (0.25 + 0.75 * face) * rand(0.55, 1);
      g.lineWidth = thin;
      g.beginPath();
      g.moveTo(x, y);
      g.lineTo(qx, qy);
      g.stroke();
      // The broken face slopes away on one side.
      const deep = rand(1.5, 7) * (wide / 1.5);
      g.fillStyle = "rgb(0,0,255)";
      g.globalAlpha = 0.3 + 0.5 * face;
      g.beginPath();
      g.moveTo(x, y);
      g.lineTo(qx, qy);
      g.lineTo(qx - Math.sin(a) * deep * 0.6, qy + Math.cos(a) * deep * 0.6);
      g.lineTo(x - Math.sin(a) * deep, y + Math.cos(a) * deep);
      g.fill();
      mine.push([x, y, qx, qy]);
      x = qx;
      y = qy;
      if (t < 1) break;
    }
    lines.push(...mine);
  }
  return c;
}

let scratch: HTMLCanvasElement | null = null;
/** An element's words and icons as the page lays them out: the letters in red, and in green a soft patch
 *  round them where the surface keeps dark and cool. */
function wordsOf(el: HTMLElement, box: DOMRect, w: number, h: number, k: number) {
  const c = (scratch ??= document.createElement("canvas"));
  c.width = w;
  c.height = h;
  const g = c.getContext("2d", { willReadFrequently: false })!;
  g.fillStyle = "rgb(0,0,0)";
  g.fillRect(0, 0, w, h);
  g.globalCompositeOperation = "lighter";
  g.lineJoin = "round";
  type Piece = (how: "patch" | "ink") => void;
  const pieces: Piece[] = [];
  const range = document.createRange();
  const walk = document.createTreeWalker(el, NodeFilter.SHOW_TEXT);
  while (walk.nextNode()) {
    const node = walk.currentNode as Text;
    const parent = node.parentElement;
    if (!parent || !node.data.trim()) continue;
    const held = parent.getBoundingClientRect();
    if (held.width <= 2 || held.height <= 2) continue;
    const style = getComputedStyle(parent);
    if (style.visibility === "hidden" || style.opacity === "0") continue;
    const font = `${style.fontStyle} ${style.fontWeight} ${style.fontSize} ${style.fontFamily}`;
    const upper = style.textTransform === "uppercase";
    const spacing = style.letterSpacing;
    for (const m of node.data.matchAll(/\S+/g)) {
      range.setStart(node, m.index);
      range.setEnd(node, m.index + m[0].length);
      const r = range.getBoundingClientRect();
      if (r.width < 1 || r.left > held.right + 1) continue;
      const word = upper ? m[0].toUpperCase() : m[0];
      pieces.push((how) => {
        g.font = font;
        if (spacing !== "normal") g.letterSpacing = spacing;
        else g.letterSpacing = "0px";
        const size = g.measureText(word);
        const y =
          r.top -
          box.top +
          (r.height - size.fontBoundingBoxAscent - size.fontBoundingBoxDescent) / 2 +
          size.fontBoundingBoxAscent;
        if (how === "ink") g.fillText(word, r.left - box.left, y);
        else g.strokeText(word, r.left - box.left, y);
      });
    }
  }
  for (const part of el.querySelectorAll<SVGGeometryElement>(
    "svg path, svg circle, svg rect, svg line, svg polyline, svg polygon, svg ellipse",
  )) {
    const m = part.getScreenCTM();
    const path = outline(part);
    if (!m || !path) continue;
    const style = getComputedStyle(part);
    const wide = style.stroke !== "none" ? parseFloat(style.strokeWidth) || 2 : 0;
    const filled = style.fill !== "none";
    pieces.push((how) => {
      g.save();
      g.transform(m.a, m.b, m.c, m.d, m.e - box.left, m.f - box.top);
      g.lineCap = "round";
      if (how === "patch") {
        g.lineWidth = wide + 8 / (Math.hypot(m.a, m.b) || 1);
        g.stroke(path);
      } else {
        if (filled) g.fill(path);
        if (wide) {
          g.lineWidth = wide;
          g.stroke(path);
        }
      }
      g.restore();
    });
  }
  g.setTransform(k, 0, 0, k, 0, 0);
  g.filter = `blur(${5 * k}px)`;
  g.strokeStyle = g.fillStyle = "rgb(0,255,0)";
  for (const p of pieces) {
    g.lineWidth = 8;
    p("patch");
  }
  g.filter = "none";
  g.strokeStyle = g.fillStyle = "rgb(255,0,0)";
  for (const p of pieces) p("ink");
  return c;
}

function outline(part: SVGGeometryElement) {
  const n = (name: string) => parseFloat(part.getAttribute(name) ?? "0") || 0;
  const p = new Path2D();
  switch (part.tagName) {
    case "path":
      return new Path2D(part.getAttribute("d") ?? "");
    case "circle":
      p.arc(n("cx"), n("cy"), n("r"), 0, Math.PI * 2);
      return p;
    case "ellipse":
      p.ellipse(n("cx"), n("cy"), n("rx"), n("ry"), 0, 0, Math.PI * 2);
      return p;
    case "rect":
      p.roundRect(n("x"), n("y"), n("width"), n("height"), n("rx") || n("ry"));
      return p;
    case "line":
      p.moveTo(n("x1"), n("y1"));
      p.lineTo(n("x2"), n("y2"));
      return p;
    default: {
      const at = (part.getAttribute("points") ?? "")
        .trim()
        .split(/[\s,]+/)
        .map(Number);
      for (let i = 0; i + 1 < at.length; i += 2) p.lineTo(at[i]!, at[i + 1]!);
      if (part.tagName === "polygon") p.closePath();
      return p;
    }
  }
}
