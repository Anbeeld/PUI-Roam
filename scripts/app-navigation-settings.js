// Pi Roam 1.12.0. One installation setting, read independently of a Global
// workspace hold so direct guests get the same sidebar policy as everyone else.
import { join } from 'node:path';

const targets = new Map();
function before(file, anchor, code, count = 1) {
  const rel = join(file.startsWith('plugins/') ? file :
    'dist/' + (file.endsWith('.js') ? file : 'src/things/' + file + (file.endsWith('.ts') ? '' : '.js')));
  if (!targets.has(rel)) targets.set(rel, { rel, rules: [] });
  targets.get(rel).rules.push({ from: anchor, to: code + anchor, count });
}
function both(file, anchor, code, packed, bundled = code) {
  before(file, anchor, code);
  before('main.js', packed, bundled);
  if (file === 'me' || file === 'workspace') before('worker.js', packed, bundled);
}

// Absence of the one row means app-local navigation, including on upgrade.
const table = 'thingsPlugin.table("pui-app-sidebar",{version:1,columns:{id:int(),enabled:bool()},key:["id"]})';
both('tables', 'export const HomeMark =', 'export const PuiAppSidebar=' + table + ';\n',
  'HomeMark=thingsPlugin.table("home"', 'PuiAppSidebar=' + table.replace('int()', 'int2()').replace('bool()', 'bool2()') + ',');
before('store', 'HomeMark, KindForms,', 'PuiAppSidebar, ');
both('store', 'home: self.table(HomeMark)', 'mixedAppSessions:self.table(PuiAppSidebar),', 'home:self.table(HomeMark)');
both('caches', 'roles: read(c.roles)', 'mixedAppSessions:read(c.mixedAppSessions),', 'roles:read2(c.roles)', 'mixedAppSessions:read2(c.mixedAppSessions),');
both('caches', 'roles: self.cache(t.roles, ROLES)',
  'mixedAppSessions:self.cache(t.mixedAppSessions,{columns:["id","enabled"],indexes:{}}),',
  'roles:self.cache(t.roles,ROLES)');

// Use the live revision and AccessHandles registry already used for app roles.
both('store', 'commit.changes(caches.groupMembers).length > 0', 'commit.changes(caches.mixedAppSessions).length || ',
  'commit3.changes(caches.groupMembers).length>0', 'commit3.changes(caches.mixedAppSessions).length||');
both('store', 'mayRespondToRequest:', 'mixedAppSessions:()=>caches.mixedAppSessions.get({id:1})?.enabled===true,',
  'mayRespondToRequest:');
both('me', 'me: MeValue', 'mixedAppSessions:bool(),', 'me:MeValue', 'mixedAppSessions:bool2(),');
both('me-object', 'me: constant({ kind: "agent"', 'mixedAppSessions:constant(false),', 'me:constant({kind:"agent"');
both('me-object', 'me: self.derive([found]', `mixedAppSessions:self.derive([
    self.registry(AccessHandles), self.get(ThingsStore,{}).requestAccessRevision
  ], ([handle]) => handle?.open === true && handle.mixedAppSessions()),`, 'me:self.derive([found2]');
before('me.d.ts', 'readonly me: import(', 'readonly mixedAppSessions: import("@earendil-works/pi-roam/v1").Schema<boolean>;\n                ');

// Workspace holds are shared across a person's sign-ins. Check the actual
// method caller, then recheck the human's live Global Share in the commit.
const method = 'setMixedAppSessions:method(obj({enabled:bool()})),';
both('workspace', '"unsetRole",', '"setMixedAppSessions",', '"unsetRole",');
both('workspace', 'setShowsThings: method(', method, 'setShowsThings:method(', method.replace('bool()', 'bool2()'));
before('workspace.d.ts', 'readonly setShowsThings: import(', `readonly setMixedAppSessions: import("@earendil-works/pi-roam/v1").Method<Schema<{ enabled: boolean }>, import("@earendil-works/pi-roam/v1").NullSchema>;
                `, 2);
