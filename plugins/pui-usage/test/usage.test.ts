import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs/promises";
import { syncBuiltinESMExports } from "node:module";
import { join, resolve } from "node:path";
import { DatabaseSync } from "node:sqlite";

import {
  BACKGROUND_CONTEXT as ctx,
  type Ctx,
  type FacetHost,
  type PiRoamPrincipal,
  type SessionId,
} from "@earendil-works/pi-roam/v1";
import type { ModelId, ProviderId } from "@earendil-works/pi-roam/v1/providers";
import { Things } from "@earendil-works/pi-roam/v1/server";
import { owner, person, testHarness, testServer, TEST_MODEL_PROVIDER } from "@earendil-works/pi-roam/v1/testing";
import { fauxAssistantMessage, fauxToolCall } from "@earendil-works/pi-roam/v1/worker";
import { OFF_NOTE, ON_NOTE } from "../agent-words.ts";
import { SessionUsage, Usage } from "../contract.ts";
import { LIMIT_SOURCES } from "../limit-sources.ts";
import { authorizeGoKey, Limits } from "../limits.ts";
import { LimitsReader, type FoundPlan } from "../limits-reader.ts";
import { fastRequest, selectedPlan } from "../pui.ts";
import serverFacet from "../server.ts";
import { totalsOf } from "../spend-totals.ts";
import { split, UsageStore } from "../store.ts";

async function fixture(plugins: string[]) {
  if (process.platform !== "win32") return testServer({ plugins }, ctx);
  // The Roam fixture links plugin directories. Junctions work without Developer Mode.
  const link = fs.symlink;
  try {
    fs.symlink = (target, path, type) => link(target, path, type === "dir" ? "junction" : type);
    syncBuiltinESMExports();
    return await testServer({ plugins }, ctx);
  } finally {
    fs.symlink = link;
    syncBuiltinESMExports();
  }
}

async function withNow<T>(nowMs: () => number, fn: () => Promise<T>): Promise<T> {
  const realNow = Date.now;
  Date.now = nowMs;
  try {
    return await fn();
  } finally {
    Date.now = realNow;
  }
}

async function findTableRows<T>(dataDir: string, tableFragment: string): Promise<T[]> {
  const found: T[] = [];
  const entries = await fs.readdir(dataDir, { recursive: true, withFileTypes: true });
  for (const entry of entries) {
    if (!entry.isFile() || !entry.name.endsWith(".sqlite")) continue;
    const dbPath = join(entry.parentPath, entry.name);
    const db = new DatabaseSync(dbPath, { readOnly: true });
    try {
      const tables = db
        .prepare("SELECT name FROM sqlite_master WHERE type = 'table' AND name LIKE ?")
        .all(`%${tableFragment}%`) as Array<{ name: string }>;
      for (const { name } of tables) {
        const rows = db.prepare(`SELECT * FROM "${name.replaceAll('"', '""')}"`).all() as T[];
        found.push(...rows);
      }
    } finally {
      db.close();
    }
  }
  return found;
}

test("A bound Go authorization refuses stale setup, custom headers and missing permissions", async () => {
  const request = { model: "model" as ModelId, revision: "model-revision" };
  let current = true;
  const binding = { ...request, current: () => current };
  const context = ctx as Ctx<PiRoamPrincipal>;
  let calls = 0;
  const moved = async (args: typeof request) => {
    calls++;
    assert.deepEqual(args, request);
    current = false;
    return { auth: { apiKey: "fixture" } };
  };
  assert.equal(await authorizeGoKey(binding, moved, context), undefined);
  assert.equal(await authorizeGoKey(binding, moved, context), undefined);
  assert.equal(await authorizeGoKey(undefined, moved, context), undefined);
  assert.equal(calls, 1);
  current = true;
  const headers = async () => ({ auth: { headers: { extra: "fixture" } } });
  assert.equal(await authorizeGoKey(binding, headers, context), undefined);
  await assert.rejects(authorizeGoKey(binding, async () => { throw Error("denied"); }, context), /denied/);
});

