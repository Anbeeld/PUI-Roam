import assert from "node:assert/strict";
import { resolve } from "node:path";
import { test } from "node:test";
import { setTimeout as delay } from "node:timers/promises";
import { BACKGROUND_CONTEXT as ctx } from "@earendil-works/pi-roam/v1";
import { DESKTOP, openPage, owner, person, thingsStore } from "@earendil-works/pi-roam/v1/testing";

const plugins = [resolve(import.meta.dirname, "..")];

test("owners can distinguish people, manage one-time links and review their activity", { timeout: 90_000 }, async (t) => {
  const page = await openPage({ plugins, as: owner, viewport: DESKTOP }, ctx);
  t.after(() => page.close(ctx));
  const { browser, server } = page;
  const { pi } = await thingsStore(server.host, ctx);
  const first = await person(server, { name: "Alex", in: [pi] }, ctx);
  await person(server, { name: "Alex", in: [pi] }, ctx);
  await page.open(`/w/${pi}/settings`);
  // The settings list can change height as other plugins load. Activate this row by its DOM identity.
  await browser.wait("document.querySelector('[data-recovery-open]')");
  await browser.evaluate("document.querySelector('[data-recovery-open]').click()");
  await browser.wait("document.querySelectorAll('[data-recovery-person]').length === 2");
  await browser.type('input[aria-label="Search by name or person ID"]', first.person);
  await browser.wait("document.querySelectorAll('[data-recovery-person]').length === 1");
  const row = `[data-recovery-person="${first.person}"]`;
  assert.match(await browser.text(row), /0 active sign-ins/);
  await browser.evaluate(`document.querySelector('${row}').click()`);
  await browser.wait("document.querySelector('[data-recovery-mint]')");
  await browser.evaluate("document.querySelector('[data-recovery-mint]').click()");

  // Keep sign-in values in the browser. Never attach a DOM snapshot or screenshot of a link to failed assertions.
  async function expectState(check: string) {
    for (let i = 0; i < 200; i++) {
      if (await browser.evaluate<boolean>(check)) return;
      await delay(50);
    }
    assert.fail("Recovery state did not update");
  }
  const url = "document.querySelector('[data-recovery-url]')";
  const activity = "document.querySelector('[data-recovery-activity]')?.textContent";
  await expectState(`${url}?.readOnly && ${url}.value.startsWith(location.origin + '/_pi-roam/sign-in/') && ${activity}.includes('generated') && !document.querySelector('[data-recovery-mint]').disabled`);
  await browser.evaluate("document.querySelector('[data-recovery-mint]').click()");
  await expectState(`${activity}.includes('replaced') && ${url} && !document.querySelector('[data-recovery-revoke]')?.disabled`);
  await browser.evaluate("document.querySelector('[data-recovery-revoke]').click()");
  await expectState(`${activity}.includes('revoked') && ${activity}.includes('Revoked by') && !${url} && !document.querySelector('[data-recovery-revoke]')`);
  assert.equal(browser.errors.length, 0);
  assert.equal(server.errors.length, 0);
});
