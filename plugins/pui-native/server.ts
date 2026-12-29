import {
  allow,
  type Context,
  type Ctx,
  callerKeyOf,
  constant,
  defineFacet,
  deny,
  forbidden,
  idOf,
  invalid,
  isChordError,
  Locate,
  NOT_ASKED,
  type NativeWatchable,
  PI_WORKSPACE,
  type PiRoamPrincipal,
  PublicBase,
  type Reference,
  type RefState,
  SelectionList,
  sessionOf,
  type SessionId,
  type ThingListRow,
  ThingsList,
  until,
  Workspace,
  type WorkspaceId,
  withCancel,
} from "@earendil-works/pi-roam/v1";
import { MessagesKind } from "@earendil-works/pi-roam/v1/agent-to-agent";
import { type ConversationKey, INPUT_ENTRY, inputAuthor, saidParts } from "@earendil-works/pi-roam/v1/harness";
import { serveSelections, ServerRuntime, SessionAccess, Things } from "@earendil-works/pi-roam/v1/server";
import { AgentConversation, FIRST_DEFAULTS, ROOT_MAIN, SessionDefaultsKind, SessionWorkspace } from "@earendil-works/pi-roam/v1/sessions";
import {
  clipUtf8,
  DEFAULT_READ_LIMIT,
  type ListRequest,
  type ListResponse,
  MAX_ENTRY_BYTES,
  MAX_READ_BYTES,
  MAX_READ_LIMIT,
  MAX_SEARCH_PAGES,
  type ReadEntry,
  type ReadRequest,
  type ReadResponse,
  sensitive,
  SessionRead,
} from "./contract.ts";
import { native } from "./plugin.ts";

type LiveSession = {
  readonly name: string;
  readonly private: boolean;
  readonly main: ConversationKey;
};

type RawEntry = {
  readonly id?: unknown;
  readonly kind?: unknown;
  readonly data?: unknown;
  readonly model?: readonly {
    readonly role?: unknown;
    readonly timestamp?: unknown;
    readonly content?: unknown;
  }[];
};

// Same reference-lifetime guard pattern as Roam's agent-to-agent/facts.ts.
async function whileLive<T>(
  ref: { readonly state: NativeWatchable<RefState> },
  read: (ctx: Context) => Promise<T>,
  root: Ctx<PiRoamPrincipal>,
): Promise<T> {
  const scope = withCancel(root);
  const states = await ref.state.watch(root);
  const left = () => states.value.kind !== "live";
  try {
    if (left()) throw forbidden("pui-native: target went away meanwhile");
    states.start(async (call) => {
      if (call.kind === "value" && call.value.kind !== "live") {
        scope.cancel(forbidden("pui-native: target went away meanwhile"));
      }
    });
    const value = await read(scope.context);
    if (left()) throw forbidden("pui-native: target went away meanwhile");
    return value;
  } catch (error) {
    throw left() ? forbidden("pui-native: target went away meanwhile") : error;
  } finally {
    await states.stop();
  }
}

async function sessionNow(session: WorkspaceId, root: Ctx<PiRoamPrincipal>): Promise<LiveSession | undefined> {
  let place: Reference<typeof Workspace>;
  try {
    place = await root.get(Workspace, { workspace: session });
  } catch (error) {
    if (isChordError(error, "forbidden")) return undefined;
    throw error;
  }
  try {
    return await whileLive(
      place,
      async (ctx) => {
        const info = await until(place.info, () => true, ctx);
        if (!info.present || info.kind !== SessionWorkspace.name) return undefined;
        const act = await place.activity.watch(ctx);
        let main: unknown;
        try {
          main = (act.value?.summary as { readonly main?: unknown } | null)?.main;
        } finally {
          await act.stop();
        }
        return {
          name: info.name,
          private: info.private,
          main: typeof main === "string" && main ? (main as ConversationKey) : ROOT_MAIN,
        };
      },
      root,
    );
  } catch (error) {
    if (isChordError(error, "forbidden")) return undefined;
    throw error;
  } finally {
    place.release();
  }
}

function inEffectIn(rows: readonly ThingListRow[]) {
  const nearest = rows.findLast((row) => !row.hidden);
  return nearest === undefined ? undefined : idOf(MessagesKind, nearest);
}

async function inEffectAt(session: WorkspaceId, root: Ctx<PiRoamPrincipal>) {
  const things = await root.get(ThingsList, { workspace: session, kind: MessagesKind.name, from: "" });
  try {
    const rows = await whileLive(
      things,
      async (ctx) => {
        const listed = await things.list.watch(ctx);
        await listed.stop();
        return listed.value.rows;
      },
      root,
    );
    return inEffectIn(rows);
  } finally {
    things.release();
  }
}

