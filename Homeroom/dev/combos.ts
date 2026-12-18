import { altFire } from "../src/automatic/scenes/powers";
import type { Combo } from "../src/automatic/audio/recipes";

// #combo=thunder etc. Run the same input on the real dashboard at 1240 x 940.
// The first selection gives Chrome time to link the existing shader programs.
export async function playCombo(name: Combo) {
  const wait = (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms));
  const key = (key: string) => window.dispatchEvent(new KeyboardEvent("keydown", { key }));
  let x = 454,
    y = 565;
  function pointer(type: string, px = x, py = y) {
    x = px;
    y = py;
    const target = type === "pointerdown" ? document.elementFromPoint(x, y) : window;
    target?.dispatchEvent(
      new PointerEvent(type, {
        pointerId: 1,
        pointerType: "mouse",
        isPrimary: true,
        clientX: x,
        clientY: y,
        button: 0,
        bubbles: true,
      }),
    );
  }
  const start = async (k: string) => {
    key(k);
    await wait(65);
    pointer("pointermove", x - 24, y);
    await wait(20);
    pointer("pointermove", x + 12, y);
    await wait(18);
    pointer("pointerdown", x + 12, y);
  };
  const mark = () => performance.mark("reaction");
  const strike = async () => {
    pointer("pointerup");
    key("2");
    await wait(90);
    if (name === "ball" || name === "thunder") mark();
    altFire(x, y);
  };
  await wait(450);
  key("1");
  await wait(1050);
  switch (name) {
    case "ball":
    case "thunder":
    case "collapse":
      await start("1");
      await wait(570);
      if (name === "collapse") {
        key("6");
        await wait(930);
        pointer("pointermove", 600, 562);
        mark();
        key("7");
      } else {
        if (name === "thunder") {
          key("3");
          await wait(340);
        }
        await strike();
      }
      break;
    case "static":
    case "recall":
      if (name === "static") {
        await start("3");
        await wait(730);
      }
      await strike();
      await wait(500);
      if (name === "static") {
        performance.clearMarks("reaction");
        mark();
        await start("6");
      } else {
        altFire(643, 430);
        await wait(475);
        altFire(787, 550);
        await wait(440);
        key("5");
        await wait(80);
        performance.clearMarks("reaction");
        mark();
        altFire(620, 530);
      }
      break;
    case "freeze":
    case "spall":
    case "maelstrom":
      await start("3");
      await wait(1190);
      if (name === "spall") {
        key("4");
        await wait(1020);
        pointer("pointerup");
        key("6");
        await wait(110);
        mark();
        pointer("pointerdown");
        await wait(58);
        pointer("pointerup");
      } else {
        mark();
        key(name === "freeze" ? "4" : "7");
      }
      break;
    case "halo":
      await start("4");
      await wait(1900);
      pointer("pointermove", 538, 560);
      mark();
      key("7");
      break;
    case "giveback":
      key("7");
      await wait(100);
      pointer("pointermove");
      key("g");
      await wait(3900);
      mark();
      await start("5");
      break;
    case "vortex":
      await start("6");
      await wait(520);
      mark();
      key("7");
      break;
  }
}
