// Pi Roam 1.12.0. PUI resolves policy in beforeTool. Only native spawn has
// the new conversation id early enough to bind it before even a waiting call.
import { join } from 'node:path';

const targets = new Map();
function rule(path, from, to) {
  const rel = join(path);
  if (!targets.has(rel)) targets.set(rel, { rel, rules: [] });
  targets.get(rel).rules.push({ from, to, count: 1 });
}
const tool = (from, to) => rule('plugins/subagents/tool.ts', from, to);

// Keep this definition in sync with pui-agents. Forking the parent's
// conversation must never copy a selection over the new child's choice.
tool('CODEMODE_TOOL_NAME,\n\ttype ConversationId,', 'CODEMODE_TOOL_NAME,\n\tdefineDoc,\n\ttype ConversationId,');
tool('const SpawnArgs = obj({\n\tname: Name,', `const ProfileDoc = defineDoc<{ profile: string | null }>({
	kind: "pui.agents.profile",
	version: 1,
	scope: "conversation",
	history: "latest",
	fork: "initial",
	initial: () => ({ profile: null }),
	checkpointWhen: () => true,
});

const SpawnArgs = obj({
	name: Name,
	profile: described(str({ min: 1 }), "Enabled key (case-insensitive): explorer, worker or custom. Check current delegation instructions."),`);
tool('const first: CarrierInput = {',
  '(await tx.doc(ProfileDoc, child.id)).profile = args.profile.toLowerCase();\n\t\tconst first: CarrierInput = {');

// No binding yet on a legacy conversation until PUI recovers its profile.
tool('name: str(),\n\t\t\tconversation: str(),',
  'name: str(),\n\t\t\tprofile: union([str(), nul()]),\n\t\t\tconversation: str(),');
tool('const agents = rows.flatMap((row) => {', `const profiles = await Promise.all(rows.map(async row =>
		(await open(call).durable.snapshot(ProfileDoc, conversationId(row.conversation), context))?.profile ?? null));
	const agents = rows.flatMap((row, index) => {`);
tool('name: row.name,\n\t\t\t\tconversation: row.conversation,',
  'name: row.name,\n\t\t\t\tprofile: profiles[index],\n\t\t\t\tconversation: row.conversation,');

// The descriptions and schemas also supply code mode's api() discovery.
tool("The subagent's name: unique among the session's subagents not archived",
  "Unique among unarchived subagents. Choose a descriptive name other than main. Names never select profiles.");
tool('Its model; null (or left out at spawn): yours as it is now',
  'Profile locks apply. Omit at spawn for default routing. On update, null copies your model and thinking.');
tool(`"An allowlist from list's tools: direct tools, codemode, and whole code-mode namespaces (all their tools). Left " +
		'out or null: all of yours; []: none at all, it can only answer (for text you don\\'t trust); ["codemode"]: only messages'`,
  '"Subset of available profile tools. Omit or null for defaults, [] for none. Locked tools override requests."');
tool(`"Starts a subagent on \`task\` at once, in your folder unless \`location\` says otherwise (parallel ones can " +
				"edit the same files). Answers \`{ name, conversation, tools, note? }\`, or with wait or once its answer.\\n" +
				'const all = await Promise.all(dirs.map((d) => tools.pi__subagents__tools__spawn({ name: "dead-" + d, task: \`List dead code in $' +
				'{d}/.\`, tools: ["read"], once: true })));'`,
  `"Spawn by profile. Profile, tools and location are fixed at spawn. " +
				"Returns { name, conversation, tools, note? } in background, or the answer with wait or once.\\n" +
				'await tools.pi__subagents__tools__spawn({ name: "dead-code-auth", profile: "explorer", task: "Identify unused code in auth.", tools: ["read"] })'`);
tool("A subagent's name, or main", "Main addresses a subagent by name. A subagent can only address main.");
tool("subagent; a subagent's send to an archived one is refused.",
  "subagent. A subagent may only send material updates to main.");
tool("A subagent's latest answer now, never waiting: { state: working | idle | failed | stopped, text?, result? }.",
  "Latest answer and state for recovery. Main uses pui_collect({id}) with the conversation id to collect a terminal report.");
tool("The session's subagents, and the tools you may give them.",
  "Subagent names, profiles (null if unbound), conversation ids and status. Main also sees tools subject to profile restrictions.");

