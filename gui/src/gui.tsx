import { Plugin, Slot, Style } from "@opencode/plugin/gui"
import { UsageRing } from "./ring"
import css from "./ring.css?inline"

/**
 * Prototype: the header rings and their hover card in the desktop GUI plugin SDK, one Solid bundle.
 * It draws sample data; the real plugin will read its server half's usage.report RPC through ctx.client.
 */
export default Plugin.define({
  os: ["linux", "macos", "windows"],
  setup(ctx) {
    ctx.add(Style, css)
    // Same place the current plugin uses: the session header, beside the context meter.
    ctx.add(Slot, {
      at: "session.header",
      order: 40,
      render: () => <UsageRing />,
    })
  },
})
