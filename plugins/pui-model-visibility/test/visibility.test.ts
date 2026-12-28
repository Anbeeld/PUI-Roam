import assert from "node:assert/strict";
import { syncBuiltinESMExports } from "node:module";
import fs from "node:fs/promises";
import { resolve } from "node:path";
import test from "node:test";
import { BACKGROUND_CONTEXT as ctx } from "@earendil-works/pi-roam/v1";
import type { ProviderId } from "@earendil-works/pi-roam/v1/providers";
import { Things } from "@earendil-works/pi-roam/v1/server";
import { owner, person, TEST_MODEL_PROVIDER, testModelProvider, testServer } from "@earendil-works/pi-roam/v1/testing";
import { ModelVisibility, ModelVisibilityAdmin } from "../contract.ts";

async function fixture() {
  const plugins = [resolve(import.meta.dirname, ".."), TEST_MODEL_PROVIDER];
  if (process.platform !== "win32") return testServer({ plugins }, ctx);
  // Use directory junctions when Windows Developer Mode is off.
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

test("Owners adjust all sign-ins together, live for other people and across restart", async (t) => {
  let server = await fixture();
  t.after(() => server.close(ctx));
  const by = await owner(server, ctx);
  const workspace = await server.host.root(async (root) => (await root.get(Things, {})).pi({}, root), ctx);
  const provider = await testModelProvider(server, { workspace, by }, ctx);
  const other = await testModelProvider(server, { workspace, by, name: "Second" }, ctx);
  const guest = await server.client(await person(server, { name: "Guest" }, ctx), ctx);
  await assert.rejects(guest.root((root) => root.get(ModelVisibilityAdmin, {}), ctx));
  const admin = await server.client(by, ctx);
  await guest.root(async (reader) => {
    const view = await reader.get(ModelVisibility, { provider: other });
    assert.equal(view.canEdit.value, false);
    assert.deepEqual(view.hidden.value, []);
    await admin.root(async (writer) => {
      assert.equal((await writer.get(ModelVisibility, { provider })).canEdit.value, true);
      const settings = await writer.get(ModelVisibilityAdmin, {});
      await assert.rejects(
        settings.setVisible({ provider: "missing" as ProviderId, model: "faux-1", visible: false }, writer),
        /Model provider unavailable/,
      );
      await Promise.all(["faux-1", "faux-thinking"].map((model) =>
        settings.setVisible({ provider, model, visible: false }, writer),
      ));
      await t.waitFor(() => assert.deepEqual(view.hidden.value, ["faux-1", "faux-thinking"]));
      await settings.setVisible({ provider: other, model: "faux-1", visible: true }, writer);
      await t.waitFor(() => assert.deepEqual(view.hidden.value, ["faux-thinking"]));
    }, ctx);
  }, ctx);
  server = await server.restart(ctx);
  await (await server.client(by, ctx)).root(async (root) => {
    const view = await root.get(ModelVisibility, { provider });
    assert.deepEqual(view.hidden.value, ["faux-thinking"]);
    const settings = await root.get(ModelVisibilityAdmin, {});
    await settings.setVisible({ provider, model: "faux-thinking", visible: true }, root);
    await t.waitFor(() => assert.deepEqual(view.hidden.value, []));
  }, ctx);
});
