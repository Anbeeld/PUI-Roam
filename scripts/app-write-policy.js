// An app boundary can restrict a native operation. It never supplies a
// missing permission at a physical workspace or at Global.
import { join } from 'node:path';

const targets = new Map();
function rule(file, from, to) {
  const rel = join('dist', file === 'main.js' ? file : 'src/things/' + file + '.js');
  if (!targets.has(rel)) targets.set(rel, { rel, rules: [] });
  targets.get(rel).rules.push({ from, to, count: 1 });
}
function both(file, from, to, packed = from, bundle = to) {
  rule(file, from, to);
  rule('main.js', packed, bundle);
}

// Use the live server catalog on both initial reads and commit-time reads.
const catalog = ',puiRegisteredApp:app=>puiRegisteredApp(app),puiBusinessApps:()=>puiCatalog().filter(({id})=>!puiSystemApps.has(id))';
both('store', 'const caches = openCaches(self, t);', 'const caches = {...openCaches(self, t)' + catalog + '};',
  'caches=openCaches(self,t)', 'caches={...openCaches(self,t)' + catalog + '}');
const reads = 'puiRegisteredApp:c.puiRegisteredApp,puiBusinessApps:c.puiBusinessApps,';
both('caches', 'workspaceApps:read(c.workspaceApps),', reads + 'workspaceApps:read(c.workspaceApps),',
  'workspaceApps:read2(c.workspaceApps),', reads + 'workspaceApps:read2(c.workspaceApps),');
const navigation = 'navigationOwner(line) {';
both('world', navigation, 'puiCanWriteApp(who,app,asks=this.rules){return asks.puiCanWriteApp(who,app);}\n  ' + navigation);

const policy = `
  puiMakeApp(parent,kind,app) {
    return app ?? this.puiOwner(parent) ?? this.puiAppStep(kind,parent)[0]?.at.slice(8);
  }
  puiCanWriteApp(who,app) {
    return !who.server && who.audience === "people" && this.reads.puiRegisteredApp(app) && this.#puiEditor(who,app);
  }
  #puiEditor(who,app) {
    const pi = this.reads.workspaces.index("children").get(NO_PARENT).values().next().value;
    if (!pi) return false;
    const walk = [{at:"pui-app/"+app,private:false},{at:pi.workspace,private:false}];
    return reaches(this.#walk(who.parties,walk).role,"editor");
  }
  // A direct grant in a workspace survives without a Global or app role.
  // An explicit app restriction still applies to structural operations.
  puiBoundary(who,app) {
    if (!app || who.server || who.audience !== "people") return true;
    return !this.#rowsAt("pui-app/"+app,who.parties) || this.puiCanWriteApp(who,app);
  }
  puiMayMake({workspace,kind,input,by,caller,puiInitiator}) {
    if (kind !== "pi.sessions.session" && kind !== "pi.coding.project") return true;
    const app = input.navigationApp;
    const owner = this.puiOwner(workspace);
    const target = this.puiMakeApp(workspace,kind,app);
    if (target !== undefined && !this.reads.puiRegisteredApp(target)) return false;
    const agent = by.kind === "agent" || caller?.kind === "agent";
    if (agent && app !== undefined && app !== this.puiMakeApp(workspace,kind)) return false;
    const person = caller?.kind === "person" ? caller.person : by.kind === "person" ? by.person : puiInitiator;
    if (!person) return true;
    const who = this.who({kind:"person",person});
    if (!this.puiBoundary(who,owner)) return false;
    return target === owner || this.#puiEditor(who,target);
  }
`;
const boundary = 'puiAppRole(who,parent,kind) {';
both('access-rules', boundary, policy + boundary);

// A Global offer covers any registered destination. The actual request
// must name a permitted destination, including when the input omits it.
const offer = 'if (kind?.kind !== "workspace") return true;';
both('access-rules', offer, offer + `
    if (!who.server && who.audience === "people" &&
        (kind.name === "pi.sessions.session" || kind.name === "pi.coding.project")) {
      if (this.#line(parent)?.parent === NO_PARENT)
        return this.reads.puiBusinessApps().some(({id})=>this.#puiEditor(who,id));
      return this.puiBoundary(who,this.puiOwner(parent));
    }`);
both('access-rules', 'if (line.parent !== NO_PARENT || who.server || who.audience !== "people") return makes;',
  'if (who.server || who.audience !== "people") return makes;');
const preflight = 'throw mayNotMake(request, refused);';
const packedPreflight = 'throw mayNotMake(request2,refused12);';
both('make', preflight, preflight + '\n    if(!store.puiRules().puiMayMake(request)) throw mayNotMake(request);',
  packedPreflight, packedPreflight + 'if(!store.puiRules().puiMayMake(request2)) throw mayNotMake(request2);');
both('make', 'privateRefusal(asks, made);', 'privateRefusal(asks, made); if(!asks.puiMayMake(made)) throw mayNotMake(made);',
  'privateRefusal(asks,made2),', 'privateRefusal(asks,made2);if(!asks.puiMayMake(made2)) throw mayNotMake(made2);');

