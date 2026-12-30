# Subagent profiles

PUI Roam v1.0.2 patches Pi Roam 1.12.0 so a child can have a descriptive name independent of its execution profile. See the [delegation guide](../plugins/pui-agents/README.md) for a spawn example, configuration and recovery steps.

## Spawn and permissions

The [native overlay](../scripts/subagent-profiles.js) requires `name`, `profile` and `task`. Pi checks name uniqueness among unarchived children and reserves `main`. The [PUI worker](../plugins/pui-agents/worker.ts) resolves the exact case-insensitive profile key before admission. It applies tool restrictions, model routing and thinking locks. For example, a child named `Worker-audit` with `profile: "explorer"` receives the Explorer policy.

In `plugins/subagents/tool.ts`, Pi creates or forks the conversation and writes the lowercase key before scheduling its first task in the same Durable transaction. This also covers `wait`, `once` and structured replies. The conversation document `pui.agents.profile` (version 1) stores only the key. Its history keeps the latest value and a fork starts unbound. Keep this definition in sync with [profile-state.ts](../plugins/pui-agents/profile-state.ts).

The parent can change the model and thinking together within current locks. The profile key, location and tool grants stay fixed. The worker checks the current definition before child model requests and tool calls, parent sends and model updates. An unavailable or disabled key blocks those operations. The parent can still inspect reports or stop the child.

## Existing conversations

On first lookup of an unbound child, PUI tries the old exact custom name, then the longest matching custom prefix separated by `-`, `_` or `:`, then the built-in Explorer and Worker names or prefixes. It stores the recovered key once. If recovery fails, restore the matching profile or create a new child. The native `list` tool shows `profile: null` until a key is stored.

Recovery uses the definitions available at lookup time. Restore any missing custom overrides before opening older sessions. Once bound, each conversation keeps its own key through restarts, archival and reuse of its name by another child. No bulk migration is required.

## Interrupted waits

For each new foreground `spawn` or `send`, including one-shot spawns, `plugins/subagents/tool.ts` creates a background Durable task named `pi.subagents.wait-recovery` in the same transaction as the task that carries the child's request. The subagent worker registers the recovery task. It waits for both the calling tool and the carrier to finish, in either order. A slow response alone never triggers delivery.

If the tool fails and the carrier returns a report, `plugins/subagents/tasks.ts` queues it as a subagent message and completes the recovery task in one transaction. This wakes an idle parent or reaches a busy parent at its next step. Structured replies retain their result as JSON. Pi's delivery marker prevents multiple carriers from recovering the same answer. Repeated restarts do not replay the delegation or enqueue the same recovered report twice.

Successful waits, aborted calls (including explicit Code Mode timeouts), stopped children and carriers without a report produce no recovery message. Existing background calls keep their normal delivery path. Waits created before the overlay was installed lack the recovery task. See [manual collection](../plugins/pui-agents/README.md#interrupted-waits).

## Prompt and tool discovery

The overlay updates the following files under Pi Roam's `plugins/` directory.

| Source | Contract |
| --- | --- |
| `subagents/tool.ts` | Code Mode schemas, examples and descriptions show explicit selection, model-only updates and profile-aware listings. |
| `subagents/agent-tools.ts` | Namespace discovery recommends background work and collection of terminal reports. |
| `harness/senders.ts` | Children send material updates to the parent, return final results through the response or structured reply and flag blocking questions with `QUESTION:`. |
| `sessions/session-tools.ts` | Session configuration guidance reflects the ban on child self-configuration. |

The overlay also updates compiled sender and session tool descriptions under `dist/plugins/`. PUI supplies the live catalog of enabled profiles, child instructions and the parent's retained report ledger.

## Upgrade and rollback

Use the [managed update procedure](../README.md#start-restart-update-diagnose-and-remove) to keep the plugin and overlay together. A plugin-only `npm run rollback` leaves the runtime patch installed. Older plugins may reject descriptive names or apply a different policy based on the name. Avoid delegating with mismatched versions. Restore a matching plugin and runtime before resuming children.

When updating the Pi Roam pin, check the spawn transaction, document format, name lookup and prompt sources against upstream. Run `npm test` to exercise the patched harness and overlay lifecycle. The [managed patch checks](patches.md#managed-runtime-patches) cover drift and restoration.
