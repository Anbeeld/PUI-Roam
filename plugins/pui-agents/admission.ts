import { conversationId, type ConversationKey } from "@earendil-works/pi-roam/v1/harness";
import { defineDoc, InboxDoc, LiveDoc, type Tx, type Cursor, type TaskId } from "@earendil-works/pi-roam/v1/worker";
import { Admission, type AdmissionState } from "./routing.ts";

export const AdmissionDoc = defineDoc<AdmissionState>({
  kind: "pui.agents.admission",
  version: 1,
  scope: "session",
  initial: () => ({ waiting: [], reserved: [], cancelled: [] }),
  checkpointWhen: () => true,
});

export type AdmitResult = "admitted" | "waiting" | "cancelled" | "full";

async function loadGate(tx: Tx) {
  const doc = await tx.doc(AdmissionDoc);
  const gate = new Admission();
  const state: AdmissionState = {
    waiting: Array.isArray(doc.waiting) ? doc.waiting.map(entry => ({ id: entry.id, name: entry.name })) : [],
    reserved: Array.isArray(doc.reserved) ? [...doc.reserved] : [],
    cancelled: Array.isArray(doc.cancelled) ? [...doc.cancelled] : [],
  };
  gate.load(state);
  return { doc, gate, before: JSON.stringify(state) };
}

function flushGate(doc: AdmissionState, gate: Admission, before: string) {
  const after = gate.snapshot();
  if (JSON.stringify(after) === before) return;
  doc.waiting = after.waiting;
  doc.reserved = after.reserved;
  doc.cancelled = after.cancelled;
}

// A carrier exists from startCarrier's commit until settlement, including the
// interval before target.admit. Read it and the conversation in one transaction.
export async function occupancy(tx: Tx, children: Iterable<ConversationKey>) {
  const busy = new Set<number>();
  const foreground = new Set<number>();
  for (const status of ["pending","running","waiting","sleeping","completing"] as const) {
    let cursor: Cursor | undefined;
    do {
      const page = await tx.scanTasks({kind:"pi.subagents.reporter",status},128,cursor);
      for (const task of page.items) {
        const input = task.input as {to:number, waits?:unknown};
        if (!Number.isSafeInteger(input.to)) throw Error("Invalid Roam subagent carrier");
        if (input.waits !== undefined) {
          foreground.add(input.to);
          continue;
        }
        busy.add(input.to);
      }
      cursor = page.next;
    } while (cursor);
  }
  for (const key of children) {
    const id = conversationId(key);
    if (busy.has(id) || foreground.has(id)) continue;
    if ((await tx.doc(LiveDoc,id)).run || (await tx.doc(InboxDoc,id)).items.length) busy.add(id);
  }
  return busy;
}

export async function admit(tx:Tx, children:Map<ConversationKey,string>,
                            task:number, name:string, resume:boolean, limit:number, queued=512): Promise<AdmitResult> {
  const { doc, gate, before } = await loadGate(tx);
  // An aborted tool can end without running afterTool or waking from sleep.
  for (const id of [...gate.waiting.keys(), ...gate.reserved, ...gate.cancelled]) {
    const record = await tx.task(id as TaskId);
    if (record?.state.status === "terminal") gate.finish(id);
  }
  const busy = await occupancy(tx,children.keys());
  if (resume && !gate.cancelled.has(task)) {
    for (const [key,target] of children) {
      if (target === name && busy.has(conversationId(key))) {
        gate.waiting.delete(task);
        // Keep a reservation until this new carrier exists even if the last
        // message settles between the capacity check and startCarrier.
        gate.reserved.add(task);
        flushGate(doc, gate, before);
        return "admitted";
      }
    }
  }
  let result: AdmitResult;
  try {
    result = gate.enter(task,name,busy.size,limit,queued) ? "admitted" : "waiting";
  } catch (error) {
    const message = error instanceof Error ? error.message : "";
    if (message.includes("Cancelled")) result = "cancelled";
    else if (message.includes("queue full")) result = "full";
    else throw error;
  }
  flushGate(doc, gate, before);
  return result;
}

export async function cancelAdmission(tx: Tx, name: string): Promise<boolean> {
  const { doc, gate, before } = await loadGate(tx);
  const stopped = gate.cancel(name);
  flushGate(doc, gate, before);
  return stopped;
}

export async function finishAdmission(tx: Tx, id: number): Promise<void> {
  const { doc, gate, before } = await loadGate(tx);
  gate.finish(id);
  flushGate(doc, gate, before);
}
