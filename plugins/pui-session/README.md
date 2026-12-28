# Session titles and recall

Automatic first-prompt session naming and bounded compaction recall (`pui.session`).

## Automatic titles

Roam names sessions from their first input. Before the main model starts responding to the first substantive user text, this plugin attempts one short generated title while the default name remains in place. This can incur provider charges and delays the first response by the time spent naming (up to 10 seconds per model and 30 seconds overall). If naming fails, the response proceeds with the existing name.

Optional `session-titles.json` in `<managed-root>/config/` accepts `{"schemaVersion":1,"models":["provider/model-id"]}` (or `{"schemaVersion":1,"enabled":false}` to disable automatic title generation while keeping `session_recall`). Up to four resolved models can receive the first prompt before the active model fallback. Roam provider IDs identify accounts. A manual name observed before persistence wins; the rename API has no atomic compare-and-set.

A `provider/model-id` selector must match the full account and model ID, ignoring case. If the pair is unavailable, the plugin skips it. Include the provider even when the model ID itself contains a slash, as in `openrouter/org/model`. Image-only starts recognize the English `Session` and `My first session` placeholders; a manual name identical to a placeholder is indistinguishable.

## Compaction recall

The `session_recall` tool reads earlier messages on the current conversation before its Durable head marker. It shares three attempts and 12,000 bytes across compactions until another human input precedes a new marker. Native Roam Context tools remain separately available under their own permissions and limits. When provider usage and model context size are available, recall checks the latest post-compaction usage against a 16,384-token reserve plus response bytes and 1,024 tokens.

## See also

Blocking questions use the separate [`jalco.ask`](../jalco-ask/README.md) plugin. Use its `questions` tool when work depends on a reply.

## Attribution

Title routines adapt [narumiruna auto-title](https://github.com/narumiruna/pi-roam-plugins/tree/07bbfd52a22ef2c3dea442a07691ff211df384b6/packages/auto-title) under the accompanying [MIT license](LICENSE), with session-title normalization and model-catalog resolution.