for (const made of ['made','made2']) {
  const store = 'tx.put(this.#t.navigation,{workspace,app:' + made + '.input.navigationApp});';
  rule(made === 'made' ? 'tree' : 'main.js', store, '{' + store + store.replace('.navigation,','.workspaceApps,') + '}');
}

// A workspace move can change the inherited app. Its preview and its
// commit use the same physical Move + Share checks and the same app check.
// A previously archived branch also moves or is deleted with its parent.
const oldMove = ` && [parent,to].every(end =>
  asks.puiAppMove(asks.who(caller),end,asks.reads.workspaces.get({workspace}).kind))`;
both('checks', oldMove, ' /* App access is checked by puiRootPermission for both preview and move. */');
const moveGate = 'await puiRootPermission(tx,t,world.pi,caller,args,permitted(caller,c=>moveWorkspaceCheck(args,c)))';
both('store', 'checks.put(tx, guarded(caller, (c) => moveWorkspaceCheck(args, c),',
  'const movement = ' + moveGate + '; checks.put(tx, guarded(caller, () => movement,',
  'return checks.put(tx,guarded(caller,c=>moveWorkspaceCheck(args,c),',
  'let movement=' + moveGate + ';return checks.put(tx,guarded(caller,()=>movement,');
both('store', 'const permission = permitted(caller, (c) => moveWorkspaceCheck(args, c));',
  'const permission = ' + moveGate + ';',
  'permission=permitted(caller,c=>moveWorkspaceCheck(args,c))', 'permission=' + moveGate);
const archiveGate = 'await puiRootPermission(tx,t,world.pi,caller,args,permission)';
for (const method of ['archive','restore']) {
  const src = 'archive.' + method + '(tx, args, ' + archiveGate;
  const packed = 'archive.' + method + '(tx,args,' + archiveGate;
  const mode = ',"' + method + '")';
  both('store', src, src.slice(0,-1) + mode, packed, packed.slice(0,-1) + mode);
}

// Archived lines are absent from the live tree. Resolve the physical path
// in this transaction and the surviving assignment rows at the commit
// check. Archive and restore only touch rows in their own archive cohort.
rule('store', 'import { and, epochNow,', 'import { prefix, and, epochNow,');
const oldRoot = `async function puiRootPermission(tx,t,pi,caller,{parent,workspace},permission) {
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
}`;
async function puiRootPermission(tx,t,pi,caller,{parent,workspace,to},permission,action) {
  if (!permission) return permission;
  const line = await tx.get(t.workspaces,{workspace});
  if (!line) return permission;
  const path = pathOf(line.pathText);
  const start = path.indexOf(parent) + 1;
  const root = parent === pi && path[1] && path[1] !== workspace
    ? await tx.get(t.workspaces,{workspace:path[1]}) : line;
  const affected = [];
  const below = query(Workspaces).where(w=>prefix(w.pathText,line.pathText)).orderBy(w=>w.pathText);
  for await (const row of tx.rows(t.workspaces,below)) {
    if (action === 'archive' && row.archivedAt !== NOT_ARCHIVED) continue;
    if (action === 'restore' && row.archivedAt !== line.archivedAt) continue;
    affected.push(row.workspace);
  }
  return {
    allowed(asks) {
      if (!permission.allowed(asks) || !start || !root) return false;
      const who = asks.who(caller);
      const parentApp = asks.puiOwner(parent);
      if (!asks.puiBoundary(who,parentApp)) return false;
      const changed = new Set();
      let current = parentApp ?? asks.puiAppStep(root.kind,parent)[0]?.at.slice(8);
      for (const id of path.slice(start)) {
        current = asks.puiAssigned(id) ?? current;
        if (current) changed.add(current);
      }
      for (const id of affected) {
        const app = asks.puiAssigned(id);
        if (app) changed.add(app);
      }
      if (to !== undefined) {
        if (!asks.puiBoundary(who,asks.puiOwner(to))) return false;
        const next = asks.puiWalk(line,to)?.at(-2);
        const target = next?.at.startsWith('pui-app/') ? next.at.slice(8) : undefined;
        if (target !== current) {
          if (current && !asks.puiCanWriteApp(who,current)) return false;
          if (target && !asks.puiCanWriteApp(who,target)) return false;
        }
      }
      for (const app of changed) {
        if (app === parentApp || (!parentApp && app === current)) {
          if (!asks.puiBoundary(who,app)) return false;
        } else if (!asks.puiCanWriteApp(who,app)) return false;
      }
      return true;
    },
    refusal: permission.refusal,
  };
}
const rootFn = String(puiRootPermission).replace(/\r\n/g, '\n');
both('store', oldRoot, rootFn, oldRoot.replace('pathOf(', 'pathOf2('),
  rootFn.replace('pathOf(', 'pathOf2('));

export const appWritePolicyTargets = [...targets.values()];
