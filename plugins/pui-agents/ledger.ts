import type { Context } from "@earendil-works/pi-roam/v1";
import { conversationId, type ConversationKey } from "@earendil-works/pi-roam/v1/harness";
import { LiveDoc, InboxDoc, type Cursor, type EntryRecord, type Harness } from "@earendil-works/pi-roam/v1/worker";

// Only use rows belonging to this conversation. A fork can see its parent's history.
async function* history(harness: Harness, key: ConversationKey, ctx:Context) {
  const id = conversationId(key);
  const conversation = await harness.conversation(id,ctx);
  if (!conversation) return;
  let cursor: Cursor | undefined;
  do {
    const page = await conversation.entries({order:"descending"},64,cursor,ctx);
    for (const entry of page.items) if (entry.conversationId === id) yield entry;
    cursor = page.next;
  } while (cursor);
}

type Receipt = {version:number,reconciled:boolean};

export async function receipts(records:AsyncIterable<EntryRecord>) {
  const reports = new Map<string,Receipt>();
  // Descending replay: the assistant that requested collection precedes its
  // result chronologically and cannot count as the later response.
  let later = false;
  for await (const entry of records) {
    const msg = entry.model?.[0];
    if (msg?.role === "assistant" && msg.stopReason === "stop") later = true;
    if (msg?.role !== "toolResult" || msg.isError || msg.toolName !== "pui_collect") continue;
    const details = msg.details as {id:string,version:number} | undefined;
    if (!details?.version) continue;
    const prior = reports.get(details.id);
    if (!prior || prior.version === details.version)
      reports.set(details.id,{version:details.version,reconciled:later});
  }
  return reports;
}

export function collected(harness:Harness,key:ConversationKey,ctx:Context) {
  return receipts(history(harness,key,ctx));
}

export function projection(status:string,version:number,receipt?:Receipt) {
  const collected = !!version && receipt?.version === version;
  const reconciled = collected && receipt.reconciled;
  const next = status === "working" ? "Wait for the native report"
    : !collected ? "Call pui_collect with this id"
    : status === "question" ? "Send an answer or request clarification from the user"
    : status !== "answered" ? "Retry with new direction, reassign, or report the gap"
    : !reconciled ? "Verify evidence and coverage"
    : "Retain for reference; verify before relying on the result";
  return {version,collected,parent:reconciled ? "reconciled" : "pending",next};
}

export async function outcome(records: AsyncIterable<EntryRecord>, failure?: {reason:string,first?:number,taskId:number}) {
  let version = 0;
  let text = "";
  let final = false;
  let closing = true;
  let structured = false;
  for await (const entry of records) {
    if (failure && (!failure.first || entry.id < failure.first)) break;
    version ||= entry.id;
    const message = entry.model?.[0];
    if (message?.role === "user") break;
    if (message?.role === "toolResult" && message.toolName === "reply" && !message.isError) {
      const details = message.details;
      const payload = details && typeof details === "object" && "reply" in details && (details as {reply:unknown}).reply !== undefined
        ? (details as {reply:unknown}).reply
        : (details ?? message.content);
      text = JSON.stringify(payload);
      structured = true;
      break;
    }
    if (message?.role !== "assistant") continue;
    const words = message.content.flatMap(part => part.type === "text" ? [part.text] : []).join("").trim();
    if (!text && words) text = words;
    if (!failure && closing) {
      final = !!words && message.stopReason === "stop";
      closing = false;
    }
  }
  const status = failure ? (failure.reason === "aborted" ? "stopped" : "failed")
    : structured ? "answered"
    : final && /^QUESTION:/i.test(text) ? "question"
    : final ? "answered" : "incomplete";
  return {version:failure ? -failure.taskId : version, status, text, reason:failure?.reason ?? (status === "incomplete" ? "Missing or unfinished answer" : "")};
}

export async function report(harness: Harness, key:ConversationKey, ctx:Context) {
  const id = conversationId(key);
  const live = await harness.snapshot(LiveDoc,id,ctx);
  if (live?.run || (await harness.snapshot(InboxDoc,id,ctx))?.items.length)
    return {status:"working",version:0,text:"",reason:""};
  return outcome(history(harness,key,ctx),live?.runFailure);
}
