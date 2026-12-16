import tailwindcss from "@tailwindcss/vite";
import react from "@vitejs/plugin-react";
import { defineConfig } from "vite";

export default defineConfig({
  // Relative asset URLs let the same build load from WebView2's virtual
  // host and from the macOS app's WKWebView scheme handler.
  base: "./",
  plugins: [react(), tailwindcss()],
  build: {
    outDir: "dist/desktop",
    rollupOptions: { input: "desktop.html" },
  },
});
