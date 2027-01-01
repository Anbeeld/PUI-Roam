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
  const readers = form.input.readers;
  return (
    <Review form={form} label={t("requestReviewElevation")}>
      <Stack align="stretch">
        <Text>{t("pickerAgentScope")}</Text>
        <Notice.Root live={false} semantic="warning">
          <Notice.Icon />
          <Notice.Title>
            {form.workspace !== form.session && t("temporaryOutside")}{" "}
            {readers !== undefined && t("temporaryReaders", readers)}{" "}
            {t("temporaryAudience")}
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

`;

// Keep the issuer's control outside the form: losing Share redacts an
// Admin decision and losing workspace access removes the Workspace hold.
const revoke = `
function issuedByMe(view: RequestView) {
  return view.outcome?.kind === "resolved" && view.youAnswered && !view.youDeclined &&
    (view.type === AskElevation.name || Object.values(PuiElevations).some(item => item.name === view.type));
}

// The Coding Inbox may be inaccessible. Account preferences are independent
// of apps and workspaces. Keep the server's redaction and page boundaries.
export function IssuedGrants() {
  const { t } = useMessages(page);
  const hold = useHeld(RequestInbox, {}, ["revision"]);
  const inbox = hold.kind === "ready" ? hold.held : undefined;
  const { overlap, pending, error } = useAction(inbox);
  const [read, setRead] = useState<{ inbox: typeof inbox, data: Static<typeof RequestInboxPage> }>();
  const data = inbox && read?.inbox === inbox ? read.data : undefined;
  useEffect(() => {
    if (!inbox) return;
    let live = true;
    void overlap(ctx => inbox.plain.page({ closed: true, limit: 25 }, ctx)).then(result => {
      if (live && result.kind === "done") setRead({ inbox, data: result.value });
    });
    return () => { live = false; };
  }, [inbox, overlap]);
  if (!inbox) return <Text>{t(hold.kind === "loading" ? "requestLoading" : "notAvailable")}</Text>;
  const grants = data?.rows.filter(issuedByMe);
  return <Stack align="stretch">
    <SurvivingGrants />
    {!data && !error && <Text>{t("requestLoading")}</Text>}
    {grants?.length === 0 && <Text>{t("temporaryEmpty")}</Text>}
    {grants?.map(view => <Card key={view.request}>
      <Stack align="stretch">
        <Text>{t("temporaryAt", t(RUNG_WORD[view.atLeast]), view.place, view.raisedAt)}</Text>
        <Text>{view.why}</Text>
        <RevokeTemporary request={view.request} yourAnswer={view.yourAnswer} />
      </Stack>
    </Card>)}
    {data?.next && <Button disabled={pending} onClick={async () => {
      const result = await overlap(ctx => inbox.plain.page({ closed: true, after: data.next, limit: 25 }, ctx));
      if (result.kind === "done") setRead(current =>
        current?.inbox === inbox && current.data === data ? { inbox, data: result.value } : current);
    }}>{t("temporaryOlder")}</Button>}
    <ErrorLine text={error} />
  </Stack>;
}

// A narrowed grant may survive deletion of its original request. Read
// directly from the issuer's Inbox without opening the surviving workspace.
function SurvivingGrants() {
  const { t } = useMessages(page);
  const hold = useHeld(RequestInbox, {}, ["revision"]);
  const inbox = hold.kind === "ready" ? hold.held : undefined;
  const { overlap, run, pending, error } = useAction(inbox);
  type Grant = Pick<RequestView, "request"> & { grantedAt: number };
  const [read, setRead] = useState<{ inbox: typeof inbox, grants: Grant[] }>();
  useEffect(() => {
    if (!inbox) return;
    let live = true;
    void overlap(ctx => inbox.plain.survivingGrants({}, ctx)).then(result => {
      if (live && result.kind === "done") setRead({ inbox, grants: result.value });
    });
    return () => { live = false; };
  }, [inbox, overlap]);
  const grants = inbox && read?.inbox === inbox ? read.grants : undefined;
  if (!inbox || !grants?.length) return error ? <ErrorLine text={error} /> : null;
  return <Stack align="stretch">
    <Text>{t("temporaryNoHistory")}</Text>
    {grants.map(({ request, grantedAt }) => <Card key={request}>
      <Stack align="stretch">
        <Text>{t("temporaryIssued", grantedAt, request)}</Text>
        <Button disabled={pending} onClick={async () => {
          const result = await run(ctx => inbox.plain.revokeSurvivingGrant({ request }, ctx));
          if (result.kind === "done") setRead(current => current?.inbox === inbox
            ? { inbox, grants: current.grants.filter(grant => grant.request !== request) } : current);
        }}>{t("temporaryRevokeActive")}</Button>
      </Stack>
    </Card>)}
    <ErrorLine text={error} />
  </Stack>;
}

// An inbox refresh may remount the detail after a write. Keep the last
// acknowledgement across remounts. The server still checks every grant.
let lastRevoked: string | undefined;

function RevokeTemporary({ request, yourAnswer }: Pick<RequestView, "request" | "yourAnswer">) {
  const { t } = useMessages(page);
  const held = useHeld(Request, { request }, []);
  const access = held.kind === "ready" ? held.held.can.view : undefined;
  const action = useAction(access);
  const [done, setDone] = useState(false);
  const until = (yourAnswer as { until?: number } | undefined)?.until;
  if (!access || (until !== undefined && until !== NO_TIME && until <= epochNow())) return null;
  if (done || lastRevoked === request) return <Text>{t("temporaryEnded")}</Text>;
  return <>
    <Button pending={action.pending} onClick={async () => {
      const result = await action.run(ctx => access.revokeGrant({}, ctx));
      if (result.kind === "done") {
        lastRevoked = request;
        setDone(true);
      }
    }}>{t("temporaryRevokeActive")}</Button>
    <ErrorLine text={action.error} />
  </>;
}

`;

const roles = '["viewer", "participant", "editor"] as const';
const isLower = type => `Object.values(PuiElevations).some(item => item.name === ${type})`;
const lowerSummary = `{${isLower('view.type')} && view.available && (
        <Stack align="stretch" gap="xSmall">
          <Text data-role-request-beneficiary="">
            {view.asker === "Agent" ? t("requestRoleBeneficiaryHidden") : t("requestRoleBeneficiary", requestAgentLabel(view, t("requestAgent")))}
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
    once('import { ChoiceFormView,', `import { preferenceSection } from "@earendil-works/pi-roam/v1/web/preferences";
import { IssuedGrants, ChoiceFormView,`),
    once('\tuseHeld,', '\tuseHeld, useMessages,'),
    once('pageHold(self, PublicBaseHold);', `pageHold(self, PublicBaseHold);
  preferenceSection(self, {
    name: "temporary-grants",
    title: page.message("temporaryGrants"),
    icon: PersonAddIcon,
    component: IssuedGrants,
  });`),
    once('\tAskElevation,', '\tAskElevation, PuiElevations,'),
    once('ElevationDescription, ElevationForm,', 'ElevationDescription, ElevationForm, TemporaryForm,'),
    once('import { page }', 'import { page, RUNG_WORD }'),
    once('requestForm(self, AskElevation,', `for (const role of ${roles}) {
    requestForm(self, PuiElevations[role], TemporaryForm, {
      title: page.message(RUNG_WORD[role]),
      description: function TemporaryDescription() {
        const { t } = useMessages(page);
        return t("temporaryRoleTitle", t(RUNG_WORD[role]));
      },
      icon: PersonAddIcon,
      keepDraft: true,
    });
  }
  requestForm(self, AskElevation,`)),
  patch('things/request-actions.tsx',
    once('form: ElevationProps | MakeProps;', 'form: ElevationProps | MakeProps | TemporaryProps;'),
    once('function ElevationFields(', form + 'function ElevationFields(')),
  patch('things/request-card.tsx',
    once('type RequestView,', 'epochNow, Request, RequestInbox, type RequestInboxPage, type RequestView,'),
    once('useRequest,', 'useRequest, useHeld, useAction, ErrorLine,'),
    once('useLayoutEffect, useRef', 'useEffect, useLayoutEffect, useRef, useState'),
    once('function RequestSummary(', revoke + `function requestAgentLabel(view: RequestView, agent: string) {
  // The projection removes askingSession. Only agent-only role requests
  // guarantee that the displayed label isn't a person's literal name.
  if (view.type !== AskRole.name && view.type !== AskElevation.name && !${isLower('view.type')}) return view.asker;
  if (view.asker === "Agent") return agent;
  const suffix = "'s agent";
  return view.asker.endsWith(suffix)
    ? agent + " (" + view.asker.slice(0, -suffix.length) + ")"
    : view.asker;
}

function RequestSummary(`),
    once('view.conversation ? t("requestAgent") : view.asker', 'view.conversation ? t("requestAgent") : requestAgentLabel(view, t("requestAgent"))'),
    once('t("requestElevationAsks", view.asker, view.place)', 't("requestElevationAsks", requestAgentLabel(view, t("requestAgent")), view.place)'),
    once('{state.renderForm()}', `{state.renderForm()}
      {view && issuedByMe(view) &&
        <RevokeTemporary key={view.request} request={view.request} yourAnswer={view.yourAnswer} />}`),
    once('import { AskElevation,', 'import { PuiElevations, AskElevation,'),
    once('type === AskElevation.name)', 'type === AskElevation.name || ' + isLower('type') + ')'),
    once('{view.type === AskRole.name &&', lowerSummary + '\n\t\t\t{view.type === AskRole.name &&'),
    once('t("requestRoleBeneficiary", view.asker)}\n\t', 't("requestRoleBeneficiary", requestAgentLabel(view, t("requestAgent")))}\n\t'),
    once('t("requestRoleElectorate")', 't("temporaryAdmins")')),
  patch('things/page-messages.ts',
    once('requestReviewElevation: "Review…",', `temporaryAdmins: "An eligible Admin or Owner can answer.",
      temporaryRoleTitle: (role: string) => "Temporary " + role + " access for an agent",
      temporaryOutside: "Outside access makes the requesting session private.",
      temporaryReaders: (count: number) => "People with access at request time: " + formatNumber(count) + ".",
      temporaryAudience: "Session readers can see retrieved content. The audience can change.",
      temporaryRevokeActive: "Revoke if still active",
      temporaryEnded: "This grant has ended.",
      temporaryGrants: "Temporary grants",
      temporaryNoHistory: "Admin grants without request history",
      temporaryIssued: (at: number, request: string) => "Granted " + formatTime(at, UNTIL) + " · " + request,
      temporaryEmpty: "No temporary grants on this page of request history.",
      temporaryOlder: "Older requests",
      temporaryAt: (role: string, place: string, at: number) =>
        role + " · " + place + " · " + formatTime(at, UNTIL),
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
    once('useMessages,', 'useMessageText, useMessages,'),
    once('const state = useRequest(request);', 'const text = useMessageText();\n\tconst state = useRequest(request);'),
    once('if (settled.by === undefined) return <ReplyCard', `const temporaryRole = Object.values(PuiElevations).find(item => item.name === view.type)?.atLeast;
    const description = temporaryRole ? text({
      namespace: "pi.things.page", key: "temporaryRoleTitle",
      params: [text({namespace: "pi.things.page", key: {viewer:"roleViewer", participant:"roleParticipant", editor:"roleEditor", admin:"roleAdmin"}[temporaryRole], params: []})],
    }) : view.description;
    if (settled.by === undefined) return <ReplyCard`),
    once('answer={view.description}', 'answer={description}'),
    once('footer={view.description}', 'footer={description}'),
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
    once('useMessages,', 'useMessageText, useMessages,'),
    once('const back = (workspaces:', 'const text = useMessageText();\n\tconst back = (workspaces:'),
    once('t("elevatedCount",', 't("temporaryCount",'),
    { from: 't("elevatedTitle")', to: 't("temporaryTitle")', count: 2 },
    once('label={t("elevatedAt", row.place)}',
      'label={text({namespace: "pi.things.page", key: {viewer:"roleViewer", participant:"roleParticipant", editor:"roleEditor", admin:"roleAdmin"}[row.role ?? "admin"], params: []}) + " · " + t("elevatedAt", row.place)}')),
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
