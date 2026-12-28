// Usage panel: reads the server plugin's RPC (usage.report) and draws one card per account.
// Credentials never reach this half: the server part reads them and returns only numbers.
const plugin = require("@opencode/plugin");
const ui = require("@opencode/ui");

const REFRESH_SECONDS = 60;
const RING_ORDER = -100;
// The header card stops growing here and scrolls instead, so a long account list never runs off screen.
const CARD_MAX_H = 340;

function finite(n) {
    return typeof n === "number" && n === n && n !== Infinity && n !== -Infinity;
}

function toNumber(value, fallback) {
    if (finite(value)) return value;
    if (typeof value === "string" && value !== "") {
        const n = Number(value);
        return finite(n) ? n : fallback;
    }
    return fallback;
}

function clamp(value, lo, hi) {
    return Math.min(hi, Math.max(lo, value));
}

// Days since 1970-01-01 for a civil date (Howard Hinnant's algorithm), so ISO instants parse in UTC.
function daysFromCivil(y, m, d) {
    if (m <= 2) y -= 1;
    const era = Math.floor((y >= 0 ? y : y - 399) / 400);
    const yoe = y - era * 400;
    const mp = (m + 9) % 12;
    const doy = Math.floor((153 * mp + 2) / 5) + d - 1;
    const doe = yoe * 365 + Math.floor(yoe / 4) - Math.floor(yoe / 100) + doy;
    return era * 146097 + doe - 719468;
}

function parseIso(value) {
    if (typeof value !== "string" || value.length < 19) return null;
    if (value.charAt(4) !== "-" || value.charAt(7) !== "-" || value.charAt(10) !== "T"
        || value.charAt(13) !== ":" || value.charAt(16) !== ":") {
        return null;
    }
    const y = Number(value.slice(0, 4));
    const mo = Number(value.slice(5, 7));
    const d = Number(value.slice(8, 10));
    const h = Number(value.slice(11, 13));
    const mi = Number(value.slice(14, 16));
    const se = Number(value.slice(17, 19));
    if (!finite(y) || !finite(mo) || !finite(d) || !finite(h) || !finite(mi) || !finite(se)) return null;
    return daysFromCivil(y, mo, d) * 86400 + h * 3600 + mi * 60 + se;
}

function untilText(iso, nowSeconds) {
    const at = parseIso(iso);
    if (at == null) return "Reset time not reported";
    const diff = at - nowSeconds;
    if (diff <= 0) return "Resetting now";
    const minutes = Math.floor(diff / 60);
    const days = Math.floor(minutes / 1440);
    const hours = Math.floor((minutes % 1440) / 60);
    const mins = minutes % 60;
    if (days > 0) return "Resets in " + days + "d " + hours + "h";
    if (hours > 0) return "Resets in " + hours + "h " + mins + "m";
    return "Resets in " + Math.max(1, mins) + "m";
}

function toneColor(used) {
    if (used >= 90) return "status-danger";
    if (used >= 70) return "status-warning";
    return "status-success";
}

function money(n) {
    if (n < -0.005) return "-$" + (-n).toFixed(2);
    if (n < 0.005) return "$0.00";
    return "$" + n.toFixed(2);
}

// Credits are not money: group thousands, keep at most one decimal ("12,842.4").
/** A monthly price with its own currency symbol; cards never convert between currencies. */
function costMoney(cost) {
    if (cost == null || cost.amount == null) return "";
    const sym = cost.currency === "EUR" ? "€" : cost.currency === "USD" ? "$" : String(cost.currency) + " ";
    const amount = Number.isInteger(cost.amount) ? String(cost.amount) : Number(cost.amount).toFixed(2);
    return sym + amount;
}

/** Compact token/request counts for a limitless plan's "spent" row. */
function fmtCount(n) {
    const value = toNumber(n, 0);
    if (value >= 1e9) return (value / 1e9).toFixed(2) + "B";
    if (value >= 1e6) return (value / 1e6).toFixed(2) + "M";
    if (value >= 1e3) return Math.round(value / 1e3) + "k";
    return String(Math.round(value));
}

/** "spent / total", where an absent total is the plan's infinity. */
function counterText(counter) {
    const spent = counter.unit === "usd" ? money(toNumber(counter.value, 0)) : fmtCount(counter.value);
    const total = counter.total != null ? (counter.unit === "usd" ? money(toNumber(counter.total, 0)) : fmtCount(counter.total)) : "∞";
    return spent + " / " + total;
}

function fmtCredits(n) {
    const parts = Math.abs(n).toFixed(1).split(".");
    parts[0] = parts[0].replace(/\B(?=(\d{3})+(?!\d))/g, ",");
    const body = parts[1] === "0" ? parts[0] : parts.join(".");
    return n < 0 ? "-" + body : body;
}

// Percent points, with one decimal above 1 and two below, so a monthly budget's 0.04% is not "0%".
function fmtPct(n) {
    if (!finite(n)) return "—";
    const abs = Math.abs(n);
    const digits = abs > 0 && abs < 1 ? 2 : 1;
    let text = abs.toFixed(digits);
    if (text.indexOf(".") >= 0) text = text.replace(/\.?0+$/, "");
    return (n < -0.0001 ? "−" : "") + text + "%";
}

// What the day says about the pace: over today is the urgent one, then ahead or behind the even line.
function paceStatus(pace) {
    const todayLeft = toNumber(pace.todayLeft, 0);
    const ahead = toNumber(pace.ahead, 0);
    const daily = Math.max(0.01, toNumber(pace.dailyAllowance, 0));
    if (todayLeft < -0.05) return { text: "Over today", color: "status-danger" };
    if (ahead > 0.05) {
        return { text: fmtPct(ahead) + " over pace", color: ahead > daily * 0.5 ? "status-danger" : "status-warning" };
    }
    if (ahead < -0.05) return { text: fmtPct(-ahead) + " saved", color: "status-success" };
    return { text: "On pace", color: "status-success" };
}

// Seven columns sharing the card width, each day's spend relative to that day's share of the window.
// A normal day fills the strip, an over day goes red.
function paceHistory(pace, key) {
    const days = pace.history != null ? pace.history : [];
    if (days.length === 0) return null;
    const bars = [];
    for (let i = 0; i < days.length; i++) {
        const day = days[i];
        const spent = Math.max(0, toNumber(day.spent, 0));
        const planned = Math.max(0, toNumber(day.planned, 0));
        const ratio = planned > 0 ? spent / planned : spent > 0 ? 1 : 0;
        const h = spent <= 0 ? 2 : clamp(Math.round(ratio * 22), 2, 22);
        const fill = spent <= 0
            ? "surface-3"
            : spent > planned * 1.25
                ? "status-danger"
                : spent > planned + 0.05
                    ? "status-warning"
                    : "status-success";
        bars.push(ui.col({ key: "ph:" + key + ":" + String(day.date), grow: 1, gap: 3, align: "center" }, [
            ui.box({ h: 22 - h }),
            ui.box({ w: "full", h: h, radius: 2, fill: fill }),
            ui.text(day.label != null ? day.label : "", { size: 10, color: day.today === true ? "text-strong" : "text-weaker" }),
        ]));
    }
    return ui.row({ key: "pace-history:" + key, gap: 5, align: "end" }, bars);
}

/**
 * The daily budget under a long window: a quiet strip inside the account card, using the card's own
 * label and number sizes. Today's remaining budget, the safe daily pace and tomorrow's budget sit
 * in three columns, above a seven-day strip of daily spend against the even plan.
 */
