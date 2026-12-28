import assert from "node:assert/strict";
import { resolve } from "node:path";
import test from "node:test";
import { AllPeople, BACKGROUND_CONTEXT as ctx, SIGN_IN_STORAGE } from "@earendil-works/pi-roam/v1";
import { Browser, owner, person, testServer } from "@earendil-works/pi-roam/v1/testing";
import { SignIns } from "@earendil-works/pi-roam/v1/server/sign-in";
import { Recovery } from "../contract.ts";

test("owner-issued links recover the same person only once and respect permission changes", async (t) => {
  const plugins = [resolve(import.meta.dirname, "..")];
  const server = await testServer({ plugins }, ctx);
  t.after(() => server.close(ctx));
  const admin = await owner(server, ctx);
  const user = await person(server, { name: "Guest" }, ctx);
  const deputy = await person(server, { name: "Deputy" }, ctx);
  const origin = "http://127.0.0.1:" + server.port;
  const path = "/_pi-roam/sign-in/pi-roam-user-recovery/";
  const post = (url: string, confirm = true, bearer?: string) => fetch(origin + path, {
    method: "POST", headers: { origin, "Content-Type": "application/json",
      ...(bearer ? { authorization: "Bearer " + bearer } : {}) },
    body: JSON.stringify({ token: new URL(url).hash.slice(1), confirm }),
  });
  const client = await server.client(admin, ctx);
  const guest = await server.client(user, ctx);
  await assert.rejects(guest.root((root) => root.get(Recovery, {}), ctx));
  await client.root(async (root) => {
    const recovery = await root.get(Recovery, {});
    const people = await root.get(AllPeople, {});
    const person = user.person;
    const mint = () => recovery.mint({ person, origin }, root);
    await assert.rejects(recovery.mint({ person: admin.person, origin }, root));
    await assert.rejects(recovery.mint({ person, origin: "https://invalid.example" }, root));
    const first = await mint();
    assert.equal(new URL(first.url).pathname, path);
    assert.ok(Math.abs(first.expiresAt - Date.now() - 600000) < 10000);
    const second = await mint();
    assert.equal((await post(first.url)).status, 403);
    await assert.rejects(recovery.revoke({ person, id: first.id }, root));
    await recovery.revoke({ person, id: second.id }, root);
    assert.equal((await post(second.url)).status, 403);

    const expired = await mint();
    const clock = t.mock.method(Date, "now", () => expired.expiresAt);
    try {
      assert.equal((await post(expired.url)).status, 403);
    } finally {
      clock.mock.restore();
    }
    const link = await mint();
    const html = await (await fetch(origin + path)).text();
    assert.ok(html.includes("Sign in to Pi"));
    assert.equal((await post(link.url, false)).status, 403);
    assert.equal((await post(link.url, true, server.token(admin))).status, 403);
    const responses = await Promise.all([post(link.url), post(link.url)]);
    assert.deepEqual(responses.map((r) => r.status).sort(), [200, 403]);
    const { token } = await responses.find((r) => r.ok)!.json();
    const verify = () => server.host.root(async (context) =>
      (await context.get(SignIns, {})).verify(token, context), ctx);
    assert.equal((await verify())?.person, person);

    const promoted = await mint();
    await people.setOwner({ person, owner: true }, root);
    await assert.rejects(mint());
    await people.setOwner({ person, owner: false }, root);
    assert.equal((await post(promoted.url)).status, 403);
    assert.equal((await verify())?.person, person);
    assert.ok(recovery.overview.value.activity.some((event) => event.action === "redeemed"));
    assert.ok(!JSON.stringify(recovery.overview.value).includes(token));
    await people.setOwner({ person: deputy.person, owner: true }, root);
    const other = await server.client(deputy, ctx);
    const original = await mint();
    await other.root(async (agent) =>
      (await agent.get(Recovery, {})).revoke({ person, id: original.id }, agent), ctx);
    assert.equal((await post(original.url)).status, 403);
    const recent = recovery.overview.value.activity[0];
    assert.equal(recent.action, "revoked");
    assert.equal(recent.issuer, admin.person);
    assert.equal(recent.revoker, deputy.person);
    assert.equal(recent.person, person);
    const issued = await other.root(async (agent) =>
      (await agent.get(Recovery, {})).mint({ person, origin }, agent), ctx);
    await people.setOwner({ person: deputy.person, owner: false }, root);
    await people.setOwner({ person: deputy.person, owner: true }, root);
    assert.equal((await post(issued.url)).status, 403);

    const removed = await mint();
    await people.removePerson({ person }, root);
    assert.equal((await post(removed.url)).status, 403);
    await assert.rejects(mint());
  }, ctx);
  assert.equal(server.errors.length, 0);
});

test("confirmation requires a click, refuses switching accounts and retains audit across restarts", async (t) => {
  let server = await testServer({ plugins: [resolve(import.meta.dirname, "..")] }, ctx);
  t.after(() => server.close(ctx));
  const browser = await Browser.start();
  t.after(() => browser.close());
  const admin = await owner(server, ctx);
  const user = await person(server, { name: "Guest" }, ctx);
  const client = await server.client(admin, ctx);
  const origin = "http://127.0.0.1:" + server.port;
  const mint = () => client.root(async (root) =>
    (await root.get(Recovery, {})).mint({ person: user.person, origin }, root), ctx);
  const link = await mint();
  await browser.open(link.url);
  const storage = JSON.stringify(SIGN_IN_STORAGE);
  assert.ok(await browser.evaluate("location.hash.length === 0"));
  assert.equal(await browser.evaluate("!!localStorage.getItem(" + storage + ")"), false);
  await browser.click("#confirm");
  await browser.wait("!!localStorage.getItem(" + storage + ") && !location.pathname.includes('sign-in')");
  const next = await mint();
  await browser.open(next.url);
  assert.equal(await browser.evaluate("document.querySelector('#confirm').disabled"), true);
  assert.ok((await browser.text("#message")).includes("private window"));

  server = await server.restart(ctx);
  const restarted = await server.client(admin, ctx);
  await restarted.root(async (root) => {
    const { overview } = await root.get(Recovery, {});
    assert.equal(overview.value.pending.length, 0);
    assert.deepEqual(overview.value.activity.map((row) => row.action), ["generated", "redeemed", "generated"]);
  }, ctx);
  assert.equal(server.errors.length, 0);
});
