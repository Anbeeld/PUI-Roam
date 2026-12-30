# Delegation

Every new child requires a unique name among unarchived subagents, an enabled profile and a task. Reserve `main` for the parent. The parent can use Code Mode to start a child in the background.

```js
await tools.pi__subagents__tools__spawn({
  name: "inv-geo-baseline",
  profile: "explorer",
  task: "Inspect the geographic lookup code and report the baseline behavior."
})
```

Use the name for `send`, `answer`, `update` and `stop`. Use the conversation ID for `pui_collect`. The `list` tool reports the name, profile and conversation ID separately.

- Choose `explorer` for read-only local checks and web research or `worker` for scoped local execution. The parent instructions list enabled profiles. Missing, blank, disabled and unknown keys block the spawn.
- Both roles can receive read, file search, Bash and `load_skill`. Explorer adds web research. Worker adds edit and write. Neither role gets browser tools. Explorer's read-only rule is a prompt instruction. Bash itself can write.
- Built-in roles receive only requested tools available to the parent. The profile key, tools and location are fixed at spawn. Children cannot delegate or reconfigure themselves. They send material updates only to `main` and end a turn with `QUESTION:` at the start of a blocking question.
- Omit `model` to inherit the parent's model and thinking level unless a custom profile or configured mapping applies. Prefix a task with `[model: provider/id]` on its own line to override the model.
- Background subagent spawns and sends are gated by a persisted FIFO admission queue in Durable session state, so queue ordering and `stop` cancellations survive worker restarts. Foreground (`wait`/`once`) calls do not consume background concurrency slots.
- Use `pui_collect({id})` to collect and track retained child reports. A report is marked reconciled only after a later completed parent response.

For overrides and literal mappings, `provider/id` must match the full account and model ID, ignoring case. Include the provider for IDs containing slashes, as in `openrouter/org/model`. An unavailable override blocks the spawn. An unavailable mapping target leaves the child on the parent model.

The parent can switch an existing child's model and thinking together with `pi__subagents__tools__update({name, model})`. Set `model: null` to copy the parent's current model and thinking. A model lock blocks model updates. A thinking lock blocks resets and requires an explicit update to keep the declared level.

## Interrupted waits

For new `spawn` and `send` calls with `wait: true`, and for `spawn` with `once: true`, a server restart can interrupt the waiting tool while the child continues. If the wait fails and the child finishes, Pi delivers the missed report to the parent as a message. This works across repeated restarts, including when the parent is idle. Recovery never repeats the spawn or resends the task.

A successful wait still returns its answer directly. Stopping the child, cancelling the wait or aborting it through an explicit Code Mode timeout does not trigger recovery.

Waits started before the [recovery patch](../../docs/subagent-profiles-patch.md#interrupted-waits) was installed have no automatic catch-up. Ask the parent to list retained children with `pi__subagents__tools__list({archived: true})`, identify the original conversation and collect its report with `pui_collect({id})` before considering a retry. This also finds archived one-shot children.

## Custom agent profiles

Define custom subagent profiles as Markdown files (`<name>.md`) with optional YAML frontmatter in:

1. Global Pi profiles: `$PI_CODING_AGENT_DIR/agents/*.md` (default `~/.pi/agent/agents/*.md`)
2. Instance profiles: `<managed-root>/config/agents/*.md`
3. Project profiles: `<cwd>/.pi/agents/*.md` on the parent's execution machine (highest priority). If the environment is unavailable, only global and instance profiles are loaded.

Use the exact filename stem as the `profile` key, ignoring case. For example, select `profile: "reviewer"` for `Reviewer.md`. Higher-priority profiles override lower-priority profiles and built-in roles of the same key. Supported frontmatter fields include the following.

- `description`: summary shown in the parent delegation prompt
- `tools`: comma-separated list or YAML array of allowed tools/namespaces (omitted defaults to `read, pui_files, load_skill, bash, edit, write`; `none` or `[]` grants no tools)
- `model` / `thinking`: optional defaults. An explicit model object overrides the task prefix, which overrides the profile model. Profile defaults take precedence over configured mappings and parent settings. Locked values win over caller options. Spawn uses the closest supported thinking level at or below the requested level when available.
- `locked`: `true` or a list from `model`, `thinking`, `tools` (locked tools use the profile list even if the caller requests fewer tools)
- `prompt_mode`: `append` (default, appends child channel instructions) or `replace` (uses Markdown body verbatim)
- `enabled`: set `false` to disable a profile (or built-in role of the same name)

## Existing children

PUI reloads the effective definition for the stored key. Changes to instructions and model locks apply to existing children. Spawn defaults and tool grants are not reapplied. Removing an override can reveal a lower-priority definition or built-in with the same key. To block the key, keep the highest-priority definition in place with `enabled: false`.

If the key is unavailable or disabled, the child cannot continue and the parent cannot send it work or update its model. Restore or enable the profile before sending more work, or spawn a new child. The parent can still stop the child and collect retained reports.

When upgrading to v1.0.2, add `profile` to every spawn in your scripts. Only children without a stored key use the [legacy name rules](../../docs/subagent-profiles-patch.md#existing-conversations) to recover one.

## subagents.json

The worker finds optional `<managed-root>/config/subagents.json` relative to the installed plugin, including after desktop restarts. Set `PUI_ROAM_CONFIG_DIR` to override the config directory. Example settings follow.

```json
{
  "schemaVersion": 1,
  "modelMappings": {},
  "_pui": {
    "defaultMappings": {}
  },
  "maxConcurrent": 128,
  "maxQueued": 512
}
```

PUI Roam ships no default model mappings (`modelMappings: {}`), so subagents inherit the parent model by default. You can add exact, fuzzy, or numeric-version patterns (for example `"gpt-*-astra": "gpt-*-luna"`). Untouched retired defaults listed in `_pui.defaultMappings` (such as earlier `gpt-*-astra`, `gpt-*-sol`, and `gpt-*-terra` → `gpt-*-luna` entries) are automatically dropped while user edits, custom mappings, and configs without `_pui` are preserved. Set a mapping to `null` to disable it. Keys are matched case-insensitively with case-duplicate keys rejected.
