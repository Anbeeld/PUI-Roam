# OpenCode Go plan limits for file-configured accounts

Pi Roam 1.12.0 requires a model ID and revision to authorize a configured
provider, even when its only setting is `apiKey`. The public model list omits
the revision. As a result, a working OpenCode Go chat can show "Unavailable"
under **Usage** while the [session footer](usage-footer-patch.md) shows cost.

## Scope and permissions

PUI Roam [adds a server helper](../scripts/usage-provider.js) to the pinned
`plugins/providers/contract.server.ts`. The helper, `puiGoKeyBinding`, supplies
revision information without exposing the key or configuration.
The [Usage plugin](../plugins/pui-usage/limits.ts)
uses it only when Roam returns `pi.providers.needs-model` for its built-in
`opencode-go` provider.

1. Require a file-configured account with exactly one field, `apiKey`, in its `models.json`
   entry. Reject custom endpoints, headers and model overrides.
2. Require the account to offer the first model in Roam's OpenCode Go catalog.
   Use that model and its revision to call Roam's existing `authorize` method.
   This makes no model request and leaves the conversation's selection unchanged.
3. Check the setup revision before and after authorization. Skip the request
   if the helper or model is missing, the setup changes, authorization fails,
   or the result supplies a base URL or headers.

The [plan reader](../plugins/pui-usage/limits-reader.ts) contacts only the
fixed OpenCode Go usage endpoint for this account and rejects redirects.
The owner's **Read plan limits** switch, owner-only UI and session worker's
provider permission checks still apply. See [Usage](../plugins/pui-usage/README.md)
for refresh intervals and what other participants can see.

## Maintaining the patch

The [managed patcher](../scripts/branding.js) applies the helper during setup
and offline update. Restart the PUI-launched server after updating. Run
`npm run doctor` to check for drift. Plugin rollback leaves the helper installed
but unused by older Usage versions. Offline `npm run remove` restores the
original provider contract from its `.pui-original` backup.

When upgrading Roam, first check whether its public API supports this case.
Restore the original or install clean dependencies before retiring the patch.
If it is still needed, recheck the provider's file configuration, model revision
and authorization contracts against pristine source. Run `npm test` to verify
the [patch lifecycle](../tests/branding.test.js) and [Usage behavior](../plugins/pui-usage/test/usage.test.ts).
Use synthetic accounts to check that a key-only entry works and that a custom
route or a configuration change during authorization sends no usage request.
