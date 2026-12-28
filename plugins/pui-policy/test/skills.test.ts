import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs/promises";
import { mkdirSync, mkdtempSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { syncBuiltinESMExports } from "node:module";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { BACKGROUND_CONTEXT as ctx } from "@earendil-works/pi-roam/v1";
import { testHarness, testServer, TEST_MODEL_PROVIDER } from "@earendil-works/pi-roam/v1/testing";
import { fauxAssistantMessage, fauxToolCall } from "@earendil-works/pi-roam/v1/worker";
import {
  collectLoadedContent,
  discoverRepoSkills,
  executeLoadSkill,
  LOAD_SKILL_HINT,
  MAX_OUTPUT_BYTES,
  transformSkillSectionText,
  type DiscoveredSkill,
} from "../skills.ts";
import { filterMessages, guard } from "../worker.ts";
import { parseConfig, policyForModel } from "../policy.ts";

async function fixture(plugins: string[]) {
  if (process.platform !== "win32") return testServer({ plugins }, ctx);
  const link = fs.symlink;
  try {
    fs.symlink = (target, path, type) => link(target, path, type === "dir" ? "junction" : type);
    syncBuiltinESMExports();
    return await testServer({ plugins }, ctx);
  } finally {
    fs.symlink = link;
    syncBuiltinESMExports();
  }
}

function writeSkill(dir: string, name: string, description: string, body = "Follow steps.", extra?: string) {
  mkdirSync(dir, { recursive: true });
  writeFileSync(
    join(dir, "SKILL.md"),
    `---\nname: ${name}\ndescription: ${description}\n${extra ?? ""}---\n\n${body}\n`,
  );
}

test("discoverRepoSkills finds .claude/.github/.gemini/.codex nearest-first up to .git and skips invalid entries", () => {
  const root = mkdtempSync(join(tmpdir(), "pui-repo-skills-"));
  const prevHome = process.env.HOME;
  const prevProfile = process.env.USERPROFILE;
  const fakeHome = join(root, "fake-home");
  mkdirSync(fakeHome, { recursive: true });
  process.env.HOME = fakeHome;
  process.env.USERPROFILE = fakeHome;
  try {
    const repo = join(root, "repo");
    const sub = join(repo, "packages", "app");
    mkdirSync(join(repo, ".git"), { recursive: true });
    mkdirSync(sub, { recursive: true });

    // Outside repo above .git — must NOT be discovered.
    writeSkill(join(root, ".claude", "skills", "outside"), "outside", "Should be ignored");

    // Parent repo level skills.
    writeSkill(join(repo, ".claude", "skills", "shared"), "shared", "From repo .claude");
    writeSkill(join(repo, ".github", "skills", "gh-skill"), "gh-skill", "From .github");
    writeSkill(join(repo, ".gemini", "skills", "gem-skill"), "gem-skill", "From .gemini");
    writeSkill(join(repo, ".codex", "skills", "cx-skill"), "cx-skill", "From .codex");
    // Hidden dir and node_modules must be skipped.
    writeSkill(join(repo, ".claude", "skills", ".hidden", "secret"), "hidden-skill", "Skip hidden");
    writeSkill(join(repo, ".claude", "skills", "node_modules", "pkg"), "nm-skill", "Skip node_modules");
    // Disabled model invocation must be skipped.
    writeSkill(join(repo, ".codex", "skills", "manual"), "manual-only", "Skip manual", "body", "disable-model-invocation: true\n");
    // Missing description must be skipped.
    mkdirSync(join(repo, ".claude", "skills", "no-desc"), { recursive: true });
    writeFileSync(join(repo, ".claude", "skills", "no-desc", "SKILL.md"), "---\nname: no-desc\n---\nbody\n");
    // Nested skill stops descent: child SKILL.md inside a skill folder must NOT be discovered separately.
    writeSkill(join(repo, ".claude", "skills", "parent-skill"), "parent-skill", "Parent");
    writeSkill(join(repo, ".claude", "skills", "parent-skill", "child-skill"), "child-skill", "Should not descend");

    // Nearest directory overrides repo-level same name.
    writeSkill(join(sub, ".codex", "skills", "shared"), "shared", "From sub .codex");

    const found = discoverRepoSkills(sub);
    const byName = new Map(found.map((s) => [s.name, s]));
    assert.deepEqual(
      [...byName.keys()].sort(),
      ["cx-skill", "gem-skill", "gh-skill", "parent-skill", "shared"],
    );
    assert.equal(byName.get("shared")?.description, "From sub .codex");
    assert.equal(byName.has("outside"), false);
    assert.equal(byName.has("hidden-skill"), false);
    assert.equal(byName.has("nm-skill"), false);
    assert.equal(byName.has("manual-only"), false);
    assert.equal(byName.has("no-desc"), false);
    assert.equal(byName.has("child-skill"), false);

    // Worktree .git file stops walk too.
    const wt = join(root, "worktree");
    mkdirSync(wt, { recursive: true });
    writeFileSync(join(wt, ".git"), "gitdir: ../repo/.git/worktrees/wt\n");
    writeSkill(join(wt, ".claude", "skills", "wt-skill"), "wt-skill", "Worktree skill");
    assert.deepEqual(discoverRepoSkills(wt).map((s) => s.name), ["wt-skill"]);

    // Home directory stops walk without finding .git.
    const homeSub = join(fakeHome, "proj");
    mkdirSync(homeSub, { recursive: true });
    writeSkill(join(homeSub, ".claude", "skills", "home-proj"), "home-proj", "No git");
    assert.deepEqual(discoverRepoSkills(homeSub), []);
  } finally {
    if (prevHome === undefined) delete process.env.HOME;
    else process.env.HOME = prevHome;
    if (prevProfile === undefined) delete process.env.USERPROFILE;
    else process.env.USERPROFILE = prevProfile;
    rmSync(root, { recursive: true, force: true });
  }
});

test("transformSkillSectionText merges without duplicates, strips locations, replaces hint, and runs before policy redaction", () => {
  const promptText = [
    "The following skills provide specialized instructions for specific tasks.",
    "Use the read tool to load a skill's file when the task matches its description.",
    "Resolve relative paths against the skill's directory (parent of SKILL.md). Use absolute paths in tool calls.",
    "",
    "<available_skills>",
    "  <skill>",
    "    <name>existing</name>",
    "    <description>From prompt</description>",
    "    <location>/prompt/existing/SKILL.md</location>",
    "  </skill>",
    "</available_skills>",
  ].join("\n");

  const extras: DiscoveredSkill[] = [
    {
      name: "existing",
      description: "Duplicate from repo",
      filePath: "/repo/.claude/skills/existing/SKILL.md",
      baseDir: "/repo/.claude/skills/existing",
      disableModelInvocation: false,
      source: "repo",
    },
    {
      name: "allowed-extra",
      description: "Repo extra allowed",
      filePath: "/repo/.codex/skills/allowed-extra/SKILL.md",
      baseDir: "/repo/.codex/skills/allowed-extra",
      disableModelInvocation: false,
      source: "repo",
    },
    {
      name: "denied-extra",
      description: "Repo extra denied",
      filePath: "/repo/.claude/skills/denied-extra/SKILL.md",
      baseDir: "/repo/.claude/skills/denied-extra",
      disableModelInvocation: false,
      source: "repo",
    },
  ];

  const transformed = transformSkillSectionText(promptText, extras);
  assert.equal(transformed.changed, true);
  assert.match(transformed.text, new RegExp(LOAD_SKILL_HINT.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")));
  assert.doesNotMatch(transformed.text, /<location>/);
  assert.doesNotMatch(transformed.text, /Use the read tool to load a skill's file/);
  assert.doesNotMatch(transformed.text, /Duplicate from repo/);
  assert.match(transformed.text, /From prompt/);
  assert.match(transformed.text, /allowed-extra/);
  assert.match(transformed.text, /denied-extra/);

  const policyConfig = parseConfig({
    schemaVersion: 1,
    providers: { p: { models: [{ id: "m", skills: { deny: ["denied-extra"] } }] } },
  })!;
  const policy = policyForModel(policyConfig, { provider: "p", id: "m" });
  const paths = new Map<string, string>();
  const skillMap = new Map<string, DiscoveredSkill>();
  const messages = [{ role: "system" as const, content: "", timestamp: 1, sections: { skills: promptText } }];
  const [filtered] = filterMessages(messages, policy, paths, { extraSkills: extras, skillMap, stripLocations: true });
  const out = (filtered as { sections: { skills: string } }).sections.skills;
  assert.doesNotMatch(out, /denied-extra/);
  assert.doesNotMatch(out, /<location>/);
  assert.match(out, /allowed-extra/);
  assert.match(out, /existing/);
  assert.ok(skillMap.has("allowed-extra"));
  assert.ok(skillMap.has("existing"));
  assert.ok(guard(policy, "load_skill", { name: "denied-extra" }, paths)?.block);
  assert.ok(guard(policy, "read", { path: "/repo/.claude/skills/denied-extra/SKILL.md" }, paths)?.block);
});

test("executeLoadSkill handles loading, batched refs, relative paths, dedup, traversal, 50KB cap, and policy denial", () => {
  const root = mkdtempSync(join(tmpdir(), "pui-load-skill-"));
  try {
    const skillDir = join(root, "alpha");
    const refsDir = join(skillDir, "references");
    const docsDir = join(skillDir, "docs");
    mkdirSync(refsDir, { recursive: true });
    mkdirSync(docsDir, { recursive: true });
    writeFileSync(join(skillDir, "SKILL.md"), "---\nname: alpha\ndescription: Alpha skill\n---\n\nAlpha body.\n");
    writeFileSync(join(refsDir, "a.md"), "Ref A content");
    writeFileSync(join(refsDir, "b.md"), "Ref B content");
    writeFileSync(join(docsDir, "guide.md"), "Nested guide content");
    writeFileSync(join(refsDir, "huge.md"), "x".repeat(MAX_OUTPUT_BYTES + 10));
    writeFileSync(join(refsDir, "long.md"), Array.from({ length: 2005 }, (_, i) => `line ${i}`).join("\n"));

    const outsideFile = join(root, "outside.md");
    writeFileSync(outsideFile, "SECRET");
    let createdSymlink = false;
    try {
      symlinkSync(outsideFile, join(refsDir, "link.md"));
      createdSymlink = true;
    } catch {
      // Symlinks may require Developer Mode on Windows.
    }

    const skills = new Map<string, DiscoveredSkill>([
      ["alpha", {
        name: "alpha",
        description: "Alpha skill",
        filePath: join(skillDir, "SKILL.md"),
        baseDir: skillDir,
        disableModelInvocation: false,
        source: "repo",
      }],
      ["blocked", {
        name: "blocked",
        description: "Blocked skill",
        filePath: join(root, "blocked", "SKILL.md"),
        baseDir: join(root, "blocked"),
        disableModelInvocation: false,
        source: "repo",
      }],
    ]);

    const loaded = new Set<string>();

    // First name-only load returns SKILL.md and reference list.
    const first = executeLoadSkill({ name: "alpha" }, skills, loaded, (name) => name === "blocked");
    assert.equal(first.details.containsContent, true);
    assert.match(first.output[0]!.text, /Alpha body\./);
    assert.match(first.output[0]!.text, /Available references: a\.md, b\.md/);

    // Repeat name-only load returns compact already-loaded notice.
    const repeat = executeLoadSkill({ name: "alpha" }, skills, loaded);
    assert.equal(repeat.details.containsContent, false);
    assert.equal(repeat.output[0]!.text, 'Skill "alpha" is already loaded.');

    // Batched reference load (with optional .md omitted) + dedup.
    const batch = executeLoadSkill({ name: "alpha", reference: ["a", "b.md"] }, skills, loaded);
    assert.equal(batch.details.containsContent, true);
    assert.equal(batch.details.includesSkill, false);
    const batchText = batch.output.map((p) => p.text).join("\n");
    assert.match(batchText, /Ref A content/);
    assert.match(batchText, /Ref B content/);

    const batchRepeat = executeLoadSkill({ name: "alpha", reference: ["a.md", "b"] }, skills, loaded);
    assert.equal(batchRepeat.details.containsContent, false);
    assert.match(batchRepeat.output[0]!.text, /already loaded/);

    // Relative path inside skill folder.
    const rel = executeLoadSkill({ name: "alpha", reference: "docs/guide.md" }, skills, loaded);
    assert.equal(rel.details.containsContent, true);
    assert.match(rel.output[0]!.text, /Nested guide content/);

    // Context-derived deduplication rebuilds loaded set from toolResult messages.
    const rebuilt = collectLoadedContent([
      { role: "toolResult", toolName: "load_skill", toolCallId: "1", isError: false, timestamp: 1, content: [], details: first.details },
      { role: "toolResult", toolName: "load_skill", toolCallId: "2", isError: false, timestamp: 2, content: [], details: batch.details },
    ]);
    assert.equal(rebuilt.has("skill:alpha"), true);
    assert.equal(rebuilt.has("reference:alpha/a.md"), true);
    assert.equal(rebuilt.has("reference:alpha/b.md"), true);

    // Traversal & absolute paths rejected.
    for (const bad of ["../outside.md", "references/../../outside.md", "/etc/passwd", "C:\\Windows\\win.ini", ""]) {
      assert.throws(() => executeLoadSkill({ name: "alpha", reference: bad }, skills, loaded));
    }
    if (createdSymlink) {
      assert.throws(() => executeLoadSkill({ name: "alpha", reference: "link.md" }, skills, loaded), /symlink/i);
    }

    // 50 KB & 2,000-line caps rejected with no partial content.
    assert.throws(() => executeLoadSkill({ name: "alpha", reference: "huge.md" }, skills, loaded), /51200 bytes/);
    assert.throws(() => executeLoadSkill({ name: "alpha", reference: "long.md" }, skills, loaded), /2000 lines/);
    assert.equal(loaded.has("reference:alpha/huge.md"), false);
    assert.equal(loaded.has("reference:alpha/long.md"), false);

    // Prohibited skill denied and hidden from available list.
    assert.throws(
      () => executeLoadSkill({ name: "blocked" }, skills, loaded, (name) => name === "blocked"),
      (err: Error) => /unavailable/.test(err.message) && !/Available skills:.*blocked/.test(err.message),
    );
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

test("Roam harness discovers extra repo skills, strips locations, runs load_skill, and enforces model-policy.json", async (t) => {
  const policyPlugin = resolve(import.meta.dirname, "..");
  const prevConfig = process.env.PUI_ROAM_CONFIG_DIR;
  const prevHome = process.env.HOME;
  const prevProfile = process.env.USERPROFILE;
  const configDir = await fs.mkdtemp(join(tmpdir(), "pui-policy-skill-cfg-"));
  const fakeHome = await fs.mkdtemp(join(tmpdir(), "pui-policy-skill-home-"));
  process.env.PUI_ROAM_CONFIG_DIR = configDir;
  process.env.HOME = fakeHome;
  process.env.USERPROFILE = fakeHome;
  t.after(async () => {
    if (prevConfig === undefined) delete process.env.PUI_ROAM_CONFIG_DIR;
    else process.env.PUI_ROAM_CONFIG_DIR = prevConfig;
    if (prevHome === undefined) delete process.env.HOME;
    else process.env.HOME = prevHome;
    if (prevProfile === undefined) delete process.env.USERPROFILE;
    else process.env.USERPROFILE = prevProfile;
    await fs.rm(configDir, { recursive: true, force: true });
    await fs.rm(fakeHome, { recursive: true, force: true });
  });

  const server = await fixture([policyPlugin, TEST_MODEL_PROVIDER]);
  try {
    const h = await testHarness(server, { plugins: [policyPlugin], settings: "agent thing" }, ctx);
    try {
      const root = await (await h.harness(ctx)).durable.root(ctx);
      const location = (await (await h.harness(ctx)).location(root.key, ctx))?.folder!;
      assert.ok(location, "expected session folder");
      mkdirSync(join(location, ".git"), { recursive: true });
      writeSkill(join(location, ".claude", "skills", "repo-pub"), "repo-pub", "Public repo skill", "Repo public instructions.");
      mkdirSync(join(location, ".claude", "skills", "repo-pub", "references"), { recursive: true });
      writeFileSync(join(location, ".claude", "skills", "repo-pub", "references", "one.md"), "Reference one");
      writeFileSync(join(location, ".claude", "skills", "repo-pub", "references", "two.md"), "Reference two");
      writeSkill(join(location, ".codex", "skills", "repo-priv"), "repo-priv", "Private repo skill", "Secret instructions.");

      const model = (await root.agent(ctx)).model!;
      await fs.writeFile(
        join(configDir, "model-policy.json"),
        JSON.stringify({
          schemaVersion: 1,
          providers: { [model.provider]: { models: [{ id: model.modelId, skills: { deny: ["repo-priv"] } }] } },
        }),
      );

      let seenSystem = "";
      h.respond([
        ({ messages }) => {
          seenSystem = JSON.stringify(messages.filter((m) => m.role === "system"));
          return fauxAssistantMessage(fauxToolCall("load_skill", { name: "repo-pub", reference: ["one", "two.md"] }), { stopReason: "toolUse" });
        },
        fauxAssistantMessage(fauxToolCall("load_skill", { name: "repo-pub" }), { stopReason: "toolUse" }),
        fauxAssistantMessage(fauxToolCall("load_skill", { name: "repo-priv" }), { stopReason: "toolUse" }),
        fauxAssistantMessage("done"),
      ]);
      await h.ask("use skills", ctx);

      // Extra repo skill merged, <location> stripped, hint updated, denied extra skill filtered out.
      assert.match(seenSystem, /repo-pub/);
      assert.doesNotMatch(seenSystem, /repo-priv/);
      assert.doesNotMatch(seenSystem, /<location>/);
      assert.match(seenSystem, /Use the load_skill tool/);

      const texts = h.results().map((r) => r.text);
      assert.match(texts[0]!, /Repo public instructions\./);
      assert.match(texts[0]!, /Reference one/);
      assert.match(texts[0]!, /Reference two/);
      assert.equal(texts[1], 'Skill "repo-pub" is already loaded.');
      assert.match(texts[2]!, /Model policy prohibits this skill/);
    } finally {
      await h.close(ctx);
    }
  } finally {
    await server.close(ctx);
  }
});
