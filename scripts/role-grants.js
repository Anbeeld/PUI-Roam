// PUI lower-tier temporary access for Pi Roam 1.12.0. Never store these in
// Elevations: an unpatched host interprets every row there as Admin.
import { join } from 'node:path';

const targets = new Map();
function rule(file, from, to, count = 1) {
  const rel = join('dist', file.endsWith('.js') ? file : 'src/things/' + file + '.js');
  if (!targets.has(rel)) targets.set(rel, { rel, rules: [] });
  targets.get(rel).rules.push({ from, to, count });
}
const main = (...args) => rule('main.js', ...args);
function both(file, from, to, bundledFrom = from, bundledTo = to) {
  rule(file, from, to);
  main(bundledFrom, bundledTo);
}

function table(str, source) {
  return `thingsPlugin.table("pui-role-grants", {
    version: 1,
    columns: {
      at: WorkspaceId, partyKey: PartyKey, party: json(Party, {version: 1}),
      by: json(${source}, {version: 1}), role: ${str}(), grantedAt: EpochMs,
      until: EpochMs, request: ${str}(), ...ARCHIVED_AT
    },
    key: ["at", "partyKey"],
    indexes: { by_until: ["until"], live: ["archivedAt","at","partyKey"], archived_party: ["partyKey","archivedAt"] }
  })`;
}
both('tables', 'export const Elevations =', `export const PuiGrants = ${table('str', 'SourceSchema')};\nexport const Elevations =`,
  'Elevations=thingsPlugin.table("elevations"', `PuiGrants=${table('str2','Source2')},Elevations=thingsPlugin.table("elevations"`);
for (const file of ['store', 'elevations']) rule(file, 'Elevations, ', 'Elevations, PuiGrants, ');
both('store', 'elevations: self.table(Elevations)', 'lower: self.table(PuiGrants), elevations: self.table(Elevations)',
  'elevations:self.table(Elevations)', 'lower:self.table(PuiGrants),elevations:self.table(Elevations)');
both('caches', 'elevations: read(c.elevations)', 'lower: read(c.lower), elevations: read(c.elevations)',
  'elevations:read2(c.elevations)', 'lower:read2(c.lower),elevations:read2(c.elevations)');
const cache = 'lower:self.cache(t.lower,{...ELEVATIONS,columns:[...ELEVATIONS.columns,"role"]}),';
both('caches', 'elevations: self.cache', cache+'elevations: self.cache', 'elevations:self.cache',cache+'elevations:self.cache');

// One grant per agent and target. A weaker approver cannot renew a stronger grant.
// Admin takes precedence and replaces the lower grant, never the other way around.
async function puiPutLower(t, tx, args) {
  const { at, party, by, role, until } = args;
  const ranks = ['viewer', 'participant', 'editor'];
  const grantedAt = epochNow();
  if (party.kind !== 'agent' || by.kind !== 'person' || !ranks.includes(role) ||
      !Number.isSafeInteger(until) || until <= grantedAt || until > grantedAt + 604800000)
    throw invalid('args', 'Expected an agent grant for up to one week.', {message: {namespace: "pi.things.page", key: "temporaryWeek", params: []}});
  const key = { at, partyKey: partyKey(party) };
  const prior = await tx.get(t.lower, key);
  if (await tx.get(t.elevations, key) || (await tx.get(t.roles, key))?.role === 'none' ||
      (prior && ranks.indexOf(prior.role) > ranks.indexOf(role)))
    throw invalid('args', 'Cannot replace another grant or an explicit access denial.', {message: {namespace: "pi.things.page", key: "temporaryConflict", params: []}});
  await closeOutside(tx, t, party.session, at);
  tx.put(t.lower, { ...args, ...key, grantedAt });
}
const put = 'async put(tx, args) {';
const putLower = `async putLower(tx,args) { return (${puiPutLower})(this.#t,tx,args); }
  ${put}
    tx.delete(this.#t.lower,{at:args.at,partyKey:partyKey(args.party)});`;