function paceBlock(pace, key) {
    const status = paceStatus(pace);
    const left = toNumber(pace.todayLeft, 0);
    const safe = Math.max(0, toNumber(pace.safePace, 0));
    const tomorrow = toNumber(pace.tomorrowBudget, 0);
    const daysLeft = Math.max(0, toNumber(pace.daysLeft, 0));
    const over = left < -0.05;
    const none = !over && left <= 0.05;
    const todayValue = over ? fmtPct(-left) : none ? "0%" : fmtPct(left);
    const todayLabel = over ? "over today" : "left today";
    const todayColor = over || none ? "status-danger" : "text-strong";
    const safeValue = fmtPct(safe);
    const tomorrowValue = tomorrow <= 0.05 ? "0%" : fmtPct(tomorrow);
    const tomorrowLabel = daysLeft < 1.95 ? "until reset" : "tomorrow";
    const tomorrowColor = tomorrow <= 0.05 ? "status-danger" : "text-strong";
    const stat = (value, label, color) => ui.col({ grow: 1, gap: 1 }, [
        ui.text(value, { size: 13, weight: "semibold", tabular: true, color: color }),
        ui.text(label, { size: 11, color: "text-weaker" }),
    ]);
    const children = [
        ui.divider({ key: "pace-div:" + key }),
        ui.row({ align: "center", gap: 8 }, [
            ui.text("Daily budget", { size: 12, color: "text-weak", grow: 1 }),
            ui.text(status.text, { size: 12, weight: "semibold", color: status.color }),
        ]),
        ui.row({ gap: 8 }, [
            stat(todayValue, todayLabel, todayColor),
            stat(safeValue, "safe per day", "text-strong"),
            stat(tomorrowValue, tomorrowLabel, tomorrowColor),
        ]),
    ];
    const history = paceHistory(pace, key);
    if (history != null) children.push(history);
    return ui.col({ key: "pace:" + key, mt: 6, gap: 6 }, children);
}

// The one-line version for the header card, where a full block would make the list too tall.
function paceLine(pace, key) {
    const left = toNumber(pace.todayLeft, 0);
    const safe = Math.max(0, toNumber(pace.safePace, 0));
    const head = left < -0.05
        ? fmtPct(-left) + " over today"
        : left <= 0.05 ? "No budget left today" : fmtPct(left) + " left today";
    const tail = safe >= 99.5 ? "use it all" : fmtPct(safe) + "%/day";
    const color = left < -0.05 ? "status-danger" : toNumber(pace.ahead, 0) > 0.5 ? "status-warning" : "text-weak";
    return ui.text(head + " · " + tail, { key: "pace-line:" + key, size: 10, color: color, mt: 1, tabular: true });
}

function meter(key, w, width, nowSeconds, paceMode) {
    const used = clamp(toNumber(w.usedPct, 0), 0, 100);
    const left = Math.floor(100 - used);
    // A numeric width draws in points; "full" lets the meter take its parent's width, for a card in a column.
    const track = width === "full" ? "full" : width;
    const fillW = width === "full" ? String(Math.max(0, Math.floor(used)) ) + "%" : Math.max(0, Math.floor(width * used / 100));
    const children = [
        ui.row({ align: "center" }, [
            ui.text(w.label != null ? w.label : "Limit", { size: 12, color: "text-weak", grow: 1, truncate: true }),
            ui.text("{1}% left", { size: 12, weight: "semibold", tabular: true }, left),
        ]),
        ui.box({ w: track, h: 6, radius: 3, fill: "surface-3", clip: true }, [
            ui.box({ w: fillW, h: 6, radius: 3, fill: toneColor(used) }),
        ]),
        ui.text(untilText(w.resetsAt, nowSeconds), { size: 11, color: "text-weaker" }),
    ];
    if (w.pace != null && paceMode === "full") children.push(paceBlock(w.pace, key));
    else if (w.pace != null && paceMode === "line") children.push(paceLine(w.pace, key));
    return ui.col({ key: key, gap: 4, mt: 10 }, children);
}

/**
 * One account's card. The rename wiring is null outside the Plans panel; there it carries the panel's
 * single name editor and the handlers that start, save and cancel editing.
 */
function card(account, width, nowSeconds, rename, opts) {
    // Icon and tint come from the server (see PROVIDERS), so a new provider needs no change here.
    const iconColor = account.color != null ? ui.hex(account.color) : "text-strong";
    const inner = width === "full" ? "full" : Math.max(80, width - 24);
    const key = String(account.provider) + ":" + String(account.id);
    const editing = rename != null && rename.editing === key;
    const name = account.label != null ? account.label : String(account.id);
    const icon = account.icon != null ? ui.icon(account.icon, { size: 16, color: iconColor }) : ui.spacer({ w: 0 });
    const children = [];
    if (editing) {
        children.push(ui.col({ key: "name-edit:" + key, gap: 6 }, [
            ui.row({ align: "center", gap: 8 }, [
                icon,
                ui.field({
                    key: "name-field", editor: rename.editor, placeholder: "Account name",
                    size: "small", grow: 1, onSubmit: rename.onSubmit,
                }),
            ]),
            ui.row({ gap: 6 }, [
                ui.button({ text: "Save", variant: "primary", size: "small", onPress: rename.onSave }),
                ui.button({ text: "Cancel", variant: "ghost", size: "small", onPress: rename.onCancel }),
            ]),
        ]));
    } else {
        children.push(ui.row({ key: "name-row:" + key, align: "center", gap: 8 }, [
            icon,
            ui.text(name, { size: 13, weight: "semibold", color: "text-strong", grow: 1, truncate: true }),
            account.planLabel != null ? ui.pill({ text: account.planLabel }) : ui.spacer({ w: 0 }),
            rename != null
                ? ui.iconButton({ icon: "edit", label: "Rename " + name, size: "small", onPress: rename.onStart })
                : ui.spacer({ w: 0 }),
        ]));
    }
    const ok = account.status === "ok";
    let statusLine;
    if (ok) {
        if (account.note != null) statusLine = account.note;
        else if (account.periodEnd != null) statusLine = "Period ends " + String(account.periodEnd).slice(0, 10);
        else statusLine = "Live";
    } else {
        statusLine = account.note != null ? account.note : "No reading";
    }
    children.push(ui.row({ align: "center", gap: 6, mt: 2 }, [
        ui.box({ w: 7, h: 7, radius: 4, fill: ok ? "status-success" : "status-danger" }),
        ui.text(statusLine, { size: 11, color: "text-weak", grow: 1, wrap: true }),
    ]));
    // The first long window carries the full daily budget block; any further ones get its one-line form.
    const showPace = opts != null && opts.pace === true;
    let paceBlocks = 0;
    const windows = account.windows != null ? account.windows : [];
    for (let i = 0; i < windows.length; i++) {
        const w = windows[i];
        const id = w.id != null ? w.id : i + 1;
        const paceMode = showPace && w.pace != null ? (paceBlocks === 0 ? "full" : "line") : null;
        children.push(meter(String(account.id) + ":" + String(id), w, inner, nowSeconds, paceMode));
        if (paceMode === "full") paceBlocks += 1;
    }
    // A plan without a cap has no percentages to draw: one line says it, then counters show what was spent.
    if (account.limitless === true) {
        children.push(ui.row({ align: "center", mt: 10 }, [
            ui.text("Unlimited", { size: 12, color: "text-weak", grow: 1 }),
            ui.pill({ text: "∞" }),
        ]));
    }
    const counters = account.counters != null ? account.counters : [];
    for (let i = 0; i < counters.length; i++) {
        const counter = counters[i];
        const row = ui.row({ align: "center", mt: 8 }, [
            ui.text(counter.label != null ? counter.label : counter.id, { size: 12, color: "text-weak", grow: 1 }),
            ui.text(counterText(counter), { size: 12, weight: "semibold", tabular: true }),
        ]);
        children.push(counter.detail != null
            ? ui.col({ gap: 1 }, [row, ui.text(counter.detail, { size: 11, color: "text-weaker", wrap: true })])
            : row);
    }
    if (account.cost != null) {
        const renews = account.renewsAt != null ? " · renews " + String(account.renewsAt).slice(0, 10) : "";
        children.push(ui.row({ align: "center", mt: 10 }, [
            ui.text("Monthly", { size: 12, color: "text-weak", grow: 1 }),
            ui.text(costMoney(account.cost) + renews, { size: 12, weight: "semibold", tabular: true }),
        ]));
    }
    if (account.balance != null) {
        const bal = account.balance;
        const isCredits = bal.unit === "credits";
        const avail = toNumber(bal.available, 0);
        // Credits read as "left / allowance credits"; money keeps the wallet format it had.
        const balValue = isCredits
            ? fmtCredits(avail) + (bal.limit != null ? " / " + fmtCredits(toNumber(bal.limit, avail)) : "") + " credits"
            : money(avail);
        children.push(ui.row({ align: "center", mt: 10 }, [
            ui.text(isCredits ? "Credits left" : "Wallet", { size: 12, color: "text-weak", grow: 1 }),
            ui.text(balValue, { size: 12, weight: "semibold", tabular: true }),
        ]));
    }
    return ui.col({ key: "card:" + String(account.id), pad: 12, radius: 10, fill: "surface-1", border: "border-weak" }, children);
}

