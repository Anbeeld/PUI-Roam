import test from "node:test";
import assert from "node:assert/strict";
import type { Tx, ConversationId } from "@earendil-works/pi-roam/v1/worker";
import { conversationKey } from "@earendil-works/pi-roam/v1/harness";
import { admit, AdmissionDoc, cancelAdmission, finishAdmission, occupancy } from "../admission.ts";
import type { AdmissionState } from "../routing.ts";

function makeTx(options: {
  tasks?: () => { kind: string; status: string; input: { to: number; waits?: unknown } }[];
  live?: (id: number) => boolean;
  inbox?: (id: number) => number;
  statuses?: Record<number, string>;
  docState?: AdmissionState;
}) {
  const docState: AdmissionState = options.docState ?? { waiting: [], reserved: [], cancelled: [] };
  const tx = {
    task: async (id: number) => ({ state: { status: options.statuses?.[id] ?? "sleeping" } }),
    doc: async (token: unknown, id?: number) => {
      if (token === AdmissionDoc) return docState;
      const kind = (token as { definition?: { kind?: string } })?.definition?.kind;
      if (kind?.includes("live")) return { run: options.live?.(id!) ? {} : undefined };
      return { items: new Array(options.inbox?.(id!) ?? 0).fill({}) };
    },
    scanTasks: async ({ kind, status }: { kind: string; status: string }) => ({
      items: (options.tasks?.() ?? []).filter(t => t.kind === kind && t.status === status),
    }),
  } as unknown as Tx;
  return { tx, docState };
}

test("pending carrier holds the sole slot after send returns until settlement", async () => {
  const children = new Map([[conversationKey(1 as ConversationId),"Worker-a"],[conversationKey(2 as ConversationId),"Worker-b"]]);
  let phase = "terminal";
  const { tx, docState } = makeTx({
    tasks: () => [{ kind: "pi.subagents.reporter", status: phase, input: { to: 1 } }],
  });
  const send = (id:number,name:string) => admit(tx,children,id,name,true,1);
  assert.equal(await send(10,"Worker-a"),"admitted");
  phase = "pending";
  await finishAdmission(tx, 10);
  assert.equal(await send(11,"Worker-b"),"waiting");
  assert.equal(await cancelAdmission(tx, "Worker-b"),true);
  assert.equal(await send(11,"Worker-b"),"cancelled");
  assert.deepEqual(docState.cancelled, []);
  phase = "running";
  assert.equal(await send(12,"Worker-b"),"waiting");
  assert.equal(await send(13,"Worker-a"),"admitted");
  phase = "terminal";
  assert.equal(await send(12,"Worker-b"),"waiting");
  await finishAdmission(tx, 13);
  assert.equal(await send(12,"Worker-b"),"admitted");
});

test("durable admission queue FIFO ordering and cancellations survive worker restart", async () => {
  const children = new Map([[conversationKey(1 as ConversationId), "Worker-a"]]);
  let phase = "running";
  const persisted: AdmissionState = { waiting: [], reserved: [], cancelled: [] };

  // Worker 1 fills the slot and queues tasks 20, 21, 22, then cancels Worker-c (21).
  const worker1 = makeTx({
    docState: structuredClone(persisted),
    tasks: () => [{ kind: "pi.subagents.reporter", status: phase, input: { to: 1 } }],
  });
  assert.equal(await admit(worker1.tx, children, 20, "Worker-b", false, 1), "waiting");
  assert.equal(await admit(worker1.tx, children, 21, "Worker-c", false, 1), "waiting");
  assert.equal(await admit(worker1.tx, children, 22, "Worker-d", false, 1), "waiting");
  assert.equal(await cancelAdmission(worker1.tx, "Worker-c"), true);
  // Persist snapshot across restart.
  Object.assign(persisted, structuredClone(worker1.docState));

  // Worker 2 restarts with fresh memory and only the persisted Durable doc.
  phase = "terminal";
  const worker2 = makeTx({
    docState: structuredClone(persisted),
    tasks: () => [],
  });
  assert.equal(await admit(worker2.tx, children, 22, "Worker-d", false, 1), "waiting");
  assert.equal(await admit(worker2.tx, children, 21, "Worker-c", false, 1), "cancelled");
  assert.equal(await admit(worker2.tx, children, 20, "Worker-b", false, 1), "admitted");
  assert.equal(await admit(worker2.tx, children, 22, "Worker-d", false, 1), "waiting");
  await finishAdmission(worker2.tx, 20);
  assert.equal(await admit(worker2.tx, children, 22, "Worker-d", false, 1), "admitted");
});

test("foreground wait/once carriers do not occupy background concurrency slots", async () => {
  const children = [
    conversationKey(1 as ConversationId),
    conversationKey(2 as ConversationId),
    conversationKey(3 as ConversationId),
    conversationKey(4 as ConversationId),
  ];
  const { tx } = makeTx({
    tasks: () => [
      { kind: "pi.subagents.reporter", status: "running", input: { to: 1, waits: { reply: false, archive: false } } },
      { kind: "pi.subagents.reporter", status: "pending", input: { to: 2, waits: { reply: true, archive: true } } },
      { kind: "pi.subagents.reporter", status: "running", input: { to: 3, waits: { reply: false, archive: false } } },
      { kind: "pi.subagents.reporter", status: "pending", input: { to: 3 } },
    ],
    live: id => id === 1 || id === 4,
    inbox: id => (id === 2 ? 1 : 0),
  });
  const busy = await occupancy(tx, children);
  assert.equal(busy.has(1), false);
  assert.equal(busy.has(2), false);
  assert.equal(busy.has(3), true);
  assert.equal(busy.has(4), true);
  assert.equal(busy.size, 2);
});
