// The signed-in request reader can give up an elevation they issued even
// after losing access to the workspace. The request determines the target.
import { join } from 'node:path';

const once = (from, to) => ({ from, to, count: 1 });
const target = (file, ...rules) => ({ rel: join('dist', file.includes('/') || file.endsWith('.js') ? file : 'src/things/' + file + '.js'), rules });
const before = (anchor, code) => once(anchor, code + anchor);

const contract = [
  before('withdraw: method(obj({}), RequestOutcome)', 'revokeGrant: method(obj({})), '),
  before('page: method(obj(RequestInboxFields),', 'survivingGrants: method(obj({}), arr(obj({ request: RequestId, grantedAt: EpochMs }))), revokeSurvivingGrant: method(obj({ request: RequestId })), '),
  once('view: { gives: ["read"] }', 'view: { gives: ["read", "revokeGrant"] }'),
];
const bundled = [
  before('withdraw:method(obj2({}),RequestOutcome)', 'revokeGrant:method(obj2({})),'),
  before('page:method(obj2(RequestInboxFields),', 'survivingGrants:method(obj2({}),arr2(obj2({request:RequestId,grantedAt:EpochMs}))),revokeSurvivingGrant:method(obj2({request:RequestId})),'),
  once('view:{gives:["read"]},respond:', 'view:{gives:["read","revokeGrant"]},respond:'),
];

// Request membership alone never authorizes revocation. Read the original
// answer and the current grant in the same transaction. Admin may have
// chosen a narrower target, which the reader may no longer be allowed to see.
const issued = `async issuedGrant(tx, request, person) {
    const member = await tx.get(this.#addressees, { request, person });
    if (member?.reply?.kind !== "answer") return;
    const row = await tx.get(this.#rows, { request });
    if (row?.outcome?.kind !== "resolved" || row.by.kind !== "agent") return;
    if (puiLowerType(row.type)) return { at: row.workspace, party: row.by, lower: true };
    if (row.type !== AskElevation.name) return;
    const grant = grantOf(row);
    if (grant.kind === "at") return { at: grant.workspace, party: row.by, lower: false };
  }
  // A narrowed Admin grant can follow a session out of the requested
  // workspace. Removing that workspace then deletes the original request.
  // Only the actual issuer may discover these grants, including archived ones.
  async survivingGrants(tx, table, person, request) {
    const grants = [];
    for await (const row of tx.rows(table, query(Elevations))) {
      if (!row.request || (request !== undefined && row.request !== request) ||
          row.party.kind !== "agent" || row.by.kind !== "person" || row.by.person !== person ||
          (row.until !== NO_TIME && row.until <= epochNow())) continue;
      if (!await tx.get(this.#rows, { request: row.request })) grants.push(row);
    }
    return grants;
  }
  `;

function revoke(write) {
  return `survivingGrants: ({ person }, ctx) => self.tx(async tx =>
    (await requests.survivingGrants(tx, t.elevations, person)).map(({ request, grantedAt }) => ({ request, grantedAt })), ctx),
  revokeGrant: ({ request, person, surviving }, ctx) => ${write}(async (tx, changes) => {
    const issued = surviving
      ? (await requests.survivingGrants(tx, t.elevations, person, request))[0]
      : await requests.issuedGrant(tx, request, person);
    if (!issued) return null;
    const table = issued.lower ? t.lower : t.elevations;
    const key = { at: issued.at, partyKey: partyKey(issued.party) };
    const row = await tx.get(table, key);
    if (row?.request !== request || row.by.kind !== "person" || row.by.person !== person) return null;
    tx.delete(table, key);
    // An archived Admin grant must not return when the workspace is restored.
    // Refresh both archive lists, as the ordinary expiry path does.
    if (row.archivedAt !== NOT_ARCHIVED) {
      for (const workspace of [row.at, issued.party.session]) {
        const line = await tx.get(t.workspaces, { workspace });
        if (line) changes.archivedUnder.add(line.parent);
      }
    }
    await tellEnded(tx, [row], { kind: "taken-back", by: person });
    return null;
  }, ctx),`;
}
const method = `survivingGrants:method(obj({person:PersonId}),arr(obj({request:RequestId,grantedAt:EpochMs}))),
  revokeGrant:method(obj({request:RequestId,person:PersonId,surviving:opt(bool())})),`;
const forward = request => `revokeGrant:(_args,ctx)=>store.revokeGrant({request:${request},person},ctx),`;
const inbox = `survivingGrants:(_args,ctx)=>store.survivingGrants({person},ctx),
  revokeSurvivingGrant:({request},ctx)=>store.revokeGrant({request,person,surviving:true},ctx),`;

export const grantRevokeTargets = [
  target('request-contract', ...contract),
  target('src/things/request-contract.d.ts',
    before('readonly count: import("@earendil-works/chord").Method<Schema<{}>, import("@earendil-works/chord").IntegerSchema<number>>;',
      `readonly survivingGrants: import("@earendil-works/chord").Method<Schema<{}>, Schema<{ request: RequestId; grantedAt: EpochMs }[]>>;
                readonly revokeSurvivingGrant: import("@earendil-works/chord").Method<Schema<{ request: RequestId }>, import("@earendil-works/pi-roam/v1").NullSchema>;
                `),
    before('readonly withdraw: import("@earendil-works/chord").Method<Schema<{}>, Schema<{',
      'readonly revokeGrant: import("@earendil-works/chord").Method<Schema<{}>, import("@earendil-works/pi-roam/v1").NullSchema>;\n                '),
    once('readonly gives: readonly ["read"];', 'readonly gives: readonly ["read", "revokeGrant"];')),
  target('contract.server', before('withdrawRequest: method(', method)),
  target('request-objects',
    before('count: (_args, ctx) => store.inboxCount(', inbox),
    before('withdraw: (_args, ctx) => store.withdrawRequest(', forward('request'))),
  target('request-store',
    before('import { elevationRefusal }', 'import { Elevations } from "./tables.js";\n'),
    before('async clearWorkspace(tx, workspace) {', issued)),
  target('store', before('withdrawRequest: ({ request, person }, ctx)', revoke('write'))),
  target('main.js', ...bundled,
    before('withdrawRequest:method(', method.replace('arr(', 'arr2(').replace('bool()', 'bool2()')),
    before('count:(_args,ctx)=>store.inboxCount(', inbox),
    before('withdraw:(_args,ctx)=>store.withdrawRequest(', forward('request2')),
    before('async clearWorkspace(tx,workspace){', issued),
    before('withdrawRequest:({request:request2,person},ctx)', revoke('write2'))),
  target('worker.js', ...bundled),
];
