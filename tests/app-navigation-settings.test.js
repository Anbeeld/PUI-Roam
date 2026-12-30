import assert from "node:assert/strict";
import { existsSync, readFileSync, realpathSync } from "node:fs";
import { registerHooks } from "node:module";
import { join, resolve } from "node:path";
import test from "node:test";
import { pathToFileURL } from "node:url";
import { transformSync } from "esbuild";
import { applyRules } from "../scripts/branding.js";
import { approvalMainRules, approvalTargets } from "../scripts/approval-routing.js";
import { grantTargets } from "../scripts/role-grants.js";
import { roleRequestTargets } from "../scripts/role-requests.js";
import { projectPolicyTargets } from "../scripts/project-policy.js";
import { appNavigationSettingsTargets } from "../scripts/app-navigation-settings.js";
import { appRoleManagementTargets } from "../scripts/app-role-management.js";
import { appRoleTargets } from "../scripts/app-roles.js";
import { projectWebTargets } from "../scripts/project-web.js";
import { appBoundaryUiTargets } from "../scripts/app-boundary-ui.js";

const sources = new Map();
const overlays = [{ rel: join("dist", "main.js"), rules: approvalMainRules }, ...approvalTargets, ...grantTargets,
  ...roleRequestTargets, ...projectPolicyTargets, ...appRoleManagementTargets, ...appRoleTargets,
  ...projectWebTargets.filter(target => target.rel.endsWith("workspace-settings.tsx")),
  ...appNavigationSettingsTargets,
  ...appBoundaryUiTargets.filter(target => target.rel.endsWith("workspace-settings.tsx"))];
for (const { rel, rules } of overlays) {
  const file = resolve(import.meta.dirname, "../node_modules/@earendil-works/pi-roam", rel);
  const url = pathToFileURL(realpathSync(file)).href;
  const pristine = existsSync(file + ".pui-original") ? file + ".pui-original" : file;
  sources.set(url, applyRules(sources.get(url) ?? readFileSync(pristine, "utf8"), rel, rules));
}
const hook = registerHooks({
  load: (url, context, next) => sources.has(url) && url.endsWith(".js")
    ? { shortCircuit: true, format: "module", source: sources.get(url) }
    : next(url, context),
});
const { BACKGROUND_CONTEXT: ctx, Me, Workspace } = await import("@earendil-works/pi-roam/v1");
const { Things } = await import("@earendil-works/pi-roam/v1/server");
const { TEST_PLACES, Place, testServer, owner, person } = await import("@earendil-works/pi-roam/v1/testing");
const { PersonRoles } = await import("../node_modules/@earendil-works/pi-roam/dist/src/things/lists.js");
const { ThingsStore } = await import("../node_modules/@earendil-works/pi-roam/dist/src/things/contract.server.js");
hook.deregister();

test("the installation's mixed sidebar setting is opt-in, live and limited to signed-in Global Admins", async t => {
  let server = await testServer({ plugins: [TEST_PLACES] }, ctx);
  t.after(() => server.close(ctx));
  const pi = await server.host.root(async c => (await c.get(Things, {})).pi({}, c), ctx);
  const machine = await owner(server, ctx);
  const admin = await person(server, { name: "Admin", role: "admin", in: [pi] }, ctx);
  const editor = await person(server, { name: "Editor", in: [pi] }, ctx);
  const as = (principal, fn) => server.host.root(fn, ctx, { principal });
  const project = await as(machine, async c => (await c.get(Workspace, { workspace: pi })).makeWorkspace({
    kind: Place.name, name: "Private", input: {},
  }, c));
  const projectAdmin = await person(server, { name: "Project Admin", role: "admin", in: [project.workspace] }, ctx);
  const set = async (principal, enabled, workspace = pi) => (await server.client(principal, ctx))
    .root(async c => (await c.get(Workspace, { workspace })).setMixedAppSessions({ enabled }, c), ctx);
  const read = who => as(who, async c => (await c.get(Me, {})).mixedAppSessions.value);
  assert.equal(await read(machine), false);
  await as(machine, async c => (await c.get(PersonRoles, { person: editor.person }))
    .setAppRole({ app: "pi.coding.app", role: "admin" }, c));
  const forbidden = { code: "forbidden" };
  await (await server.client(editor, ctx)).root(async c => {
    const root = await c.get(Workspace, { workspace: pi });
    assert.equal(root.granted.has("share"), false);
    assert.equal(root.setMixedAppSessions, undefined);
  }, ctx);
  for (const caller of [
    { kind: "person", person: editor.person }, { kind: "agent", session: project.workspace }, { kind: "server" },
  ]) {
    await assert.rejects(server.host.root(async c => (await c.get(ThingsStore, {}))
      .setMixedAppSessions({ workspace: pi, caller, enabled: true }, c), ctx), forbidden);
  }
  await assert.rejects(set(projectAdmin, true, project.workspace), forbidden);
  await assert.rejects(set(machine, true, project.workspace), forbidden);
  for (const principal of [machine, { kind: "server" }]) {
    await assert.rejects(as(principal, async c => (await c.get(Workspace, { workspace: pi }))
      .setMixedAppSessions({ enabled: true }, c)), forbidden);
  }
  await as(projectAdmin, async c => {
    const me = await c.get(Me, {});
    assert.equal(me.mixedAppSessions.value, false);
    await set(admin, true);
    assert.equal(me.mixedAppSessions.value, true);
    await set(machine, true);
    assert.equal(me.mixedAppSessions.value, true);
    await set(admin, false);
    assert.equal(me.mixedAppSessions.value, false);
  });
  await set(machine, true);
  server = await server.restart(ctx);
  assert.equal(await read(projectAdmin), true);
  const client = await server.client(admin, ctx);
  await client.root(async c => {
    const held = await c.get(Workspace, { workspace: pi });
    await as(machine, async root => (await root.get(Workspace, { workspace: pi })).setRole({
      party: { kind: "person", person: admin.person }, role: "editor",
    }, root));
    await assert.rejects(held.setMixedAppSessions({ enabled: false }, c));
  }, ctx);
  assert.equal(await read(editor), true);
  await set(machine, false);
  assert.equal(await read(admin), false);
});

