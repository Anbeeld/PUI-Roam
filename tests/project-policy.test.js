import assert from "node:assert/strict";
import { existsSync, readFileSync, realpathSync } from "node:fs";
import { registerHooks } from "node:module";
import { resolve } from "node:path";
import test from "node:test";
import { pathToFileURL } from "node:url";
import { approvalTargets } from "../scripts/approval-routing.js";
import { grantTargets } from "../scripts/role-grants.js";
import { roleRequestTargets } from "../scripts/role-requests.js";
import { projectPolicyTargets } from "../scripts/project-policy.js";
import { applyRules } from "../scripts/branding.js";

const sources = new Map();
for (const { rel, rules } of [...approvalTargets, ...grantTargets, ...roleRequestTargets, ...projectPolicyTargets]) {
  if (!rel.includes("src") || !rel.endsWith(".js")) continue;
  const path = resolve(import.meta.dirname, "../node_modules/@earendil-works/pi-roam", rel);
  const url = pathToFileURL(realpathSync(path)).href;
  const pristine = existsSync(path + ".pui-original") ? path + ".pui-original" : path;
  sources.set(url, applyRules(sources.get(url) ?? readFileSync(pristine, "utf8"), rel, rules));
}
const hook = registerHooks({
  load: (url, context, next) => sources.has(url)
    ? { shortCircuit: true, format: "module", source: sources.get(url) }
    : next(url, context),
});
const { BACKGROUND_CONTEXT: ctx, Workspace } = await import("@earendil-works/pi-roam/v1");
const { Things } = await import("@earendil-works/pi-roam/v1/server");
const { TEST_MODEL_PROVIDER, testServer, owner, person } = await import("@earendil-works/pi-roam/v1/testing");
hook.deregister();

async function fixture(t) {
  let server = await testServer({ plugins: [TEST_MODEL_PROVIDER] }, ctx);
  t.after(() => server.close(ctx));
  const pi = await server.host.root(async c => (await c.get(Things, {})).pi({}, c), ctx);
  const admin = await owner(server, ctx);
  const editor = await person(server, { name: "Creator", in: [pi] }, ctx);
  const colleague = await person(server, { name: "Peer", in: [pi] }, ctx);
  const at = (principal, workspace, fn) => server.host.root(async c =>
    fn(await c.get(Workspace, { workspace }), c), ctx, { principal });
  const read = (who, workspace = pi) => at(who, workspace, r => r.projectDefaults.value);
  const set = (workspace, shared) => at(admin, workspace, (r,c) => r.setProjectDefaults({ shared }, c));
  const make = (who, workspace, input = {}) => at(who, workspace, async (r,c) => (await r.makeWorkspace({
    name: "Test", kind: "pi.coding.project", input: { folder: "/tmp", ...input },
  }, c)).workspace);
  const info = (workspace, who = admin) => at(who, workspace, r => r.info.value);
  return { pi, admin, editor, colleague, at, read, set, make, info, restart: async () => {
    server = await server.restart(ctx);
  } };
}

test("project sharing is independent, inherited live and writable only by human administrators", async t => {
  const { pi, admin, editor, at, read, set, make, restart } = await fixture(t);
  assert.equal((await read(admin)).shared, true);
  assert.equal((await read(editor)).canEdit, false);
  await assert.rejects(at(editor, pi, (r,c) => r.setProjectDefaults({ shared: false }, c)));
  await assert.rejects(set(pi, null), { code: "forbidden" });
  await set(pi, true);
  const parent = await make(admin, pi);
  const child = await make(admin, parent);
  await at(admin, child, async r => {
    assert.deepEqual(r.projectDefaults.value, { shared: true, local: false, canEdit: true });
    await set(pi, false);
    assert.equal(r.projectDefaults.value.shared, false);
    await set(parent, true);
    assert.equal(r.projectDefaults.value.shared, true);
    await set(parent, null);
    assert.equal(r.projectDefaults.value.shared, false);
  });
  await at({ kind: "server" }, pi, (r,c) => r.setProjectDefaults({ shared: true }, c));
  await restart();
  assert.deepEqual(await read(admin), { shared: false, local: true, canEdit: true });
  assert.equal((await read(admin, child)).shared, false);
});

test("Editors follow either default while an Admin can override in either direction", async t => {
  const { pi, admin, editor, colleague, make, set, info } = await fixture(t);
  for (const shared of [false, true]) {
    await set(pi, shared);
    await assert.rejects(make(editor, pi, { private: shared }), { code: "forbidden" });
    const project = await make(editor, pi);
    assert.equal((await info(project, editor)).private, !shared);
    if (shared) assert.equal((await info(project, colleague)).present, true);
    else await assert.rejects(info(project, colleague), { code: "forbidden" });
    const override = await make(admin, pi, { private: shared });
    assert.equal((await info(override)).private, shared);
    await set(pi, !shared);
    assert.equal((await info(project)).private, !shared);
  }
});