both('elevations', put, putLower, 'async put(tx,args){', putLower);
both('elevations', 'const row = await tx.get(this.#t.elevations, key);',
  'const row = await tx.get(this.#t.elevations, key) ?? await tx.get(this.#t.lower,key);',
  'row=await tx.get(this.#t.elevations,key2);','row=await tx.get(this.#t.elevations,key2)??await tx.get(this.#t.lower,key2);');
both('elevations','tx.delete(this.#t.elevations, key)', 'tx.delete(row.role ? this.#t.lower : this.#t.elevations, key)',
  'tx.delete(this.#t.elevations,key2)', 'tx.delete(row.role ? this.#t.lower : this.#t.elevations,key2)');

// Lower grants end on archive or removal. Use Roam's transactional deadline
// loop for normal expiry, including the sweep before the first admission.
const expire = `for await (const row of tx.rows(this.#t.lower,query(PuiGrants).where(e=>lte(e.until,now)))) {
    tx.delete(this.#t.lower,{at:row.at,partyKey:row.partyKey});
    ended.push(row);
  }`;
both('elevations','return ended;',expire+' return ended;', '}return ended4}async nextEnd',
  '}'+expire.replace('until,now','until,now2').replace('ended.push','ended4.push')+' return ended4}async nextEnd');
const deadline = `const adminEnd=(await tx.page(this.#t.elevations,next,1)).items[0]?.until;
  const lowerEnd=(await tx.page(this.#t.lower,query(PuiGrants).orderBy(e=>e.until,"asc"),1)).items[0]?.until;
  return adminEnd===undefined ? lowerEnd : lowerEnd===undefined ? adminEnd : Math.min(adminEnd,lowerEnd)`;
both('elevations','return (await tx.page(this.#t.elevations, next, 1)).items[0]?.until',deadline,
  'return(await tx.page(this.#t.elevations,next,1)).items[0]?.until',deadline);
both('store','if (commit.changes(caches.elevations).length > 0)', 'if (commit.changes(caches.elevations).length || commit.changes(caches.lower).length)',
  'commit3.changes(caches.elevations).length>0&&', '(commit3.changes(caches.elevations).length||commit3.changes(caches.lower).length)&&');
both('store','if (commit.changes(caches.roles).length > 0 ||', 'if (commit.changes(caches.lower).length || commit.changes(caches.roles).length > 0 ||',
  'commit3.changes(caches.roles).length>0||','commit3.changes(caches.lower).length||commit3.changes(caches.roles).length>0||');
both('world','const elevationChanges = commit.changes(c.elevations);',
  'const elevationChanges = [...commit.changes(c.elevations), ...commit.changes(c.lower)];',
  'elevationChanges=commit3.changes(c.elevations),','elevationChanges=[...commit3.changes(c.elevations),...commit3.changes(c.lower)],');
both('world','elevationChanges.filter(({ before, after }) => before === undefined || after === undefined)',
  'elevationChanges.filter(({before,after}) => !before || !after || before.role !== after.role)',
  'elevationChanges.filter(({before,after})=>before===void 0||after===void 0)',
  'elevationChanges.filter(({before,after})=>!before||!after||before.role!==after.role)');
const cut = 'tx.deleteWhere(t.lower,e=>inArray(e.at,workspaces)),tx.deleteWhere(t.lower,e=>inArray(e.partyKey,agents)),';
both('archive','tx.updateWhere(t.elevations, (e) => and(inArray(e.at, workspaces)',cut+'tx.updateWhere(t.elevations, (e) => and(inArray(e.at, workspaces)',
  'tx.updateWhere(t.elevations,e=>and2(inArray(e.at,workspaces)',cut+'tx.updateWhere(t.elevations,e=>and2(inArray(e.at,workspaces)');
