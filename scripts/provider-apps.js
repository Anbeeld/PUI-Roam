// Pi Roam 1.12.0. Provider restrictions narrow the native Use grant. The
// authorizing app is a property of the agent's workspace, never of its page.
import { join } from "node:path";

const targets = new Map();
function before(file, anchor, text) {
  const rel = join("dist", file.endsWith(".js") ? file : "src/things/" + file + ".js");
  if (!targets.has(rel)) targets.set(rel, { rel, rules: [] });
  targets.get(rel).rules.push({ from: anchor, to: text + anchor, count: 1 });
}
function both(file, anchor, text, packed = anchor, bundle = text) {
  before(file, anchor, text);
  before("main.js", packed, bundle);
}
function schema(text) {
  return text.replace(/\b(arr|union|nul|Server)(?=\()/g, name => name + "2");
}

// Absence is unrestricted, an empty list denies all. Keep restrictions on
// keyed IDs across temporary removals (e.g. file-managed providers).
const table = 'thingsPlugin.table("pui-provider-apps",{version:1,columns:{thing:ThingId,apps:json(arr(ViewId),{version:1})},key:["thing"]})';
before("tables", "import { arr,", 'import { ViewId } from "@earendil-works/pi-roam/v1";\n');
both("tables", "export const Roles =", "export const PuiProviderLocks=" + table + ";\n",
  "Roles=thingsPlugin.table(", "PuiProviderLocks=" + schema(table) + ",");
before("store", "import { openCaches }", 'import { PuiProviderLocks } from "./tables.js";\n');
both("store", "roles: self.table(Roles)", "providerLocks:self.table(PuiProviderLocks),", "roles:self.table(Roles)");
both("caches", "roles: self.cache(t.roles, ROLES)", 'providerLocks:self.cache(t.providerLocks,{columns:["thing","apps"],indexes:{}}),',
  "roles:self.cache(t.roles,ROLES)");
both("caches", "roles: read(c.roles)", "providerLocks:read(c.providerLocks),", "roles:read2(c.roles)", "providerLocks:read2(c.providerLocks),");
both("store", "commit.changes(caches.groupMembers).length > 0", "commit.changes(caches.providerLocks).length || ",
  "commit3.changes(caches.groupMembers).length>0", "commit3.changes(caches.providerLocks).length||");

const apps = "union([arr(ViewId),nul()])";
const remote = `PuiProviderApps=thingsPlugin.remote("pui-provider-apps",{
  version:1,params:{thing:ThingId},hostAddress:()=>Server(),admission:obj({}),
  state:{apps:${apps}},methods:{setApps:method(obj({apps:${apps}}))}
})`;
before("lists", "export const PersonRoles =", "export const " + remote + ";\n");
for (const file of ["main.js", "worker.js"])
  before(file, "PersonRoles=thingsPlugin.remote(", schema(remote) + ",");
before("src/api/v1/web-kit.js", "export { comparePersonRoles }",
  'export { PuiProviderApps } from "../../things/lists.js";\n');
const method = `setProviderApps:method(obj({thing:ThingId,caller:Caller,apps:${apps}})),`;
both("contract.server", "revokeDirectAccess: method(", method,
  "revokeDirectAccess:method(obj({person:PersonId,caller:", schema(method));
before("list-objects", "import { AgentElevationOrder,", 'import { PuiProviderApps } from "./lists.js";\n');
const serve = `serve(PuiProviderApps,({thing},principal,_admitted,self)=>{
  const store=self.get(ThingsStore,{});
  return {
    apps:self.derive([self.registry(AccessHandles),store.requestAccessRevision],([handle])=>{
      if(!handle?.open) throw new ChordError({code: "unavailable", message: "Provider controls unavailable.", details: {message: {namespace: "pi.things.page", key: "providerUnavailable", params: []}}});
      return handle.providerApps(thing);
    }),
    setApps:({apps},ctx)=>store.setProviderApps({thing,apps,caller:callerOfPrincipal(principal)},ctx)
  };
},{admit:admitOwner})`;
both("list-objects", "host.serve(PersonRoles,", "host." + serve + ";\n", "host3.serve(PersonRoles,", "host3." + serve + ",");
both("store", "mayRespondToRequest:", "providerApps:thing=>caches.providerLocks.get({thing})?.apps??null,");
const write = `setProviderApps:({thing,caller,apps},ctx)=>write(async tx=>{
  if(apps===null) tx.delete(t.providerLocks,{thing});
  else tx.put(t.providerLocks,{thing,apps:[...new Set(apps)]});
  return null;
},ctx,guarded(caller,ownerCheck,asks=>{
  const provider=asks.reads.things.get({thing});
  if(!provider || kindsNow().interfaceOf(provider.kind)!=="pi.providers.model-provider")
    throw invalid("args","Choose a model provider.", {message: {namespace: "pi.things.page", key: "providerChoose", params: []}});
  for(const app of apps??[]) puiCheckApp(caller,app);
})),`;
both("store", "revokeDirectAccess: ({ caller,", write, "revokeDirectAccess:({caller,", write.replace("write(", "write2("));

// A new project or standalone session is previewed from Global. Existing
// agents keep their own app boundary even with elevated access elsewhere.
const check = `
  puiProviderAllowed(thing,workspace,preview) {
    const lock=this.reads.providerLocks.get({thing});
    if(!lock) return true;
    const walk=this.walkOf(workspace);
    if(preview && walk?.length===1) return lock.apps.includes("pi.coding.app");
    return walk?.some(({at})=>at.startsWith("pui-app/") && lock.apps.includes(at.slice("pui-app/".length)))===true;
  }
`;
both("access-rules", "newAgentsTicks(workspace, thing) {", check, "newAgentsTicks(workspace,thing){");
both("access-rules", "return ticksThrough(this.#s.kinds().tableOf(given.kind), NEW_AGENTS_ON_THINGS",
  "if(!this.puiProviderAllowed(thing,workspace,true))return []; ",
  "return row===void 0||this.blocked(row)!==void 0?[]:ticksThrough(");
both("access-rules", "const ticks = this.#ticksOn(who, workspace, row.thing,",
  'if(who.audience==="agents" && !this.puiProviderAllowed(row.thing,partyOf(who.parties.own).session,false)) return; ',
  "let kinds2=this.#s.kinds(),ticks=this.#ticksOn(who,workspace,row.thing,");

// A provider may already be held. Ask the World's existing subscribers
// again in the same commit, including on remaps without any app role rows.
const rejudge = `
  for(const {before,after} of commit.changes(c.providerLocks)) pending.judged.add((after??before).thing);
  if(commit.changes(c.appKinds).length || lines.some(({before,after})=>before && before.parent!==after?.parent))
    for(const {thing} of c.providerLocks.rows()) pending.judged.add(thing);
`;
both("world", "this.#askGives(pending);", rejudge, "if(this.#askGives(pending),",
  rejudge.replaceAll("commit.", "commit3.").replace("lines.", "lines4."));

export const providerAppTargets = [...targets.values()];
