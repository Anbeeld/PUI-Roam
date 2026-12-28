# Model policy

The worker locates `<managed-root>/config/` relative to the installed plugin, including after desktop restarts. Set `PUI_ROAM_CONFIG_DIR` to override that directory. Both files below are optional. The worker rereads policy on each model request and tool call. Missing policy leaves Roam's permissions unchanged. Malformed policy blocks tool calls. A malformed summary preference leaves provider defaults in place.

Use `model_list` to find the exact provider and model IDs for each account. An optional `query` ranks exact and fuzzy matches. Roam identifies a provider by its instance ID. Replace both placeholders below with values from this instance.

## model-policy.json

```json
{
  "schemaVersion": 1,
  "providers": {
    "PROVIDER_ID": {
      "models": [
        {
          "id": "MODEL_ID",
          "tools": { "deny": ["bash", "write", "edit"] },
          "skills": { "allow": ["review"] }
        }
      ]
    }
  }
}
```

Use either `allow` or `deny` per category. Names are exact Durable tool names, including namespace prefixes for nested tools. An allowlist must include `codemode` as well as any tools to call from scripts. The plugin filters the advertised direct tools and skill catalog, suppresses the inline code-mode inventory under tool restrictions and checks calls independently. Roam's dynamic `api()` discovery can still list denied tools. The tool gate remains active when a script calls them.

The prompt uses the model selected when Roam runs its request hook. If the selection changes while generating, prompt visibility can lag for one request. Tool execution checks both the model recorded on the issuing assistant message and the current selection. Either policy can block a call.

For skill restrictions, use exact skill names from the current catalog, such as `review`, in `allow` or `deny`. A directory skill also covers its references. The plugin discovers additional repository skills in `.claude/skills`, `.github/skills`, `.gemini/skills`, and `.codex/skills` nearest-first up to the repository's `.git` boundary (skipping symlinks, hidden subdirectories, and `node_modules`), merges them into `<available_skills>` without duplicating existing names, strips `<location>` tags from the visible prompt catalog, and routes loading through `load_skill({ name, reference? })`. `load_skill` supports batched `references/*.md` names or relative paths inside the skill folder, rejects path/symlink traversal, enforces a 50 KB / 2,000-line cap per file and combined response, and deduplicates content already present in active context. The plugin filters expanded skill mentions and gates direct skill loads and reads (including extra repo skills). This is a model behavior policy. It cannot sandbox arbitrary shell or filesystem access, erase previously seen data, or prevent alternate paths or other tools from reading a file.

## reasoning-summaries.json

```json
{
  "schemaVersion": 1,
  "modelModes": {
    "MODEL_ID": "auto",
    "PROVIDER_ID/MODEL_ID": "concise"
  }
}
```

Qualified settings take priority. Supported values are `auto`, `concise`, `detailed` and `none`. The last removes the summary request. Applies only to reasoning-enabled OpenAI, Azure OpenAI and Codex Responses requests with an effort set.
