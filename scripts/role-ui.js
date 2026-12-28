import { join } from 'node:path';

// Pi Roam 1.12.0 loads plugin sources in production and compiled harness
// modules in the SDK test host. Keep tool schemas and prompts identical.
const once = (from, to) => ({ from, to, count: 1 });
const patch = (file, ...rules) => ({ rel: join('plugins', file), rules });
const harness = (name, rules) => [
  patch('harness/' + name + '.ts', ...rules(true)),
  { rel: join('dist/plugins/harness', name + '.js'), rules: rules(false) },
];

const oldAsk = [
  '"Asks a person for Admin at a workspace for a while (an elevation: Pi\'s sudo; when someone tells you to get " +',
  '"sudo, root or admin rights, this is it): your session, or a place above it (`workspace` from " +',
  '`${agentTool(Workspace.name, "workspaces")}). Ask at the place whose Admins are the people you work with: ` +',
  '"only an Admin of that place sees the ask (an Admin of a project never sees one at Global). The person " +',
  '"approves or declines and chooses how long it lasts (an hour, until they take it back, or a time); no " +',
  '"authority changes until they approve. Returns at once; the answer comes to this conversation as a message: " +',
  '"end your turn rather than waiting for it. Admin outside your session makes it Private. When the elevation " +',
  '"ends (its time, or taken back) you are told. A pending ask at the same workspace is reused."',
];
const fix = 'asks for Admin for your session or a place above it';
const requestTools = ts => {
  const pad = n => '\n' + (ts ? '\t' : '    ').repeat(n);
  return [
    once('AskElevation, chord,', 'AskElevation, PuiElevations, chord,'),
    once('WorkspaceId,' + (ts ? pad(1) : ' ') + 'withTicks,', 'WorkspaceId, Rung, SessionElevations, until,'),
    once(oldAsk.join(pad(3)),
      '"Request the lowest sufficient role. The initiating user gets the request if eligible, otherwise everyone at that role or higher there. Outside access makes this session private. A receipt is not approval. End your turn and await the decision here. Pending requests for the same role and target are reused."'),
    once('workspace: described(WorkspaceId, "Your session\'s or a place above it\'s `workspace` from `workspaces`."),',
      'workspace: described(WorkspaceId, "Your session or an ancestor ID from workspaces. For viewer only, a peer session ID also works."),' + pad(3) +
      'role: opt(described(Rung, "Set explicitly. viewer reads, participant uses and edits content, editor creates ordinary projects at the parent, admin manages sharing and creates private projects. Omission requests admin.")),'),
    once('What you need Admin there for: what the person approves.', 'Action and reason for access. Omit secrets.'),
    once('execute: async ({ workspace, why },', 'execute: async ({ workspace, why, role = "admin" },'),
    once('raiseAsAgents(AskElevation,', 'raiseAsAgents(role === "admin" ? AskElevation : PuiElevations[role],'),
    once('"Gives up your elevation (Admin given by a person) at a workspace once you are done there; your role there " +' +
      pad(3) + '"stays as it was. Answers `{}`; none there changes nothing."',
      '"Release temporary access when done. Keeps standing roles. Returns {}."'),
    once('const place = withTicks(await ctx.get(Workspace, { workspace }), "share");' +
      pad(4) + '// Elevated there, the agents hold Share there by it: without, they hold none there to drop.' +
      pad(4) + 'if (place !== undefined)' + (ts ? ' ' : pad(5)) + 'await place.takeBack({ party: { kind: "agent", session } }, ctx);',
      'const grants = await ctx.get(SessionElevations, { workspace: session });' +
      pad(4) + 'if ((await until(grants.elevations, () => true, ctx)).rows.some(row => row.at === workspace)) await grants.takeBack({ workspace }, ctx);'),
  ];
};

