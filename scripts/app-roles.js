// Pi Roam 1.12.0. An app is a step of the role walk only. Workspace paths,
// content, creation at Global and the mutable Opens with setting stay as-is.
import { join } from "node:path";

const targets = new Map();
function rule(file, from, to, count = 1) {
  const rel = join("dist", file === "main.js" ? file : "src/things/" + file + ".js");
  if (!targets.has(rel)) targets.set(rel, { rel, rules: [] });
  targets.get(rel).rules.push({ from, to, count });
}
function both(file, from, to, bundleFrom, bundleTo) {
  rule(file, from, to);
  rule("main.js", bundleFrom, bundleTo);
}

// Use the same cache reads in a transaction's admission check and in live
// views. A nested project or session inherits the mapping of its outer root.
const mapping = `
  puiAppStep(kind, parent) {
    if (!parent || this.#line(parent)?.parent !== NO_PARENT) return [];
    const app = kind === "pi.coding.project" || kind === "pi.sessions.session"
      ? "pi.coding.app" : this.reads.appKinds.get({kind})?.app;
    return app ? [{at:"pui-app/" + app, private:false}] : [];
  }
  *puiAppRoots(at) {
    if (!at.startsWith("pui-app/")) return;
    const app = at.slice("pui-app/".length);
    const {workspaces, appKinds} = this.reads;
    const pi = workspaces.index("children").get(NO_PARENT).values().next().value;
    if (!pi) return;
    const children = workspaces.index("childrenOf");
    if (app === "pi.coding.app") {
      yield* children.get(pi.workspace, "pi.coding.project").values();
      yield* children.get(pi.workspace, "pi.sessions.session").values();
    }
    for (const {kind} of appKinds.index("byApp").get(app).values())
      yield* children.get(pi.workspace, kind).values();
  }
`;
both("access-rules", "walkOf(workspace) {", mapping + "walkOf(workspace) {",
  "walkOf(workspace){let walk6=", mapping + "walkOf(workspace){let walk6=");
both("access-rules", "walk.push({ at, private: line.private });",
  "walk.push({ at, private: line.private }, ...this.puiAppStep(line.kind, line.parent));",
  "walk6.push({at:at4,private:line2.private})",
  "walk6.push({at:at4,private:line2.private},...this.puiAppStep(line2.kind,line2.parent))");
// The parent-role fast path must not skip an app step.
both("access-rules", "!this.#rowsAt(workspace, parties)",
  "!this.#rowsAt(workspace, parties) && !this.puiAppStep(line.kind, line.parent).length",
  "!this.#rowsAt(workspace,parties)",
  "!this.#rowsAt(workspace,parties)&&!this.puiAppStep(line2.kind,line2.parent).length");

// Candidate roots for RolePlaces, picker and inert paths. Actual admission
// still goes through the regular role walk, including None and Private.
both("access-rules", "read?.();\n                if (role === \"none\")\n                    continue;",
  "read?.(); if (role === \"none\") continue; yield* this.puiAppRoots(at);",
  'if(read2?.(),role==="none")continue;', 'if(read2?.(),role==="none")continue; yield* this.puiAppRoots(at4);');
const starts = at => `{
  from(this.#startOf(${at},who));
  for (const root of this.#rules.puiAppRoots(${at})) from(this.#startOf(root.workspace,who));
}`;
both("presence-paths", 'if (role !== "none")\n                    from(this.#startOf(at, who));',
  'if (role !== "none") ' + starts("at"),
  'role!=="none"&&from(this.#startOf(at4,who));', 'if(role!=="none")' + starts("at4"));
// A non-None standing app grant is a role below Pi, never a role in Pi.
both("role-persons", "const placed = placeOf(r, at);",
  'if (at.startsWith("pui-app/") && root === r.pi()) return true; const placed = placeOf(r, at);',
  "let placed3=placeOf3(r,at4);if(placed3",
  'if(at4.startsWith("pui-app/")&&root===r.pi())return true; let placed3=placeOf3(r,at4);if(placed3');

// Enumerate parties on the role walk, not only physical ancestors. Keep
// the app's own key as Share's origin so the row is never a direct grant.
const path = "r.rules.walkOf(here.workspace) ?? []";
rule("list-rows", "for (const at of here.depths.keys())", "for (const {at} of " + path + ")", 2);
rule("previews", "for (const at of here.depths.keys())", "for (const {at} of " + path + ")");
rule("main.js", "for(let at4 of here.depths.keys())", "for(let {at:at4} of " + path + ")", 3);
both("located", "path.some(({ workspace }) => r.c.roles",
  "(" + path + ").some(({ at: workspace }) => r.c.roles",
  "path.some(({workspace})=>r.c.roles", "(" + path + ").some(({at:workspace})=>r.c.roles");

// What-if walks start at a workspace absent from its prospective parent.
both("move-report", "...rules.walkOf(to)", "...rules.puiAppStep(line.kind,to), ...rules.walkOf(to)",
  "...rules.walkOf(to)", "...rules.puiAppStep(line2.kind,to),...rules.walkOf(to)");
both("archived-lists", "...reads.rules.walkOf(line.parent)", "...reads.rules.puiAppStep(line.kind,line.parent), ...reads.rules.walkOf(line.parent)",
  "...reads.rules.walkOf(line2.parent)", "...reads.rules.puiAppStep(line2.kind,line2.parent),...reads.rules.walkOf(line2.parent)");

// Invalidation only. An app role change may affect many unrelated branches,
// including archived ones. Recompute from Pi for just the affected parties,
// as for a Global role change. No cache row is written or aliased.
function puiChanges(c, changes, bindings, pi) {
  if (!changes.length && !bindings.length) return changes;
  const affected = new Map();
  const add = row => affected.set(row.partyKey, row);
  for (const {before, after} of changes) {
    const row = after ?? before;
    if (row.at.startsWith("pui-app/")) add(row);
  }
  for (const {before, after} of bindings) {
    for (const binding of [before, after]) {
      if (!binding) continue;
      for (const row of c.roles.index("here").get("pui-app/" + binding.app).values()) add(row);
    }
  }
  if (!affected.size) return changes;
  return [...changes, ...Array.from(affected.values(), row => ({after:{...row, at:pi()}}))];
}
const changes = commit => `(${puiChanges})(c,
  elevations.length ? [...${commit}.changes(c.roles), ...elevations] : ${commit}.changes(c.roles),
  ${commit}.changes(c.appKinds),()=>this.pi)`;
both("world", "elevations.length === 0 ? commit.changes(c.roles) : [...commit.changes(c.roles), ...elevations]",
  changes("commit"), "elevations.length===0?commit3.changes(c.roles):[...commit3.changes(c.roles),...elevations]",
  changes("commit3"));
// A newly created or restored root can put a guest on the path to Pi
// without any write to their standing role.
const created = lines => `for (const {before,after} of ${lines}) {
  if (before || !after) continue;
  for (const {at} of this.rules.puiAppStep(after.kind,after.parent))
    for (const row of this.c.roles.index("here").get(at).values()) parties.add(row.partyKey);
}`;
both("world", "const rows = [...pending.roles];", "const rows = [...pending.roles];" + created("lines"),
  "rows=[...pending.roles];", "rows=[...pending.roles];" + created("lines4"));

export const appRoleTargets = [...targets.values()];
