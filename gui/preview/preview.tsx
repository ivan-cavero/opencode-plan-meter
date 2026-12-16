import { render } from "solid-js/web"
import { SAMPLE, MANY } from "../src/data"
import { UsageRing } from "../src/ring"
import css from "../src/ring.css?inline"

// A standalone page: the rings inside a fake session header that hides its overflow, which is the exact
// shape the real header has. If the card shows past the header's box, position: fixed survives it.
const style = document.createElement("style")
style.textContent = css
document.head.append(style)

document.body.innerHTML = `
  <style>
    body { margin: 0; font: 13px/1.45 system-ui, sans-serif; background: #16161a; color: #e9e9ee; }
    .chrome { padding: 18px 24px; }
    .header { display: flex; align-items: center; justify-content: flex-end; gap: 12px;
      height: 44px; padding: 0 16px; overflow: hidden; background: #1d1d22;
      border-bottom: 1px solid #2a2a31; }
    .body { padding: 18px 24px; opacity: 0.55; }
  </style>
  <div class="chrome">
    <p>Fake session header, 44pt tall with overflow hidden:</p>
    <div class="header" id="header"></div>
    <div class="body">
      <p>Body text under the header, to show the card floats above it.</p>
      <p>Lorem ipsum dolor sit amet, consectetur adipiscing elit, sed do eiusmod tempor incididunt ut labore
      et dolore magna aliqua. Ut enim ad minim veniam, quis nostrud exercitation ullamco laboris nisi ut
      aliquip ex ea commodo consequat.</p>
      <p>Duis aute irure dolor in reprehenderit in voluptate velit esse cillum dolore eu fugiat nulla
      pariatur. Excepteur sint occaecat cupidatat non proident, sunt in culpa qui officia deserunt mollit
      anim id est laborum.</p>
    </div>
  </div>
`

const header = document.getElementById("header")!
render(() => <UsageRing report={location.search.includes("many") ? MANY : SAMPLE} />, header)

// Exposed for the test harness: opens the card without a pointer.
Object.assign(window, { openCard: () => (header.querySelector(".pm-ring") as HTMLElement | null)?.dispatchEvent(new PointerEvent("pointerenter", { bubbles: true })) })
