// PUI overlay for Roam 1.12.0. Workspace.makeWorkspace accepts no identity.
// Resolve it over the server-only session bridge BEFORE entering the store
// writer. The policy layer rechecks both people's and agents' authority there.
async function puiProjectSource(bridge, actor, kind, workspace, name, input, context) {
  if (actor.kind !== 'agent' || kind !== 'pi.coding.project') return {};
  const { puiInvocation, ...fields } = input ?? {};
  if (!puiInvocation) return {};
  const payload = JSON.stringify({ invocation: puiInvocation, expected: { ...fields, workspace, name } });
  const person = await bridge?.projectAuthor?.(actor.session, payload, context);
  return { input: fields, ...(person && { puiInitiator: person }) };
}

// Attach the invocation after argument validation. The private lookup must
// identify this task even when two conversations make identical projects.
async function puiMake(given, args, api, context) {
  const { conversationId, taskId, callId } = api;
  const marker = uuidv7();
  await api.commit(async tx => {
    const doc = await tx.doc(ProjectOriginDoc, conversationId);
    const live = await tx.doc(LiveDoc, conversationId);
    const slots = [...live.tools ?? [], ...live.nestedTools ?? []];
    doc.pending ??= {}; const pending = doc.pending;
    for (const key of Object.keys(pending)) {
      if (!slots.some(s => s.status === 'running' && String(s.taskId) === key)) delete pending[key];
    }
    pending[taskId] = marker;
  }, context);
  const puiInvocation = { conversationId, taskId, callId, marker };
  return given.execute({ ...args, puiInvocation }, api, context);
}

// The receipt is a reference to an elevation, never an identity. Remember
// only the latest eligible ask. A reused pending ask must not transfer credit.
async function puiRememberAsk(receipt, api, workspace, role, context) {
  if (receipt.status !== 'open' || !['admin', 'editor'].includes(role)) return receipt;
  await api.commit(async tx => {
    const live = await tx.doc(LiveDoc, api.conversationId);
    const slots = [...live.tools ?? [], ...live.nestedTools ?? []];
    const asking = slots.some(s => s.taskId === api.taskId && s.callId === api.callId &&
      s.status === 'running' && s.name === 'pi__things__workspace__ask_elevation');
    const last = await tx.doc(ProjectOriginDoc, api.conversationId);
    const inputs = asking && last.request !== receipt.request ? [...live.run?.inputs ?? []] : [];
    Object.assign(last, { request: receipt.request, workspace, call: api.callId, inputs });
  }, context);
  return receipt;
}

async function puiProjectAuthor(tx, { invocation, expected }) {
  const { conversationId: id, taskId, callId, marker } = invocation;
  if (!Number.isSafeInteger(taskId) || !marker) return null;
  const conversation = await tx.conversation(id);
  if (!conversation || conversation.owner !== undefined) return null;
  const live = await tx.doc(LiveDoc, id);
  const origin = await tx.doc(ProjectOriginDoc, id);
  if (origin.pending?.[taskId] !== marker) return null;
  let matches = 0;
  for (const slot of [...live.tools ?? [], ...live.nestedTools ?? []]) {
    if (slot.status !== 'running' || slot.name !== 'pi__coding__project__make' || slot.taskId !== taskId || slot.callId !== callId) continue;
    const task = await tx.task(slot.taskId);
    if (task?.kind !== 'pi.tool' || task.conversationId !== id || task.abortRequested || task.state.status !== 'running') continue;
    const checkpoint = task.state.checkpoint;
    if (checkpoint?.phase === 'execute' && isDeepStrictEqual(checkpoint.arguments, expected)) matches++;
  }
  if (matches !== 1) return null;
  delete origin.pending[taskId];

  // A notification may start the next run. Only follow the exact resolved
  // elevation for this parent back to the original harness submissions.
  let sender;
  async function accept(inputs, original) {
    if (!inputs?.length) return false;
    for (const key of inputs) {
      const input = await tx.submission(key);
      if (input?.type !== 'input' || input.conversationId !== id ||
          !(input.status === 'placed' || (original && input.status === 'done'))) return false;
      const entry = await tx.entry(input.entry);
      if (entry?.conversationId !== id || typeof input.requestId !== 'string') return false;
      if (!original && entry.kind === 'pi.things.request-status' && entry.data.status === 'resolved') {
        const last = await tx.doc(ProjectOriginDoc, id);
        if (!last.request || input.requestId !== 'notice:' + last.request || entry.data.request !== last.request ||
            last.workspace !== expected.workspace) return false;
        const card = await tx.submissionByRequest(id, 'card:' + last.request);
        const anchor = card?.entry && await tx.entry(card.entry);
        if (anchor?.kind !== 'pi.things.request' || anchor.data.request !== last.request ||
            anchor.data.toolCall !== last.call || !await accept(last.inputs, true)) return false;
        continue;
      }
      const author = entry.data?.author;
      if (author?.kind !== 'person' || typeof author.person !== 'string' || !author.person || (sender && sender !== author.person)) return false;
      const chat = entry.kind === 'pi.harness.input' && input.requestId.startsWith('sessions:' + author.person + ':');
      const native = entry.data.harness === 'drawn' && input.requestId.startsWith('inputs:person:' + author.person + ':');
      if (!chat && !native) return false;
      sender = author.person;
    }
    return true;
  }
  return await accept(live.run?.inputs, false) ? sender ?? null : null;
}