for (const [field,id] of [['at','workspace'],['partyKey','agent']]) {
  const m = `tx.deleteWhere(t.elevations, (e) => eq(e.${field}, ${id}))`;
  const b = `tx.deleteWhere(t.elevations,e=>eq(e.${field},${id}))`;
  both('tree', m,m.replace('elevations','lower')+', '+m,b,b.replace('elevations','lower')+','+b);
}
both('elevation-ends','Your Admin at ${','Your temporary access at ${');

// Apply only within the same non-Admin reach as a normal row. A nearer role
// or a Private line ends inheritance. Do not flatten grants into role edits.
function puiRole(parties, walk, rows, base) {
  if (!rows.lower || base.role === 'admin') return base;
  const partyKey = parties.own;
  for (const { at, private: closed } of walk) {
    const row = rows.row(at, partyKey);
    if (row?.role === 'none') break;
    const grant = rows.lower.get({ at, partyKey });
    if (grant && ['viewer','participant','editor'].includes(grant.role) &&
        higherRole(base.role, grant.role) !== base.role)
      return { ...base, role: grant.role, decided: { at, partyKey, puiLower: true } };
    if (closed || row) break;
  }
  return base;
}
const roleAt = `function roleAt(parties,walk,rows) {
  return (${puiRole})(parties,walk,rows,puiStanding(parties,walk,rows));
}
function puiStanding(`;
both('role-at', 'function roleAt(', roleAt);
both('access-rules','return this.#partyRowsAt(at, parties).size > 0',
  'return this.reads.lower.get({at,partyKey:parties.own}) !== undefined || this.#partyRowsAt(at, parties).size > 0',
  'return this.#partyRowsAt(at4,parties).size>0','return this.reads.lower.get({at:at4,partyKey:parties.own})!==undefined||this.#partyRowsAt(at4,parties).size>0');
both('access-rules','elevated: this.elevatedStep,','lower:this.reads.lower,elevated: this.elevatedStep,',
  'elevated:this.elevatedStep}', 'lower:this.reads.lower,elevated:this.elevatedStep}');
const share = 'lower:elevated===NOT_ELEVATED?undefined:this.reads.lower,';
both('access-rules','const rowOf = { row:', 'const rowOf = { '+share+'row:',
  'let rowOf2={row:(at4,party)=>rows','let rowOf2={'+share+'row:(at4,party)=>rows');
both('move-report','elevated: rules.elevatedStep,','lower:c.lower,elevated: rules.elevatedStep,',
  'elevated:rules.elevatedStep}', 'lower:c.lower,elevated:rules.elevatedStep}');

// Keep both caches separate in the resolver. Only enumerate together for
// candidate sets (the actual admission is decided by the walk).
function includeLower(file, m, b) {
  const union = expr => '[...'+expr+',...'+expr.replace('.elevations.', '.lower.')+']';
  both(file,m,union(m),'of '+b,'of '+union(b));
}
for (const [file, owner, index, key, bundledKey = key] of [
  ['access-rules','this.reads','byParty','key','key2'],
  ['role-rows','c','byParty','agents'],
  ['presence-paths','c','byParty','party'],
  ['session-elevations','r.c','byParty','agents'],
  ['list-rows','r.c','here','at','at4'],
  ['picker','r.c','here','line.workspace','line2.workspace'],
]) {
  const expr = k => `${owner}.elevations.index("${index}").get(${k}).values()`;
  includeLower(file,expr(key),expr(bundledKey));
}
includeLower('move-report','c.elevations\n            .index("here")\n            .get(at)\n            .values()', 'c.elevations.index("here").get(at4).values()');
both('picker','{ partyKey: key } of [...r.c.elevations', '{ partyKey: key, role = "admin" } of [...r.c.elevations',
  '{partyKey:key2}of [...r.c.elevations','{partyKey:key2,role="admin"}of [...r.c.elevations');
// The picker judges presence, not rank. A standing row already contributes
// that place (including None), so a lower grant must never duplicate it.
both('picker','grant(line, key, "admin")',
  'if (role === "admin" || !r.c.roles.get({at:line.workspace,partyKey:key})) grant(line, key, role)',
  'grant(line2,key2,"admin")',
  'if(role==="admin"||!r.c.roles.get({at:line2.workspace,partyKey:key2}))grant(line2,key2,role)');
