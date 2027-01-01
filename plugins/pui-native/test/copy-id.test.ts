import assert from "node:assert/strict";
import test from "node:test";
import { BACKGROUND_CONTEXT, createLanguage, hostLanguage, uuidv7 } from "@earendil-works/pi-roam/v1";
import { SessionWorkspace } from "@earendil-works/pi-roam/v1/sessions";
import { CodingRailActions, type RailAction, type RailRow } from "@earendil-works/pi-roam/v1/web/coding";
import web from "../web.ts";

test("Copy ID uses the selected session row and reports clipboard failures", async t => {
  const actions: RailAction[] = [];
  const host = {} as never;
  web.setup(host, {
    contribute(key: unknown, entries: RailAction[]) {
      if (key === CodingRailActions) actions.push(...entries);
    },
  } as never);
  assert.equal(actions.length, 1);
  const [copy] = actions;
  assert.ok(copy.order > 60 && copy.order < 90);
  const session = {
    kind: "workspace", workspaceKind: SessionWorkspace.name, workspace: uuidv7(), name: "Test",
  } as RailRow;
  assert.equal(copy.appliesTo?.(session), true);
  assert.equal(copy.appliesTo?.({ kind: "workspace", workspaceKind: "project" } as RailRow), false);
  assert.equal(copy.appliesTo?.({ kind: "thing" } as RailRow), false);

  const writes: string[] = [];
  const region = { textContent: "" };
  const body = { closest: () => null, querySelector: () => region };
  Object.assign(globalThis, { document: { body: { ...body, ownerDocument: { body } } } });
  t.after(() => Reflect.deleteProperty(globalThis, "document"));
  const clipboard = { writeText: async (value: string) => { writes.push(value); } };
  Object.defineProperty(navigator, "clipboard", { configurable: true, value: clipboard });
  t.after(() => Reflect.deleteProperty(navigator, "clipboard"));
  t.mock.timers.enable({ apis: ["setTimeout"] });
  await copy.run(session, BACKGROUND_CONTEXT, {} as never);
  assert.deepEqual(writes, [session.workspace]);
  t.mock.timers.tick(250);
  assert.match(region.textContent, /session ID copied/i);

  hostLanguage(host).set(createLanguage("ru", { own: new Map(), catalogs: new Map(), locales: ["ru"] }, assert.fail));
  await copy.run(session, BACKGROUND_CONTEXT, {} as never);
  t.mock.timers.tick(250);
  assert.match(region.textContent, /Идентификатор сессии скопирован/);
  clipboard.writeText = async () => { throw new Error("Denied"); };
  await assert.rejects(copy.run(session, BACKGROUND_CONTEXT, {} as never), /Не удалось скопировать/);
  hostLanguage(host).set(createLanguage("en", { own: new Map(), catalogs: new Map(), locales: ["en"] }, assert.fail));
  await assert.rejects(copy.run(session, BACKGROUND_CONTEXT, {} as never), /could not copy/i);
});