const targets = new Map();
function rule(rel, from, to) {
  if (!targets.has(rel)) targets.set(rel, { rel, rules: [] });
  targets.get(rel).rules.push({ from, to, count: 1 });
}
const modulePath = 'dist/src/things/workspace-object.js';
rule(modulePath, 'import { AccessHandles,', puiProjectSource + '\nimport { SessionDeliveries, AccessHandles,');
rule(modulePath, 'const actor = actorOfPrincipal(principal);',
  'const actor = actorOfPrincipal(principal); const puiBridge = self.registry(SessionDeliveries);');
rule(modulePath, 'store.makeWorkspace({ kind, workspace, name, input, by: actor, caller }, ctx)',
  'store.makeWorkspace({ kind, workspace, name, input, by: actor, caller, ...await puiProjectSource(puiBridge.value, actor, kind, workspace, name, input, ctx) }, ctx)');
rule('dist/src/things/contract.server.js', 'makeWorkspace: method(obj({ ...MAKE_FIELDS, caller: opt(Caller) })',
  'makeWorkspace: method(obj({ ...MAKE_FIELDS, caller: opt(Caller), puiInitiator: opt(PersonId) })');
rule('dist/main.js', 'actor=actorOfPrincipal(principal3),addresses=self.registry(PublicAddresses);return{info:',
  'actor=actorOfPrincipal(principal3),addresses=self.registry(PublicAddresses),puiBridge=self.registry(SessionDeliveries);'+puiProjectSource+' return{info:');
rule('dist/main.js', 'store.makeWorkspace({kind,workspace,name:name2,input,by:actor,caller},ctx)',
  'store.makeWorkspace({kind,workspace,name:name2,input,by:actor,caller,...await puiProjectSource(puiBridge.value,actor,kind,workspace,name2,input,ctx)},ctx)');
rule('dist/main.js', 'makeWorkspace:method(obj({...MAKE_FIELDS,caller:opt(Caller)})',
  'makeWorkspace:method(obj({...MAKE_FIELDS,caller:opt(Caller),puiInitiator:opt(PersonId)})');

for (const [base, ext] of [['plugins/', '.ts'], ['dist/plugins/', '.js']]) {
  const declaration = 'deliver: method(SessionRequestDelivery, SessionRequestDeliveryResult),';
  rule(base+'sessions/own'+ext, declaration,
    'projectAuthor: method(obj({payload:str()}),union([str(),nul()])),\n'+declaration);
  const harness = base+'harness/';
  const plugin = 'import { harnessPlugin } from "./plugin'+ext+'";';
  rule(harness+'contract.worker'+ext, plugin, plugin+`
import { defineDoc } from "@earendil-works/pi-roam/v1/worker";
export const ProjectOriginDoc = defineDoc({
  kind: harnessPlugin.id("project-origin"), version:1, scope:"conversation",
  history:"latest", fork:"initial", initial:()=>({}), checkpointWhen:()=>true
});`);
  const installed = harness+'installed-tool'+ext;
  const original = 'given.execute(args, api, withRequestInvocation(api, context))';
  rule(installed, original, 'given.name === "pi__coding__project__make" ? puiMake(given, args, api, withRequestInvocation(api, context)) : '+original);
  rule(installed, 'export function installedTool(', `import { uuidv7 } from "@earendil-works/pi-roam/v1";
import { LiveDoc } from "@earendil-works/pi-roam/v1/worker";
import { ProjectOriginDoc } from "./contract.worker${ext}";
${puiMake}
export function installedTool(`);
  const tool = harness+'request-tools'+ext;
  rule(tool, 'import { AskElevation,', `import { ProjectOriginDoc } from "./contract.worker${ext}";
${puiRememberAsk}
import { LiveDoc, AskElevation,`);
  const ask = 'await raiseAsAgents(role === "admin" ? AskElevation : PuiElevations[role], { workspace, input: {}, why }, context)';
  rule(tool, 'answered('+ask+')', 'answered(await puiRememberAsk('+ask+', _api, workspace, role, context))');
  rule(tool, 'editor creates ordinary projects at the parent, admin manages sharing and creates private projects.',
    'editor creates projects using parent defaults, admin manages sharing and can override the shared/private default.');
}
rule('plugins/sessions/request-delivery-server.ts', 'self.contribute(SessionDeliveries, {', `self.contribute(SessionDeliveries, {
      projectAuthor: (session, payload, context) => runtime.value.host.root(
        async root => (await root.get(RequestDeliveries, { session })).projectAuthor({ payload }, root), context),`);
rule('plugins/sessions/request-delivery.ts', 'import { type OpenHarness,', `import { isDeepStrictEqual } from "node:util";
${puiProjectAuthor}
import { ProjectOriginDoc, type OpenHarness,`);
rule('plugins/sessions/request-delivery.ts', 'deliver: async (delivery, context) => {', `projectAuthor: async ({ payload }, context) => {
          const open = harness.value;
          const current = settings.value;
          if (!open || open.closing || current?.known !== true || current.ended) return null;
          const request = JSON.parse(payload);
          const id = request.invocation?.conversationId;
          if (!Number.isSafeInteger(id) || id < 1 || current.conversations.get(conversationKey(id))?.archived) return null;
          return open.durable.commit(tx => puiProjectAuthor(tx, request), context);
        },
        deliver: async (delivery, context) => {`);
rule('plugins/coding/worker.ts',
  '"`private: true` makes it " +\n\t\t\t"Private: people from above don\'t see it (needs Admin at the place). Needs Editor at the place. Answers " +',
  '"Needs Editor at the parent. Omit `private` to follow Project defaults. Only an Admin with Admin agent access can override (true for private, false for shared). Answers " +');
export const projectIdentityTargets = [...targets.values()];