// Keep the upstream implementation type, but only expose model changes.
tool('parameters: UpdateArgs,', 'parameters: obj({ name: Name, model: Model }),');
tool('Updates a subagent: its model, location or tools; null goes back to yours.',
  'Change model and thinking together if profile locks allow. Profile, tools and location are fixed.');
tool('updated: lit(true), tools: opt(arr(str())), note: str()', 'updated: lit(true), note: str()');
tool('A model or location applies from its next tool call or request.',
  'The model applies from its next tool call or request.');

const namespace = 'plugins/subagents/agent-tools.ts';
rule(namespace, 'Subagents: other agents of this session you spawn, message and wait on; for work that clearly splits, or when asked.',
  'Subagents for independent work. Main chooses a unique name and an explicit profile.');
rule(namespace, `"Without wait, a call answers at once and the subagent's answer reaches you later as a message: finish the " +
		"script and end your turn; never poll with answer or list. wait: true (spawn, send) or once: true (spawn, then " +
		"archived) makes the call resolve with the answer ({ text }, { result } with a schema, { error }) for a script " +
		"that needs it, as in a Promise.all fan-out."`,
  '"Main: spawn with name, profile and task. Use background calls by default. Continue disjoint work while awaiting reports. Never poll. Collect terminal reports with pui_collect({id}). Use wait or once (wait and archive) only on explicit user request. Subagents: send material updates only to main."');

// The test harness loads compiled sender and session tools directly.
for (const [prefix, ext] of [['plugins', 'ts'], ['dist/plugins', 'js']]) {
  rule(`${prefix}/harness/senders.${ext}`, 'the result there; `pi__subagents__tools__send` is for questions and notes while you work, never the result.',
    'the result there or use reply for structured results. Send only material updates to main. For a blocking question, end with a final response beginning QUESTION:');
  const configure = `${prefix}/sessions/session-tools.${ext}`;
  rule(configure, "conversations start with them) and your conversation; as a subagent, only your own, and the session's other ",
    'conversations start with them) and your conversation. Subagents cannot configure ');
  rule(configure, 'settings are not yours to change. `location`:', 'sessions or themselves. `location`:');
  rule(configure, 'needs Work there). `location: null`: as a ', 'needs Work there). With `location: null` as the ');
  rule(configure, 'subagent you work where the agent that spawned you works again; as the main agent the session and your ',
    'main agent, the session and your ');
  rule(configure, "and subagents without a location of their own. `model: null` as a subagent: the main agent's as it is now. ",
    'and subagents without a location of their own. ');
}

// A foreground call's carrier can finish before or after a crash interrupts
// its waiter. Join both independently so neither task waits on its owner.
for (const answer of ['{ text } ({ result } with a schema)', '{ text }']) {
  tool(`Resolve with its answer, ${answer} or { error }; nothing is reported to you`,
    `Resolve with ${answer} or { error }. If a restart interrupts the wait, a later answer is reported automatically.`);
}

const tasks = (from, to) => rule('plugins/subagents/tasks.ts', from, to);
const worker = (from, to) => rule('plugins/subagents/worker.ts', from, to);
worker('import { Anchor, carrier }', 'import { Anchor, carrier, WaitRecovery }');
worker('tasks: [Anchor, Carrier]', 'tasks: [Anchor, Carrier, WaitRecovery]');

tool('type SubagentSources,\n} from "./tasks.ts";', 'type SubagentSources,\n\tWaitRecovery,\n} from "./tasks.ts";');
tool('const carrier = await tx.createTask(call.Carrier, first, ownership);',
  `const carrier = await tx.createTask(call.Carrier, first, ownership);
		await watchWait(tx, api, carrier, first);`);
tool(`(tx) =>
			tx.createTask(Carrier, input, {
				ownership: { kind: "conversation" },
				conversationId: api.conversationId,
				background: true,
			}),`, `async (tx) => {
			const carrier = await tx.createTask(Carrier, input, {
				ownership: { kind: "conversation" },
				conversationId: api.conversationId,
				background: true,
			});
			await watchWait(tx, api, carrier, input);
			return carrier;
		},`);
tool('/** What a waiting call resolves with:', `async function watchWait(tx: Tx, api: ToolExecutionApi, carrier: TaskId<Outcome | null>, input: CarrierInput) {
	if (!input.waits) return;
	await tx.createTask(WaitRecovery, { waiter: api.taskId, carrier, to: input.to, name: input.name }, {
		ownership: { kind: "conversation" }, conversationId: api.conversationId, background: true,
	});
}

/** What a waiting call resolves with:`);