// Lower grants have a fixed role and target, with no perpetual or renewal
// option. Share the native review shell, error state, labels and time spans.
const form = `type TemporaryProps = RequestFormProps<{ readers?: number }, { until: import("@earendil-works/pi-roam/v1").EpochMs }>;

export function TemporaryForm(form: TemporaryProps) {
  const { t } = useMessages(page);
  const [end, setEnd] = useState<Exclude<End, "takeBack">>("hour");
  if (form.status === "resolved" && form.mine && !form.compact)
    return <RevokeTemporary key={form.request} form={form} />;
  const readers = form.input.readers;
  return (
    <Review form={form} label={t("requestReviewElevation")}>
      <Stack align="stretch">
        <Text>{t("pickerAgentScope")}</Text>
        <Notice.Root live={false} semantic="warning">
          <Notice.Icon />
          <Notice.Title>
            {form.workspace !== form.session && "Outside access makes the requesting session private. "}
            {readers !== undefined && ("People with access at request time: " + readers + ". ")}
            Session readers can see retrieved content. The audience can change.
          </Notice.Title>
        </Notice.Root>
        <RowList>
          <PickRow label={t("requestElevationEnds")} value={end}
            options={ENDS.filter(value => value !== "takeBack").map(value => ({value, label: t(END_WORD[value])}))}
            onPick={form.pending || form.refreshing ? undefined : setEnd}
            data={{ "data-elevation-ends": "" }} />
        </RowList>
        {form.failed && <ResponseError />}
        <RequestActions pending={form.pending} decline={form.decline}>
          <Button pending={form.pending} disabled={!form.canAnswer || form.refreshing}
            onClick={() => void form.answer({ until: epochPlus(epochNow(), SPANS[end]) })}>
            {t("requestApprove")}
          </Button>
        </RequestActions>
      </Stack>
    </Review>
  );
}

// The giver may not be able to see the requesting session. Revoke exactly
// this grant by request ID, without reading the requesting session's ID.
// An inbox refresh may remount the detail after a write. Keep the last
// acknowledgement across remounts. The server still checks every grant.
let lastRevoked: string | undefined;

function RevokeTemporary({ form }: { form: TemporaryProps }) {
  const held = useWorkspace(form.workspace, []);
  const access = held.kind === "ready" ? held.held.can.present : undefined;
  const action = useAction(access);
  const [done, setDone] = useState(false);
  if (!access || !form.mine || form.mine.until <= epochNow()) return null;
  if (done || lastRevoked === form.request) return <Text>This grant has ended.</Text>;
  return <>
    <Button pending={action.pending} onClick={async () => {
      const result = await action.run(ctx => access.takeBackRequest({ request: form.request }, ctx));
      if (result.kind === "done") {
        lastRevoked = form.request;
        setDone(true);
      }
    }}>Revoke if still active</Button>
    <ErrorLine text={action.error} />
  </>;
}

`;

const roles = '["viewer", "participant", "editor"] as const';
const isLower = type => `Object.values(PuiElevations).some(item => item.name === ${type})`;
const lowerSummary = `{${isLower('view.type')} && view.available && (
        <Stack align="stretch" gap="xSmall">
          <Text data-role-request-beneficiary="">
            {view.asker === "Agent" ? t("requestRoleBeneficiaryHidden") : t("requestRoleBeneficiary", view.asker)}
            {" · "}{view.place}
          </Text>
          {view.outcome?.kind === "resolved" && view.outcome.result != null &&
            checkValue(PuiElevations.viewer.answer, view.outcome.result) === undefined && (
              <Text>{t("temporaryApproved", view.answers?.find(a => a.answer !== null)?.name ?? "",
                (view.outcome.result as { until: number }).until)}</Text>
            )}
        </Stack>
      )}`;

