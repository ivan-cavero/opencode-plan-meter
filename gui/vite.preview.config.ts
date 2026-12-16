import { defineConfig } from "vite"
import solid from "vite-plugin-solid"

// A plain page for the prototype, with the app's own bundle left out: no gui() preset here.
export default defineConfig({
  root: "preview",
  plugins: [solid()],
  build: { outDir: "../dist-preview", emptyOutDir: true },
})
