--!strict
-- Usage panel: reads the server plugin's RPC (usage.report) and draws one card per account.
-- Credentials never reach this half: the server part reads them and returns only numbers.
local plugin = require("@opencode/plugin")
local ui = require("@opencode/ui")

local REFRESH_SECONDS = 60
local RING_ORDER = -100


-- Days since 1970-01-01 for a civil date (Howard Hinnant's algorithm), so ISO instants parse in UTC.
local function daysFromCivil(y: number, m: number, d: number): number
  if m <= 2 then y -= 1 end
  local era = (if y >= 0 then y else y - 399) // 400
  local yoe = y - era * 400
  local mp = (m + 9) % 12
  local doy = (153 * mp + 2) // 5 + d - 1
  local doe = yoe * 365 + yoe // 4 - yoe // 100 + doy
  return era * 146097 + doe - 719468
end

local function parseIso(s: string?): number?
  if type(s) ~= "string" then return nil end
  local y, mo, d, h, mi, se = string.match(s, "^(%d+)-(%d+)-(%d+)T(%d+):(%d+):(%d+)")
  if not y then return nil end
  return daysFromCivil(tonumber(y) :: number, tonumber(mo) :: number, tonumber(d) :: number) * 86400
    + (tonumber(h) :: number) * 3600 + (tonumber(mi) :: number) * 60 + (tonumber(se) :: number)
end

local function untilText(iso: string?): string
  local at = parseIso(iso)
  if not at then return "Reset time not reported" end
  local diff = at - os.time()
  if diff <= 0 then return "Resetting now" end
  local minutes = diff // 60
  local days = minutes // 1440
  local hours = (minutes % 1440) // 60
  local mins = minutes % 60
  if days > 0 then return string.format("Resets in %dd %dh", days, hours) end
  if hours > 0 then return string.format("Resets in %dh %dm", hours, mins) end
  return string.format("Resets in %dm", math.max(1, mins))
end

local function toneColor(used: number): any
  if used >= 90 then return "status-danger" end
  if used >= 70 then return "status-warning" end
  return "status-success"
end

local function money(n: number): string
  if n < -0.005 then return string.format("-$%.2f", -n) end
  if n < 0.005 then return "$0.00" end
  return string.format("$%.2f", n)
end

local function meter(key: string, w: any, width: number)
  local used = math.clamp(tonumber(w.usedPct) or 0, 0, 100)
  local left = math.floor(100 - used)
  local fillW = math.max(0, math.floor(width * used / 100))
  return ui.col({ key = key, gap = 4, mt = 10 }, {
    ui.row({ align = "center" }, {
      ui.text(w.label or "Limit", { size = 12, color = "text-weak", grow = 1, truncate = true }),
      ui.text("{1}% left", { size = 12, weight = "semibold", tabular = true }, left),
    }),
    ui.box({ w = width, h = 6, radius = 3, fill = "surface-3", clip = true }, {
      ui.box({ w = fillW, h = 6, radius = 3, fill = toneColor(used) }),
    }),
    ui.text(untilText(w.resetsAt), { size = 11, color = "text-weaker" }),
  })
end

local function card(account: any, width: number)
  -- Icon and tint come from the server (see PROVIDERS), so a new provider needs no change here.
  local iconColor: any = if account.color then ui.hex(account.color) else "text-strong"
  local inner = math.max(80, width - 24)
  local children = {
    ui.row({ align = "center", gap = 8 }, {
      if account.icon then ui.icon(account.icon, { size = 16, color = iconColor }) else ui.spacer({ w = 0 }),
      ui.text(account.label or account.id, { size = 13, weight = "semibold", color = "text-strong", grow = 1, truncate = true }),
      if account.planLabel then ui.pill({ text = account.planLabel }) else ui.spacer({ w = 0 }),
    }),
  }
  local ok = account.status == "ok"
  local statusLine = if ok then (if account.note then account.note elseif account.periodEnd then "Period ends " .. string.sub(account.periodEnd, 1, 10) else "Live") else (account.note or "No reading")
  table.insert(children, ui.row({ align = "center", gap = 6, mt = 2 }, {
    ui.box({ w = 7, h = 7, radius = 4, fill = if ok then "status-success" else "status-danger" }),
    ui.text(statusLine, { size = 11, color = "text-weak", grow = 1, wrap = true }),
  }))
  for i, w in ipairs(account.windows or {}) do
    table.insert(children, meter(account.id .. ":" .. tostring(w.id or i), w, inner))
  end
  if account.balance then
    table.insert(children, ui.row({ align = "center", mt = 10 }, {
      ui.text("Wallet", { size = 12, color = "text-weak", grow = 1 }),
      ui.text(money(tonumber(account.balance.available) or 0), { size = 12, weight = "semibold", tabular = true }),
    }))
  end
  return ui.col({ key = "card:" .. tostring(account.id), pad = 12, radius = 10, fill = "surface-1", border = "border-weak" }, children)
end

-- The two windows the ring draws for an account: 5-hour (outer) and weekly (inner).
local function ringWindows(a: any): (any, any)
  local five: any, week: any = nil, nil
  for _, w in ipairs(a.windows or {}) do
    if five == nil and w.shortLabel == "5h" then five = w
    elseif week == nil and w.shortLabel == "wk" then week = w end
  end
  if five == nil and week == nil then
    local ws = a.windows or {}
    five, week = ws[1], ws[2]
  end
  return five, week
end

local function peakUsed(a: any): number
  local five, week = ringWindows(a)
  return math.max(tonumber(five and five.usedPct) or 0, tonumber(week and week.usedPct) or 0)
end

-- Accounts that have something to draw in a ring, in report order.
local function ringAccounts(report: any): { any }
  local out = {}
  for _, a in ipairs(report and report.accounts or {}) do
    local five, week = ringWindows(a)
    if five ~= nil or week ~= nil then table.insert(out, a) end
  end
  return out
end

-- The accounts the ring shows: the ones the user ticked, else (auto) the one with the fullest window.
-- The second value is true in auto mode.
local function shownAccounts(report: any, sel: any): ({ any }, boolean)
  local eligible = ringAccounts(report)
  local ids = if type(sel) == "table" and type(sel.ids) == "table" then sel.ids else {}
  if #ids > 0 then
    local want = {}
    for _, id in ipairs(ids) do want[id] = true end
    local out = {}
    for _, a in ipairs(eligible) do
      if want[a.id] then table.insert(out, a) end
    end
    if #out > 0 then return out, false end
  end
  local best: any = nil
  for _, a in ipairs(eligible) do
    if best == nil or peakUsed(a) > peakUsed(best) then best = a end
  end
  return (if best then { best } else {}), true
end

local function setup(ctx)
  local server = ctx:GetService("Server")
  local store = ctx:GetService("Store")
  local layout = ctx:GetService("Layout")
  local state = store:Memory("state", { loading = false, report = nil :: any, error = nil :: string? })

  local failures = 0

  -- Returns true when the read worked. The server can still be starting when the window opens, so
  -- the first failures stay quiet and are retried soon; the error only shows after three in a row.
  local function refresh(force: boolean): boolean
    local cur = state:Get()
    if cur.loading then return true end
    state:Set({ loading = true, report = cur.report, error = nil })
    local okCall, res = pcall(function()
      return server:RequestAsync("POST", "/api/rpc/usage/report", { input = { force = force } }, { server = "local", timeout = 60 })
    end)
    if okCall and res and res.ok and res.json and res.json.output then
      failures = 0
      state:Set({ loading = false, report = res.json.output.report, error = nil })
      return true
    end
    failures += 1
    local why = if not okCall then tostring(res) elseif res then (res.error or ("HTTP " .. tostring(res.status))) else "no answer"
    state:Set({ loading = false, report = cur.report, error = if failures >= 3 then why else nil })
    return false
  end

  task.spawn(function()
    while true do
      local good = refresh(false)
      task.wait(if good then REFRESH_SECONDS else math.min(5 * failures, 30))
    end
  end)

  ctx:AddPanel({
    id = "main",
    title = "Plans",
    description = "OpenDesign and Claude allowances",
    icon = "status",
    width = 340,
    render = function(view, props)
      local s = state:Get()
      local width = math.max(160, (props.width or 340) - 24)
      local body = {}
      table.insert(body, ui.row({ key = "toolbar", align = "center", gap = 8 }, {
        ui.text(if s.loading then "Reading…" elseif s.report then ("Updated " .. string.sub(s.report.fetchedAt or "", 12, 16) .. " UTC") else "Not read yet",
          { size = 11, color = "text-weaker", grow = 1 }),
        ui.button({ text = "Refresh", variant = "ghost", size = "small", loading = s.loading, disabled = s.loading,
          onPress = view:Handler(function() refresh(true) end) }),
      }))
      if s.error then
        table.insert(body, ui.text("Could not read usage: " .. s.error, { key = "err", size = 11, color = "status-danger", wrap = true }))
      end
      local accounts = if s.report then s.report.accounts else nil
      if accounts and #accounts > 0 then
        for _, a in ipairs(accounts) do table.insert(body, card(a, width)) end
      elseif not s.loading and s.report then
        table.insert(body, ui.text("No accounts configured.", { key = "empty", size = 12, color = "text-weak" }))
      elseif not s.report then
        table.insert(body, ui.shimmer("Reading your allowances…", { key = "loading", size = 12 }))
      end
      return ui.col({ pad = 12, gap = 10, h = "full", scrollY = true }, body)
    end,
  })


  -- Ring: for each shown account, its provider logo and two concentric arcs, outer = 5-hour, inner =
  -- weekly. By default it follows the account with the fullest window; ticking accounts in the card
  -- shows exactly those. The card is a pinned child of the ring, because popover anchors cannot
  -- target header nodes.
  local pick = store:Value("ring", { ids = {} })
  local hover = store:Memory("ring-ui", { open = false })
  local overRing, overCard = false, false

  local function closeSoon()
    task.spawn(function()
      task.wait(0.45)
      if not overRing and not overCard then hover:Set({ open = false }) end
    end)
  end

  local function toggleAccount(id: string)
    local report = state:Get().report
    local _, auto = shownAccounts(report, pick:Get())
    local ids = {}
    if not auto then
      for _, v in ipairs(pick:Get().ids or {}) do table.insert(ids, v) end
    end
    local at = table.find(ids, id)
    if at then table.remove(ids, at) else table.insert(ids, id) end
    pick:Set({ ids = ids })
  end

  local function plansCard(view: any, report: any, up: boolean)
    local sel = pick:Get()
    local shown, auto = shownAccounts(report, sel)
    local isShown = {}
    for _, a in ipairs(shown) do isShown[a.id] = true end
    local body: { any } = {}

    table.insert(body, ui.text("Plan usage", { size = 12, weight = "semibold", color = "text-strong", mx = 8, mt = 2 }))
    table.insert(body, ui.text("Tick the accounts to show in the header", { size = 11, color = "text-weaker", mx = 8, mb = 4 }))

    table.insert(body, ui.row({
      key = "pick-auto", align = "center", gap = 8, px = 8, py = 6, radius = 8, cursor = "pointer",
      hover = "surface-hover", fill = if auto then "surface-selected" else nil,
      onPress = view:Handler(function() pick:Set({ ids = {} }) end),
    }, {
      ui.checkbox({ text = "", checked = auto, presentation = true }),
      ui.text("Follow the fullest limit", { size = 12, color = "text-base", grow = 1 }),
    }))

    for _, a in ipairs(report and report.accounts or {}) do
      local brandColor: any = if a.color then ui.hex(a.color) else "icon-base"
      local five, week = ringWindows(a)
      local selectable = five ~= nil or week ~= nil
      local checked = selectable and not auto and isShown[a.id] == true
      local block: { any } = {
        ui.row({ align = "center", gap = 8 }, {
          if selectable then ui.checkbox({ text = "", checked = checked, presentation = true }) else ui.box({ w = 14, h = 14 }),
          if a.icon then ui.icon(a.icon, { size = 14, color = brandColor }) else ui.box({ w = 14, h = 14 }),
          ui.text(a.label or a.id, { size = 12, weight = "semibold", color = "text-strong", grow = 1, truncate = true }),
          if a.planLabel then ui.pill({ text = a.planLabel }) else ui.box({ w = 1, h = 1 }),
        }),
      }
      if #(a.windows or {}) == 0 then
        table.insert(block, ui.text(a.note or "No reading", { size = 11, color = if a.status == "ok" then "text-weaker" else "status-danger", wrap = true, ml = 22, mt = 2 }))
      end
      for i, w in ipairs(a.windows or {}) do
        table.insert(block, ui.box({ ml = 22 }, { meter("pm:" .. tostring(a.id) .. ":" .. tostring(w.id or i), w, 246) }))
      end
      table.insert(body, ui.col({
        key = "pick:" .. tostring(a.id), pad = 8, radius = 8, cursor = if selectable then "pointer" else "default",
        hover = if selectable then "surface-hover" else nil, fill = if checked then "surface-selected" else nil,
        onPress = view:Handler(function() if selectable then toggleAccount(a.id) end end),
      }, block))
    end

    table.insert(body, ui.button({
      text = "Open Plans panel", variant = "ghost", size = "small", mt = 2,
      onPress = view:Handler(function() hover:Set({ open = false }); layout:OpenPanel("main") end),
    }))

    return ui.box({ pin = if up then { bottom = 32, right = 0 } else { top = 32, right = 0 }, w = 320 }, {
      ui.col({
        key = "plans-card", pad = 6, gap = 2, w = 320, radius = 12, fill = "surface-1",
        border = "border-weak", shadow = "floating",
        onHover = view:Handler(function(ev)
          overCard = ev.entered == true
          if not overCard then closeSoon() end
        end),
      }, body),
    })
  end

  -- One account's mark: its logo, then thin arcs like the context meter beside it.
  local function accountMark(a: any): any
    local five, week = ringWindows(a)
    local p5: number? = if five then math.clamp(tonumber(five.usedPct) or 0, 0, 100) else nil
    local pw: number? = if week then math.clamp(tonumber(week.usedPct) or 0, 0, 100) else nil
    local arcs: any
    if p5 ~= nil and pw ~= nil then
      arcs = ui.box({ w = 18, h = 18 }, {
        ui.progressCircle({ percentage = p5, size = 18, strokeWidth = 2, progress = toneColor(p5) }),
        ui.box({ pin = { top = 4, left = 4 } }, {
          ui.progressCircle({ percentage = pw, size = 10, strokeWidth = 2, progress = toneColor(pw) }),
        }),
      })
    else
      local only = (p5 or pw or 0) :: number
      arcs = ui.progressCircle({ percentage = only, size = 18, strokeWidth = 2, progress = toneColor(only) })
    end
    local brandColor: any = if a.color then ui.hex(a.color) else "icon-weak"
    return ui.row({ key = "mark:" .. tostring(a.id), align = "center", gap = 5 }, {
      if a.icon then ui.icon(a.icon, { size = 13, color = brandColor }) else ui.box({ w = 1, h = 1 }),
      arcs,
    })
  end

  local function ringNode(view: any, props: any, alignEnd: boolean, up: boolean): any
    local s = state:Get()
    local shown = shownAccounts(s.report, pick:Get())
    if #shown == 0 then return nil end

    local children: { any } = {}
    for _, a in ipairs(shown) do table.insert(children, accountMark(a)) end
    if hover:Get().open then table.insert(children, plansCard(view, s.report, up)) end

    local row = ui.row({
      key = "plan-ring", gap = 10, align = "center", px = 6, py = 4, radius = 6, cursor = "pointer",
      hover = "surface-hover",
      onHover = view:Handler(function(ev)
        overRing = ev.entered == true
        if overRing then hover:Set({ open = true }) else closeSoon() end
      end),
      onPress = view:Handler(function() hover:Set({ open = not hover:Get().open }) end),
    }, children)
    if alignEnd then
      return ui.row({ key = "plan-ring-wrap", w = "full", justify = "end", px = 12 }, { row })
    end
    return row
  end

  -- In the session header, beside the context meter.
  ctx:AddSlot({ id = "ring", at = "session.header", order = RING_ORDER, render = function(view, props) return ringNode(view, props, false, false) end })

  ctx:AddCommand({
    id = "open",
    title = "Open usage panel",
    bind = "mod+shift+u",
    suggested = true,
    run = function() layout:OpenPanel("main") end,
  })
  ctx:AddCommand({
    id = "refresh",
    title = "Refresh usage allowances",
    run = function() task.spawn(refresh, true) end,
  })
end

return plugin.defineWindow(setup)