both('world-views','return { private: line.private, count, elevated };',
  'return {private:line.private,count,elevated:elevated+this.c.lower.index("byParty").get(partyKey({kind:"agent",session:line.workspace})).size};',
  'return{private:line2.private,count:count2,elevated}', 'return{private:line2.private,count:count2,elevated:elevated+this.c.lower.index("byParty").get(partyKey({kind:"agent",session:line2.workspace})).size}');

// A giver may revoke only the lower grant they gave. Leave the Share check
// intact for Admin and anyone else. Admission checks run at the write step.
function puiRevoke(workspace, party, caller) {
  const check = shareCheck({workspace}, caller);
  return {
    refusal: check.refusal,
    allowed(asks) {
      if (check.allowed(asks)) return true;
      if (party.kind !== 'agent') return false;
      const row = asks.reads.lower.get({ at:workspace, partyKey:partyKey(party) });
      return !!row && ((caller.kind === 'agent' && party.session === caller.session) ||
        (caller.kind === 'person' && row.by.kind === 'person' && row.by.person === caller.person));
    },
  };
}
rule('store','import { asThing, asWorkspace,','import { partyKey, asThing, asWorkspace,');
both('store','{ permission: permitted(caller, (c) => shareCheck({ workspace }, c)) }),\n            createPerson:',
  `{ permission: permitted(caller, c => (${puiRevoke})(workspace,party,c)) }),\n            createPerson:`,
  '{permission:permitted(caller,c=>shareCheck({workspace},c))}),createPerson:',
  `{permission:permitted(caller,c=>(${puiRevoke})(workspace,party,c))}),createPerson:`);
const shared = [
  ['lists','AgentElevation = obj({ at:', 'AgentElevation = obj({ role: opt(Rung), at:', 'AgentElevation=obj({at:', 'AgentElevation=obj({role:opt(Rung),at:'],
  ['lists','ShareElevation = obj({','ShareElevation = obj({ role: opt(Rung),','ShareElevation=obj({','ShareElevation=obj({role:opt(Rung),'],
  ['workspace','gives: ["makes", "activity"]','gives: ["makes", "activity", "takeBackRequest"]','gives:["makes","activity"]','gives:["makes","activity","takeBackRequest"]'],
  ['workspace','takeBack: method(obj({ party: Party }))','takeBackRequest:method(obj({request:str()})),takeBack: method(obj({ party: Party }))',
    'takeBack:method(obj({party:Party}))','takeBackRequest:method(obj({request:str2()})),takeBack:method(obj({party:Party}))'],
];
for (const args of shared) {
  both(...args);
  rule('worker.js',args[3],args[4]);
}
both('session-elevations','{ at, by, until } of','{ at, by, until, role } of',
  '{at:at4,by,until:until2}of [...r.c.elevations','{at:at4,by,until:until2,role}of [...r.c.elevations');
const rowFields = '...(role ? {role}:{}), takeBack:takeBack || !!(role && by.kind==="person" && asker.kind==="person" && asker.person===by.person)';
both('session-elevations','until, takeBack });','until, '+rowFields+' });',
  'until:until2,takeBack})','until:until2,'+rowFields+'})');
for (const [m,b] of [
  ['r.c.elevations.get({ at: asWorkspace(deciding.at), partyKey: deciding.partyKey })','r.c.elevations.get({at:deciding.at,partyKey:deciding.partyKey})'],
  ['r.c.elevations.get({ at, partyKey: key })','r.c.elevations.get({at:at4,partyKey:key2})'],
]) both('list-rows',m,m+' ?? '+m.replace('.elevations.','.lower.'),b,b+'??'+b.replace('.elevations.','.lower.'));
// Only attribute a temporary role when the walk actually raised the rung.
both('list-rows','decidingElevation !== undefined && atDeciding?.role !== "admin"',
  'decidingElevation !== undefined && (decidingElevation.role ? role.decided.puiLower === true : atDeciding?.role !== "admin")',
  'decidingElevation!==void 0&&atDeciding?.role!=="admin"',
  'decidingElevation!==void 0&&(decidingElevation.role?role.decided.puiLower===true:atDeciding?.role!=="admin")');
