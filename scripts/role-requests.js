// PUI's additional elevations have independent request types. Keep Roam's
// Admin fingerprint, approval history, renewal, grant path and storage intact.
import { join } from 'node:path';

const once = (from, to) => ({ from, to, count: 1 });
const target = (rel, rules) => ({ rel: join('dist', rel), rules });
const roles = ['viewer', 'participant', 'editor'];
const declarations = int => `Object.freeze(Object.fromEntries(${JSON.stringify(roles)}.map(role =>
  [role, thingsPlugin.request("elevation-" + role, {
    version: 1,
    input: obj({ readers: opt(${int}({ min: 0 })) }),
    answer: obj({ until: EpochMs }),
    answeredBy: { atLeast: role },
    raisedBy: "agents",
    workerRaise: true,
    describe: () => "Temporary " + role + " for an agent",
  })])))`;

// Helpers injected into both request-store.js and the CLI. Role and audience
// come from the server, never from the worker's supplied input or the answer.
function puiLowerType(name) {
  return Object.values(PuiElevations).find(type => type.name === name);
}

function puiCheckPath(asks, agents, workspace, role) {
  const source = asks.reads.workspaces.get({ workspace: agents.session });
  const target = asks.reads.workspaces.get({ workspace });
  if (source && target && source.pathText.startsWith(target.pathText)) {
    elevationAskPath(asks, agents, workspace);
    return;
  }
  // Viewer can be requested on a particular peer session, never its parent.
  // Transcript reads additionally require the agent-to-agent network check.
  if (role !== 'viewer' || source?.kind !== 'pi.sessions.session' || target?.kind !== 'pi.sessions.session' ||
      !isLive(asks.reads, agents.session) || !isLive(asks.reads, workspace)) {
    throw invalid('args', 'Ask at your session or an ancestor. Only Viewer may target another session.', {message: {namespace: "pi.things.page", key: "temporaryPath", params: []}});
  }
}

function puiReaderCount(asks, session) {
  let readers = 0;
  for (const { person } of asks.reads.persons.rows()) {
    if (asks.roleAt(asks.who({ kind: 'person', person }), session).role !== 'none') readers++;
  }
  return readers;
}

async function puiRespondLower(tx, grants, row, agents, person, grant) {
  const role = puiLowerType(row.type).atLeast;
  grants.checks.put(tx, {
    structure: asks => {
      if (row.atLeast !== role || !mayAnswer({ rules: asks }, row, person)) throw requestNotGiven();
      const now = epochNow();
      if (row.expiresAt <= now) throw expiredRequest();
      if (!grant) return;
      puiCheckPath(asks, agents, row.workspace, role);
      if (!reaches(asks.roleAt(asks.who(agents), agents.session).role, 'participant')) throw requestNotGiven();
      if (grant.until <= now || grant.until > now + 7 * 86400000) {
        throw invalid('args', 'Choose a future end within one week.', {message: {namespace: "pi.things.page", key: "temporaryDeadline", params: []}});
      }
      elevationRefusal(asks.reads, agents, grant.until, now);
    },
  });
  if (grant) await grants.elevations.putLower(tx, {
    at: row.workspace, party: agents, by: { kind: 'person', person }, until: grant.until, request: row.request, role,
  });
}

const helpers = [puiLowerType, puiCheckPath, puiReaderCount, puiRespondLower].join('\n');
const names = JSON.stringify(roles.map(role => 'pi.things.elevation-' + role));
const hint = once("type.atLeast !== 'admin')", `type.atLeast !== 'admin' && !${names}.includes(type.name))`);
const worker = [
  once('AskElevation:()=>AskElevation,', 'AskElevation:()=>AskElevation,PuiElevations:()=>PuiElevations,'),
  once('Input=obj({role:Rung}),RoleRequestAnswer=', `PuiElevations=${declarations('int2')},Input=obj({role:Rung}),RoleRequestAnswer=`),
  hint,
];

