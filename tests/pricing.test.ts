import { test } from "node:test";
import assert from "node:assert/strict";
import { applyCosts, monthlyTotal, parseCost, presetCost, formatMonthly } from "../src/quota/pricing.ts";
import type { UsageAccount, UsageReport } from "../rpc.ts";

const account = (provider: string, id: string, planLabel?: string): UsageAccount => ({
  id, provider, label: id, status: "ok", windows: [], ...(planLabel ? { planLabel } : {}),
});

const report = (...accounts: UsageAccount[]): UsageReport => ({ fetchedAt: "2026-12-25T00:00:00.000Z", accounts, warnings: [] });

test("a preset fills the price from the plan the provider reports", () => {
  assert.deepEqual(presetCost("tarka", "Unlimited"), { amount: 9.5, currency: "EUR", period: "month" });
  assert.deepEqual(presetCost("chatgpt", "Plus"), { amount: 20, currency: "EUR", period: "month" });
  assert.deepEqual(presetCost("chatgpt", "Pro"), { amount: 200, currency: "EUR", period: "month" });
    assert.deepEqual(presetCost("opendesign", "Go"), { amount: 8, currency: "EUR", period: "month" });
});

test("a stored price beats the preset, and a stored renewal is used", () => {
  const prices = new Map([["tarka:main", { amount: 8, currency: "EUR", period: "month" as const }]]);
  const renewals = new Map([["tarka:main", "2027-01-25"]]);
  const out = applyCosts(report(account("tarka", "main", "Unlimited")), prices, renewals);
  assert.deepEqual(out.accounts[0]?.cost, { amount: 8, currency: "EUR", period: "month" });
  assert.equal(out.accounts[0]?.renewsAt, "2027-01-25");
});

test("the monthly total sums per currency and never converts", () => {
  const out = applyCosts(
    report(account("tarka", "main", "Unlimited"), account("chatgpt", "personal", "Plus"), account("opendesign", "main", "Go")),
    new Map([["chatgpt:personal", { amount: 20, currency: "USD", period: "month" as const }]]),
    new Map(),
  );
  assert.deepEqual(out.monthlyTotal, [
    { amount: 17.5, currency: "EUR", period: "month" },
    { amount: 20, currency: "USD", period: "month" },
  ]);
    assert.deepEqual(out.accounts[2]?.cost, { amount: 8, currency: "EUR", period: "month" });
});

test("all default presets sum into one euro total", () => {
  const out = applyCosts(
    report(account("chatgpt", "go", "Go"), account("chatgpt", "plus", "Plus"), account("tarka", "main", "Unlimited")),
    new Map(),
    new Map(),
  );
  assert.deepEqual(out.monthlyTotal, [{ amount: 37.5, currency: "EUR", period: "month" }]);
});

test("a limitless account keeps no windows and its own counters", () => {
  const a = account("tarka", "main", "Unlimited");
  const out = applyCosts(
    report({ ...a, limitless: true, counters: [{ id: "tokens", label: "Tokens spent", value: 1_240_000, unit: "tokens", detail: "in 1.02M · out 0.22M" }] }),
    new Map(),
    new Map(),
  );
  assert.equal(out.accounts[0]?.limitless, true);
  assert.equal(out.accounts[0]?.counters?.[0]?.value, 1_240_000);
  assert.equal(out.accounts[0]?.windows.length, 0);
});

test("parseCost rejects junk instead of crashing the settings page", () => {
  assert.equal(parseCost(undefined), undefined);
  assert.equal(parseCost("{}"), undefined);
  assert.deepEqual(parseCost('{"amount":0}'), { amount: 0, currency: "EUR", period: "month" });
  assert.deepEqual(parseCost('{"amount":12.5,"currency":"EUR"}'), { amount: 12.5, currency: "EUR", period: "month" });
});

test("prices format with the right symbol", () => {
  assert.equal(formatMonthly({ amount: 9.5, currency: "EUR", period: "month" }), "€9.50/month");
  assert.equal(formatMonthly({ amount: 20, currency: "USD", period: "month" }), "$20/month");
});

test("a stored zero price beats a preset and means free, so it adds nothing to the total", () => {
  const go = account("chatgpt", "revolut", "Go");
  assert.equal(presetCost("chatgpt", "Go")?.amount, 8);
  const stored = parseCost(JSON.stringify({ amount: 0, currency: "EUR", period: "month" }));
  assert.ok(stored);
  const out = applyCosts(report(go), new Map([["chatgpt:revolut", stored]]), new Map());
  assert.equal(out.accounts[0]?.cost?.amount, 0);
  assert.deepEqual(out.monthlyTotal, []);
});
