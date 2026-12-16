import { createSignal, For, Show } from "solid-js"
import type { JSX } from "solid-js"
import { SAMPLE, ringWindows, toneFor, type Account, type Report, type Window } from "./data"

// One concentric arc pair, as the current plugin draws with ui.progressCircle: 18pt outside for the 5-hour
// window and 10pt inside for the weekly one.
function Arc(props: { size: number; strokeWidth: number; pct: number; style?: JSX.CSSProperties }) {
  const radius = () => (props.size - props.strokeWidth) / 2
  const circumference = () => 2 * Math.PI * radius()
  const used = () => circumference() * (Math.min(100, Math.max(0, props.pct)) / 100)
  const center = () => props.size / 2
  return (
    <svg
      width={props.size}
      height={props.size}
      viewBox={`0 0 ${props.size} ${props.size}`}
      style={props.style}
    >
      <circle
        cx={center()}
        cy={center()}
        r={radius()}
        fill="none"
        stroke="color-mix(in srgb, currentColor 16%, transparent)"
        stroke-width={props.strokeWidth}
      />
      <circle
        cx={center()}
        cy={center()}
        r={radius()}
        fill="none"
        stroke={toneFor(props.pct)}
        stroke-width={props.strokeWidth}
        stroke-dasharray={`${used()} ${circumference()}`}
      />
    </svg>
  )
}

function Mark(props: { account: Account }) {
  const pair = () => ringWindows(props.account)
  const five = () => pair()[0]
  const week = () => pair()[1]
  return (
    <span class="pm-mark">
      <span
        style={{
          width: "9px",
          height: "9px",
          "border-radius": "50%",
          background: props.account.color ?? "currentColor",
          opacity: 0.9,
        }}
      />
      <span style={{ position: "relative", display: "inline-flex", width: "18px", height: "18px" }}>
        <Show when={five() || week()}>
          <Arc size={18} strokeWidth={2} pct={(five() ?? week())?.usedPct ?? 0} />
        </Show>
        <Show when={five() && week()}>
          <Arc
            size={10}
            strokeWidth={2}
            pct={week()!.usedPct}
            style={{ position: "absolute", top: "4px", left: "4px" }}
          />
        </Show>
      </span>
    </span>
  )
}

function Meter(props: { accountId: string; window: Window }) {
  const pct = () => Math.min(100, Math.max(0, props.window.usedPct))
  return (
    <div class="pm-meter">
      <div class="pm-meter-head">
        <span>{props.window.label}</span>
        <span>{Math.round(100 - pct())}% left</span>
      </div>
      <div class="pm-meter-track">
        <div
          class="pm-meter-fill"
          style={{ width: `${pct()}%`, background: toneFor(pct()) }}
        />
      </div>
    </div>
  )
}

function Card(props: {
  left: number
  top: number
  report: Report
  onEnter: () => void
  onLeave: () => void
}) {
  return (
    <div
      class="pm-card"
      style={{ left: `${props.left}px`, top: `${props.top}px` }}
      onPointerEnter={props.onEnter}
      onPointerLeave={props.onLeave}
      role="dialog"
      aria-label="Plan usage"
    >
      <For each={props.report.accounts}>
        {(account) => (
          <>
            <div class="pm-row">
              <span
                style={{
                  width: "9px",
                  height: "9px",
                  "border-radius": "50%",
                  background: account.color ?? "currentColor",
                }}
              />
              <span class="pm-name">{account.label}</span>
              <Show when={account.planLabel}>
                <span class="pm-pill">{account.planLabel}</span>
              </Show>
            </div>
            <For each={account.windows}>
              {(window) => <Meter accountId={account.id} window={window} />}
            </For>
          </>
        )}
      </For>
      <div class="pm-actions">
        <span style={{ opacity: 0.6 }}>Prototype: sample data, the server report replaces it.</span>
      </div>
    </div>
  )
}

/**
 * The rings and their card. The card is drawn with position: fixed and placed from the ring's own rect, so
 * the header's own overflow cannot clip it. Opening on hover follows the current plugin: leaving the ring
 * keeps it for a moment, and entering the card keeps it open.
 */
export function UsageRing(props: { report?: Report } = {}) {
  const report = () => props.report ?? SAMPLE
  const [open, setOpen] = createSignal(false)
  const [at, setAt] = createSignal({ left: 0, top: 0 })
  let anchor: HTMLDivElement | undefined
  let overRing = false
  let overCard = false

  // Place the card under the ring, and under any clipping box between them, so it never covers the
  // header row it was opened from.
  const place = () => {
    if (!anchor) return
    const rect = anchor.getBoundingClientRect()
    let top = rect.bottom
    let node = anchor.parentElement
    while (node && node !== document.body) {
      const overflow = window.getComputedStyle(node).overflowY
      if (overflow === "hidden" || overflow === "clip") {
        top = Math.max(top, node.getBoundingClientRect().bottom)
      }
      node = node.parentElement
    }
    const width = 320
    const left = Math.max(8, Math.min(rect.right - width, window.innerWidth - width - 8))
    setAt({ left, top: top + 6 })
  }

  const show = () => {
    place()
    setOpen(true)
  }

  const closeSoon = () => {
    window.setTimeout(() => {
      if (!overRing && !overCard) setOpen(false)
    }, 450)
  }

  return (
    <div style={{ position: "relative", display: "inline-flex" }}>
      <div
        ref={anchor}
        class="pm-ring"
        data-open={open() ? "true" : "false"}
        role="button"
        tabindex={0}
        aria-label="Plan usage"
        aria-expanded={open() ? "true" : "false"}
        onKeyDown={(event) => {
          if (event.key !== "Enter" && event.key !== " ") return
          event.preventDefault()
          setOpen(!open())
          if (open()) place()
        }}
        onPointerEnter={() => {
          overRing = true
          show()
        }}
        onPointerLeave={() => {
          overRing = false
          closeSoon()
        }}
        onClick={() => {
          setOpen(!open())
          if (open()) place()
        }}
      >
        <For each={report().accounts}>{(account) => <Mark account={account} />}</For>
      </div>
      <Show when={open()}>
        <Card
          left={at().left}
          top={at().top}
          report={report()}
          onEnter={() => {
            overCard = true
          }}
          onLeave={() => {
            overCard = false
            closeSoon()
          }}
        />
      </Show>
    </div>
  )
}