test("Selected provider ID distinguishes sign-ins of the same kind", () => {
  const usage = { plans: ["a", "b"].map((provider) => ({ provider, plan: "Codex" })), note: "ok" };
  assert.deepEqual(selectedPlan(usage, "b").plans, [usage.plans[1]]);
  assert.deepEqual(selectedPlan(usage, "a").plans, [usage.plans[0]]);
  assert.deepEqual(selectedPlan(usage).plans, []);
  const now = Date.now();
  const row = { hour: Math.floor(now / 3600000), input: 1, output: 2, cacheRead: 3, cacheWrite: 4, cost: 1, model: "m", name: "Codex" };
  const totals = totalsOf([{ ...row, provider: "a" }, { ...row, provider: "b" }, { ...row, provider: "b", hour: row.hour - 26 }], 1, now);
  assert.equal(totals.tokens, 20);
  assert.equal(totals.models.length, 2);
});

test("Codex priority is opt-in and respects explicit tiers", () => {
  const api = "openai-codex-responses";
  const body = Object.freeze({ model: "x" });
  assert.equal(fastRequest(api, body), undefined);
  assert.equal(fastRequest("openai-responses", body, "1"), undefined);
  assert.equal(fastRequest(api, { service_tier: "flex" }, "1"), undefined);
  assert.deepEqual(fastRequest(api, body, "1"), { payload: { model: "x", service_tier: "priority" } });
});

test("Plan reads start on, remain owner-controlled, and preserve opt-out across reports and restart", async (t) => {
  let server = await fixture([resolve(import.meta.dirname, "..")]);
  t.after(() => server.close(ctx));
  const admin = await owner(server, ctx);
  const guest = await server.client(await person(server, { name: "Guest" }, ctx), ctx);
  await assert.rejects(guest.root((root) => root.get(Usage, {}), ctx));
  const client = await server.client(admin, ctx);
  const provider = "missing" as ProviderId;
  await client.root(async (root) => {
    const usage = await root.get(Usage, {});
    assert.equal(usage.on.value, true);
    await usage.readPlan({ provider, manual: false }, root);
    await usage.readPlan({ provider, manual: true }, root);
    assert.deepEqual(usage.plans.value, []);
    await usage.setOn({ on: false }, root);
  }, ctx);
  await server.host.root(async (root) => {
    const store = await root.get(UsageStore, {});
    await store.report({ session: "s" as SessionId, conversation: "c", ledger: [], names: [] }, root);
    assert.equal(await store.isOn({}, root), false);
  }, ctx);
  server = await server.restart(ctx);
  await (await server.client(admin, ctx)).root(async (root) => {
    const usage = await root.get(Usage, {});
    assert.equal(usage.on.value, false);
    await usage.setOn({ on: true }, root);
  }, ctx);
  await server.host.root(async (root) => assert.equal(await (await root.get(UsageStore, {})).isOn({}, root), true), ctx);
});

test("Usage server and ledger work with plan reads explicitly off", async () => {
  const plugins = [resolve(import.meta.dirname, "..")];
  const server = await fixture([...plugins, TEST_MODEL_PROVIDER]);
  try {
    await server.host.root(async (root) => (await root.get(UsageStore, {})).setOn({ on: false }, root), ctx);
    const h = await testHarness(server, { plugins }, ctx);
    try {
      h.respond([
        fauxAssistantMessage(fauxToolCall("codemode", { code: "console.log(await tools.local__usage__tools__limits({}))" }), {
          stopReason: "toolUse",
        }),
        fauxAssistantMessage("done"),
      ]);
      await h.ask("usage", ctx);
      assert.match(h.results().at(-1)!.text, /switched off/);
    } finally {
      await h.close(ctx);
    }
  } finally {
    await server.close(ctx);
  }
});

