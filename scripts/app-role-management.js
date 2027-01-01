// Pi Roam 1.12.0. Keep the app-to-kind map in the server's things store.
// People hold native role rows at reserved keys outside the UUID namespace.
import { join } from 'node:path';

const targets = new Map();
function rule(file, from, to) {
  const rel = join('dist', file.endsWith('.js') ? file : 'src/things/' + file + '.js');
  if (!targets.has(rel)) targets.set(rel, { rel, rules: [] });
  targets.get(rel).rules.push({ from, to, count: 1 });
}
function before(file, anchor, added, bundled = anchor, bundleAdded = added) {
  rule(file, anchor, added + anchor);
  rule('main.js', bundled, bundleAdded + bundled);
  if (file === 'me') rule('worker.js', bundled, bundleAdded + bundled);
}

function schema(code) {
  return code.replace(/\b(arr|str|union|nul)(?=\()/g, name => name + '2');
}

const kinds = 'thingsPlugin.table("pui-app-kinds",{version:1,columns:{kind:KindName,app:str()},key:["kind"],indexes:{by_app:["app"]}})';
before('tables', 'export const Roles =', 'export const PuiAppKinds=' + kinds + ';\n',
  'Roles=thingsPlugin.table("roles"', 'PuiAppKinds=' + schema(kinds) + ',');
rule('store', 'pathOf, Roles, SET,', 'pathOf, PuiAppKinds, Roles, SET,');
before('store', 'roles: self.table(Roles)', 'appKinds:self.table(PuiAppKinds),', 'roles:self.table(Roles)');
before('caches', 'roles: read(c.roles)', 'appKinds:read(c.appKinds),', 'roles:read2(c.roles)', 'appKinds:read2(c.appKinds),');
before('caches', 'roles: self.cache(t.roles, ROLES)',
  'appKinds:self.cache(t.appKinds,{columns:["kind","app"],indexes:{byApp:byEq("app")}}),',
  'roles:self.cache(t.roles,ROLES)');
before('store', 'commit.changes(caches.groupMembers).length > 0', 'commit.changes(caches.appKinds).length || ',
  'commit3.changes(caches.groupMembers).length>0', 'commit3.changes(caches.appKinds).length||');

// The same contract goes into both executable bundles and the modules served
// to the page. The caller and target person come from the admitted hold.
const roleArgs = 'app:ViewId,role:union([Role,nul()])';
const kindArgs = 'kind:KindName,app:union([ViewId,nul()])';
const methods = `setAppRole:method(obj({person:PersonId,caller:Caller,${roleArgs}})),
  setAppKind:method(obj({caller:Caller,${kindArgs}})),`;
before('contract.server', 'revokeDirectAccess: method(', methods,
  'revokeDirectAccess:method(obj({person:PersonId,caller:', schema(methods));
rule('lists', 'union, WorkspaceId, }', 'union, ViewId, WorkspaceId, }');
const remote = `methods:{setAppRole:method(obj({${roleArgs}})),setAppKind:method(obj({${kindArgs}}))},
  state:{appRoles:arr(obj({app:ViewId,role:Role})),appKinds:arr(obj({kind:KindName,app:ViewId})),`;
rule('lists', 'state: { roles: listOf(PersonRoleRow)', remote + 'roles:listOf(PersonRoleRow)');
for (const file of ['main.js', 'worker.js'])
  rule(file, 'state:{roles:listOf(PersonRoleRow)', schema(remote) + 'roles:listOf(PersonRoleRow)');
rule('src/api/v1/web-kit.js', 'export { comparePersonRoles }',
  'export { PersonRoles as PuiPersonRoles } from "../../things/lists.js";\nexport { comparePersonRoles }');
rule('me', 'import { bool,', 'import { arr, bool,');
before('me', 'me: MeValue', 'blockedApps:arr(str()),', 'me:MeValue', 'blockedApps:arr2(str2()),');

// Recheck ownership and all structural conditions in the commit, as for
// AllPeople. A missing plugin must never prevent clearing an old assignment.
function puiCheckApp(caller, app) {
  if (caller.kind !== 'person') throw forbidden('Only owners can manage apps.', {message: {namespace: "pi.things.page", key: "manageApps", params: []}});
  if (['pi.home.app', 'pi.chrome.plugins', 'pi.onboarding.app'].includes(app))
    throw invalid('args', 'This system app is always available.', {message: {namespace: "pi.things.page", key: "systemApp", params: []}});
}
before('store', 'function madeOf(', puiCheckApp + '\n');
const setters = `setAppRole:({person,caller,app,role},ctx)=>{
    const at="pui-app/"+app;
    const party={kind:"person",person};
    return write(tx=>role===null ? roles.remove(tx,at,party)
      : roles.put(tx,{at,party,role,extras:[],source:{kind:"manual"},by:caller}),
      ctx,guarded(caller,ownerCheck,asks=>{
        puiCheckApp(caller,app);
        const target=asks.reads.persons.get({person});
        if(!target || target.owner===1) throw invalid("args","Choose a person who is not an owner.", {message: {namespace: "pi.things.page", key: "nonOwner", params: []}});
      }));
  },
  setAppKind:({kind,caller,app},ctx)=>write(async tx=>{
    if(app===null) tx.delete(t.appKinds,{kind});
    else tx.put(t.appKinds,{kind,app});
    return null;
  },ctx,guarded(caller,ownerCheck,()=>{
    puiCheckApp(caller,app);
    if(["pi.things.pi","pi.coding.project","pi.sessions.session"].includes(kind)
        || (app!==null && !workspaceKinds.value.has(kind)))
      throw invalid("args","Choose a custom workspace kind.", {message: {namespace: "pi.things.page", key: "customKind", params: []}});
  })),`;
before('store', 'revokeDirectAccess: ({ caller,', setters,
  'revokeDirectAccess:({caller,', setters.replaceAll('write(', 'write2('));

// Use the same live handle and revision as request admission. Read from the
// native index without paging, including grants for apps currently unloaded.
const access = `appKinds:()=>[...caches.appKinds.rows()],
  appRoles(person){
    const rows=[];
    const key=world.rules.who({kind:"person",person}).parties.own;
    for(const {at,role} of caches.roles.index("byParty").get(key).values())
      if(at.startsWith("pui-app/")) rows.push({app:at.slice("pui-app/".length),role});
    return rows;
  },
  blockedApps(person){
    const who=world.rules.who({kind:"person",person});
    if(world.rules.roleAt(who,world.pi).role==="admin") return [];
    return this.appRoles(person).filter(row=>row.role==="none").map(row=>row.app);
  },`;
before('store', 'mayRespondToRequest:', access);
rule('me-object', 'import { constant, forbidden }', 'import { ChordError, constant, forbidden }');
rule('list-objects', 'import { AllPeople,', 'import { ChordError, AllPeople,');
const read = (member, store = 'store') => `self.derive([self.registry(AccessHandles),${store}.requestAccessRevision],
    ([handle])=>{if(!handle?.open)throw new ChordError({code: "unavailable", message: "App roles are unavailable.", details: {message: {namespace: "pi.things.page", key: "rolesUnavailable", params: []}}});return handle.${member}})`;
const serve = `appRoles:${read('appRoles(person)')},appKinds:${read('appKinds()')},
  setAppRole:({app,role},ctx)=>store.setAppRole({person,app,role,caller:callerOfPrincipal(principal)},ctx),
  setAppKind:({kind,app},ctx)=>store.setAppKind({kind,app,caller:callerOfPrincipal(principal)},ctx),`;
const held = 'const store=self.get(ThingsStore,{});';
rule('list-objects', 'host.serve(PersonRoles, ({ person }, principal, _admitted, self) => ({',
  'host.serve(PersonRoles, ({ person }, principal, _admitted, self) => {' + held + 'return {' + serve);
rule('list-objects', 'person }).rows).value,\n    }), { admit: admitOwner });',
  'person }).rows).value,\n    };}, { admit: admitOwner });');
rule('main.js', 'serve(PersonRoles,({person},principal3,_admitted,self)=>({',
  'serve(PersonRoles,({person},principal3,_admitted,self)=>{' + held + 'return {' + serve.replaceAll('(principal)', '(principal3)'));
rule('main.js', 'person}).rows).value}),{admit:admitOwner})',
  'person}).rows).value};},{admit:admitOwner})');
rule('me-object', 'import { ThingsStore }', 'import { AccessHandles, ThingsStore }');
before('me-object', 'me: constant({ kind: "agent"', 'blockedApps:constant([]),', 'me:constant({kind:"agent"');
before('me-object', 'me: self.derive([found]', 'blockedApps:' + read('blockedApps(person)', 'self.get(ThingsStore,{})') + ',', 'me:self.derive([found2]');

// Roster revocation removes native direct grants. Offer it even when the only
// positive row is at an app, which has no place in the ordinary workspace list.
const direct = 'Array.from(r.c.roles.index("byParty").get(partyKey({kind:"person",person})).values()).some(row=>row.at.startsWith("pui-app/")&&row.role!=="none")';
rule('all-people', 'let hasDirectGrants = false;', 'let hasDirectGrants = plugin !== undefined && ' + direct + ';');
rule('main.js', 'roleCount=0,hasDirectGrants=!1;', 'roleCount=0,hasDirectGrants=plugin2!==undefined&&' + direct + ';');

export const appRoleManagementTargets = [...targets.values()];
