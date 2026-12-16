import { defineConfig } from "vite"
import { gui } from "@opencode/plugin/gui/vite"

// entry defaults to src/gui.tsx and outFile to dist/gui-experimental.cjs.
export default defineConfig({ plugins: [gui()] })