test("Selected refreshes honor the automatic interval, manual gap and provider backoff", async (t) => {
  let now = 0;
  const calls: string[] = [];
  const source = LIMIT_SOURCES.find((source) => source.plan === "OpenCode Go")!;
  const request = t.mock.method(globalThis, "fetch", async () =>
    now < 330_000
      ? Response.json({ usage: { rolling: { percent: 12 }, weekly: { percent: 35 }, monthly: { percent: 21 } } })
      : new Response(null, { status: 429, headers: { "Retry-After": "900" } }),
  );
  const find = async (): Promise<FoundPlan[]> =>
    ["a", "b"].map((name) => ({
      name,
      provider: name as ProviderId,
      source,
      authorize: async () => {
        calls.push(name);
        return { token: "synthetic" };
      },
    }));
  const reader = new LimitsReader(() => {}, () => now);
  const provider = "a" as ProviderId;
  await reader.read(find, provider);
  now = 29_999;
  await reader.read(find, provider, true);
  now++;
  await reader.read(find, provider);
  assert.equal(request.mock.callCount(), 1);
  await reader.read(find, provider, true);
  now += 299_999;
  await reader.read(find, provider);
  assert.equal(request.mock.callCount(), 2);
  now++;
  await reader.read(find, provider);
  now += 899_999;
  await reader.read(find, provider, true);
  assert.equal(request.mock.callCount(), 3);
  now++;
  await reader.read(find, provider, true);
  assert.equal(request.mock.callCount(), 4);
  assert.deepEqual(calls, Array(4).fill("a"));
});

test("Turning off plan reads during authorization cancels the request and clears the cache", async (t) => {
  const request = t.mock.method(globalThis, "fetch", async () => new Response(null, { status: 500 }));
  const provider = "selected" as ProviderId;
  const source = LIMIT_SOURCES.find((source) => source.plan === "OpenCode Go")!;
  const readings: unknown[] = [];
  const reader = new LimitsReader((plans) => readings.push(plans));
  await reader.read(async () => [{
    name: "Selected",
    provider,
    source,
    authorize: async () => {
      reader.forget();
      return { token: "synthetic" };
    },
  }], provider);
  assert.equal(request.mock.callCount(), 0);
  assert.deepEqual(readings, [[]]);
});

test("Enabled reads authorize only the selected sign-in, even for overlapping requests", async () => {
  const calls: string[] = [];
  const source = LIMIT_SOURCES.find((source) => source.plan === "Codex")!;
  const find = async (): Promise<FoundPlan[]> =>
    ["a", "b", "c"].map((name) => ({
      name,
      provider: name as ProviderId,
      source,
      authorize: async () => {
        calls.push(name);
        return { problem: "noAuth" as const };
      },
    }));
  const reader = new LimitsReader(() => {});
  await reader.read(find, "missing" as ProviderId);
  assert.deepEqual(calls, []);
  await reader.read(find, "b" as ProviderId);
  assert.deepEqual(calls, ["b"]);
  await Promise.all(["a", "b", "a"].map((provider) => reader.read(find, provider as ProviderId)));
  assert.deepEqual(calls, ["b", "a"]);
  reader.forget();
  await reader.read(find);
  assert.deepEqual(calls, ["b", "a", "a", "b", "c"]);
});

test("split separates provider and model, preserving slashes in model ids", () => {
  assert.deepEqual(split("prov-1/org/model-a"), { provider: "prov-1", model: "org/model-a" });
  assert.deepEqual(split("/web-search"), { provider: "", model: "web-search" });
  assert.deepEqual(split("bare"), { provider: "", model: "bare" });
});