async function agentsAdminAt(from: SessionId, at: WorkspaceId, root: Ctx<PiRoamPrincipal>): Promise<boolean> {
  const things = await root.get(Things, {});
  const answer = await things.answerOf(
    { workspace: at, thing: at, callerKey: callerKeyOf({ kind: "agent", session: from }) },
    root,
  );
  return answer?.ticks.includes("share") === true;
}

async function agentsCanRead(from: SessionId, target: SessionId, root: Ctx<PiRoamPrincipal>): Promise<boolean> {
  const access = await root.get(SessionAccess, {
    session: target,
    callerKey: callerKeyOf({ kind: "agent", session: from }),
  });
  try {
    const given = await whileLive(access, (ctx) => until(access.answer, () => true, ctx), root);
    return given?.ticks.includes("read") === true;
  } catch (error) {
    if (isChordError(error, "forbidden")) return false;
    throw error;
  } finally {
    access.release();
  }
}

export async function authorizePeerRead(
  from: SessionId,
  target: SessionId,
  root: Ctx<PiRoamPrincipal>,
): Promise<LiveSession> {
  if (target === from) throw forbidden("pui-native: cannot read own session with pui_session_read");
  const live = await sessionNow(target, root);
  if (live === undefined) throw forbidden("pui-native: no live session for this ID. Check the link or use pui_session_list.");
  const [fromNet, targetNet, admin, hasRead] = await Promise.all([
    inEffectAt(from, root),
    inEffectAt(target, root),
    agentsAdminAt(from, target, root),
    agentsCanRead(from, target, root),
  ]);
  if (fromNet === undefined || targetNet === undefined) {
    throw forbidden("pui-native: both sessions must have Agent to agent in effect");
  }
  if (admin) return live;
  if (fromNet !== targetNet) {
    throw forbidden(`pui-native: session ${target} is in another Agent to agent network than yours`);
  }
  if (live.private && !hasRead) {
    throw forbidden(
      `pui-native: session ${target} is Private and your agents lack Read access. ` +
      `For an authorized task call tools.pi__things__workspace__ask_elevation in Code Mode with workspace "${target}", role "viewer" and why. Read again only after approval.`,
    );
  }
  return live;
}