// The shipped bundles are minified. Only the pinned structural anchors and
// local names differ. The actual checks above are shared with the modules.
function storeRules(bundle) {
  const type = bundle ? 'type2' : 'type';
  const ask = bundle ? 'ask2' : 'ask';
  const origin = bundle ? 'origin2' : 'origin';
  const name = bundle ? 'name2' : 'name';
  const declared = bundle ? 'declared2' : 'declared';
  const s = bundle ? '' : ' ';
  const key = `role:${s}"admin",${s}invocation:${s}retryKey`;
  const lower = `puiLowerType(${ask}.type)`;
  const originCheck = `${type}.atLeast === "admin" && rule.kind === "first"`;
  const raise = `key:${s}ELEVATION_KEY${s}},${s}${origin},${s}()${s}=>${s}this.#elevationInput(tx,${s}session)`;
  const reply = `await this.#respondToElevation(tx,${s}row,${s}row.by,${s}person,${s}grant)`;
  return [
    ...(bundle ? [once('function mayAnswer(', `${helpers}\nfunction mayAnswer(`)] : []),
    once(`args.type${s}===${s}AskElevation.name)`, `args.type === AskElevation.name || puiLowerType(args.type))`),
    once(`${type}${s}===${s}AskElevation${s}?`, `(${type} === AskElevation || puiLowerType(${type}.name)) ?`),
    ...['by', 'row.by'].map(by => once(`${type}${s}===${s}AskElevation${s}&&${s}${by}.kind`,
      `(${type} === AskElevation || puiLowerType(${type}.name)) && ${by}.kind`)),
    once(originCheck, `(${type}.atLeast === "admin" || puiLowerType(${type}.name)) && rule.kind === "first"`),
    once(`${ask}.type${s}!==${s}AskElevation.name)`, `${ask}.type !== AskElevation.name && !${lower})`),
    once("things: an elevation is answered by the workspace's Admins", 'things: an elevation selects its own recipients'),
    once(key, `role: ${declared}.atLeast, invocation: retryKey`),
    once('elevationAskPath(asks,' + s + 'by,' + s + 'workspace)',
      `puiCheckPath(asks, by, workspace, ${declared}.atLeast)`),
    once(raise, `key: ${declared}.atLeast }, ${origin}, () => ${declared} === AskElevation ? this.#elevationInput(tx, session) : { readers: puiReaderCount(this.#reads().rules, session) }`),
    once(reply, `if (${type} === AskElevation) ${reply}; else await puiRespondLower(tx, this.#grants, row, row.by, person, grant)`),
    once(bundle ? '#declaration(name2){' : '#declaration(name) {',
      `#declaration(${name}) { if (puiLowerType(${name})) return puiLowerType(${name});`),
  ];
}

const gate = (ask, space) => once(`${ask}.type${space}===${space}AskElevation.name)`,
  `${ask}.type === AskElevation.name || ${names}.includes(${ask}.type))`);
const api = ['worker', 'web-kit'].flatMap(file => ['js', 'd.ts'].map(ext =>
  target(`src/api/v1/${file}.${ext}`, [once('export { AskElevation,', 'export { PuiElevations, AskElevation,')])));

export const roleRequestTargets = [
  target('main.js', [...worker, ...storeRules(true), gate('ask2', '')]),
  target('worker.js', worker),
  target('src/api/v1/worker/request-raise.js', [hint]),
  ...api,
  target('src/things/request-builtins.js', [
    once('const Input = obj({ role: Rung });', `export const PuiElevations = ${declarations('int')};\nconst Input = obj({ role: Rung });`),
  ]),
  target('src/things/request-builtins.d.ts', [
    once('export declare const AskElevation:', `export declare const PuiElevations: Readonly<Record<"viewer" | "participant" | "editor",
  import("@earendil-works/pi-roam/v1").RequestType<{ readers?: number }, { until: EpochMs }>>>;
export declare const AskElevation:`),
  ]),
  target('src/things/request-store.js', [
    once('import { AskRole, RoleRequestAnswer }', 'import { isLive } from "./tree.js";\nimport { PuiElevations, AskRole, RoleRequestAnswer }'),
    once('export function mayAnswer(', `${helpers}\nexport function mayAnswer(`),
    ...storeRules(false),
  ]),
  target('src/things/store.js', [gate('ask', ' ')]),
];
