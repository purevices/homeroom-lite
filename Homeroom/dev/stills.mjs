import { build } from "vite";
import { execFileSync } from "node:child_process";
import { mkdtempSync, mkdirSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { pathToFileURL } from "node:url";

// Run from Homeroom with node dev/stills.mjs.
const dir = mkdtempSync(join(tmpdir(), "hr-art-"));
const [bundle] = await build({
  configFile: false,
  publicDir: false,
  build: {
    write: false,
    lib: { entry: "src/automatic/scenes/renderer.ts", formats: ["iife"], name: "Scenes" },
  },
});
const js = bundle.output[0].code;
const css = (await import("node:fs")).readFileSync("src/styles/tokens.css", "utf8");
const page = join(dir, "art.html");
writeFileSync(
  page,
  `<style>${css}</style><body><script>${js}
const images={};
for(const [theme,time] of Object.entries(Scenes.STILL_TIME)){
const canvas=document.createElement("canvas");
const r=new Scenes.SceneRenderer(canvas,theme,{keepPixels:true});
r.ready(true);
r.accent=Scenes.accentOf(theme);
for(const [w,h] of [[384,216],[1280,560]]){
canvas.width=w;canvas.height=h;r.render(time,0.8);
images[theme+"-"+w]=canvas.toDataURL().split(",")[1];
}
r.dispose();
}
document.body.textContent=JSON.stringify(images);
</script>`,
);
const html = execFileSync(
  process.env.CHROME ?? "C:/Program Files/Google/Chrome/Application/chrome.exe",
  [
    "--headless",
    "--no-first-run",
    "--user-data-dir=" + dir,
    "--dump-dom",
    pathToFileURL(page).href,
  ],
  { encoding: "utf8", timeout: 50000, maxBuffer: 32e6 },
);
const images = JSON.parse(html.match(/<body>(.*?)<\/body>/s)[1]);
mkdirSync("src/automatic/stills", { recursive: true });
for (const [id, data] of Object.entries(images))
  writeFileSync("src/automatic/stills/" + id + ".png", Buffer.from(data, "base64"));