test("UsageStore counts ledger deltas, ignores rewinds, and prunes stale ledger rows completely", async () => {
  const DAY_MS = 24 * 60 * 60 * 1000;
  const BASE = Date.UTC(2026, 0, 1, 12, 0, 0);
  let now = BASE;
  const plugins = [resolve(import.meta.dirname, "..")];
  const server = await fixture([...plugins, TEST_MODEL_PROVIDER]);
  try {
    const session = "sess-1" as SessionId;
    const names = [{ provider: "p1", name: "Provider 1" }];
    const line = (key: string, input: number, output = 0, cost = 0) => ({
      key,
      input,
      output,
      cacheRead: 0,
      cacheWrite: 0,
      cost,
    });

    await withNow(() => now, async () => {
      await server.host.root(async (root) => {
        const store = await root.get(UsageStore, {});

        // First report for each conversation establishes baseline (nothing added to hours).
        assert.equal(await store.isOn({}, root), true);
        await store.report(
          {
            session,
            conversation: "conv-stale",
            ledger: [line("p1/m1", 100, 10, 1), line("p1/m2", 50, 5, 0.5)],
            names,
          },
          root,
        );
        assert.equal(await store.isOn({}, root), true);
        await store.report(
          {
            session,
            conversation: "conv-active",
            ledger: [line("p1/m1", 10, 1, 0.1), line("p1/m2", 20, 2, 0.2)],
            names,
          },
          root,
        );
        await store.report(
          {
            session,
            conversation: "conv-reborn",
            ledger: [line("p1/m1", 30, 3, 0.3)],
            names,
          },
          root,
        );

        // Second report on conv-stale counts exact delta.
        await store.report(
          {
            session,
            conversation: "conv-stale",
            ledger: [line("p1/m1", 150, 25, 1.5), line("p1/m2", 50, 5, 0.5)],
            names,
          },
          root,
        );
        // Rewind on conv-stale counts zero delta; subsequent growth counts from rewound value.
        await store.report(
          {
            session,
            conversation: "conv-stale",
            ledger: [line("p1/m1", 120, 20, 1.2), line("p1/m2", 50, 5, 0.5)],
            names,
          },
          root,
        );
        await store.report(
          {
            session,
            conversation: "conv-stale",
            ledger: [line("p1/m1", 160, 30, 2.0), line("p1/m2", 50, 5, 0.5)],
            names,
          },
          root,
        );

        // Check exact aggregated deltas before advancing past the 31-day hours retention window.
        const beforePruneHours = await findTableRows<{
          provider: string;
          model: string;
          name: string;
          input: number;
          output: number;
          cost: number;
        }>(server.dataDir, "hours");
        const m1Before = beforePruneHours.find((r) => r.provider === "p1" && r.model === "m1");
        assert.ok(m1Before, "expected aggregated hours row for p1/m1");
        assert.equal(m1Before.name, "Provider 1");
        // (150-100) + (160-120) = 90 input, (25-10) + (30-20) = 25 output, (1.5-1) + (2.0-1.2) = 1.3 cost
        assert.equal(m1Before.input, 90);
        assert.equal(m1Before.output, 25);
        assert.ok(Math.abs(m1Before.cost - 1.3) < 1e-9);

        // 50 days later: conv-active reports with p1/m1 unchanged (stays at BASE) and p1/m2 grown.
        now = BASE + 50 * DAY_MS;
        await store.report(
          {
            session,
            conversation: "conv-active",
            ledger: [line("p1/m1", 10, 1, 0.1), line("p1/m2", 40, 4, 0.4)],
            names,
          },
          root,
        );

        // 91 days after BASE: conv-reborn reports again, triggering prune.
        // conv-stale (mark at BASE) must lose BOTH key="" AND its non-empty key rows.
        // conv-active (mark at BASE+50d) must keep its mark AND unchanged p1/m1 row (at=BASE).
        // conv-reborn (currently being reported) must keep its refreshed mark AND line row.
        now = BASE + 91 * DAY_MS;
        await store.report(
          {
            session,
            conversation: "conv-reborn",
            ledger: [line("p1/m1", 35, 4, 0.35)],
            names,
          },
          root,
        );
      }, ctx);
    });

    const hourRows = await findTableRows<{
      provider: string;
      model: string;
      name: string;
      input: number;
      output: number;
      cost: number;
    }>(server.dataDir, "hours");
    const m1 = hourRows.find((r) => r.provider === "p1" && r.model === "m1");
    assert.ok(m1, "expected fresh hours row for conv-reborn p1/m1");
    // Old BASE hours row was pruned (>31 days); only conv-reborn's delta (35-30=5, 4-3=1, 0.35-0.3=0.05) remains.
    assert.equal(m1.input, 5);
    assert.equal(m1.output, 1);
    assert.ok(Math.abs(m1.cost - 0.05) < 1e-9);

    const rows = await findTableRows<{ session: string; conversation: string; key: string; at: number }>(
      server.dataDir,
      "ledgers",
    );
    assert.deepEqual(
      rows.filter((r) => r.conversation === "conv-stale"),
      [],
      "expected all ledger rows (including non-empty keys) for pruned conversation to be deleted",
    );
    assert.deepEqual(
      rows
        .filter((r) => r.conversation === "conv-active")
        .map((r) => r.key)
        .sort(),
      ["", "p1/m1", "p1/m2"],
      "expected active conversation to keep mark and unchanged older key rows",
    );
    assert.deepEqual(
      rows
        .filter((r) => r.conversation === "conv-reborn")
        .map((r) => r.key)
        .sort(),
      ["", "p1/m1"],
      "expected currently reported stale conversation to keep its refreshed rows",
    );
  } finally {
    await server.close(ctx);
  }
});

