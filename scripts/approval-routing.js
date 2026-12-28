// PUI-owned overlay on Pi Roam 1.12.0. The CLI bundles the request API into
// both processes. The installed plugin API and test host also ship as modules.
// Keep a single copy of the logic and assert every splice against upstream.
import { join } from 'node:path';

// Injected into the worker API. Only the harness supplies api, never a tool
// argument. Do not serialize the execution handle or persist a sender on origin.
async function puiRequestSource({ origin, invocation, puiApi: api }, type, to, context) {
  const source = { origin, invocation };
  // A plugin can supply only a name and input schema. Only skip known non-Admin types.
  if ((type.atLeast !== undefined && type.atLeast !== 'admin') || to !== undefined || typeof api?.commit !== 'function') return source;
  return api.commit(async tx => {
    const conversation = await tx.conversation(api.conversationId);
    if (!conversation || conversation.owner !== undefined) return source;
    const live = await tx.doc(LiveDoc, api.conversationId);
    const active = slot => slot.taskId === api.taskId && slot.callId === api.callId && slot.status === 'running';
    if (!live.tools?.some(active) && !live.nestedTools?.some(active)) return source;

    // AgentConversation.submit and server-only SessionControl.send namespace
    // their IDs by author. Native widget/document sends have drawn entries.
    // Mixed, automated or unknown input cannot identify one responsible human.
    // Never consult queued sends, inherited history, prompt text or display names.
    let sender;
    for (const id of live.run?.inputs ?? []) {
      const input = await tx.submission(id);
      if (input?.type !== 'input' || input.status !== 'placed' || input.conversationId !== api.conversationId) return source;
      const entry = await tx.entry(input.entry);
      const author = entry?.data?.author;
      if (entry?.conversationId !== api.conversationId || author?.kind !== 'person' ||
          typeof author.person !== 'string' || !author.person || typeof input.requestId !== 'string' ||
          (sender !== undefined && sender !== author.person)) return source;
      const chat = entry.kind === 'pi.harness.input' && input.requestId.startsWith(`sessions:${author.person}:`);
      const native = entry.data.harness === 'drawn' && input.requestId.startsWith(`inputs:person:${author.person}:`);
      if (!chat && !native) return source;
      sender = author.person;
    }
    return sender === undefined ? source : { ...source, puiInitiator: sender };
  }, context);
}

// The server decides scope from its own declaration and resolved rule. Both
// arrays have already passed upstream eligibility. The hint grants no rights.
function puiRecipients(ordinary, fallback, routing) {
  if (!routing) return ordinary.length > 0 ? ordinary : fallback;
  const eligible = ordinary.concat(fallback);
  return eligible.includes(routing.initiator) ? [routing.initiator] : eligible;
}

const once = (from, to) => ({ from, to, count: 1 });
const expect = anchor => once(anchor, anchor);
const routing = (origin, type) =>
  `${origin} !== undefined && by.kind === "agent" && args.to === undefined && ${type}.atLeast === "admin" && rule.kind === "first" ? { initiator: args.puiInitiator } : undefined`;

const bundledWorker = [
  expect('LiveDoc=defineDoc({kind:"pi.live",version:4'),
  expect('function raiseAsAgents(type2,{input,why,workspace,to},context)'),
  once('origin:obj2(OrdinaryOriginFields),invocation:DurableIdText}',
    'origin:obj2(OrdinaryOriginFields),invocation:DurableIdText,puiInitiator:opt(PersonId)}'),
  once('function withRequestInvocation(api,context){return withContextValue(Invocation2,{origin:',
    `${puiRequestSource}\nfunction withRequestInvocation(api,context){return withContextValue(Invocation2,{puiApi:api,origin:`),
  once('...to===void 0?{}:{to},...invocation},ctx)',
    '...to===void 0?{}:{to},...await puiRequestSource(invocation,type2,to,context)},ctx)'),
];

export const approvalMainRules = [
  ...bundledWorker,
  expect('async#raise(tx,{workspace,by,key:key2,why,...args},origin2,inputOf)'),
  once('recipients=recipientsOf(reads,workspace,path,type2.atLeast,args.to,electorate)',
    `recipients=recipientsOf(reads,workspace,path,type2.atLeast,args.to,electorate,${routing('origin2', 'type2')})`),
  once('function recipientsOf(reads,workspace,path,atLeast2,to,choices)',
    `${puiRecipients}\nfunction recipientsOf(reads,workspace,path,atLeast2,to,choices,routing)`),
  once('return ordinary.length>0?ordinary:fallback}', 'return puiRecipients(ordinary,fallback,routing)}'),
];

export const approvalTargets = [
  { rel: join('dist', 'worker.js'), rules: bundledWorker },
  {
    rel: join('dist', 'src', 'things', 'request-contract.js'),
    rules: [
      once('origin: obj(OrdinaryOriginFields),\n    invocation: DurableIdText,',
        'origin: obj(OrdinaryOriginFields),\n    invocation: DurableIdText,\n    puiInitiator: opt(PersonId),'),
    ],
  },
  {
    rel: join('dist', 'src', 'api', 'v1', 'worker', 'request-raise.js'),
    rules: [
      once('import { defineSignal }', 'import { defineSignal, LiveDoc }'),
      once('return withContextValue(Invocation, {', 'return withContextValue(Invocation, {\n        puiApi: api,'),
      once('...invocation,', '...await puiRequestSource(invocation, type, to, context),'),
      once('const RequestSettledSchema =', `${puiRequestSource}\nconst RequestSettledSchema =`),
    ],
  },
  {
    rel: join('dist', 'src', 'things', 'request-store.js'),
    rules: [
      once('recipientsOf(reads, workspace, path, type.atLeast, args.to, electorate)',
        `recipientsOf(reads, workspace, path, type.atLeast, args.to, electorate, ${routing('origin', 'type')})`),
      once('function recipientsOf(reads, workspace, path, atLeast, to, choices)',
        `${puiRecipients}\nfunction recipientsOf(reads, workspace, path, atLeast, to, choices, routing)`),
      once('    return ordinary.length > 0 ? ordinary : fallback;', '    return puiRecipients(ordinary, fallback, routing);'),
    ],
  },
];
