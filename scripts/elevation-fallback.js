// Pi Roam 1.12.0. A request membership admits the person to its history.
// Add fallback recipients only once the existing audience cannot answer.
// The two elevation paths reject explicit addressees at raise time.
import { join } from 'node:path';

const reroute = `async puiRecoverElevations(tx) {
  const open = query(Requests).where(r => eq(r.closedAt, NO_TIME)).orderBy(r => r.expiresAt, "asc");
  const reads = this.#reads();
  for await (const row of tx.rows(this.#rows, open)) {
    if (row.by.kind !== "agent" || row.rule.kind !== "first" || row.outcome !== null ||
        (row.type !== AskElevation.name && !puiLowerType(row.type)) || row.expiresAt <= epochNow()) continue;
    const members = await this.#members(tx, row.request);
    const head = requestHeadOf(row);
    if (members.some(m => m.eligible && m.reply === null && this.mayRespond(head, m.person, reads))) continue;
    const path = reads.rules.walkOf(row.workspace);
    const type = await this.#type(tx, row.type);
    if (!path?.length || !type || type.atLeast !== row.atLeast || row.expiresAt <= epochNow()) continue;
    const existing = new Set(members.map(m => m.person));
    const people = recipientsOf(reads, row.workspace, path, row.atLeast, undefined, undefined, {});
    const added = people.filter(person => !existing.has(person));
    if (!added.length) continue;
    const revision = uuidv7();
    for (const person of added) tx.put(this.#addressees, {
      request: row.request, person, eligible: true, closed: false, reply: null, revision,
    });
    await this.#record(tx, row, members, null);
  }
}
`;

// Follow the same access revision as Request admission. Run on startup and
// after a restore, on the store's transaction line outside subscribeCommit.
const watch = `self.on(self.derive([requestAccess, restoring], ([revision, paused]) => paused ? null : revision),
  async ({ value }, ctx) => {
    if (value === null) return;
    try {
      await gated(tx => requests.puiRecoverElevations(tx), ctx);
    } catch (error) {
      if (!isRestoreRefusal(error)) throw error;
    }
  });
`;

const before = (from, code) => ({ from, to: code + from, count: 1 });
const hook = before('self.on(passAsked,', watch);
export const elevationFallbackTargets = [
  { rel: join('dist', 'src', 'things', 'request-store.js'), rules: [before('async deadline(tx) {', reroute)] },
  { rel: join('dist', 'src', 'things', 'store.js'), rules: [hook] },
  { rel: join('dist', 'main.js'), rules: [before('async deadline(tx){', reroute.replace('uuidv7()', 'uuidv72()')), hook] },
];