both('list-rows','byElevation ? admin :','byElevation ? (decidingElevation.role ?? admin) :',
  'set=byElevation?admin:', 'set=byElevation?(decidingElevation.role??admin):');
both('list-rows','until: elevated.until,','role:elevated.role,until: elevated.until,',
  'until:elevated.until,decides:', 'role:elevated.role,until:elevated.until,decides:');

// A giver outside the source session revokes the exact grant from its
// request card. A stale card cannot remove a renewal, or reveal who holds it.
both('contract.server','takeBack: method(obj({ workspace: WorkspaceId, party: Party, caller: opt(Caller) }))',
  'takeBackRequest:method(obj({workspace:WorkspaceId,caller:Caller,request:RequestId})),takeBack: method(obj({ workspace: WorkspaceId, party: Party, caller: opt(Caller) }))',
  'takeBack:method(obj({workspace:WorkspaceId,party:Party,caller:opt(Caller)}))',
  'takeBackRequest:method(obj({workspace:WorkspaceId,caller:Caller,request:RequestId})),takeBack:method(obj({workspace:WorkspaceId,party:Party,caller:opt(Caller)}))');
const forward = 'takeBackRequest:({request},ctx)=>store.takeBackRequest({workspace,caller,request},ctx),';
both('workspace-object','takeBack: ({ party }, ctx)',forward+'takeBack: ({ party }, ctx)',
  'takeBack:({party},ctx)',forward+'takeBack:({party},ctx)');
function revoke(write) {
  return `takeBackRequest:({workspace,caller,request},ctx)=>${write}(async tx=>{
    if(caller.kind!=="person") return null;
    for await(const row of tx.rows(t.lower,query(PuiGrants).where(e=>eq(e.at,workspace)))) {
      if(row.request!==request || row.by.kind!=="person" || row.by.person!==caller.person) continue;
      tx.delete(t.lower,{at:workspace,partyKey:row.partyKey});
      await tellEnded(tx,[row],{kind:"taken-back",by:caller.person});
      break;
    }
    return null;
  },ctx),`;
}
both('store','takeBack: ({ caller, workspace, party }, ctx)',revoke('write')+'takeBack: ({ caller, workspace, party }, ctx)',
  'takeBack:({caller,workspace,party},ctx)',revoke('write2')+'takeBack:({caller,workspace,party},ctx)');
// Expiry is informational. Decide inside the same commit as deduplication
// and admission so a finishing run cannot leave a steer to wake an idle agent.
const delivery = 'plugins/sessions/request-delivery.ts';
const input = '{ type: "input", requestId, whenBusy: "steer", onAbort: "keep", content, entry }';
const admit = 'return conversation.admit(tx, draft);';
targets.set(delivery, { rel: delivery, rules: [
  { from: input, count: 1, to: `{
        type: "input", requestId, whenBusy: "steer", onAbort: "keep", content, entry,
        ...(delivery.kind === "elevation" && delivery.why === "expired" && { whenIdle: "reject" as const }),
      }` },
  { from: admit, count: 1, to: `if (draft.type === "input" && draft.whenIdle === "reject" && draft.entry &&
        (await tx.doc(LiveDoc, conversation.id)).run === undefined) {
      // A normal model-visible write can flush inputs kept after a failed run.
      // Record only this notice, without draining that queue.
      const entry = await tx.appendEntry(conversation.id, {
        ...draft.entry, model: [{ role: "user", content: draft.content, timestamp: epochNow() }],
      });
      const write = await tx.createSubmission({
        conversationId: conversation.id, requestId: draft.requestId, type: "write", status: "done", entry: entry.id,
      });
      return write.id;
    }
    ${admit}` },
] });
export const grantTargets = [...targets.values()];