export const roleUiTargets = [
  ...harness('request-tools', requestTools),
  ...harness('agent-tools', () => [once('for Admin (an elevation)', 'for temporary access')]),
  ...harness('role-fix', () => [once(fix, 'requests temporary access. Specify the lowest required role')]),
  ...harness('agent-make', () => [once('${agentTool(Workspace.name, "ask-elevation")} ' + fix, '${ROLE_FIX}')]),

  patch('things/web.tsx',
    once('\tAskElevation,', '\tAskElevation, PuiElevations,'),
    once('ElevationDescription, ElevationForm,', 'ElevationDescription, ElevationForm, TemporaryForm,'),
    once('import { page }', 'import { page, RUNG_WORD }'),
    once('requestForm(self, AskElevation,', `for (const role of ${roles}) {
    requestForm(self, PuiElevations[role], TemporaryForm, {
      title: page.message(RUNG_WORD[role]),
      icon: PersonAddIcon,
      keepDraft: true,
    });
  }
  requestForm(self, AskElevation,`)),
  patch('things/request-actions.tsx',
    once('useHeld,', 'useHeld, useAction, useWorkspace,'),
    once('form: ElevationProps | MakeProps;', 'form: ElevationProps | MakeProps | TemporaryProps;'),
    once('function ElevationFields(', form + 'function ElevationFields(')),
  patch('things/request-card.tsx',
    once('import { AskElevation,', 'import { PuiElevations, AskElevation,'),
    once('type === AskElevation.name)', 'type === AskElevation.name || ' + isLower('type') + ')'),
    once('{view.type === AskRole.name &&', lowerSummary + '\n\t\t\t{view.type === AskRole.name &&'),
    once('t("requestRoleElectorate")', 't("temporaryAdmins")')),
  patch('things/page-messages.ts',
    once('requestReviewElevation: "Review…",', `temporaryAdmins: "An eligible Admin or Owner can answer.",
      temporaryApproved: (name: string, until: number) =>
        (name ? name + " approved" : "Approved") + " until " + formatTime(until, UNTIL),
      temporaryRevoke: (role: string) => "Take back " + role,
      requestReviewElevation: "Review…",`)),
  patch('things/share-rows.tsx',
    once('label={t("takeBackElevation")}', 'label={t("temporaryRevoke", t(RUNG_WORD[row.elevation.role ?? "admin"]))}')),
  patch('things/share-why.tsx',
    once('t("whyAlsoElevated", line, elevated)', 't("whyAlsoElevated", line, t(RUNG_WORD[elevation?.role ?? "admin"]) + " · " + elevated)')),

  // Historic end entries and call summaries lack a role. Keep those labels
  // neutral in every locale instead of reusing an Admin-only translation.
  patch('transcript/request-entries.tsx',
    once('import { AskElevation,', 'import { PuiElevations, AskElevation,'),
    once('view.type === AskElevation.name)', 'view.type === AskElevation.name || ' + isLower('view.type') + ')'),
    ...['Asked','Asking','Dropped','Dropping','EndedPlain','Expired','Removed','TakenBack','TakenBackBy'].map(
      key => once('"elevation' + key + '"', '"temporary' + key + '"'))),
  patch('transcript/messages.ts',
    once('elevationAsked: "Agent asked for Admin",', `temporaryAsked: "Agent requested temporary access",
    temporaryAsking: "Requesting temporary access",
    temporaryDropped: "Agent released temporary access",
    temporaryDropping: "Releasing temporary access",
    temporaryEndedPlain: "The agent's temporary access ended",
    temporaryExpired: (place: string) => "The agent's access expired at " + place,
    temporaryRemoved: (place: string) => "The agent's access ended when " + place + " was deleted",
    temporaryTakenBack: (place: string) => "The agent's access was revoked at " + place,
    temporaryTakenBackBy: (place: string, by: string) => by + " revoked the agent's access at " + place,
    elevationAsked: "Agent asked for Admin",`)),
  patch('coding/messages.ts',
    once('elevatedTitle: "Agents\' Admin",', `temporaryTitle: "Temporary agent access",
    temporaryCount: (count: number) => count === 1 ? "Temporary agent access at 1 place" :
      "Temporary agent access at " + formatNumber(count) + " places",
    elevatedTitle: "Agents' Admin",`)),
  patch('coding/session-elevated.tsx',
    once('t("elevatedCount",', 't("temporaryCount",'),
    { from: 't("elevatedTitle")', to: 't("temporaryTitle")', count: 2 },
    once('label={t("elevatedAt", row.place)}',
      'label={{viewer: "Viewer", participant: "Participant", editor: "Editor", admin: "Admin"}[row.role ?? "admin"] + " · " + t("elevatedAt", row.place)}')),
  patch('coding/rail-access.tsx', once('t("elevatedCount",', 't("temporaryCount",')),
  patch('harness/messages.ts',
    once('placesAskElevation: "Ask for Admin",', `temporaryAsk: "Ask for temporary access",
    temporaryLine: "Requires approval from someone with the requested role or higher.",
    temporaryDrop: "Give up temporary access",
    placesAskElevation: "Ask for Admin",`)),
  patch('harness/web.tsx',
    once('"placesAskElevation"', '"temporaryAsk"'),
    once('"placesAskElevationLine"', '"temporaryLine"'),
    once('"placesDropElevation"', '"temporaryDrop"')),
];
