# Temporary agent access and approval routing

PUI Roam extends Pi Roam 1.12.0's existing `ask_elevation` tool. Each request
specifies a workspace ID, a reason (`why`) and the lowest sufficient `role`.
Omitting the role still requests Admin for compatibility.

| Role | Typical use | Target |
| --- | --- | --- |
| `viewer` | Read a private peer transcript | The peer session itself, the requesting session or an ancestor of the requesting session |
| `participant` | Use and edit content where the operation permits agents | The requesting session or an ancestor |
| `editor` | Create a shared session or follow Project defaults | The requesting session or an ancestor, such as the new project's parent |
| `admin` | Manage sharing, create a private session or override Project defaults | The requesting session or an ancestor |

Roles do not override people-only actions, [app restrictions](app-roles-patch.md#top-level-workspace-actions),
machine requirements or model availability. When [Project defaults](project-defaults-patch.md)
specify private projects, a human Editor can create one directly or ask an
agent with Editor access to do so. Overriding the default requires both
the initiating person and the agent to have Admin at the parent.

## Who can answer

For a new elevation request, a person with the requested role or higher **at
the target** can approve that role for the requesting session's agents.
This includes a Viewer approving Viewer. An [app Admin](app-roles-patch.md)
can approve Admin in a project or session that inherits that role, including
a private one. An app role alone cannot authorize a request at Global.
The target must be a workspace, even when an app supplies the approver's role.
Standing sharing permissions do not change.

1. If one person initiated the turn and qualifies, only they get the actionable request.
2. Otherwise all eligible people there, including eligible Owners, can respond.
   The first valid approval or decline settles it for everyone.

A receipt means the request was submitted. Access starts only on approval.
The server rechecks eligibility at response time. Retrying the same pending
request keeps its ID. As long as one recipient can still answer, the audience
stays the same. If nobody can answer, for example after an app role changes,
the server [adds the people now eligible at the target](../scripts/elevation-fallback.js)
to that request. This applies only to pending agent elevation requests.

This [routing preference](../scripts/approval-routing.js) also applies to
implicit first-response Admin requests from agent tools outside elevation.
The worker checks the active tool or nested tool against Roam's recorded
human inputs. Mixed authors, unrecognized inputs and subordinate conversations
give no preference. Quorum votes, explicit recipients, ordinary questions,
requests from people and special Make eligibility checks retain upstream behavior.

## Scope, privacy and revocation

An approver can receive a request without access to the requesting conversation.
Keep the reason free of secrets. Granting outside access makes the requesting
session private. Its readers can still see content retrieved there. The
lower-role approval card shows the number of people with access when the
request was made. That audience can change.

[Peer discovery and reading](../plugins/pui-native/README.md) use the calling
agent's access. For a known private peer on the same Agent to agent network,
the agent can request Viewer on the target session ID and retry the read
after approval. This grants normal Viewer rights there. Both sessions still
need Agent to agent enabled. Tool guidance against reading raw storage does
not isolate the agent's filesystem.

Creating a session uses the parent workspace’s sharing defaults. The agent
can request the necessary role there when the parent is in scope. Sending a
message also depends on the Agent to agent network and the target inbox.
Viewer access alone does not open a replies-only inbox. If creation succeeds
but delivery fails, use the new session ID to retry just the message.

Viewer, Participant and Editor grants have a fixed target and last at most
seven days. A lower grant cannot replace a stronger temporary grant, bypass
an explicit None or inherit through a private boundary. Admin retains
Roam's duration, scope and renewal choices.

Changing the approver's role does not end an existing grant. To take back
a grant you issued, open the resolved request and choose **Revoke if still active**.
If you can no longer open the app or workspace, use the account menu →
**Your preferences → Temporary grants**. Each page shows your approvals from
up to 25 closed requests. Choose **Older requests** even if the current page
shows no grants.

If you approved a project request for just one session, the grant can
survive when the session moves and the original project is deleted.
Under **Temporary grants**, look for **Admin grants without request history**.
This list shows only your own unexpired grants, identified by the time you
granted access and the request ID. It omits workspace and recipient names.
Choose **Revoke if still active** to end that grant.

The server [checks the issuer and request ID](../scripts/grant-revoke.js)
and leaves any replacement grant intact. You can revoke an Admin grant while
the session is archived. Restoring the session won't restore that grant.
The agent can release access with
`drop_elevation`. Ending temporary access leaves standing roles intact.

When any temporary role expires, the session’s main conversation shows the
notice. An active run receives it as a steer. If the conversation is idle,
the worker records the notice in model context without starting a run or
flushing queued inputs. The next user turn includes the notice. Manual
revocation and workspace removal keep Roam’s usual delivery behavior.

## Maintenance

The [installer](../scripts/branding.js) combines the routing patch with
[request handling](../scripts/role-requests.js), [grant storage and resolution](../scripts/role-grants.js)
and [tool and UI changes](../scripts/role-ui.js). Setup and offline update
check the expected text before applying the patches to the bundled server,
worker, matching modules and plugin sources. Restart the server and workers
together and run `npm run doctor`.

Lower grants use a separate `pui-role-grants` table because stock Roam treats
every native elevation as Admin. Before downgrading, resolve outstanding
requests and revoke lower grants or let them expire. Back up the instance.
Offline `npm run remove` restores the original runtime files and preserves
instance data. `npm run rollback` swaps managed plugins only.

On upstream upgrades, recheck the role resolver, request types, tool
registration, approval UI and both bundles. Run `npm test` for
[routing](../tests/approval-routing.test.js), [fallback](../tests/elevation-fallback.test.js),
[revocation](../tests/grant-revoke.test.js), [surviving grants](../tests/surviving-grant.test.js),
[requests](../tests/role-requests.test.js),
[grants](../tests/role-grants.test.js), [expiry delivery](../tests/project-identity.test.js), [UI](../tests/role-ui.test.js)
and [installer checks](../tests/branding.test.js).
