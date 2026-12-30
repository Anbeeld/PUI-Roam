// Pi Roam 1.12.0. Intersect web views with the caller's server registry.
// An app ID alone cannot stand in for its contributing plugin.
import { join } from 'node:path';

const once = (from, to) => ({ from, to, count: 1 });
const patch = (file, ...rules) => ({ rel: join(file), rules });

const gate = `import { useRegistry as useChordRegistry } from "@earendil-works/chord/react";
import { useContext, useMemo } from "react";
import { useHeld } from "../api/v1/web/held.js";
import { Me } from "./me.js";

const PuiApps = createContext(undefined);
const Unrelated = createContext(undefined);
const RECOVERY = new Map([["pi.home.app", "home"], ["pi.chrome.plugins", "chrome"], ["pi.onboarding.app", "onboarding"]]);

export function PuiAppGate({ children }) {
    const apps = useChordRegistry(Apps);
    const policy = useHeld(Me, {}, ["blockedApps", "registeredApps"]);
    const data = policy.kind === "ready" ? policy.held.data : undefined;
    const denied = data?.blockedApps;
    const registered = data?.registeredApps;
    const value = useMemo(() => {
        if (!apps || policy.kind === "loading") return undefined;
        // While recovering from a failed read only the built-in fallback surfaces can mount.
        const stamps = registered ? new Map(registered.map(({ id, plugin }) => [id, plugin])) : RECOVERY;
        const blocked = new Set(denied);
        const byId = new Map();
        for (const [id, entry] of apps.byId) {
            if (stamps.has(id) && stamps.get(id) === entry.plugin && (!blocked.has(id) || RECOVERY.has(id))) {
                byId.set(id, entry);
            }
        }
        if (byId.size === apps.byId.size) return apps;
        return { byId, first: [...byId.values()].find(({ value }) => value.listed)?.value };
    }, [apps, policy.kind, denied, registered]);
    return createElement(PuiApps.Provider, { value }, children);
}

// Keep hook order stable for dynamic registries without subscribing other
// readers to changes in the current person's app policy.
export function useRegistry(registry) {
    const apps = useContext(registry === Apps ? PuiApps : Unrelated);
    const other = useChordRegistry(registry === Apps ? undefined : registry);
    return registry === Apps ? apps : other;
}`;

