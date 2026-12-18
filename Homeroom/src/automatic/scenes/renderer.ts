import type { ThemeId } from "../themes";
import { sceneWind } from "./powers";
import { whenIdle } from "./frames";
import { fragmentFor, layerFragment } from "./shaders";

const VERTEX = `#version 300 es
in vec2 aPos;
void main() { gl_Position = vec4(aPos, 0.0, 1.0); }`;

export type Shade = { x: number; y: number; width: number; height: number } | null;

/** One theme's scene on one canvas. Throws if WebGL2 or the shader is unavailable. */
export class SceneRenderer {
  private gl: WebGL2RenderingContext;
  private program: WebGLProgram;
  private buffer: WebGLBuffer | null = null;
  private complete: (sync?: boolean) => boolean;
  private u!: Record<
    "res" | "time" | "i" | "accent" | "shade" | "wind",
    WebGLUniformLocation | null
  >;
  accent: [number, number, number] = [0.5, 0.7, 1];
  shade: Shade = null;
  private wind = 0;
  private last = 0;
  private box?: DOMRect;

  constructor(
    private canvas: HTMLCanvasElement,
    theme: ThemeId,
    options: { keepPixels?: boolean } = {},
  ) {
    const gl = canvas.getContext("webgl2", {
      antialias: false,
      alpha: false,
      depth: false,
      premultipliedAlpha: false,
      preserveDrawingBuffer: options.keepPixels ?? false,
      powerPreference: "low-power",
    });
    if (!gl) throw new Error("WebGL2 is unavailable");
    this.gl = gl;
    this.program = link(gl, VERTEX, fragmentFor(theme));
    this.complete = completion(gl, this.program);
  }
  ready(sync = false) {
    if (this.u) return true;
    if (!this.complete(sync)) return false;
    const { gl, program } = this;
    gl.useProgram(program);
    const buffer = (this.buffer = gl.createBuffer());
    gl.bindBuffer(gl.ARRAY_BUFFER, buffer);
    gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([-1, -1, 3, -1, -1, 3]), gl.STATIC_DRAW);
    const position = gl.getAttribLocation(this.program, "aPos");
    gl.enableVertexAttribArray(position);
    gl.vertexAttribPointer(position, 2, gl.FLOAT, false, 0, 0);
    const at = (name: string) => gl.getUniformLocation(this.program, name);
    this.u = {
      res: at("uRes"),
      time: at("uTime"),
      i: at("uI"),
      accent: at("uAccent"),
      shade: at("uShade"),
      wind: at("uWind"),
    };
    return true;
  }

  render(time: number, intensity: number) {
    const { gl, canvas } = this;
    gl.viewport(0, 0, canvas.width, canvas.height);
    gl.uniform2f(this.u.res, canvas.width, canvas.height);
    gl.uniform1f(this.u.time, time);
    gl.uniform1f(this.u.i, intensity);
    if (this.u.wind) {
      const now = performance.now();
      if (!intensity || !this.box) this.box = canvas.getBoundingClientRect();
      const target = intensity ? sceneWind(this.box, now) : 0;
      this.wind = intensity
        ? this.wind + (target - this.wind) * (1 - Math.exp(-Math.min(50, now - this.last) / 200))
        : 0;
      this.last = now;
      gl.uniform1f(this.u.wind, this.wind);
    }
    gl.uniform3f(this.u.accent, ...this.accent);
    const s = this.shade;
    // WebGL counts y from the bottom of the canvas.
    if (s) gl.uniform4f(this.u.shade, s.x, canvas.height - s.y - s.height, s.width, s.height);
    else gl.uniform4f(this.u.shade, 0, 0, 0, 0);
    gl.drawArrays(gl.TRIANGLES, 0, 3);
  }

  dispose() {
    this.gl.useProgram(null);
    this.gl.deleteBuffer(this.buffer);
    this.gl.deleteProgram(this.program);
  }

  /** Gives the context back. Only for a canvas that is gone: the same canvas can't get another. */
  release() {
    this.gl.getExtension("WEBGL_lose_context")?.loseContext();
  }
}

export type LayerInput = {
  time: number;
  intensity: number;
  /** 0..1 RGB. */
  accent: readonly [number, number, number];
  /** Cursor x and y in CSS px from the strip's top left, and its strength 0..1. */
  pointer: readonly [number, number, number];
  /** Effects settings as factors: amount, size, wind (-1..1), randomness (1 as designed). */
  tune: readonly [number, number, number, number];
};

/**
 * A see-through shader strip for the effects layer, drawn on its own small canvas that the layer
 * copies in. Throws if WebGL2 or the shader is unavailable.
 */
export class LayerRenderer {
  private program: WebGLProgram;
  readonly canvas = document.createElement("canvas");
  private gl: WebGL2RenderingContext;
  private buffer: WebGLBuffer | null = null;
  private complete: (sync?: boolean) => boolean;
  private u!: Record<
    "res" | "size" | "time" | "i" | "accent" | "pointer" | "tune",
    WebGLUniformLocation | null
  >;