// Pi's first delivery mark elects one observer, not one waiter. Snapshot
// peers while their carriers still have to commit this answer. A cancelled
// waiter cannot veto recovery for a failed peer, but a successful one can.
tasks(`const outcome = await outcomeOf(tx, to, settled);
						if (settled.type === "input" && settled.status === "done")
							await markDelivered(tx, to, senderKey(task.input), settled.answer);`,
  `const result = await outcomeOf(tx, to, settled);
						const duplicate = settled.type === "input" && settled.status === "done" &&
							!await markDelivered(tx, to, senderKey(task.input), settled.answer);
						const outcome = duplicate ? { ...result, duplicate: true }
							: settled.type === "input" && settled.status === "done"
								? { ...result, peers: await sharedWaiters(tx, to, settled.answer, runtime.taskId) } : result;`);
tasks('answer: EntryId): Promise<void> {\n\tconst mark = await markOf(tx, to, sender);\n\tif (answer > mark.answer) mark.answer = answer;',
  `answer: EntryId): Promise<boolean> {
	const mark = await markOf(tx, to, sender);
	if (answer <= mark.answer) return false;
	mark.answer = answer;
	return true;`);

tasks('/** The settings once known', `type WaitInput = { waiter: TaskId; carrier: TaskId<Outcome | null>; to: ConversationId; name: string };
async function sharedWaiters(tx: Tx, to: ConversationId, answer: EntryId, self: TaskId): Promise<TaskId[]> {
	const peers: TaskId[] = [];
	for (const status of ["pending", "running", "waiting"] as const) {
		let cursor: Parameters<Tx["scanTasks"]>[2];
		do {
			const page = await tx.scanTasks({ kind: WaitRecovery.definition.name, status }, 64, cursor);
			for (const task of page.items) {
				const input = task.input as WaitInput;
				if (input.to !== to || input.carrier === self) continue;
				for (const attempt of [1, 2] as const) {
					const submission = await tx.submissionByRequest(to, requestOf(input.carrier, attempt));
					if (submission?.type === "input" && submission.answer === answer) {
						peers.push(input.waiter);
						break;
					}
				}
			}
			cursor = page.next;
		} while (cursor);
	}
	return peers;
}

export const WaitRecovery = defineTask<WaitInput, { phase: "join" } | { phase: "deliver"; joined?: boolean }, null>({
	name: subagentsPlugin.id("wait-recovery"),
	version: 1,
	initial: () => ({ phase: "join" }),
	phases: {
		join: ({ input }, runtime, context) => runtime.commit(() => ({
			status: "waiting", checkpoint: { phase: "deliver" },
			policy: "allSettled", on: [input.waiter, input.carrier],
		}), context),
		deliver: async ({ input, state }, runtime, context) => {
			const [carrier] = await runtime.outcomes([input.carrier], context);
			const outcome = carrier.status === "completed" ? carrier.result : null;
			const finished = { status: "terminal", outcome: { status: "completed", result: null } } as const;
			if (!outcome || outcome.state === "stopped" || "duplicate" in outcome)
				return runtime.commit(() => finished, context);
			const peers = "peers" in outcome ? outcome.peers as TaskId[] : [];
			if (peers.length && !state.checkpoint.joined)
				return runtime.commit(() => ({
					status: "waiting", checkpoint: { phase: "deliver", joined: true },
					policy: "allSettled", on: peers,
				}), context);
			const waits = await runtime.outcomes([input.waiter, ...peers], context);
			if (waits.some(w => w.status === "completed") || waits.every(w => w.status === "aborted"))
				return runtime.commit(() => finished, context);

			const parent = (await runtime.conversation(runtime.conversationId, context))!;
			const result = outcome.state === "answered" && outcome.reply !== undefined
				? { ...outcome, text: JSON.stringify({ result: outcome.reply }) } : outcome;
			return runtime.commit(async tx => {
				await parent.admit(tx, report(input.to, input.name, result));
				return finished;
			}, context);
		},
	},
	abort: (_, runtime, context) =>
		runtime.commit(() => ({ status: "terminal", outcome: { status: "aborted" } }), context),
});

/** The settings once known`);

export const subagentProfileTargets = [...targets.values()];
