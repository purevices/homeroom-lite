import { clips, type Clip } from "./clips";

export type Take = { buffer: AudioBuffer; start: number; length: number };
/** The click at the front of bank.mp3 belongs here; a decoder that pads the file moves it. */
const MARK = 1000;

/** The recordings, decoded once. Draws takes like a shuffled deck so none repeats back to back. */
export class Bank {
  private buffer?: AudioBuffer;
  private shift = 0;
  private decks = new Map<Clip, number[]>();
  private last = new Map<Clip, number>();
  private loading?: Promise<void>;

  get ready() {
    return !!this.buffer;
  }

  /** Needs no audio device, so it can run before the first click. */
  load() {
    this.loading ??= (async () => {
      const { default: data } = await import("./bank.mp3?inline");
      // desktop.html blocks data: fetches. Older WebViews lack the native decoder.
      const base64 = data.slice(data.indexOf(",") + 1);
      const bytes =
        "fromBase64" in Uint8Array && typeof Uint8Array.fromBase64 === "function"
          ? Uint8Array.fromBase64(base64)
          : Uint8Array.from(atob(base64), (c) => c.charCodeAt(0));
      const decoder = new OfflineAudioContext(1, 1, 44100);
      this.use(await decoder.decodeAudioData(bytes.buffer));
    })().catch(() => {
      // No recordings, no sound. The next click tries again.
      delete this.loading;
    });
    return this.loading;
  }

  use(buffer: AudioBuffer) {
    const front = buffer.getChannelData(0).subarray(0, 8000);
    const mark = front.findIndex((v) => Math.abs(v) > 0.4);
    this.shift = mark < 0 ? 0 : mark - MARK;
    this.buffer = buffer;
  }

  draw(clip: Clip): Take | undefined {
    if (!this.buffer) return;
    const takes = clips[clip];
    let deck = this.decks.get(clip);
    if (!deck?.length) {
      deck = takes.map((_, i) => i);
      for (let i = deck.length - 1; i > 0; i--) {
        const j = Math.floor(Math.random() * (i + 1));
        [deck[i], deck[j]] = [deck[j]!, deck[i]!];
      }
      // The next card is the last one: never the take that was just heard.
      if (deck.length > 1 && deck.at(-1) === this.last.get(clip)) deck.reverse();
      this.decks.set(clip, deck);
    }
    const pick = deck.pop()!;
    this.last.set(clip, pick);
    const [start, length] = takes[pick]!;
    return {
      buffer: this.buffer,
      start: (start + this.shift) / this.buffer.sampleRate,
      length: length / this.buffer.sampleRate,
    };
  }
}