test("SessionUsage.limits returns OFF_NOTE if usage is turned off while limits.read is in flight", async () => {
  const plugins = [resolve(import.meta.dirname, "..")];
  const server = await fixture([...plugins, TEST_MODEL_PROVIDER]);
  const provider = "prov-1" as ProviderId;
  const workerPrincipal = { kind: "worker" as const, session: "sess-1" as SessionId };
  let allowUse = true;
  let turnOffInFlight = false;
  let capturedSessionUsageFactory:
    | ((
        params: Record<string, never>,
        principal: PiRoamPrincipal,
        admitted: { session: SessionId },
        self: unknown,
      ) => { limits: (args: { provider: ProviderId }, callCtx: typeof ctx) => Promise<{ plans: unknown[]; note: string }> })
    | undefined;

  const wrapper = {
    serve: (contract: unknown, factory: unknown) => {
      if (contract === SessionUsage) {
        capturedSessionUsageFactory = factory as typeof capturedSessionUsageFactory;
      }
    },
  } as unknown as FacetHost<PiRoamPrincipal>;
  serverFacet.setup(wrapper, {} as never);
  assert.ok(capturedSessionUsageFactory, "expected server.ts to serve SessionUsage");

  try {
    await server.host.root(async (root) => {
      const usageStore = await root.get(UsageStore, {});
      const fakeLimits = {
        plans: { value: [] },
        read: async (_args: unknown, callCtx: typeof ctx) => {
          if (turnOffInFlight) {
            turnOffInFlight = false;
            await usageStore.setOn({ on: false }, callCtx);
          }
          return null;
        },
      };
      const fakeThings = {
        answerOf: async () => (allowUse ? { ticks: ["use"] } : { ticks: [] }),
      };
      const fakeSelf = {
        get: (contract: unknown) => {
          if (contract === UsageStore) return usageStore;
          if (contract === Limits) return fakeLimits;
          if (contract === Things) return fakeThings;
          throw new Error(`unexpected contract: ${String(contract)}`);
        },
      };
      const sessionUsage = capturedSessionUsageFactory!({}, workerPrincipal, { session: workerPrincipal.session }, fakeSelf);

      await usageStore.setOn({ on: false }, root);
      assert.deepEqual(await sessionUsage.limits({ provider }, root), { plans: [], note: OFF_NOTE });

      // On, access denied -> denied note.
      await usageStore.setOn({ on: true }, root);
      allowUse = false;
      assert.deepEqual(await sessionUsage.limits({ provider }, root), {
        plans: [],
        note: "No access to the selected provider.",
      });

      // On, access allowed, remains on -> ON_NOTE.
      allowUse = true;
      assert.deepEqual(await sessionUsage.limits({ provider }, root), { plans: [], note: ON_NOTE });

      // On, access allowed, turned off while limits.read is in flight -> OFF_NOTE.
      turnOffInFlight = true;
      assert.deepEqual(await sessionUsage.limits({ provider }, root), { plans: [], note: OFF_NOTE });
    }, ctx);
  } finally {
    await server.close(ctx);
  }
});