before('workspace.d.ts', '"unsetRole", "takeBack"', '"setMixedAppSessions", ', 2);
before('workspace-object', 'import { allow,', 'import { forbidden } from "@earendil-works/pi-roam/v1";\n');
both('workspace-object', 'setShowsThings: ({ shown }', `setMixedAppSessions:({enabled},ctx)=>{
    const who=ctx.principal;
    if(who?.kind!=="person" || !who.signIn || caller.kind!=="person" || caller.person!==who.person)
      throw forbidden("Sign in as a Global Admin to change app navigation.", {message: {namespace: "pi.things.page", key: "navigationSignIn", params: []}});
    return store.setMixedAppSessions({workspace,caller,enabled},ctx);
  },`, 'setShowsThings:({shown:');
const writeMethod = 'setMixedAppSessions:method(obj({workspace:WorkspaceId,caller:Caller,enabled:bool()})),';
both('contract.server', 'setDefaults: method(', writeMethod,
  'setDefaults:method(', writeMethod.replace('bool()', 'bool2()'));
before('contract.server.d.ts', 'readonly setDefaults: import(', `readonly setMixedAppSessions: import("@earendil-works/pi-roam/v1").Method<Schema<{
                    workspace: WorkspaceId; caller: Static<typeof Caller>; enabled: boolean;
                }>, import("@earendil-works/pi-roam/v1").NullSchema>;
                `);
const setter = `setMixedAppSessions:({workspace,caller,enabled},ctx)=>write(async tx=>{
    tx.put(t.mixedAppSessions,{id:1,enabled});
    return null;
  },ctx,guarded(caller,c=>shareCheck({workspace},c),()=>{
    if(caller.kind!=="person" || workspace!==world.pi)
      throw forbidden("Only Global Admins can change app navigation.", {message: {namespace: "pi.things.page", key: "navigationAdmins", params: []}});
  })),`;
both('store', 'setDefaults: ({ caller,', setter, 'setDefaults:({caller,', setter.replace('write(', 'write2('));

const page = 'plugins/things/workspace-settings.tsx';
before('plugins/things/page-messages.ts', 'thisPi: "This Pi",', `appsHeading: "Apps",
			showAllAppSessions: "Show projects and sessions from all apps",
			showAllAppSessionsHelp: "By default, each app’s sidebar shows only its own projects and sessions. This setting applies to everyone on this Pi and doesn’t change access.",
			`);
before(page, 'type ManagedRow,', 'Me,\n\t');
before(page, '{pi && owner ? <ThisPi pi={workspace} /> : null}',
  '{pi && me?.kind === "person" && ready?.can.share ? <AppNavigationSettings workspace={workspace} /> : null}\n\t\t\t');
before(page, '/** Pi\'s "This Pi" group', `function AppNavigationSettings({ workspace }: { workspace: WorkspaceId }) {
	const { t } = useMessages(page);
	const policy = useHeld(Me, {}, ["mixedAppSessions"] as const);
	const root = useWorkspace(workspace, [] as const);
	const ready = root.kind === "ready" ? root.held : undefined;
	const share = ready?.can.share;
	const action = useAction(ready);
	if (!share) return null;
	return (
		<>
			<RowHeading>{t("appsHeading")}</RowHeading>
			<RowList data={{ "data-pui-apps": "" }}>
				<SwitchRow
					data={{ "data-pui-mixed-app-sessions": "" }}
					label={t("showAllAppSessions")}
					description={t("showAllAppSessionsHelp")}
					checked={policy.kind === "ready" && policy.held.data.mixedAppSessions}
					disabled={policy.kind !== "ready" || action.pending}
					onChange={(enabled) => action.run((ctx) => share.setMixedAppSessions({ enabled }, ctx))}
				/>
			</RowList>
			<ErrorLine text={policy.kind === "failed" ? policy.error : action.error} />
		</>
	);
}

`);

export const appNavigationSettingsTargets = [...targets.values()];
