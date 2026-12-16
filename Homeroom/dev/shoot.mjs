// Builds dev/mock.html into one self-contained HTML file and screenshots it
// with headless Edge. Usage: node dev/shoot.mjs <outDir>
import { build } from "vite";
import react from "@vitejs/plugin-react";
import tailwindcss from "@tailwindcss/vite";
import { readFileSync, writeFileSync, readdirSync, rmSync } from "node:fs";
import { execFileSync } from "node:child_process";
import { join, resolve } from "node:path";

const out = resolve(process.argv[2] ?? "dist/mock");
const root = resolve(import.meta.dirname, "..");
await build({
  root,
  configFile: false,
  base: "./",
  logLevel: "warn",
  plugins: [react(), tailwindcss()],
  build: {
    outDir: join(out, "build"),
    emptyOutDir: true,
    assetsInlineLimit: 1e8,
    rollupOptions: { input: join(root, "dev/mock.html"), treeshake: { moduleSideEffects: true } },
  },
});

const dir = join(out, "build");
let html = readFileSync(join(dir, "dev/mock.html"), "utf8");
const assets = join(dir, "assets");
for (const f of readdirSync(assets)) {
  const body = readFileSync(join(assets, f), "utf8");
  if (f.endsWith(".css"))
    html = html.replace(new RegExp(`<link[^>]+${f}[^>]*>`), () => `<style>${body}</style>`);
  if (f.endsWith(".js"))
    html = html.replace(
      new RegExp(`<script[^>]+${f}[^>]*></script>`),
      () => `<script type="module">${body.replaceAll("</script", "<\\/script")}</script>`,
    );
}
const font = readFileSync(join(root, "public/fonts/Inter-Latin.woff2")).toString("base64");
html = html.replace(
  "</head>",
  `<style>@font-face{font-family:Inter;src:url(data:font/woff2;base64,${font}) format("woff2");font-weight:400 800}</style></head>`,
);
const page = join(out, "mock.html");
writeFileSync(page, html);

const edge = "C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe";
// name, hash options (see dev/mock-webview.ts), width, height. The desktop window renders at 1240x940.
const shots = process.argv[3]
  ? JSON.parse(process.argv[3])
  : [
      ["home-next", "#at=1-06:20", 1240, 940],
      ["home-live", "#at=2-10:30", 1240, 940],
      ["home-rain", "#at=3-13:05&theme=rain", 1240, 940],
      ["teams", "#page=teams&at=1-06:20", 1240, 940],
      ["settings", "#page=settings&at=1-06:20&theme=rain", 1240, 940],
    ];
const profile = join(out, "edge-profile");
for (const [name, hash, w, h, budget = 4000] of shots) {
  rmSync(profile, { recursive: true, force: true });
  execFileSync(
    edge,
    [
      "--headless=new",
      `--user-data-dir=${profile}`,
      "--no-first-run",
      "--disable-gpu",
      "--use-angle=swiftshader",
      "--enable-unsafe-swiftshader",
      "--hide-scrollbars",
      "--force-dark-mode",
      `--window-size=${w},${h}`,
      `--virtual-time-budget=${budget}`,
      `--screenshot=${join(out, name + ".png")}`,
      "file:///" + page.replaceAll("\\", "/") + hash,
    ],
    { stdio: "ignore" },
  );
  console.log(join(out, name + ".png"));
}