// The two windows the ring draws for an account: 5-hour (outer) and weekly (inner).
function ringWindows(a) {
    let five = null;
    let week = null;
    const windows = a.windows != null ? a.windows : [];
    for (let i = 0; i < windows.length; i++) {
        const w = windows[i];
        if (five == null && w.shortLabel === "5h") five = w;
        else if (week == null && w.shortLabel === "wk") week = w;
    }
    if (five == null && week == null) {
        five = windows.length > 0 ? windows[0] : null;
        week = windows.length > 1 ? windows[1] : null;
    }
    return [five, week];
}

function peakUsed(a) {
    const pair = ringWindows(a);
    return Math.max(toNumber(pair[0] != null ? pair[0].usedPct : null, 0), toNumber(pair[1] != null ? pair[1].usedPct : null, 0));
}

// Accounts that have something to draw in a ring, in report order.
function ringAccounts(report) {
    const out = [];
    const accounts = report != null && report.accounts != null ? report.accounts : [];
    for (let i = 0; i < accounts.length; i++) {
        const a = accounts[i];
        if (a.configured === false) continue;
        const pair = ringWindows(a);
        if (pair[0] != null || pair[1] != null) out.push(a);
    }
    return out;
}

// The accounts the ring shows: the ones the user ticked, else (auto) the one with the fullest window.
// The second value is true in auto mode.
function shownAccounts(report, sel) {
    const eligible = ringAccounts(report);
    const ids = sel != null && sel.ids != null ? sel.ids : [];
    if (ids.length > 0) {
        const want = {};
        for (let i = 0; i < ids.length; i++) want[ids[i]] = true;
        const out = [];
        for (let i = 0; i < eligible.length; i++) {
            if (want[eligible[i].id]) out.push(eligible[i]);
        }
        if (out.length > 0) return [out, false];
    }
    let best = null;
    for (let i = 0; i < eligible.length; i++) {
        const a = eligible[i];
        if (best == null || peakUsed(a) > peakUsed(best)) best = a;
    }
    return [best != null ? [best] : [], true];
}

// What each card needs, what to run, and the steps an AI agent can follow. Everything the Add provider
// panel shows lives here, so one more provider is one more entry and no new code.
const PROVIDER_GUIDES = [
    {
        id: "opendesign",
        label: "OpenDesign",
        icon: "opendesign",
        summary: "Plan, 5-hour and weekly limits, wallet and billing period, read with the vela CLI that the app ships.",
        needs: [
            "The Open Design app, signed in: it writes the vela session Plan Meter reads.",
            "One home folder per extra account (the folder holding that account's .amr/config.json).",
        ],
        setup: "vela login",
        accounts: "Run node scripts/add-opendesign-account.mjs --id work --label \"OpenDesign work\". It adds an opendesignAccounts entry { id, label, home } and signs that account in.",
        docs: "docs/opendesign.md",
        steps: [
            "Install the Open Design app and sign in; it ships the vela CLI.",
            "Confirm vela is on PATH, or set the velaPath option (or VELA_BIN) to its binary.",
            "For every account after the first, run node scripts/add-opendesign-account.mjs --id <name> --label <label> [--home <dir>].",
        ],
    },
    {
        id: "anthropic",
        label: "Claude",
        icon: "claude",
        summary: "5-hour session and weekly limits, plus per-model weekly windows, from Claude's own usage endpoint.",
        needs: [
            "Claude Code signed in (Pro or Max): it writes ~/.claude/.credentials.json.",
            "Plan Meter reads one config dir, anthropicConfigDir (default ~/.claude).",
            "macOS keeps the sign-in in the Keychain, which Plan Meter does not read.",
        ],
        setup: "claude    # sign in once",
        accounts: "One Claude card: it reads the Claude Code config dir in anthropicConfigDir. A second subscription needs its own OpenCode with another CLAUDE_CONFIG_DIR.",
        docs: "README.md (Claude under Requirements) and docs/dev-ui.md",
        steps: [
            "Run the Claude Code CLI once and sign in, so ~/.claude/.credentials.json exists.",
            "If Claude Code keeps its config elsewhere, set the anthropicConfigDir option (or CLAUDE_CONFIG_DIR).",
            "Never refresh or rewrite the token by hand: Claude Code owns it.",
        ],
    },
    {
        id: "chatgpt",
        label: "ChatGPT",
        icon: "chatgpt",
        summary: "5-hour and weekly Codex limits, extra windows and credits, from ChatGPT's usage endpoint.",
        needs: [
            "A ChatGPT (Plus, Pro...) sign-in: codex login writes ~/.codex/auth.json.",
            "Or OpenCode itself signed in to OpenAI; that connection is borrowed, never stored.",
            "An OpenAI API-key sign-in carries no subscription allowance and is refused.",
        ],
        setup: "codex login",
        accounts: "Add one chatgptAccounts entry per account: { id, label, codexDir } per CODEX_HOME, { id, label, authFile }, or { id, label, useOpencode: true } for OpenCode's own sign-in. With no entries there is one default card that already falls back to OpenCode's OpenAI connection.",
        docs: "docs/chatgpt.md",
        steps: [
            "Run codex login once per account; CODEX_HOME picks the folder (~/.codex by default).",
            "Add one chatgptAccounts entry per account: { id, label, codexDir }, { id, label, authFile }, or { id, label, useOpencode: true }.",
            "Do not use the chatgpt-token-sharing login: ChatGPT's usage endpoint refuses those tokens.",
        ],
    },
    {
        id: "nan",
        label: "NaN",
        icon: "nan",
        summary: "Billing-period credits per membership: used of the allowance, credits left and period end.",
        needs: [
            "A NaN member API key per account, kept in an environment variable or a file with mode 0600.",
            "No inline key in opencode.json: the entry names where the key lives.",
        ],
        setup: "node scripts/add-nan-account.mjs --id work --env NAN_API_KEY_WORK",
        accounts: "One nanAccounts entry per key: { id, label, apiKeyEnv } or { id, label, keyFile }. apiBase points an entry at the Helmcode enterprise API.",
        docs: "docs/nan.md",
        steps: [
            "Create a member API key in the NaN console.",
            "Keep it in an environment variable or a file with mode 0600, never inline in opencode.json.",
            "Run node scripts/add-nan-account.mjs --id <name> --label <label> --env <VAR> or --file <path>, once per key.",
        ],
    },
    {
        id: "commandcode",
        label: "Command Code",
        icon: "commandcode",
        summary: "Plan, 5-hour and weekly limits, credits and billing period end, from Command Code's billing API.",
        needs: [
            "The Command Code CLI signed in: cmd login writes ~/.commandcode/auth.json.",
            "Or COMMAND_CODE_API_KEY (the default account), or a key file per account.",
        ],
        setup: "cmd login",
        accounts: "One commandcodeAccounts entry per account: { id, label, authFile } for another CLI sign-in, or { id, label, apiKeyEnv } / { id, label, keyFile } for a key.",
        docs: "docs/commandcode.md",
        steps: [
            "Run cmd login once, or export COMMAND_CODE_API_KEY.",
            "For a second account, sign that CLI in with its own config folder and point a commandcodeAccounts entry at it with authFile, or use apiKeyEnv/keyFile.",
        ],
    },
];