// A link identifies a local workspace. Never fetch it or pass query data to the worker.
export function linkedSession(link: string, pi: WorkspaceId, bases: readonly (string | null)[]): SessionId {
  const bad = () => invalid("args", "Use a session link for this Pi or the target session ID.");
  const local = link.startsWith("/") && !link.startsWith("//");
  if (!local && !/^https?:\/\/[^/]/i.test(link)) throw bad();
  const address = link.split(/[?#]/, 1)[0]!;
  if (/[\\%\s]/.test(address) || /\/\.{1,2}(?:\/|$)/.test(address)) throw bad();
  let url: URL;
  try {
    url = new URL(address, "https://local.invalid");
  } catch {
    throw bad();
  }
  if (url.username || url.password) throw bad();
  const configured = bases.filter((b): b is string => b !== null);
  const prefixes = local || !configured.length ? [""] : configured.map((b) => b.replace(/\/$/, ""));
  const path = local || !configured.length ? url.pathname : url.origin + url.pathname;
  for (const prefix of prefixes) {
    const start = prefix + "/w/" + pi + "/";
    if (!path.startsWith(start)) continue;
    const ids = path.slice(start.length).replace(/\/$/, "").split("/");
    if (ids.every((id) => /^[a-f0-9]{8}-(?:[a-f0-9]{4}-){3}[a-f0-9]{12}$/i.test(id))) {
      return sessionOf(ids.at(-1) as WorkspaceId);
    }
  }
  throw bad();
}

async function resolveSession(input: SessionId, root: Ctx<PiRoamPrincipal>): Promise<SessionId> {
  if (/^[a-zA-Z0-9_-]{1,128}$/.test(input)) return input;
  const addresses = await root.get(PublicBase, {});
  try {
    const pi = await (await root.get(Things, {})).pi({}, root);
    const bases = await Promise.all([addresses.base, addresses.host].map((value) => until(value, () => true, root)));
    return linkedSession(input, pi, bases);
  } finally {
    addresses.release();
  }
}

// Match Roam's nearestDefaults for the worker's own parent. Only the sharing bit is
// returned, never a model, machine or path. Native make still checks current access.
async function createScope(from: SessionId, root: Ctx<PiRoamPrincipal>) {
  const location = await root.get(Locate, { ...NOT_ASKED, workspace: from });
  let workspace: WorkspaceId;
  try {
    const place = await until(location.located, () => true, root);
    const parent = place.kind === "ready" && place.path.at(-1)?.workspace === from && place.path.at(-2);
    if (!parent) throw forbidden("pui-native: session parent unavailable");
    workspace = parent.workspace;
  } finally {
    location.release();
  }
  const list = await root.get(ThingsList, { workspace, kind: SessionDefaultsKind.name, from: "" });
  try {
    const { rows } = await until(list.list, () => true, root);
    const row = rows.findLast((candidate) => !candidate.hidden);
    if (!row) return { workspace, shared: FIRST_DEFAULTS.shared };
    const thing = idOf(SessionDefaultsKind, row);
    if (!thing) throw forbidden("pui-native: invalid session defaults");
    const defaults = await root.get(SessionDefaultsKind.contract, { workspace, thing });
    try {
      if (!defaults.defaults) throw forbidden("pui-native: session defaults unavailable");
      return { workspace, shared: (await until(defaults.defaults, () => true, root)).shared };
    } finally {
      defaults.release();
    }
  } finally {
    list.release();
  }
}

// Like agent-to-agent/list.ts, walk the server's live selection in ID order.
// Messaging permissions are different from transcript permissions.
const peers = native.selection("peer-sessions", { kinds: [SessionWorkspace], depth: "everything", sort: [] });
type Pages = Map<string, { from: SessionId; after: SessionId; query: string }>;

async function listPeers(
  from: SessionId, { cursor, limit = 50, query }: ListRequest, pages: Pages, root: Ctx<PiRoamPrincipal>,
): Promise<ListResponse> {
  const page = cursor ? pages.get(cursor) : undefined;
  const needle = query?.trim().toLowerCase() ?? page?.query ?? "";
  if (cursor && (!page || page.from !== from || page.query !== needle)) throw invalid("args", "Invalid or expired cursor. Restart pui_session_list.");
  const list = await root.get(SelectionList, {
    screen: peers.name + ":" + from,
    selection: peers.name,
    workspace: PI_WORKSPACE,
  });
  try {
    const watched = await list.list.watch(root);
    watched.start(async () => {});
    try {
      for (;;) {
        const { rows, moreAfter } = watched.value;
        const fresh = page ? rows.filter((row) => row.row > page.after) : rows;
        if (moreAfter && fresh.length < limit) {
          await list.more(root);
          continue;
        }
        const sessions: { session: SessionId; name: string }[] = [];
        const candidates = fresh.slice(0, limit);
        // Check small batches concurrently. Filter only names safe for this caller.
        for (let i = 0; i < candidates.length; i += 5) {
          const batch = await Promise.all(candidates.slice(i, i + 5).map(async (row) => {
            const session = sessionOf(row.row as WorkspaceId);
            if (session === from) return;
            try {
              const live = await authorizePeerRead(from, session, root);
              const name = sensitive(live.name) ? "[Withheld]" : live.name;
              if (name.toLowerCase().includes(needle)) return { session, name: clipUtf8(name, 200).text };
            } catch (error) {
              if (!isChordError(error, "forbidden")) throw error;
            }
          }));
          for (const match of batch) if (match) sessions.push(match);
        }
        const last = candidates.at(-1);
        if (!last || (!moreAfter && fresh.length === candidates.length)) return { sessions };
        // Never expose a skipped private ID as the next cursor. A cursor grants no rights.
        if (pages.size >= 256) pages.delete(pages.keys().next().value!);
        const next = crypto.randomUUID();
        pages.set(next, { from, query: needle, after: sessionOf(last.row as WorkspaceId) });
        return { sessions, next };
      }
    } finally {
      await watched.stop();
    }
  } finally {
    list.release();
  }
}

function formatAuthor(entry: RawEntry): string | undefined {
  const author = inputAuthor(entry as never);
  if (!author) return undefined;
  if (author.kind === "person") return author.name || author.person;
  return author.name || `agent:${author.session}`;
}

function extractText(entry: RawEntry): string {
  const msg = entry.model?.[0];
  if (!msg) return "";
  const content = msg.content;
  if (typeof content === "string") return content;
  if (!Array.isArray(content)) return "";
  const parts =
    entry.kind === INPUT_ENTRY && msg.role === "user"
      ? saidParts(content as never, entry as never)
      : content;
  const out: string[] = [];
  for (const part of parts as readonly { type?: unknown; text?: unknown; name?: unknown }[]) {
    if (part?.type === "text" && typeof part.text === "string") out.push(part.text);
    else if (part?.type === "toolCall" && typeof part.name === "string") out.push(`[toolCall: ${part.name}]`);
  }
  return out.join("\n");
}

function toReadEntry(raw: RawEntry): { entry: ReadEntry; rawText: string; clipped: boolean } | undefined {
  if (typeof raw.id !== "number" || !Number.isInteger(raw.id) || raw.id < 1) return undefined;
  const kind = typeof raw.kind === "string" ? raw.kind : "unknown";
  const msg = raw.model?.[0];
  const role = typeof msg?.role === "string" ? msg.role : undefined;
  const author = formatAuthor(raw);
  const at = typeof msg?.timestamp === "number" ? msg.timestamp : undefined;
  const rawText = extractText(raw);
  const isSensitive = rawText.length > 0 && sensitive(rawText);
  const { text, clipped } = isSensitive
    ? { text: "[Withheld: possible credential]", clipped: false }
    : clipUtf8(rawText, MAX_ENTRY_BYTES);
  const entry: ReadEntry = {
    id: raw.id,
    kind,
    ...(role === undefined ? {} : { role }),
    ...(author === undefined ? {} : { author }),
    ...(at === undefined ? {} : { at }),
    text,
    redacted: isSensitive,
  };
  return { entry, rawText, clipped };
}

export function buildBoundedResponse(
  base: Pick<ReadResponse, "session" | "conversation" | "mode">,
  candidates: readonly ReadEntry[],
  opts: { keep: "newest" | "oldest"; more: boolean; truncated: boolean; redacted: number; nextBefore?: number },
): ReadResponse {
  const ordered = opts.keep === "newest" ? [...candidates].reverse() : candidates;
  const kept: ReadEntry[] = [];
  let truncated = opts.truncated;
  const envelope = (entries: ReadEntry[], more: boolean, isTruncated: boolean): ReadResponse => ({
    session: base.session,
    conversation: base.conversation,
    mode: base.mode,
    entries,
    more,
    ...(more && opts.keep === "newest"
      ? { nextBefore: entries.length === candidates.length && opts.nextBefore ? opts.nextBefore : entries[0]?.id }
      : {}),
    truncated: isTruncated,
    redacted: opts.redacted,
  });

  for (const item of ordered) {
    const trial = opts.keep === "newest" ? [item, ...kept] : [...kept, item];
    const moreNow = opts.more || kept.length + 1 < ordered.length;
    if (Buffer.byteLength(JSON.stringify(envelope(trial, moreNow, truncated)), "utf8") > MAX_READ_BYTES) {
      truncated = true;
      if (!kept.length) {
        // JSON escaping can expand a single 4 KB entry past the page limit. Keep
        // its ID and a shorter UTF-8 prefix so the next request always advances.
        let text = item.text;
        do {
          if (!text) throw invalid("args", "pui-native: entry metadata exceeds the read limit");
          text = clipUtf8(text, Math.floor(Buffer.byteLength(text) / 2)).text;
        } while (Buffer.byteLength(JSON.stringify(envelope([{ ...item, text }], moreNow, true))) > MAX_READ_BYTES);
        kept.push({ ...item, text });
      }
      break;
    }
    if (opts.keep === "newest") kept.unshift(item);
    else kept.push(item);
  }
  const more = opts.more || kept.length < ordered.length;
  return envelope(kept, more, truncated);
}

export async function readEntriesPagewise(
  fetchPage: (
    query: { minEntry?: number; maxEntry?: number; order: "ascending" | "descending"; limit: number },
  ) => Promise<{ items: unknown[]; more: boolean }>,
  req: ReadRequest,
  conversation: ConversationKey,
): Promise<ReadResponse> {
  const limit = req.limit ?? DEFAULT_READ_LIMIT;
  const minEntry = req.after !== undefined ? req.after + 1 : undefined;
  const maxEntry = req.before !== undefined ? req.before - 1 : undefined;
  const mode = req.mode ?? (req.query !== undefined ? "search" : req.after !== undefined ? "range" : "tail");
  const base = { session: req.session, conversation, mode };

  if (mode === "search") {
    const needle = req.query?.trim().toLowerCase() ?? "";
    if (!needle) throw invalid("args", "pui-native: search mode requires a non-empty query");
    if ((maxEntry !== undefined && maxEntry < 1) || (minEntry !== undefined && maxEntry !== undefined && minEntry > maxEntry)) {
      return buildBoundedResponse(base, [], { keep: "newest", more: false, truncated: false, redacted: 0 });
    }
    let cursorMax = maxEntry;
    let nextBefore: number | undefined;
    let redacted = 0;
    let truncated = false;
    let more = false;
    const matched: ReadEntry[] = [];
    for (let pageIndex = 0; pageIndex < MAX_SEARCH_PAGES; pageIndex++) {
      const page = await fetchPage({
        ...(minEntry === undefined ? {} : { minEntry }),
        ...(cursorMax === undefined ? {} : { maxEntry: cursorMax }),
        order: "descending",
        limit: MAX_READ_LIMIT,
      });
      if (page.items.length === 0) break;
      // entriesOf returns oldest-first even for descending order.
      const descending = [...page.items].reverse();
      for (const item of descending) {
        const mapped = toReadEntry(item as RawEntry);
        if (!mapped) continue;
        if (mapped.entry.redacted) {
          redacted++;
          continue; // Never match queries against withheld secrets.
        }
        if (!mapped.rawText.toLowerCase().includes(needle)) continue;
        if (mapped.clipped) truncated = true;
        matched.push(mapped.entry);
        if (matched.length >= limit) {
          more = page.more || mapped.entry.id > ((page.items[0] as RawEntry).id as number);
          break;
        }
      }
      if (matched.length >= limit || !page.more) break;
      const oldest = (page.items[0] as RawEntry).id;
      if (typeof oldest !== "number" || oldest <= 1 || (minEntry !== undefined && oldest <= minEntry)) break;
      cursorMax = oldest - 1;
      if (pageIndex === MAX_SEARCH_PAGES - 1) {
        nextBefore = oldest;
        more = true;
        truncated = true;
      }
    }
    matched.reverse();
    return buildBoundedResponse(base, matched, { keep: "newest", more, truncated, redacted, nextBefore });
  }

  if ((maxEntry !== undefined && maxEntry < 1) || (minEntry !== undefined && maxEntry !== undefined && minEntry > maxEntry)) {
    return buildBoundedResponse(base, [], { keep: mode === "tail" ? "newest" : "oldest", more: false, truncated: false, redacted: 0 });
  }
  const page = await fetchPage({
    ...(minEntry === undefined ? {} : { minEntry }),
    ...(maxEntry === undefined ? {} : { maxEntry }),
    order: mode === "tail" ? "descending" : "ascending",
    limit,
  });
  let redacted = 0;
  let truncated = false;
  const entries: ReadEntry[] = [];
  for (const item of page.items) {
    const mapped = toReadEntry(item as RawEntry);
    if (!mapped) continue;
    if (mapped.entry.redacted) redacted++;
    if (mapped.clipped) truncated = true;
    entries.push(mapped.entry);
  }
  return buildBoundedResponse(base, entries, {
    keep: mode === "tail" ? "newest" : "oldest",
    more: page.more,
    truncated,
    redacted,
  });
}

export default defineFacet((host) => {
  serveSelections(host, [peers]);
  const pages: Pages = new Map();
  host.serve(
    SessionRead,
    (_params, _principal, { session: from }, self) => {
      const runtime = self.registry(ServerRuntime);
      return {
        createScope: (_req, ctx) => runtime.value.host.root((root) => createScope(from, root), ctx),
        resolve: ({ session }, ctx) =>
          runtime.value.host.root(async (root) => ({ session: await resolveSession(session, root) }), ctx),
        list: (req, ctx) => runtime.value.host.root((root) => listPeers(from, req, pages, root), ctx),
        read: (input, ctx) =>
          runtime.value.host.root(async (root) => {
            const req = { ...input, session: await resolveSession(input.session, root) };
            const live = await authorizePeerRead(from, req.session, root);
            const conversation = req.conversation ?? live.main;
            const conv = await root.get(AgentConversation, { session: req.session, conversation });
            try {
              const result = await readEntriesPagewise(
                (query) => conv.entries(query as never, root),
                req,
                conversation,
              );
              // A remote worker can take time to respond. Recheck for expiry or revocation before returning data.
              await authorizePeerRead(from, req.session, root);
              return result;
            } finally {
              conv.release();
            }
          }, ctx),
      };
    },
    {
      admit: (_params, principal: PiRoamPrincipal) =>
        constant(
          principal.kind === "worker"
            ? allow({ session: principal.session })
            : deny("pui-native: session read is for session workers only"),
        ),
    },
  );
});
