# Usage

How much of your Claude, Codex and OpenCode Go plans is used and when the limits reset, plus what Pi itself used per
day and model. Open **Usage** from the sidebar or beside a chat.
The PUI Roam session footer shows the selected account's limits.
The page and footer use your Roam language for labels, plan limits and reset times.

## Plan limits

**Read plan limits** is on by default for new installations. An owner can turn it off on the Usage page.
Upgrades keep the saved value, including **Off** from earlier versions. Turning it off clears cached readings
and stops further requests. Local token and cost tracking continues.

While an owner's session footer is visible, it checks the selected sign-in automatically. With a current reading,
the cost button shows percentages used for that account (for example, OpenCode Go's 5-hour, 7-day and 30-day
windows). Open it for limits, reset times, the last reading, a refresh for that account and Roam's calculated
session cost. Other users and sessions without usable readings keep the standard cost display. Choose
**Refresh all accounts** on the Usage page to check every supported sign-in.

For each check, Pi's server sends the sign-in's access token (OpenCode Go's key) to its own provider.

| Plan | Address | Beside the token |
| --- | --- | --- |
| Claude (subscription) | `https://api.anthropic.com/api/oauth/usage` | |
| Codex (ChatGPT) | `https://chatgpt.com/backend-api/wham/usage` | the ChatGPT account id the token names |
| OpenCode Go | `https://opencode.ai/zen/go/v1/usage` | |

- These addresses are undocumented and may change or refuse. The page then says "Unavailable" with the reason, and
  keeps the last reading with its time. No number is ever guessed.
- Reading makes no model request. The footer and agent share a five-minute interval per account. Manual refresh
  has a 30-second minimum gap. Automatic checks back off after failures (up to an hour). HTTP 429 also delays
  manual refresh, with a retry delay capped at 24 hours.
- The token comes from the model provider's published `authorize`, as for a model request, and lives in memory for one
  request. Pages, agents, logs and errors get percents, times and a fixed reason.
- The PUI Roam server can read limits for a built-in OpenCode Go account whose `models.json` entry contains
  only `apiKey`. Roam needs at least one available chat model to authorize the check. Custom addresses,
  headers, model overrides and other provider configurations remain ineligible. On stock Roam this
  file-configured account shows "Unavailable" for plan limits. Session cost tracking still works.
- The request names itself `pi-roam-usage`. Anthropic may answer 429 to clients that aren't Claude Code.
- Grok, ChatGPT (API sign-in), GitHub Copilot and Kimi are listed as "Doesn't report limits". Grok has an address, but
  only for requests posing as the Grok CLI.

## Used by Pi

Tokens and API-price cost per model and day for 24 hours, 7 and 30 days, from each conversation's own ledger (Durable's
`pi.usage`: answers, compactions, cache refreshes, tools and subagents). A session's worker reports its ledger while the
session runs, so no session is woken. The ledger has no dates: counting starts when the plugin is installed, and what a
conversation used before is not shown. A cache refresh after a run counts at the conversation's next request.

## For agents

`local__usage__tools__limits({})` answers `{ plans, note }`: per plan its limits (`limit`, `usedPercent`, `leftPercent`,
`resetsAt`), `readAt` and a `problem` when there is no fresh reading. The tool checks only the selected sign-in
and requires the session to have permission to use it. In a shared session other participants can see the agent's
reply even though the footer and Usage page show plan readings only to owners.

## Codex fast mode

Based on Jan Bureš's [Usage 0.1.0](https://github.com/jan-bures/pi-roam-plugins/tree/b8b2aee6e3654493e7985f37f01d70ee354e27f7/usage/plugin) under the included MIT license. Install only one copy of local.usage.

Set `PUI_ROAM_CODEX_FAST=1` before launching Roam to request priority for every Codex Responses call using this harness.
This may increase costs or consume quota faster. An explicit service tier takes precedence. Unset the variable and restart
to disable it. Providers may reject or ignore the request. The Usage page provides the controls for plan polling.

