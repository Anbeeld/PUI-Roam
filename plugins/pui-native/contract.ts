import {
  arr,
  bool,
  int,
  method,
  num,
  obj,
  oneOf,
  opt,
  Server,
  SessionId,
  WorkspaceId,
  type Static,
  str,
} from "@earendil-works/pi-roam/v1";
import { ConversationKey } from "@earendil-works/pi-roam/v1/harness";
import { native } from "./plugin.ts";

export const MAX_READ_BYTES = 16_000;
export const MAX_ENTRY_BYTES = 4_000;
export const MAX_READ_LIMIT = 100;
export const DEFAULT_READ_LIMIT = 20;
export const MAX_SEARCH_PAGES = 5;

export const ReadMode = oneOf("tail", "range", "search");
export type ReadMode = Static<typeof ReadMode>;

export const ReadRequest = obj({
  session: SessionId,
  conversation: opt(ConversationKey),
  mode: opt(ReadMode),
  query: opt(str({ min: 1, max: 256 })),
  after: opt(int({ min: 1 })),
  before: opt(int({ min: 1 })),
  limit: opt(int({ min: 1, max: MAX_READ_LIMIT })),
});
export type ReadRequest = Static<typeof ReadRequest>;

export const ReadEntry = obj({
  id: int({ min: 1 }),
  kind: str(),
  role: opt(str()),
  author: opt(str()),
  at: opt(num()),
  text: str(),
  redacted: bool(),
});
export type ReadEntry = Static<typeof ReadEntry>;

export const ReadResponse = obj({
  session: SessionId,
  conversation: ConversationKey,
  mode: ReadMode,
  entries: arr(ReadEntry),
  more: bool(),
  nextBefore: opt(int({ min: 1 })),
  truncated: bool(),
  redacted: int({ min: 0 }),
});
export type ReadResponse = Static<typeof ReadResponse>;

export const ListRequest = obj({
  query: opt(str({ min: 1, max: 256 })),
  cursor: opt(str({ min: 1, max: 64 })),
  limit: opt(int({ min: 1, max: 50 })),
});
export type ListRequest = Static<typeof ListRequest>;
export const ListResponse = obj({
  sessions: arr(obj({ session: SessionId, name: str() })),
  next: opt(str()),
});
export type ListResponse = Static<typeof ListResponse>;

export const SessionRead = native.remote("session-read", {
  version: 1,
  params: {},
  hostAddress: () => Server(),
  admission: obj({ session: SessionId }),
  state: {},
  methods: {
    read: method(ReadRequest, ReadResponse),
    list: method(ListRequest, ListResponse),
    resolve: method(obj({ session: SessionId }), obj({ session: SessionId })),
    createScope: method(obj({}), obj({ workspace: WorkspaceId, shared: bool() })),
  },
});

// Match pui-session's credential detector so withheld content rules stay aligned across plugins.
export function sensitive(body: string): boolean {
  const candidate = body.replace(/\b(?:max|min)[_-]?token\s*[:=]\s*\d+(?=\s|$)/gi, "");
  return /-----BEGIN [\w ]*PRIVATE KEY-----|\bBearer\s+\S+|(?:password|passwd|token|secret|api[_-]?key|authorization|cookie)["']?\s*[:=]\s*\S|(?:sk-|gh[pousr]_|github_pat_|AKIA)[\w-]{12,}/i.test(candidate);
}

export function clipUtf8(value: string, maxBytes: number): { text: string; clipped: boolean } {
  const buf = Buffer.from(value, "utf8");
  if (buf.length <= maxBytes) return { text: value, clipped: false };
  let end = Math.max(0, maxBytes);
  while (end > 0 && (buf[end] & 192) === 128) end--;
  return { text: buf.toString("utf8", 0, end), clipped: true };
}