  constructor(body: string) {
    const gl = this.canvas.getContext("webgl2", {
      antialias: false,
      alpha: true,
      depth: false,
      premultipliedAlpha: true,
      powerPreference: "low-power",
    });
    if (!gl) throw new Error("WebGL2 is unavailable");
    this.gl = gl;
    this.program = link(gl, VERTEX, layerFragment(body));
    this.complete = completion(gl, this.program);
  }
  ready() {
    if (this.u) return true;
    if (!this.complete()) return false;
    const { gl, program } = this;
    gl.useProgram(program);
    const buffer = (this.buffer = gl.createBuffer());
    gl.bindBuffer(gl.ARRAY_BUFFER, buffer);
    gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([-1, -1, 3, -1, -1, 3]), gl.STATIC_DRAW);
    const position = gl.getAttribLocation(program, "aPos");
    gl.enableVertexAttribArray(position);
    gl.vertexAttribPointer(position, 2, gl.FLOAT, false, 0, 0);
    const at = (name: string) => gl.getUniformLocation(program, name);
    this.u = {
      res: at("uRes"),
      size: at("uSize"),
      time: at("uTime"),
      i: at("uI"),
      accent: at("uAccent"),
      pointer: at("uPointer"),
      tune: at("uTune"),
    };
    return true;
  }

  /** Draws a width x height CSS px strip at scale device px per CSS px. */
  render(width: number, height: number, scale: number, input: LayerInput) {
    const { gl, canvas } = this;
    const pw = Math.max(1, Math.round(width * scale));
    const ph = Math.max(1, Math.round(height * scale));
    if (canvas.width !== pw || canvas.height !== ph) {
      canvas.width = pw;
      canvas.height = ph;
    }
    gl.viewport(0, 0, pw, ph);
    gl.uniform2f(this.u.res, pw, ph);
    gl.uniform2f(this.u.size, width, height);
    gl.uniform1f(this.u.time, input.time);
    gl.uniform1f(this.u.i, input.intensity);
    gl.uniform3f(this.u.accent, ...input.accent);
    gl.uniform3f(this.u.pointer, ...input.pointer);
    gl.uniform4f(this.u.tune, ...input.tune);
    gl.drawArrays(gl.TRIANGLES, 0, 3);
  }

  dispose() {
    this.gl.getExtension("WEBGL_lose_context")?.loseContext();
  }
}

/** A layer renderer, or null (logged) where WebGL2 or the shader fails; callers fall back to particles. */
export function tryLayer(body: string) {
  try {
    return new LayerRenderer(body);
  } catch (error) {
    console.error("Effects layer:", error);
    return null;
  }
}

function link(gl: WebGL2RenderingContext, vertex: string, fragment: string) {
  const compile = (type: number, source: string) => {
    const shader = gl.createShader(type)!;
    gl.shaderSource(shader, source);
    gl.compileShader(shader);
    return shader;
  };
  const program = gl.createProgram()!;
  for (const shader of [compile(gl.VERTEX_SHADER, vertex), compile(gl.FRAGMENT_SHADER, fragment)]) {
    gl.attachShader(program, shader);
    gl.deleteShader(shader);
  }
  gl.linkProgram(program);
  return program;
}

/** The theme's --accent as 0..1 RGB, read from tokens.css through any element in that theme. */
export function accentOf(theme: ThemeId): [number, number, number] {
  const probe = document.createElement("span");
  probe.setAttribute("data-theme", theme);
  probe.style.display = "none";
  document.body.append(probe);
  const hex = getComputedStyle(probe).getPropertyValue("--scene-accent").trim();
  probe.remove();
  const m = /^#?([0-9a-f]{2})([0-9a-f]{2})([0-9a-f]{2})$/i.exec(hex);
  if (!m) return [0.55, 0.7, 0.97];
  return [1, 2, 3].map((i) => parseInt(m[i]!, 16) / 255) as [number, number, number];
}

/** A typical moment of each scene, for stills. */
export const STILL_TIME: Record<ThemeId, number> = {
  rain: 23.4,
  fire: 11.2,
  snow: 40.5,
  aurora: 64,
  fireflies: 17.3,
  sakura: 9.6,
  ocean: 30.2,
  storm: 47.8,
  "night-sky": 15.7,
  desert: 21.1,
};

function completion(gl: WebGL2RenderingContext, program: WebGLProgram) {
  const ext = gl.getExtension("KHR_parallel_shader_compile");
  let idle = false;
  if (!ext)
    whenIdle(() => {
      idle = true;
    }, 500);
  return (sync = false) => {
    if (!sync && (ext ? !gl.getProgramParameter(program, ext.COMPLETION_STATUS_KHR) : !idle))
      return false;
    if (!gl.getProgramParameter(program, gl.LINK_STATUS))
      throw new Error(gl.getProgramInfoLog(program) ?? "Link failed");
    return true;
  };
}