export const appGateTargets = [
  patch('dist/src/things/apps.js',
    once('export function serveApps(host) {', gate + '\nexport function serveApps(host) {')),
  patch('dist/src/api/v1/web.js',
    once('useMessages, useRegistry, useWatch } from "@earendil-works/chord/react";',
      'useMessages, useWatch } from "@earendil-works/chord/react";\nexport { PuiAppGate, useRegistry } from "../../things/apps.js";')),
  patch('dist/src/api/v1/web.d.ts',
    once('import type { FunctionComponent } from "react";',
      'import type { FunctionComponent } from "react";\nexport declare const PuiAppGate: FunctionComponent<import("react").PropsWithChildren>;')),
  patch('plugins/chrome/frame.tsx',
    once('\tPageView,\n', '\tPageView,\n\tPuiAppGate,\n'),
    once('<TitleBarProvider>', '<PuiAppGate><TitleBarProvider>'),
    once('</TitleBarProvider>', '</TitleBarProvider></PuiAppGate>')),
  patch('dist/src/things/page-view.js',
    // A pending policy must not keep a previously drawn app mounted.
    once('if (last.kind !== "app" || apps === undefined)\n        return last;',
      'if (last.kind !== "app") return last;\n    if (apps === undefined) return page;'),
    // The upstream fallback forwards the old app's route piece to the new
    // app. Refuse a blocked named route instead. Arrival links are already
    // stripped of unregistered apps and their pieces by arrivalOf.
    once('function decide(route, located, real, follows, apps, app, pick) {',
      `function decide(route, located, real, follows, apps, app, pick) {
    const named = route.kind === "home" ? route.app : route.kind === "target" ? appNamed(route.face) : undefined;
    if (named && apps && !apps.byId.has(named.app)) return shown(UNAVAILABLE);`)),
  patch('plugins/coding/commands.tsx',
    once('AddIcon,\n\tAddThing,', 'AddIcon,\n\tApps,\n\tuseRegistry,\n\tAddThing,'),
    once('useCommand(NewSession, () => navigate(homePath([], CodingApp)));',
      'const apps = useRegistry(Apps);\n\tuseCommand(NewSession, apps?.byId.has(CodingApp) ? () => navigate(homePath([], CodingApp)) : undefined);')),
  // A guest can have an app role before that app has any projects.
  patch('plugins/home/guest-home.tsx',
    once('import { useMessages }', 'import { Apps, useMessages, useRegistry }'),
    once('const { t } = useMessages(messages);', `const { t } = useMessages(messages);
	const apps = useRegistry(Apps);
	const available = [...(apps?.byId.values() ?? [])].some(({ value }) => value.listed && value.id !== "pi.home.app");`),
    once('{reach === "places" ? (', '{reach === "places" || available ? (')),
  // Keep the existing tile layout and pixel art. Apps without a Home part
  // supply their regular switcher icon instead.
  patch('plugins/home/app-tile.tsx',
    once('import type { CSSProperties }', 'import { createElement, type ComponentType, type CSSProperties }'),
    once('readonly glyph: PixelGlyph;', 'readonly glyph: PixelGlyph | ComponentType;'),
    once('<span\n\t\t\t\taria-hidden="true"', '{"cells" in glyph ? <span\n\t\t\t\taria-hidden="true"'),
    once('</span>\n\t\t\t<span className={styles.title}>', `</span> : (
				<span aria-hidden="true" style={{ display: "grid", marginBlockEnd: "auto", minBlockSize: "calc(5 * var(--cell) + 4px)" }}>
					{createElement(glyph)}
				</span>
			)}
			<span className={styles.title}>`)),
  // First-run and returning Home use one launcher. Reuse a plugin's custom
  // tile when available, but never let a different plugin replace its link.
  patch('plugins/home/first-run.tsx',
    once('AddIcon,\n\thomePath,', 'AddIcon,\n\tApps, useMessageText, useRegistry,\n\thomePath,'),
    once('import { AppTile, PIXEL_GLYPHS,', 'import { HomeParts } from "./contract.web.ts";\nimport { AppTile, type AppTileProps, PIXEL_GLYPHS,'),
    once('const openCoding = () => moments.open(CODING, homePath([], CodingApp));',
      `const apps = useRegistry(Apps);
	const partsByName = useRegistry(HomeParts);
	const text = useMessageText();
	const canCode = apps?.byId.has(CodingApp);
	const openCoding = () => {
		if (canCode) moments.open(CODING, homePath([], CodingApp));
	};
	const visibleTiles: { part: string; tile: Pick<AppTileProps, "title" | "glyph"> & { path: string } }[] = [];
	for (const { value: app, plugin } of apps?.byId.values() ?? []) {
		if (app.id === CodingApp || app.id === "pi.home.app") continue;
		if (!app.listed && app.id !== "pi.onboarding.app") continue;
		const custom = others.tiles.find(({ part, tile }) => {
			if (partsByName?.get(part)?.plugin !== plugin || part === CODING) return false;
			try {
				const url = new URL(tile.path, "http://page");
				const ids = url.searchParams.getAll("app");
				return url.origin === "http://page" && ids.length === 1 && ids[0] === app.id;
			} catch {
				return false;
			}
		});
		if (custom) visibleTiles.push(custom);
		else if (app.listed) visibleTiles.push({
			part: app.id,
			tile: { glyph: app.icon, title: text(app.title), path: homePath([], app.id) },
		});
	}`),
    once('<AppTile\n\t\t\t\t\t\t\tdata={{ "data-app-tile": CODING }}',
      '{canCode ? <AppTile\n\t\t\t\t\t\t\tdata={{ "data-app-tile": CODING }}'),
    once('/>\n\t\t\t\t\t\t{others.tiles.map(', '/> : null}\n\t\t\t\t\t\t{visibleTiles.map(')),
];
