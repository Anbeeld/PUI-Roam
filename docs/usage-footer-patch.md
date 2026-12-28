# Usage footer patch

PUI Roam owns one hook in Pi Roam 1.12.0's `plugins/transcript/figures.tsx`.
The public `ComposerFooterView` receives context, cache hit rate and cost as a
single React element. Replacing that whole element would duplicate Roam's layout,
accessibility and cost accounting. [The patch](../scripts/usage-footer.js) changes
only the web import and the rendering path in `CostFigure`.

## Interface

The patched component asks Roam's `useComponent` registry for
`local.usage.cost-v1`. The [Usage plugin](../plugins/pui-usage/README.md)
provides the implementation and receives these props.

```ts
{
  session: SessionId
  conversation: ConversationKey
  render: (extra?: { name: string; value: ReactNode; detail: ReactNode }) => ReactNode
}
```

- `render()` keeps the native trigger and popup, including loading and unavailable states.
- `render({ name, value, detail })` sets the trigger's accessible name and visible
  content and places the extra detail above Roam's `CostDetail`. Roam still
  owns the popup title, calculated session costs and subagent selection.
- The plugin uses the two IDs to find the conversation's selected account.
  Eligibility, permissions, provider requests, refresh timing and compact layout
  stay in the plugin. The patch never handles credentials or queries a provider.

Without a registered implementation the hook calls `render()`. On an unpatched
server the hook is absent and Roam displays cost as usual. This keeps the native
footer usable when the desktop app launches upstream Roam or a plugin rollback
leaves the patched runtime paired with an older Usage plugin.

## Maintenance

[The managed patcher](../scripts/branding.js) applies the rules during setup and
offline update. It checks each source match exactly once, saves the first original
as `figures.tsx.pui-original` and replays from that file on later updates.
Restart the PUI-launched server to rebuild its web bundle. `npm run doctor` reports
drift under the branding check. `npm run remove` restores the original. A plugin
rollback alone leaves the runtime patch in place.

### Upgrading Pi Roam

1. Check whether upstream now exposes a cost-specific control. Prefer an upstream
   extension point when it can retain the native popup. Retire the patch through
   a clean dependency install or restore the previous original before dropping
   its target from the patcher.
2. For a retained patch, inspect the pinned `CostFigure`, `CostDetail` and
   `useComponent` signatures after `npm ci`. Rebase the exact matches against
   pristine source. Keep the registry key and props compatible or version the key
   on both sides.
3. Run `npm test`. The [patch tests](../tests/branding.test.js) exercise the
   installed source, assertion failures, drift repair, idempotency and restoration.
4. On a disposable instance, verify the native cost fallback with plan reads off
   and as a non-owner. With a supported account on desktop and mobile, check
   that changing accounts updates the percentages and that opening the control
   still shows costs and any subagents beside the plan details.
