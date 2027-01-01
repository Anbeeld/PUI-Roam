import assert from "node:assert/strict";
import { resolve } from "node:path";
import test from "node:test";
import { BACKGROUND_CONTEXT as ctx } from "@earendil-works/pi-roam/v1";
import { owner, person, testServer } from "@earendil-works/pi-roam/v1/testing";
import { Updates } from "../contract.ts";

test("only owners can hold updates and opt in across restarts", async t => {
  let server = await testServer({ plugins: [resolve(import.meta.dirname, "..")] }, ctx);
  t.after(() => server.close(ctx));
  const guest = await server.client(await person(server, { name: "Guest" }, ctx), ctx);
  await assert.rejects(guest.root(root => root.get(Updates, {}), ctx));
  const by = await owner(server, ctx);
  await (await server.client(by, ctx)).root(async root => {
    const updates = await root.get(Updates, {});
    assert.equal(updates.status.value.autoUpdate, false);
    assert.equal(updates.status.value.intervalHours, 24);
    for (const intervalHours of [0, 169]) {
      await assert.rejects(async () => updates.setAutoUpdate({ autoUpdate: true, intervalHours }, root));
    }
    await updates.setAutoUpdate({ autoUpdate: true, intervalHours: 168 }, root);
    await t.waitFor(() => assert.equal(updates.status.value.autoUpdate, true));
  }, ctx);
  server = await server.restart(ctx);
  await (await server.client(by, ctx)).root(async root => {
    const updates = await root.get(Updates, {});
    assert.equal(updates.status.value.autoUpdate, true);
    assert.equal(updates.status.value.intervalHours, 168);
    await updates.setAutoUpdate({ autoUpdate: false, intervalHours: 1 }, root);
    await t.waitFor(() => assert.equal(updates.status.value.autoUpdate, false));
  }, ctx);
});