// A prompt to hand to the reader's own agent: it names the app, the plugin and every step.
function aiPrompt(g) {
    const lines = [
        "Set up the " + g.label + " card in OpenCode Plan Meter.",
        "",
        "App: OpenCode Desktop, dev channel - it shows as \"OpenCode Dev\". The window plugin is installed at",
        "~/.local/share/rune-opencode/plugins/usage-meter (a link to the opencode-plan-meter repo), and its server",
        "half is the usage-panel plugin registered in the global ~/.config/opencode/opencode.json.",
        "Plugin id usage-meter: window half rune/init.js (contract 1.21, capabilities server-write).",
        "Read " + g.docs + " before changing anything.",
        "",
        "Steps:",
    ];
    for (let i = 0; i < g.steps.length; i++) lines.push(String(i + 1) + ". " + g.steps[i]);
    lines.push(
        "",
        "Plugin options live under plugins[0].options in ~/.config/opencode/opencode.json.",
        "Never print a token, cookie or key. When you finish, run node scripts/smoke.ts and report labels and",
        "percentages only; if rune/ changed, ask me to approve \"Subscription usage\" again in",
        "Settings > Extensions > Plugins.",
    );
    return lines.join("\n");
}

// Separate, plain notes about what this machine has: OpenCode's OpenAI sign-in and the Codex CLI.
function detectionNotes(setup) {
    const out = [];
    if (setup.openai === true && setup.codex === true) {
        out.push({ id: "both", icon: "check", tone: "status-success", title: "ChatGPT is ready",
            text: "OpenCode is signed in to OpenAI and the Codex CLI is installed. The ChatGPT card can read your usage." });
    } else if (setup.openai === true) {
        out.push({ id: "openai-only", icon: "chatgpt", tone: "status-info", title: "OpenAI is connected to OpenCode, Codex is not installed",
            text: "The ChatGPT card borrows OpenCode's sign-in. For a dedicated sign-in and extra accounts, install the Codex CLI (npm i -g @openai/codex) and run codex login." });
    } else if (setup.codex === true) {
        out.push({ id: "codex-only", icon: "chatgpt", tone: "status-warning", title: "Codex found, OpenAI is not connected to OpenCode",
            text: "The ChatGPT card reads Codex's sign-in. Connect OpenAI in OpenCode (Settings > Providers) to use ChatGPT models there too." });
    }
    return out;
}

// True while nothing can be read at all: no account has a credential source yet. A configured account
// that fails (an expired token, a refused key) is not this case: its card carries the reason.
function needsSetup(report) {
    if (report == null) return false;
    const accounts = report.accounts != null ? report.accounts : [];
    for (let i = 0; i < accounts.length; i++) {
        if (accounts[i].configured !== false) return false;
    }
    return true;
}

