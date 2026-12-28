# Delegation

Role-scoped Pi Roam subagents, model routing, and durable background admission.

- Use `Explorer-` for read-only local checks and web research, or `Worker-` for scoped local execution. The retired `Explore-` and `Research-` names have no built-in roles.
- Both roles can receive read, file search, Bash and `load_skill`. Explorer adds web research. Worker adds edit and write. Neither role gets browser tools. Explorer's read-only rule is a prompt instruction. Bash itself can write.
- Built-in roles receive only requested tools available to the parent. Tools and location are fixed at spawn. Children cannot delegate or reconfigure themselves.
- Omit `model` to inherit the parent's model and thinking level unless a custom profile or configured mapping applies. Prefix a task with `[model: provider/id]` on its own line to override the model.
- Background subagent spawns and sends are gated by a persisted FIFO admission queue in Durable session state, so queue ordering and `stop` cancellations survive worker restarts. Foreground (`wait`/`once`) calls do not consume background concurrency slots.
- Use `pui_collect({id})` to collect and track retained child reports. A report is marked reconciled only after a later completed parent response.

For overrides and literal mappings, `provider/id` must match the full account and model ID, ignoring case. Include the provider for IDs containing slashes, as in `openrouter/org/model`. An unavailable override blocks the spawn. An unavailable mapping target leaves the child on the parent model.

The parent can switch an existing child's model and thinking together with `pi__subagents__tools__update({name, model})`. Set `model: null` to copy the parent's current model and thinking. A model lock blocks model updates. A thinking lock blocks resets and requires an explicit update to keep the declared level.

## Custom agent profiles

Define custom subagent profiles as Markdown files (`<name>.md`) with optional YAML frontmatter in:

1. Global Pi profiles: `$PI_CODING_AGENT_DIR/agents/*.md` (default `~/.pi/agent/agents/*.md`)
2. Instance profiles: `<managed-root>/config/agents/*.md`
3. Project profiles: `<cwd>/.pi/agents/*.md` on the parent's execution machine (highest priority). If the environment is unavailable, only global and instance profiles are loaded.

Spawn with the profile name or `<Profile>-<suffix>`. Higher-priority profiles override lower-priority profiles and built-in roles case-insensitively. Supported frontmatter fields:

- `description`: summary shown in the parent delegation prompt
- `tools`: comma-separated list or YAML array of allowed tools/namespaces (omitted defaults to `read, pui_files, load_skill, bash, edit, write`; `none` or `[]` grants no tools)
- `model` / `thinking`: optional defaults. An explicit model object overrides the task prefix, which overrides the profile model. Profile defaults take precedence over configured mappings and parent settings. Locked values win over caller options. Spawn uses the closest supported thinking level at or below the requested level when available.
- `locked`: `true` or a list from `model`, `thinking`, `tools` (locked tools use the profile list even if the caller requests fewer tools)
- `prompt_mode`: `append` (default, appends child channel instructions) or `replace` (uses Markdown body verbatim)
- `enabled`: set `false` to disable a profile (or built-in role of the same name)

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