// Run the actual patched settings component with controlled live hook values.
test("the Apps switch follows the live policy and routes writes through Global Share", () => {
  const source = file => sources.get(pathToFileURL(realpathSync(resolve(import.meta.dirname,
    "../node_modules/@earendil-works/pi-roam/plugins/things", file))).href);
  function load(text, imports) {
    const { code } = transformSync(text, { loader: "tsx", format: "cjs", jsxFactory: "node", jsxFragment: "fragment" });
    const mod = {};
    const node = (type, props, ...children) => ({ type, ...props, children });
    Function("module", "require", "node", "fragment", code)(mod, name => imports[name] ?? {}, node, "fragment");
    return mod.exports;
  }
  const words = load(source("page-messages.ts"), { "./plugin.ts": { thingsPlugin: { messages: ({ en }) => en } } });
  const calls = [];
  const share = { setMixedAppSessions: (...args) => calls.push(args) };
  const root = { kind: "ready", held: { can: { share } } };
  const policy = { kind: "ready", held: { data: { mixedAppSessions: false } } };
  const action = { pending: false, run: fn => fn("context") };
  assert.equal(source("workspace-settings.tsx").match(/\btype ManagedRow,/g)?.length, 1);
  const { AppNavigationSettings } = load(source("workspace-settings.tsx") + "\nexport { AppNavigationSettings };", {
    react: { memo: fn => fn },
    "./page-messages.ts": words,
    "./workspace-info.ts": { INFO: ["info"] },
    "@earendil-works/pi-roam/v1": { Me },
    "@earendil-works/pi-roam/v1/web": {
      useWorkspace: (workspace, read) => { assert.equal(workspace, "root"); assert.deepEqual(read, []); return root; },
      useMessages: messages => ({ t: key => messages[key] }),
      useHeld: (type, params, keys) => { assert.equal(type, Me); assert.deepEqual(keys, ["mixedAppSessions"]); return policy; },
      useAction: held => { assert.equal(held, root.held); return action; },
      RowList: "list", SwitchRow: "switch", RowHeading: "heading",
    },
  });
  const draw = () => AppNavigationSettings({ workspace: "root" });
  const control = () => draw().children.find(row => row.type === "list").children[0];
  assert.equal(draw().children[0].children[0], "Apps");
  assert.equal(control().label, "Show projects and sessions from all apps");
  assert.equal(control().checked, false);
  control().onChange(true);
  assert.deepEqual(calls, [[{ enabled: true }, "context"]]);
  policy.held.data.mixedAppSessions = true;
  assert.equal(control().checked, true);
  action.pending = true;
  assert.equal(control().disabled, true);
  action.pending = false;
  policy.kind = "failed";
  policy.error = "Cannot load";
  assert.equal(control().disabled, true);
  assert.equal(draw().children.at(-1).text, "Cannot load");
  root.held.can.share = undefined;
  assert.equal(draw(), null);
});
