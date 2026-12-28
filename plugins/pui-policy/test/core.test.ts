import test from "node:test";
import assert from "node:assert/strict";
import { filterMessages, guard } from "../worker.ts";
import { parseConfig, policyForModel } from "../policy.ts";
import { createPuiModelResolver } from "../resolver.ts";
import { parseConfig as summaries, resolveMode, transformPayload } from "../reasoning.ts";

test("exact matches, ambiguity and fuzzy ranking", () => {
  const resolver = createPuiModelResolver();
  const a = { id: "luna-2", provider: "a", name: "Luna 2" };
  const models = [a, { ...a, provider: "b" }];
  assert.equal(resolver.resolve("luna-2", models).status, "ambiguous");
  assert.equal(resolver.resolve("a/luna-2", models).status, "resolved");
  assert.equal(resolver.rank("luna 2", [a])[0].model, a);
  assert.equal(resolver.resolve("luna 2", [a]).status, "resolved");
  assert.equal(resolver.rank("a/luna", [a])[0].model, a);
  assert.equal(resolver.resolve("a/luna", [a]).status, "not-found");
});

test("prompt visibility and skill gates follow the selected model without rewriting history", () => {
  const config = parseConfig({ schemaVersion: 1, providers: {
    p: { models: [{ id: "locked", tools: { deny: ["bash", "codemode"] }, skills: { allow: ["public"] } }] }
  } })!;
  const locked = policyForModel(config, { provider: "p", id: "locked" });
  const other = policyForModel(config, { provider: "p", id: "open" });
  const skill = (name: string) => "<skill><name>" + name + "</name><description>x</description><location>/skills/" + name + "/SKILL.md</location></skill>";
  const skills = "<available_skills>" + skill("public") + skill("private") + "</available_skills>";
  const paths = new Map();
  const messages = [
    { role: "system", content: "", timestamp: 1, sections: { skills, codemode: "inventory" },
      toolsAdded: [{ name: "bash", description: "bash", parameters: { type: "object", properties: {} } }] },
    { role: "user", timestamp: 2, content: '<mention><skill name="private" location="/skills/private/SKILL.md">body</skill></mention>' }
  ] as const;
  const filtered = filterMessages(messages, locked, paths);
  assert.doesNotMatch(JSON.stringify(filtered), /private|bash|inventory|body/);
  assert.match(JSON.stringify(filtered), /public/);
  assert.ok(guard(locked, "read", { path: "/skills/private/./SKILL.md" }, paths)?.block);
  assert.ok(guard(locked, "load_skill", { name: "private" }, paths)?.block);
  assert.equal(guard(locked, "read", { path: "/skills/public/SKILL.md" }, paths), undefined);
  assert.equal(guard(locked, "read", { path: "/skills/public/references/example.md" }, paths), undefined);
  assert.ok(guard(locked, "read", { path: "/skills/public/../private/references/example.md" }, paths)?.block);
  assert.ok(guard(locked, "read", { path: "/skills/public-other/references/example.md" }, paths)?.block);
  assert.ok(guard(locked, "read", { path: "/skills/public/other/SKILL.md" }, paths)?.block);
  assert.ok(guard(locked, "read", { path: "private/SKILL.md" }, paths, "/skills")?.block);
  assert.ok(guard(locked, "read", { path: "../private/references/example.md" }, paths, "/skills/public")?.block);
  assert.equal(guard(locked, "read", { path: "references/example.md" }, paths, "/skills/public"), undefined);
  assert.equal(guard(other, "read", { path: "/skills/private/SKILL.md" }, paths), undefined);
  const winPaths = new Map([["c:/skills/private/skill.md", "private"], ["c:/skills/public/skill.md", "public"]]);
  assert.ok(guard(locked, "read", { path: "private\\SKILL.md" }, winPaths, "C:\\skills")?.block);
  assert.equal(guard(locked, "read", { path: "public\\references\\example.md" }, winPaths, "C:\\skills"), undefined);
  assert.deepEqual(filterMessages(messages, other, paths), messages);
});

test("qualified reasoning overrides the model default only on supported requests", () => {
  const config = summaries({ schemaVersion: 1, modelModes: { m: "auto", "p/m": "none" } })!;
  const model = { provider: "p", id: "m", api: "openai-codex-responses" };
  const payload = { reasoning: { effort: "high", summary: "auto" } };
  assert.equal(resolveMode(config, model), "none");
  assert.deepEqual(transformPayload(payload, model, "none"), { reasoning: { effort: "high" } });
  assert.equal(transformPayload(payload, { api: "other" }, "none"), undefined);
});
