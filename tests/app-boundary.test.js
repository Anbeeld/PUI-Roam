import assert from "node:assert/strict";
import { existsSync, readFileSync, realpathSync } from "node:fs";
import { registerHooks } from "node:module";
import { join, resolve } from "node:path";
import test from "node:test";
import { pathToFileURL } from "node:url";
import { approvalMainRules, approvalTargets } from "../scripts/approval-routing.js";
import { grantTargets } from "../scripts/role-grants.js";
import { roleRequestTargets } from "../scripts/role-requests.js";
import { projectPolicyTargets } from "../scripts/project-policy.js";
import { applyRules } from "../scripts/branding.js";
import { appRoleManagementTargets } from "../scripts/app-role-management.js";
import { appRoleTargets } from "../scripts/app-roles.js";
import { providerAppTargets } from "../scripts/provider-apps.js";
import { appBoundaryTargets } from "../scripts/app-boundary.js";

const sources = new Map();
const overlays = [{ rel: join("dist", "main.js"), rules: approvalMainRules }, ...approvalTargets, ...grantTargets, ...roleRequestTargets, ...projectPolicyTargets,
  ...appRoleManagementTargets, ...appRoleTargets, ...providerAppTargets, ...appBoundaryTargets];
for (const { rel, rules } of overlays) {
  if (!rel.endsWith(".js")) continue;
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
const { BACKGROUND_CONTEXT: ctx, Workspace, RolePlaces, Me } = await import("@earendil-works/pi-roam/v1");
const { Things } = await import("@earendil-works/pi-roam/v1/server");
const { TEST_MODEL_PROVIDER, TEST_PLACES, Place, testServer, owner, person } = await import("@earendil-works/pi-roam/v1/testing");
const { PersonRoles } = await import("../node_modules/@earendil-works/pi-roam/dist/src/things/lists.js");
hook.deregister();

const project = "pi.coding.project", session = "pi.sessions.session", coding = "pi.coding.app";
const forbidden = { code: "forbidden" };

async function fixture(t) {
  const server = await testServer({ plugins: [TEST_MODEL_PROVIDER, TEST_PLACES] }, ctx);
  t.after(() => server.close(ctx));
  const pi = await server.host.root(async c => (await c.get(Things, {})).pi({}, c), ctx);
  const machine = await owner(server, ctx);
  const editor = await person(server, { name: "Editor", in: [pi] }, ctx);
  const as = (principal, fn) => server.host.root(fn, ctx, { principal });
  const manage = fn => as(machine, async c => fn(await c.get(PersonRoles, { person: editor.person }), c));
  const role = (role, app = coding) => manage((r,c) => r.setAppRole({ app, role }, c));
  const bind = app => manage((r,c) => r.setAppKind({ kind: Place.name, app }, c));
  const at = (who, workspace, fn) => as(who, async c => fn(await c.get(Workspace, { workspace }), c));
  await at(machine, pi, (r,c) => r.setProjectDefaults({ shared: true }, c));
  const make = (kind, workspace = pi, who = machine) => at(who, workspace, async (r,c) => {
    const input = kind === project ? { folder: "/tmp" } : kind === session ? { model: null, location: null } : {};
    return (await r.makeWorkspace({ kind, name: "Test", input }, c)).workspace;
  });
  const archive = (who, workspace, archived) => at(who, pi, (r,c) => r.archiveWorkspace({ workspace, archived }, c));
  const direct = (workspace, role) => at(machine, workspace, (r,c) =>
    r.setRole({ party: { kind: "person", person: editor.person }, role }, c));
  return { pi, editor, machine, as, at, role, bind, make, archive, direct,
    peer: () => person(server, { name: "Unrestricted Editor", in: [pi] }, ctx) };
}

test("a Global Editor cannot use parent Move against a read-only app, even through an archived ancestor", async t => {
  const { pi, editor, machine, at, role, make, archive, direct } = await fixture(t);
  const root = await make(project);
  const inner = await make(Place.name, root);
  const other = await make(Place.name);
  await at(editor, pi, async (r,c) => {
    assert.ok(r.granted.has("move"));
    const remove = workspace => r.removeWorkspace({ workspace }, c);
    for (const low of ["viewer", "participant", "none"]) {
      await role(low);
      await assert.rejects(archive(editor, root, true), forbidden);
      await assert.rejects(remove(root), forbidden);
      await archive(machine, root, true);
      await assert.rejects(archive(editor, root, false), forbidden);
      await assert.rejects(archive(editor, inner, false), forbidden);
      await assert.rejects(remove(root), forbidden);
      await archive(machine, root, false);
    }
    await archive(editor, other, true);
    await archive(editor, other, false);
    await role("editor");
    await archive(editor, root, true);
    await archive(editor, root, false);
    await role("none");
    await direct(pi, "admin");
    await archive(editor, root, true);
    await archive(editor, root, false);
  });
});

test("app checks narrow creation, action visibility and destination lists live without adding Global authority", async t => {
  const { pi, editor, as, at, role, bind, make, direct, peer } = await fixture(t);
  const other = await make(Place.name);
  // Global starter items appear asynchronously, which changes the entire
  // catalog. Compare both people at the same revision after each write.
  await at(await peer(), pi, control => at(editor, pi, async (r,c) => {
    const { list } = await c.get(RolePlaces, { under: pi, kind: "", containers: false, makes: session, activity: false });
    const isDestination = () => list.value.rows.some(row => row.workspace === pi);
    const watched = await list.watch(c);
    watched.start(async () => {});
    try {
      assert.ok(isDestination());
      assert.deepEqual(r.makes.value, control.makes.value);
      assert.ok(r.makes.value.includes(project) && r.makes.value.includes(session));
      await role("viewer");
      assert.equal(isDestination(), false);
      assert.deepEqual(r.makes.value, control.makes.value.filter(kind => kind !== session && kind !== project));
      const me = await c.get(Me, {});
      assert.deepEqual(me.readOnlyRootKinds.value.toSorted(), [project, session]);
      for (const kind of [project, session]) await assert.rejects(make(kind, pi, editor), forbidden);
      await make(session, other, editor);
      await make(Place.name, pi, editor);
      await bind(coding);
      assert.ok(!r.makes.value.includes(Place.name));
      assert.ok(me.readOnlyRootKinds.value.includes(Place.name));
      await assert.rejects(make(Place.name, pi, editor), forbidden);
      await bind(null);
      assert.ok(r.makes.value.includes(Place.name));
      await role(null);
      assert.deepEqual(r.makes.value, control.makes.value);
      assert.ok(isDestination());
      await role("none");
      await direct(pi, "admin");
      assert.deepEqual(me.readOnlyRootKinds.value, []);
      await make(session, pi, editor);
    } finally { await watched.stop(); }
  }));
  await direct(pi, "viewer");
  await role("admin");
  await as(editor, async c => {
    const r = await c.get(Workspace, { workspace: pi });
    assert.ok(!r.makes.value.includes(project) && !r.granted.has("move"));
  });
});

test("source and destination app restrictions also apply when moving a workspace across Global", async t => {
  const { pi, editor, at, role, make, direct } = await fixture(t);
  const other = await make(Place.name);
  const id = await make(project);
  await direct(id, "admin");
  const move = (parent, to) => at(editor, parent, (r,c) => r.moveWorkspace({ workspace: id, to }, c));
  await role("viewer");
  await assert.rejects(move(pi, other), forbidden);
  await role(null);
  await move(pi, other);
  await role("none");
  await assert.rejects(move(other, pi), forbidden);
  await role("editor");
  await move(other, pi);
});