// What the last report says about one provider: how many cards it has, and whether they read.
function providerState(report, id) {
    const accounts = report != null && report.accounts != null ? report.accounts : [];
    let cards = 0;
    let ready = 0;
    let missing = 0;
    let failed = 0;
    for (let i = 0; i < accounts.length; i++) {
        const a = accounts[i];
        if (a.provider !== id) continue;
        cards += 1;
        if (a.configured === false) missing += 1;
        else if (a.status === "ok") ready += 1;
        else failed += 1;
    }
    return { cards: cards, ready: ready, missing: missing, failed: failed };
}
function setup(ctx) {
    const server = ctx.GetService("Server");
    const store = ctx.GetService("Store");
    const layout = ctx.GetService("Layout");
    const system = ctx.GetService("System");
    const app = ctx.GetService("App");
    const Dialog = ctx.GetService("Dialog");
    const state = store.Memory("state", { loading: false, report: null, error: null });
    // What OpenCode itself already knows: whether it holds an OpenAI sign-in the ChatGPT card can borrow.
    const setupState = store.Memory("setup", { openai: null, codex: null, version: null, historyFile: null });
    // Which guide's prompt was copied, so the button can say so for a couple of seconds.
    const copied = store.Memory("copied", { id: null });
    // The account whose name is being typed, as "provider:id", and the name typed into the one editor.
    const renaming = store.Memory("rename", { key: null });
    const nameEditor = ctx.CreateEditor("");
    // Which account's price row is open, and the two fields it edits (amount+currency, renewal date).
    const costing = store.Memory("cost-edit", { key: null });
    const priceEditor = ctx.CreateEditor("");
    const dateEditor = ctx.CreateEditor("");
    const modalNameEditor = ctx.CreateEditor("");
    const costError = store.Memory("cost-error", { text: null });
    const settingsTab = store.Memory("settings-tab", { tab: "accounts" });
    // Which surfaces this user wants. Saved globally, so every window agrees.
    const prefs = store.Value("prefs", { rings: true, plans: true, guides: false, dismissSetup: false });
    const setPref = (key, value) => {
        const next = {};
        const cur = prefs.Get();
        for (const k in cur) next[k] = cur[k];
        next[key] = value;
        prefs.Set(next);
    };

    async function readSetup() {
        try {
            const res = await server.RequestAsync("POST", "/api/rpc/setup", { input: {} }, { server: "local", timeout: 20 });
            if (res != null && res.ok && res.json != null && res.json.output != null) {
                setupState.Set({
                    openai: res.json.output.openai === true,
                    codex: res.json.output.codex === true,
                    version: typeof res.json.output.version === "string" ? res.json.output.version : null,
                    historyFile: typeof res.json.output.historyFile === "string" && res.json.output.historyFile !== "" ? res.json.output.historyFile : null,
                });
            }
        } catch {
            // The server can be starting: the panel keeps what it knew last.
        }
    }

    // Saves the name the panel shows for one account. The server answers with the report again, so the
    // cards redraw from that reply; when it does not, a plain re-read picks the stored name up.
    async function renameAccount(account, label) {
        try {
            const res = await server.RequestAsync("POST", "/api/rpc/usage/rename", {
                input: { provider: String(account.provider), id: String(account.id), label: label },
            }, { server: "local", timeout: 20 });
            if (res != null && res.ok && res.json != null && res.json.output != null && res.json.output.report != null) {
                state.Set({ loading: false, report: res.json.output.report, error: null });
                return true;
            }
        } catch {
            // The answer is lost: keep what the panel showed and re-read below.
        }
        void refresh(false);
        return false;
    }

    // Stores what an account costs per month and when it renews. "9.50 EUR" sets the currency; 0 means
    // free. The server answers with the report again, so the cards redraw from that reply.
    // Returns true only when the server accepted the price. 0 stores a free price (bundled with another
    // subscription, such as Revolut); empty text clears the override so the plan's preset applies again.
    async function saveCost(account, priceText, dateText) {
        const text = String(priceText != null ? priceText : "").replace(",", ".").trim();
        const match = text.match(/^([0-9]+(?:\.[0-9]+)?)\s*([A-Za-z]{3})?$/);
        const input = { provider: String(account.provider), id: String(account.id), renewsAt: String(dateText != null ? dateText : "").trim() };
        if (text === "") {
            input.clearPrice = true;
        } else if (match != null) {
            input.amount = Number(match[1]);
            input.currency = match[2] != null
                ? match[2].toUpperCase()
                : account.cost != null && account.cost.currency != null ? account.cost.currency : "EUR";
        } else {
            return false;
        }
        try {
            const res = await server.RequestAsync("POST", "/api/rpc/usage/cost", {
                input: input,
            }, { server: "local", timeout: 20 });
            if (res != null && res.ok && res.json != null && res.json.output != null && res.json.output.report != null) {
                state.Set({ loading: false, report: res.json.output.report, error: null });
                return true;
            }
        } catch {
            // The answer is lost: keep what the panel showed and re-read below.
        }
        void refresh(false);
        return false;
    }

    let failures = 0;

    // Returns true when the read worked. The server can still be starting when the window opens, so
    // the first failures stay quiet and are retried soon; the error only shows after three in a row.
    async function refresh(force) {
        const cur = state.Get();
        if (cur.loading) return true;
        state.Set({ loading: true, report: cur.report, error: null });
        let okCall = true;
        let res = null;
        let why = "no answer";
        try {
            res = await server.RequestAsync("POST", "/api/rpc/usage/report", { input: { force: force } }, { server: "local", timeout: 60 });
        } catch (err) {
            okCall = false;
            why = err != null && err.message != null ? err.message : String(err);
        }
        if (okCall && res != null && res.ok && res.json != null && res.json.output != null) {
            failures = 0;
            state.Set({ loading: false, report: res.json.output.report, error: null });
            await readSetup();
            return true;
        }
        failures += 1;
        if (okCall && res != null) {
            why = res.error != null ? res.error : "HTTP " + res.status;
        }
        state.Set({ loading: false, report: cur.report, error: failures >= 3 ? why : null });
        return false;
    }

    task.spawn(async () => {
        while (true) {
            const good = await refresh(false);
            await task.wait(good ? REFRESH_SECONDS : Math.min(5 * failures, 30));
        }
    });

    // Opt-in: reachable from its command and the header card, never listed in the side panel's + menu, and
    // withdrawn entirely while Settings > Subscription usage turns it off.
    ctx.AddPanel({
        id: "main",
        title: "Plans",
        enabled: () => prefs.Get().plans,
        launcher: false,
        description: "OpenDesign, Claude, NaN, ChatGPT and Command Code allowances",
        icon: "status",
        width: 340,
        render: (view, props) => {
            const s = state.Get();
            const nowSeconds = Math.floor(system.Now() / 1000);
            const width = Math.max(160, (props.width != null ? props.width : 340) - 24);
            const body = [];
            body.push(ui.row({ key: "toolbar", align: "center", gap: 8 }, [
                ui.text(s.loading
                    ? "Reading…"
                    : s.report != null
                        ? "Updated " + String(s.report.fetchedAt != null ? s.report.fetchedAt : "").slice(11, 16) + " UTC"
                        : "Not read yet",
                    { size: 11, color: "text-weaker", grow: 1 }),
                ui.button({
                    text: "Refresh", variant: "ghost", size: "small", loading: s.loading, disabled: s.loading,
                    onPress: view.Handler(() => { refresh(true); }),
                }),
            ]));
            if (s.error != null) {
                body.push(ui.text("Could not read usage: " + s.error, { key: "err", size: 11, color: "status-danger", wrap: true }));
            }
            const accounts = s.report != null ? s.report.accounts : null;
            const shownCards = accounts != null ? accounts.filter((a) => a.configured !== false) : null;
            if (shownCards != null && shownCards.length > 0) {
                for (let i = 0; i < shownCards.length; i++) {
                    const account = shownCards[i];
                    body.push(card(account, width, nowSeconds, {
                        editing: renaming.Get().key,
                        editor: nameEditor,
                        onStart: view.Handler(() => {
                            renaming.Set({ key: String(account.provider) + ":" + String(account.id) });
                            nameEditor.SetText(account.label != null ? account.label : "");
                            task.spawn(async () => {
                                await task.wait(0.05);
                                nameEditor.Focus();
                            });
                        }),
                        onCancel: view.Handler(() => { renaming.Set({ key: null }); }),
                        onSave: view.Handler(() => {
                            const typed = nameEditor.Text();
                            renaming.Set({ key: null });
                            task.spawn(() => renameAccount(account, typed));
                        }),
                        onSubmit: view.Handler((event) => {
                            const typed = event != null && typeof event.text === "string" ? event.text : nameEditor.Text();
                            renaming.Set({ key: null });
                            task.spawn(() => renameAccount(account, typed));
                        }),
                    }, { pace: prefs.Get().pace !== false }));
                }
            } else if (!s.loading && s.report != null) {
                body.push(ui.text("No provider is set up yet. Set a provider up in Settings > Usage providers, or press its shortcut.", { key: "empty", size: 12, color: "text-weak", wrap: true }));
            } else if (s.report == null) {
                body.push(ui.shimmer("Reading your allowances…", { key: "loading", size: 12 }));
            }
            return ui.col({ pad: 12, gap: 10, h: "full", scrollY: true }, body);
        },
    });

    // Every provider Plan Meter can read, how to give it an account, and a prompt to hand to an agent.
    // It is the plugin's own settings page, not a side panel: setup is configuration, not usage.
    ctx.AddDialog({
        id: "usage-account-edit",
        title: "Edit account",
        size: "normal",
        render: (view) => renderEditAccountDialog(view),
        onDismiss: () => { costError.Set({ text: null }); },
    });

    function openEditAccount(account) {
        const costId = String(account.provider) + ":" + String(account.id);
        costing.Set({ key: costId });
        costError.Set({ text: null });
        modalNameEditor.SetText(account.label != null ? String(account.label) : "");
        priceEditor.SetText(account.cost != null ? String(account.cost.amount) : "");
        dateEditor.SetText(account.renewsAt != null ? String(account.renewsAt).slice(0, 10) : "");
        Dialog.Open("usage-account-edit");
        task.spawn(async () => {
            await task.wait(0.05);
            priceEditor.Focus();
        });
    }

    function renderEditAccountDialog(view) {
        const key = costing.Get().key;
        const report = state.Get().report;
        const all = report != null && report.accounts != null ? report.accounts : [];
        let account = null;
        for (let i = 0; i < all.length; i++) {
            const a = all[i];
            if (String(a.provider) + ":" + String(a.id) === key) { account = a; break; }
        }
        if (account == null) return ui.text("This account is no longer in the report.", { size: 12, color: "text-weaker" });
        const presetNote = account.cost != null
            ? "Current price: " + costMoney(account.cost) + " per month. "
            : "";
        return ui.col({ key: "edit-account-dialog", w: "full", fill: "bg-base" }, [
            ui.dialogHeader({
                key: "edit-account-head",
                title: "Edit " + String(account.label != null ? account.label : account.id),
                description: "Name, monthly price and renewal for this subscription",
            }),
            ui.col({ key: "edit-account-body", w: "full", px: 16, pt: 4, pb: 8, gap: 12 }, [
                ui.text(presetNote + "Enter 0 if it is included with another subscription (for example Revolut) so it adds nothing to the monthly total. Leave the price empty to use the plan's default price.", { size: 12, color: "text-weak", wrap: true }),
                ui.col({ w: "full", gap: 4 }, [
                    ui.text("Display name", { size: 11, color: "text-weak" }),
                    ui.field({ key: "acct-name-field", w: "full", editor: modalNameEditor, placeholder: account.label || "Account name" }),
                ]),
                ui.col({ w: "full", gap: 4 }, [
                    ui.text("Monthly price", { size: 11, color: "text-weak" }),
                    ui.field({ key: "acct-price-field", w: "full", editor: priceEditor, placeholder: "9.50 EUR or 0" }),
                ]),
                ui.col({ w: "full", gap: 4 }, [
                    ui.text("Renews on (YYYY-MM-DD, optional)", { size: 11, color: "text-weak" }),
                    ui.field({ key: "acct-date-field", w: "full", editor: dateEditor, placeholder: "2027-01-25" }),
                ]),
                costError.Get().text != null
                    ? ui.text(costError.Get().text, { size: 11, color: "status-danger", wrap: true })
                    : ui.spacer({ w: 0, h: 0 }),
            ]),
            ui.row({ key: "edit-account-footer", w: "full", px: 16, py: 12, justify: "end", gap: 8 }, [
                ui.button({
                    key: "edit-account-cancel",
                    text: "Cancel", variant: "ghost", size: "small",
                    onPress: view.Handler(() => { Dialog.Close(); }),
                }),
                ui.button({
                    key: "edit-account-save",
                    text: "Save", variant: "primary", size: "small", autofocus: true,
                    onPress: view.Handler(() => {
                        task.spawn(async () => {
                            const okCost = await saveCost(account, priceEditor.Text(), dateEditor.Text());
                            if (!okCost) {
                                costError.Set({ text: "Could not save. Use an amount like 9.50 EUR (or 0), and a renewal date like 2027-01-25." });
                                return;
                            }
                            const typedName = modalNameEditor.Text().trim();
                            if (typedName !== "" && typedName !== String(account.label)) {
                                await renameAccount(account, typedName);
                            }
                            Dialog.Close();
                        });
                    }),
                }),
            ]),
        ]);
    }

    ctx.AddSettingsPage({
        id: "add",
        title: "Subscription usage",
        description: "Accounts, monthly prices and provider setup",
        icon: "status",
        entries: [
            { id: "usage", title: "Accounts & prices", description: "Your plans, limits and monthly subscription prices", keywords: "plans limits prices cost monthly accounts edit" },
            { id: "providers", title: "Add provider", description: "What each provider needs and how to add one", keywords: "setup add provider login install api key" },
        ],
        render: (view, props) => {
            const s = state.Get();
            const setup = setupState.Get();
            const mark = copied.Get();
            const pref = prefs.Get();
            const p = props != null ? String(props.entry != null ? props.entry : props.target || "") : "";
            const tabValue = p === "providers" ? "setup" : p === "usage" ? "accounts" : settingsTab.Get().tab;
            const body = [
                ui.segmented({
                    key: "settings-tabs",
                    items: [
                        { id: "accounts", key: "tab-accounts", label: "Accounts" },
                        { id: "general", key: "tab-general", label: "General" },
                        { id: "setup", key: "tab-setup", label: "Add provider" },
                    ],
                    value: tabValue,
                    onChange: view.Handler((event) => { settingsTab.Set({ tab: event.value || "accounts" }); }),
                }),
            ];

            if (tabValue === "general") {
                const sw = (key, title, detail, checked) => ui.settingsRow(
                    { id: "sw-" + key, title: title, description: detail },
                    ui.switch({
                        key: "switch:" + key,
                        checked: checked !== undefined ? checked : pref[key] === true,
                        onChange: view.Handler((event) => { setPref(key, event.checked === true); }),
                    }),
                );
                body.push(ui.settingsList({ key: "surfaces-list", title: "Surfaces" }, [
                    sw("rings", "Header rings", "Account marks and their hover card beside the context meter."),
                    sw("plans", "Plans panel", "Side panel with every account (Cmd/Ctrl+Shift+U)."),
                    sw("pace", "Daily budget", "Under weekly and monthly limits: what is left today, the safe daily pace and the last 7 days.", pref.pace !== false),
                    sw("guides", "Providers panel", "Keep the setup guides in a side panel too."),
                ]));
                const histPath = setup.historyFile != null
                    ? setup.historyFile
                    : setup.openai === null ? "Reading where the history is kept…" : "Off — remembered in memory only";
                body.push(ui.settingsList({ key: "history-list", title: "Daily budget history" }, [
                    ui.settingsRow({ id: "history-path", title: "Local history file", description: histPath },
                        setup.historyFile != null
                            ? ui.button({
                                text: mark.id === "history-path" ? "Copied" : "Copy path", variant: "outline", size: "small",
                                onPress: view.Handler(() => {
                                    system.CopyText(setup.historyFile);
                                    copied.Set({ id: "history-path" });
                                    task.spawn(async () => {
                                        await task.wait(2);
                                        if (copied.Get().id === "history-path") copied.Set({ id: null });
                                    });
                                }),
                            })
                            : ui.spacer({ w: 0 }),
                    ),
                    ui.settingsRow({ id: "about-privacy", title: "Privacy", description: "Allowances are read straight from each provider. The local file keeps percentages and reset times only; nothing is uploaded." },
                        ui.button({ text: "GitHub", variant: "outline", size: "small", onPress: view.Handler(() => { system.OpenExternal("https://github.com/ivan-cavero/opencode-plan-meter"); }) })),
                ]));
                body.push(ui.text(
                    "v" + (setup.version != null ? setup.version : "1.x") + " · OpenCode " + String(app.Version) + " · contract " + String(ctx.contract),
                    { size: 11, color: "text-weaker" }));
            } else if (tabValue === "setup") {
                body.push(ui.col({ key: "setup-tab-guides", w: "full", gap: 12 }, guidesSection(view, s, setup)));
            } else {
                const all = s.report != null ? s.report.accounts : null;
                const shown = all != null ? all.filter((a) => a.configured !== false) : [];
                const totals = s.report != null && s.report.monthlyTotal != null ? s.report.monthlyTotal : [];
                const rows = [];
                if (totals.length > 0) {
                    rows.push(ui.row({ key: "settings-total", w: "full", px: 16, py: 12, align: "center", gap: 8 }, [
                        ui.text("Total per month", { size: 13, weight: "semibold", color: "text-strong", grow: 1 }),
                        ui.text(totals.map(costMoney).join(" + "), { size: 13, weight: "semibold", color: "text-strong", tabular: true }),
                    ]));
                }
                for (let i = 0; i < shown.length; i++) {
                    const a = shown[i];
                    const ws = a.windows != null ? a.windows : [];
                    const parts = [];
                    for (let wi = 0; wi < ws.length; wi++) {
                        const w = ws[wi];
                        const left = Math.max(0, Math.floor(100 - toNumber(w.usedPct, 0)));
                        parts.push((w.shortLabel != null ? w.shortLabel : w.label) + " " + left + "%");
                    }
                    let detail = parts.length > 0 ? parts.join(" · ") : a.limitless === true ? "Unlimited plan" : a.status !== "ok" && a.error != null ? String(a.error) : "No limits reported";
                    if (a.renewsAt != null) detail += " · renews " + String(a.renewsAt).slice(0, 10);
                    const priceText = a.cost == null ? "Not set" : Number(a.cost.amount) === 0 ? "Free" : costMoney(a.cost) + "/mo";
                    rows.push(ui.row({ key: "acct-row-" + String(a.provider) + "-" + String(a.id), w: "full", px: 16, py: 11, align: "center", gap: 12 }, [
                        a.icon != null ? ui.icon(a.icon, { size: 16, color: a.color != null ? ui.hex(a.color) : "icon-base" }) : ui.spacer({ w: 0, h: 0 }),
                        ui.col({ grow: 1, minW: 0, gap: 3 }, [
                            ui.row({ align: "center", gap: 6 }, [
                                ui.text(a.label != null ? a.label : a.id, { size: 13, weight: "semibold", color: "text-strong", truncate: true }),
                                a.planLabel != null ? ui.pill({ text: a.planLabel }) : ui.spacer({ w: 0, h: 0 }),
                            ]),
                            ui.text(detail, { size: 11, color: "text-weaker", wrap: true }),
                        ]),
                        ui.text(priceText, { size: 12, weight: "semibold", color: a.cost != null && Number(a.cost.amount) === 0 ? "text-weak" : "text-strong", tabular: true }),
                        ui.button({
                            text: "Edit price", variant: "outline", size: "small",
                            onPress: view.Handler(() => { openEditAccount(a); }),
                        }),
                    ]));
                }
                if (rows.length === 0) {
                    rows.push(ui.row({ key: "no-accounts", w: "full", px: 16, py: 14, align: "center", justify: "between" }, [
                        ui.text(s.report != null ? "No provider set up yet." : "Reading your accounts…", { size: 12, color: "text-weak" }),
                        ui.button({ text: "Add a provider", variant: "outline", size: "small", onPress: view.Handler(() => { settingsTab.Set({ tab: "setup" }); }) }),
                    ]));
                }
                body.push(ui.settingsList({ key: "accounts-list", title: "Accounts" }, rows));
                body.push(ui.row({ key: "accounts-foot", w: "full", align: "center", gap: 8 }, [
                    ui.text("Currencies are summed separately, never converted.", { size: 11, color: "text-weaker", grow: 1, wrap: true }),
                    ui.button({ text: "Refresh", variant: "ghost", size: "small", onPress: view.Handler(() => { task.spawn(refresh, true); }) }),
                ]));
            }

            return ui.col({ key: "subscription-settings", w: "full", maxW: 820, gap: 16 }, body);
        },
    });

    // The setup half: what this machine has, then one block per provider.
    function guidesSection(view, s, setup) {
        const out = [];
        const notes = detectionNotes(setup);
        if (setup.openai === null) {
            out.push(ui.text("Checking this machine…", { key: "checking", size: 11, color: "text-weaker" }));
        } else if (notes.length > 0) {
            out.push(ui.text("DETECTED", { size: 10, weight: "semibold", color: "text-weaker" }));
            for (let ni = 0; ni < notes.length; ni++) {
                const n = notes[ni];
                out.push(ui.row({ key: "note:" + n.id, pad: 10, gap: 10, radius: 10, fill: "surface-2", border: "border-weak" }, [
                    ui.icon(n.icon, { size: 16, color: n.tone }),
                    ui.col({ gap: 3, grow: 1 }, [
                        ui.text(n.title, { size: 12, weight: "semibold", color: "text-strong", wrap: true }),
                        ui.text(n.text, { size: 11, color: "text-weak", wrap: true }),
                    ]),
                ]));
            }
        }
        out.push(ui.text("PROVIDERS", { size: 10, weight: "semibold", color: "text-weaker", mt: 4 }));
        for (let gi = 0; gi < PROVIDER_GUIDES.length; gi++) {
            out.push(guideBlock(view, s, setup, PROVIDER_GUIDES[gi]));
        }
        return out;
    }

    // One provider's block, shared by the page and the optional Providers panel.
    function guideBlock(view, s, setup, g) {
        const mark = copied.Get();
        const st = providerState(s.report, g.id);
        let status = "Not set up";
        let tone = "text-weaker";
        if (st.ready > 0) {
            status = st.ready === 1 ? "1 account" : String(st.ready) + " accounts";
            tone = "status-success";
        } else if (st.failed > 0) {
            status = "Needs attention";
            tone = "status-danger";
        } else if (g.id === "chatgpt" && setup.openai === true) {
            status = "Available via OpenCode";
            tone = "status-info";
        }
        const bits = [
            ui.row({ align: "center", gap: 8 }, [
                ui.icon(g.icon, { size: 16, color: "icon-base" }),
                ui.text(g.label, { size: 13, weight: "semibold", color: "text-strong", grow: 1 }),
                ui.text(status, { size: 11, color: tone }),
            ]),
            ui.text(g.summary, { size: 11, color: "text-weak", wrap: true }),
            ui.divider({ key: "d1:" + g.id, mt: 2, mb: 2 }),
            ui.text("YOU NEED", { size: 10, weight: "semibold", color: "text-weaker" }),
        ];
        for (let ni = 0; ni < g.needs.length; ni++) {
            bits.push(ui.text("• " + g.needs[ni], { size: 11, color: "text-weak", wrap: true }));
        }
        bits.push(ui.text("SET UP", { size: 10, weight: "semibold", color: "text-weaker", mt: 4 }));
        bits.push(ui.col({ key: "cmd:" + g.id, pad: 8, radius: 8, fill: "surface-2" }, [
            ui.text(g.setup, { size: 11, mono: true, color: "text-base", wrap: true }),
        ]));
        bits.push(ui.text("MORE ACCOUNTS", { size: 10, weight: "semibold", color: "text-weaker", mt: 4 }));
        bits.push(ui.text(g.accounts, { size: 11, color: "text-weak", wrap: true }));
        bits.push(ui.button({
            text: mark.id === g.id ? "Prompt copied" : "Copy AI prompt",
            variant: "outline",
            size: "small",
            mt: 6,
            onPress: view.Handler(() => {
                system.CopyText(aiPrompt(g));
                copied.Set({ id: g.id });
                task.spawn(async () => {
                    await task.wait(2);
                    if (copied.Get().id === g.id) copied.Set({ id: null });
                });
            }),
        }));
        return ui.col({ key: "guide:" + g.id, pad: 14, gap: 6, radius: 12, fill: "surface-1", border: "border-weak" }, bits);
    }

    // The Providers panel: the same guides, for keeping them open beside a session.
    ctx.AddPanel({
        id: "providers",
        title: "Providers",
        description: "Setup guides for every provider Plan Meter can read",
        icon: "plus",
        launcher: false,
        width: 420,
        enabled: () => prefs.Get().guides,
        render: (view, props) => {
            const s = state.Get();
            const setup = setupState.Get();
            const body = [];
            body.push(ui.text("DETECTED and every provider's steps, the same as Settings > Subscription usage.",
                { size: 11, color: "text-weaker", wrap: true }));
            const section = guidesSection(view, s, setup);
            for (let i = 0; i < section.length; i++) body.push(section[i]);
            return ui.col({ pad: 12, gap: 10, h: "full", scrollY: true }, body);
        },
    });

    // Ring: for each shown account, its provider logo and two concentric arcs, outer = 5-hour, inner =
    // weekly. By default it follows the account with the fullest window; ticking accounts in the card
    // shows exactly those. The card is a pinned child of the ring, because popover anchors cannot
    // target header nodes.
    const pick = store.Value("ring", { ids: [] });
    const hover = store.Memory("ring-ui", { open: false });
    let overRing = false;
    let overCard = false;

    function closeSoon() {
        task.spawn(async () => {
            await task.wait(0.45);
            if (!overRing && !overCard) hover.Set({ open: false });
        });
    }

    function toggleAccount(id) {
        const report = state.Get().report;
        const auto = shownAccounts(report, pick.Get())[1];
        const ids = [];
        if (!auto) {
            const saved = pick.Get().ids != null ? pick.Get().ids : [];
            for (let i = 0; i < saved.length; i++) ids.push(saved[i]);
        }
        const at = ids.indexOf(id);
        if (at >= 0) ids.splice(at, 1);
        else ids.push(id);
        pick.Set({ ids: ids });
    }

    // The header picker. It lists only accounts that have a 5-hour or weekly window: a wallet-only
    // account and a provider that is not set up have nothing to draw in the header, so they are not
    // offered here. The Plans panel still shows every account with its note. Past CARD_MAX_H the list
    // scrolls, so a long list never runs off the bottom of the window.
    function plansCard(view, report, up) {
        const sel = pick.Get();
        const pair = shownAccounts(report, sel);
        const shown = pair[0];
        const auto = pair[1];
        const isShown = {};
        for (let i = 0; i < shown.length; i++) isShown[shown[i].id] = true;

        const autoProps = {
            key: "pick-auto", align: "center", gap: 8, px: 8, py: 6, radius: 8, cursor: "pointer",
            hover: "surface-hover",
            onPress: view.Handler(() => { pick.Set({ ids: [] }); }),
        };
        if (auto) autoProps.fill = "surface-selected";

        const rows = [];
        // Every configured account, not only the ring-eligible ones: a limitless plan has no
        // percentage to draw, but its name, plan and monthly price still belong in this list.
        const accounts = report != null && report.accounts != null
            ? report.accounts.filter((account) => account.configured !== false)
            : [];
        for (let ai = 0; ai < accounts.length; ai++) {
            const a = accounts[ai];
            const brandColor = a.color != null ? ui.hex(a.color) : "icon-base";
            const windows = a.windows != null ? a.windows : [];
            const ringable = windows.length > 0;
            const checked = !auto && isShown[a.id] === true;
            const block = [
                ui.row({ align: "center", gap: 8 }, [
                    ringable ? ui.checkbox({ text: "", checked: checked, presentation: true }) : ui.box({ w: 16, h: 16 }),
                    a.icon != null ? ui.icon(a.icon, { size: 14, color: brandColor }) : ui.box({ w: 14, h: 14 }),
                    ui.text(a.label != null ? a.label : a.id, { size: 12, weight: "semibold", color: "text-strong", grow: 1, truncate: true }),
                    a.cost != null ? ui.text(costMoney(a.cost) + "/mo", { size: 11, color: "text-weak", tabular: true }) : ui.box({ w: 1, h: 1 }),
                    a.planLabel != null ? ui.pill({ text: a.planLabel }) : ui.box({ w: 1, h: 1 }),
                ]),
            ];
            const paceMode = prefs.Get().pace !== false ? "line" : null;

            for (let i = 0; i < windows.length; i++) {
                const w = windows[i];
                const id = w.id != null ? w.id : i + 1;
                block.push(ui.box({ ml: 22 }, [meter("pm:" + String(a.id) + ":" + String(id), w, 246, Math.floor(system.Now() / 1000), paceMode)]));
            }
            if (!ringable && a.limitless !== true) {
                block.push(ui.text("Nothing to draw", { size: 11, color: "text-weaker", ml: 22 }));
            }
            const rowProps = ringable
                ? {
                    key: "pick:" + String(a.id), pad: 8, radius: 8, cursor: "pointer",
                    hover: "surface-hover",
                    onPress: view.Handler(() => { toggleAccount(a.id); }),
                }
                : { key: "pick:" + String(a.id), pad: 8, radius: 8 };
            if (checked) rowProps.fill = "surface-selected";
            rows.push(ui.col(rowProps, block));
        }

        const list = rows.length > 0
            ? ui.col({ key: "plans-card-list", gap: 2, scrollY: true, maxH: CARD_MAX_H }, rows)
            : ui.text("No account has a 5-hour or weekly limit.", { key: "pick-empty", size: 11, color: "text-weaker", mx: 8, mb: 2 });

        return ui.box({ pin: up ? { bottom: 32, right: 0 } : { top: 32, right: 0 }, w: 320 }, [
            ui.col({
                key: "plans-card", pad: 6, gap: 2, w: 320, radius: 12, fill: "surface-1",
                border: "border-weak", shadow: "floating",
                onHover: view.Handler((ev) => {
                    overCard = ev.entered === true;
                    if (!overCard) closeSoon();
                }),
            }, [
                ui.text("Plan usage", { size: 12, weight: "semibold", color: "text-strong", mx: 8, mt: 2 }),
                report != null && report.monthlyTotal != null && report.monthlyTotal.length > 0
                    ? ui.row({ key: "plans-total", align: "center", gap: 6, mx: 8, mt: 2 }, [
                        ui.text("Total per month", { size: 11, color: "text-weaker", grow: 1 }),
                        ui.text(report.monthlyTotal.map(costMoney).join(" + "), { size: 13, weight: "semibold", color: "text-strong", tabular: true }),
                    ])
                    : ui.spacer({ w: 0, h: 0 }),
                ui.text("Tick the accounts with a limit to show in the header", { size: 11, color: "text-weaker", mx: 8, mb: 4, wrap: true }),
                ui.row(autoProps, [
                    ui.checkbox({ text: "", checked: auto, presentation: true }),
                    ui.text("Follow the fullest limit", { size: 12, color: "text-base", grow: 1 }),
                ]),
                list,
                ui.divider({ key: "card-actions-div", mt: 2, mb: 2 }),
                ui.row({ gap: 8, mt: 2 }, prefs.Get().plans
                    ? [
                        ui.button({
                            text: "Add provider", variant: "primary", size: "small", grow: 1,
                            onPress: view.Handler(() => { hover.Set({ open: false }); settingsTab.Set({ tab: "setup" }); layout.OpenSettings("add"); }),
                        }),
                        ui.button({
                            text: "Open Plans panel", variant: "outline", size: "small", grow: 1,
                            onPress: view.Handler(() => { hover.Set({ open: false }); layout.OpenPanel("main"); }),
                        }),
                    ]
                    : [
                        ui.button({
                            text: "Settings", variant: "primary", size: "small", grow: 1,
                            onPress: view.Handler(() => { hover.Set({ open: false }); layout.OpenSettings("add"); }),
                        }),
                    ]),
            ]),
        ]);
    }

    // One account's mark: its logo, then thin arcs like the context meter beside it.
    function accountMark(a) {
        const pair = ringWindows(a);
        const five = pair[0];
        const week = pair[1];
        const p5 = five != null ? clamp(toNumber(five.usedPct, 0), 0, 100) : null;
        const pw = week != null ? clamp(toNumber(week.usedPct, 0), 0, 100) : null;
        let arcs;
        if (p5 != null && pw != null) {
            arcs = ui.box({ w: 18, h: 18 }, [
                ui.progressCircle({ percentage: p5, size: 18, strokeWidth: 2, progress: toneColor(p5) }),
                ui.box({ pin: { top: 4, left: 4 } }, [
                    ui.progressCircle({ percentage: pw, size: 10, strokeWidth: 2, progress: toneColor(pw) }),
                ]),
            ]);
        } else {
            const only = p5 != null ? p5 : pw != null ? pw : 0;
            arcs = ui.progressCircle({ percentage: only, size: 18, strokeWidth: 2, progress: toneColor(only) });
        }
        const brandColor = a.color != null ? ui.hex(a.color) : "icon-weak";
        return ui.row({ key: "mark:" + String(a.id), align: "center", gap: 5 }, [
            a.icon != null ? ui.icon(a.icon, { size: 13, color: brandColor }) : ui.box({ w: 1, h: 1 }),
            arcs,
        ]);
    }

    function ringNode(view, props, alignEnd, up) {
        const s = state.Get();
        const shown = shownAccounts(s.report, pick.Get())[0];
        if (shown.length === 0) return null;

        const children = [];
        for (let i = 0; i < shown.length; i++) children.push(accountMark(shown[i]));
        if (hover.Get().open) children.push(plansCard(view, s.report, up));

        const row = ui.row({
            key: "plan-ring", gap: 10, align: "center", px: 6, py: 4, radius: 6, cursor: "pointer",
            hover: "surface-hover",
            onHover: view.Handler((ev) => {
                overRing = ev.entered === true;
                if (overRing) hover.Set({ open: true });
                else closeSoon();
            }),
            onPress: view.Handler(() => { hover.Set({ open: !hover.Get().open }); }),
        }, children);
        if (alignEnd) {
            return ui.row({ key: "plan-ring-wrap", w: "full", justify: "end", px: 12 }, [row]);
        }
        return row;
    }

    // In the session header, beside the context meter.
    // Nothing to read yet: say so where the rings would be, inside a session, and under the composer
    // before a session exists. Both point at the page that sets a provider up.
    ctx.AddSlot({
        id: "setup-pill",
        at: "session.header",
        order: RING_ORDER - 1,
        render: (view) => {
            if (!prefs.Get().rings || !needsSetup(state.Get().report)) return null;
            return ui.button({
                key: "setup-pill", text: "Set up usage", icon: "plus", variant: "outline", size: "small",
                onPress: view.Handler(() => { settingsTab.Set({ tab: "setup" }); layout.OpenSettings("add"); }),
            });
        },
    });
    ctx.AddSlot({
        id: "setup-strip",
        at: "window.bottom",
        order: 1,
        render: (view) => {
            // One strip under the whole window while nothing can be read: it is there on every screen,
            // including a new session that has no header yet. Later hides it until the next launch of the
            // plugin, and setting a provider up is what ends it for good.
            if (!needsSetup(state.Get().report) || prefs.Get().dismissSetup === true) return null;
            return ui.row({
                key: "setup-strip", w: "full", align: "center", gap: 10, px: 14, py: 8,
                fill: "surface-1", border: "border-weak",
            }, [
                ui.icon("status", { size: 15, color: "status-warning" }),
                ui.text("Usage meters are on, but no provider is set up yet", { size: 12, weight: "semibold", color: "text-strong" }),
                ui.text(
                    "Add one account (Claude, ChatGPT, OpenDesign, NaN or Command Code) and its limits show up beside the context meter.",
                    { size: 11, color: "text-weak", grow: 1, truncate: true }),
                ui.button({
                    text: "Set up a provider", variant: "primary", size: "small",
                    onPress: view.Handler(() => { settingsTab.Set({ tab: "setup" }); layout.OpenSettings("add"); }),
                }),
                ui.button({
                    text: "Later", variant: "ghost", size: "small",
                    onPress: view.Handler(() => { setPref("dismissSetup", true); }),
                }),
            ]);
        },
    });

    ctx.AddSlot({
        id: "ring",
        at: "session.header",
        order: RING_ORDER,
        render: (view, props) => (prefs.Get().rings ? ringNode(view, props, false, false) : null),
    });

    ctx.AddCommand({
        id: "open",
        title: "Open usage panel",
        bind: "mod+shift+u",
        suggested: true,
        enabled: () => prefs.Get().plans,
        run: () => { layout.OpenPanel("main"); },
    });
    ctx.AddCommand({
        id: "add-provider",
        title: "Set up a usage provider",
        description: "Steps, commands and a prompt for every provider Plan Meter can read",
        bind: "mod+shift+y",
        run: () => { layout.OpenSettings("add"); },
    });
    ctx.AddCommand({
        id: "refresh",
        title: "Refresh usage allowances",
        run: () => { task.spawn(refresh, true); },
    });
}

module.exports = plugin.defineWindow(setup);
