// Roam 1.12.0 checks creation and structural actions at the physical parent.
// A top-level workspace must also satisfy its app's gate. Never add rights
// at Global or change operations on ordinary things and nested workspaces.
import { join } from "node:path";

const targets = new Map();
function rule(file, from, to) {
  const rel = join("dist", file.endsWith(".js") ? file : "src/things/" + file + ".js");
  if (!targets.has(rel)) targets.set(rel, { rel, rules: [] });
  targets.get(rel).rules.push({ from, to, count: 1 });
}
function both(file, from, to, packed = from, packedTo = to) {
  rule(file, from, to);
  rule("main.js", packed, packedTo);
}

// An app role can reduce the native parent's permission. Reuse the role walk
// to keep Admin precedence, including Global Admin via a group.
const boundary = `
  puiAppRole(who,parent,kind) {
    if (who.server || who.audience !== "people") return;
    const [step] = this.puiAppStep(kind,parent);
    if (!step || !this.#rowsAt(step.at,who.parties)) return;
    return this.#walk(who.parties,[step,...this.walkOf(parent)]).role;
  }
  puiAppMove(who,parent,kind) {
    const role = this.puiAppRole(who,parent,kind);
    return role === undefined || reaches(role,"editor");
  }
  puiAppMake(who,parent,kind) {
    if (kind?.kind !== "workspace") return true;
    const role = this.puiAppRole(who,parent,kind.name);
    return role === undefined || makeRefusalOf(kind,role,who.audience,true,false) === undefined;
  }
  puiAppMakes(who,workspace,line,makes) {
    if (line.parent !== NO_PARENT || who.server || who.audience !== "people") return makes;
    const catalog = this.catalog();
    return makes.filter(name=>this.puiAppMake(who,workspace,catalog.kind(name)));
  }
`;
const step = "puiAppStep(kind, parent) {";
both("access-rules", step, boundary + step);

// Filter *after* reading the native memo. Its key is the parent role and
// catalog, which can remain unchanged when an app role or binding changes.
const refusal = 'if (!this.puiAppMake(who,workspace,catalog.kind(kind))) return {key:"mayNotMake"}; ';
const make = "return makeRefusalOf(catalog.kind(kind),";
both("access-rules", make, refusal + make);
const makes = "this.#makes(workspace, line.kind, role.role, who.audience, memo)";
const packedMakes = "this.#makes(workspace,line2.kind,role.role,who.audience,memo)";
both("access-rules", makes, "this.puiAppMakes(who,workspace,line," + makes + ")",
  packedMakes, "this.puiAppMakes(who,workspace,line2," + packedMakes + ")");
both("role-places", "mayMakeKind(kind, role, this.#who.audience,",
  "this.#r.rules.puiAppMake(this.#who,line.workspace,kind) && mayMakeKind(kind, role, this.#who.audience,",
  "mayMakeKind(kind,role,this.#who.audience,",
  "this.#r.rules.puiAppMake(this.#who,line2.workspace,kind) && mayMakeKind(kind,role,this.#who.audience,");

// A move (and its preview) needs Move at both ends, including the app
// boundary crossed when a workspace enters or leaves Global.
const move = 'holds(asks, workspace, "share", caller)';
const packedMove = 'holds(asks,workspace,"share",caller)';
const ends = ` && [parent,to].every(end =>
  asks.puiAppMove(asks.who(caller),end,asks.reads.workspaces.get({workspace}).kind))`;
both("checks", move + ",", move + ends + ",", packedMove + ",refusal:()=>forbidden(`things: no Move",
  packedMove + ends + ",refusal:()=>forbidden(`things: no Move");

// Archived lines aren't in live caches. Read the stored path in the same
// transaction, including a restore through several archived ancestors. Check
// the first child of Global, even when the requested descendant differs.
async function puiRootPermission(tx,t,pi,caller,{parent,workspace},permission) {
  if (!permission || parent !== pi || caller.kind !== "person") return permission;
  const line = await tx.get(t.workspaces,{workspace});
  if (!line) return permission;
  const child = pathOf(line.pathText)[1];
  const root = child === workspace ? line : child && await tx.get(t.workspaces,{workspace:child});
  if (!root) return permission;
  return {
    allowed: asks => permission.allowed(asks) && asks.puiAppMove(asks.who(caller),parent,root.kind),
    refusal: permission.refusal,
  };
}
const helper = String(puiRootPermission).replace(/\r\n/g, "\n") + "\nfunction madeOf(";
both("store", "function madeOf(", helper, "function madeOf(", helper.replace("pathOf(", "pathOf2("));
const gate = "await puiRootPermission(tx,t,world.pi,caller,args,permission)";
for (const method of ["archive", "restore"]) {
  both("store", "archive." + method + "(tx, args, permission,", "archive." + method + "(tx, args, " + gate + ",",
    "archive." + method + "(tx,args,permission,", "archive." + method + "(tx,args," + gate + ",");
}
const cut = "await puiRootPermission(tx,t,world.pi,caller,{parent,workspace},";
const permitted = 'permitted(caller, (c) => tickCheck(parent, "move", c))';
const packed = 'permitted(caller,c=>tickCheck(parent,"move",c))';
both("store", permitted, cut + permitted + ")", packed, cut + packed + ")");

// The page needs the same per-kind check for live and archived rows.
// Return only the caller's restrictions, including unavailable mapped kinds.
const names = `readOnlyRootKinds(person){
  const who = world.rules.who({kind:"person",person});
  const kinds = new Set(["pi.coding.project","pi.sessions.session"]);
  for (const {kind} of caches.appKinds.rows()) kinds.add(kind);
  return [...kinds].filter(kind=>!world.rules.puiAppMove(who,world.pi,kind));
},`;
both("store", "blockedApps(person){", names + "blockedApps(person){");
rule("me", "blockedApps:arr(str()),", "readOnlyRootKinds:arr(str()),blockedApps:arr(str()),");
for (const file of ["main.js","worker.js"])
  rule(file, "blockedApps:arr2(str2()),", "readOnlyRootKinds:arr2(str2()),blockedApps:arr2(str2()),");
both("me-object", "blockedApps:constant([]),", "readOnlyRootKinds:constant([]),blockedApps:constant([]),");
const field = "blockedApps:self.derive(";
both("me-object", field, `readOnlyRootKinds:self.derive([self.registry(AccessHandles),self.get(ThingsStore,{}).requestAccessRevision],
  ([handle])=>{if(!handle?.open) throw new ChordError({code: "unavailable", message: "App roles are unavailable.", details: {message: {namespace: "pi.things.page", key: "rolesUnavailable", params: []}}}); return handle.readOnlyRootKinds(person)}),
  ` + field);

export const appBoundaryTargets = [...targets.values()];
