# Goals

The goal strip and command hints follow your Roam language. Slash commands keep the same spelling in every language.

Type `/` at the start of a message to browse commands in a new or existing session.
Filter by a verb such as `/resume` and select a suggestion to insert the full
command. Send it separately. An exception confirmation must be typed manually.

Send `/goal --tokens 10k Check the migration` as a message in the Roam composer.
The token budget is optional. Use `--no-review` or `--no-report` when starting
to skip the review or final report. Automatic continuation has no fixed turn cap.
Three answers without successful work pause the goal.

- Send `/goal` for status, `/goal pause` or `/goal resume` to change activity,
  and `/goal stop` to end without completion. Use Roam's abort action to
  interrupt an already running call. Messages take effect when delivered.
- Use `/goal edit New objective`, `/goal edit --tokens 20k`, or toggle
  `--no-review`/`--review`/`--no-report`/`--report` to revise the objective,
  total allowance, or review/report behavior. A paused goal still needs a resume.
- The agent proposes completion with `goal_complete`. The same model checks
  the proposal against the evidence. Only its verdict can run during review.
  Gaps go back for repair. Blockers, uncertainty, two invalid verdicts, three
  rejections or a repeated rejection without successful work pause review.
- For an eligible paused proposal, send `/goal finish-unreviewed`. Check the
  objective, note and reason before sending `/goal finish-unreviewed confirm`
  as the same person. This records a completion without approval. A worker
  restart expires the offer.

These controls are conversation messages processed by the worker. The model
receives them and generates status and report text, which can incur charges.
Token limits use reported model totals checked after each response and can
overshoot by one response. The report is outside the limit. The worker rebuilds
goal history from the current conversation's Durable entries and saved defaults.
It writes no project files.

## Goal strip

Above the message field, the strip shows the start of the current conversation's
objective, its status and elapsed active time. The timer runs while **Active**
or **Reviewing** and freezes while **Paused** or **Blocked**. A blocked review
pauses the goal until you address the blocker and resume. The strip disappears
when the goal completes or stops.

**Pause** sends `/goal pause` and **Continue** sends `/goal resume` without
changing your draft. Both commands take effect on delivery. If the token budget
runs out, **Continue** stays disabled until you raise the total above the amount
already spent with `/goal edit --tokens N`.

## pi-goal.json

The worker automatically reads `<managed-root>/config/` relative to the installed plugin, including after desktop restarts. Set `PUI_ROAM_CONFIG_DIR` to override that directory. Place an optional `pi-goal.json` there to set defaults for
new goals and continuation limits (missing file uses the defaults below; invalid
JSON or schema fails clearly):

```json
{
  "completionReview": { "enabled": true },
  "completionSummary": { "enabled": true },
  "continuationLimits": {
    "noProgressTurns": 3,
    "automaticTurns": null
  }
}
```

Per-goal flags (`--no-review`, `--review`, `--no-report`, `--report`) override
the configured defaults when starting a goal. `automaticTurns` accepts `null`
(unlimited) or a positive integer.

Each goal keeps the defaults and continuation limits at its first model request,
including after an edit, resume or worker restart. Changing the file affects
future goals. Older goals without saved defaults replay with the built-in
settings shown above and any explicit flags in their commands. Their original
custom defaults cannot be recovered. A continuation of a failed run without a
snapshot also uses the built-in defaults.
