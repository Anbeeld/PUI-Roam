// Pi Roam 1.12.0. App-local substitutions use Chord's normal rendering and
// fallback rules without changing the host language or its translation index.
import { join } from 'node:path';

const once = (from, to) => ({ from, to, count: 1 });
const patch = (file, ...rules) => ({ rel: join(file), rules });

const appLanguage = `export const AppLanguage = createContext(undefined);

function localize(id, dictionary) {
    if (!dictionary) return undefined;
    const entries = Object.entries(dictionary).map(([namespace, locales]) => [
        namespace, new Map(Object.entries(locales).map(([tag, catalog]) => [Intl.getCanonicalLocales(tag)[0], catalog])),
    ]);
    // One derived snapshot per app registration and host language. A retained
    // callback reads the current language without pinning retired catalogs.
    const snapshots = new WeakMap();
    return (language) => {
        if (!language) return language;
        const cached = snapshots.get(language);
        if (cached) return cached;
        const { translations, locale } = language;
        const catalogs = new Map(translations.catalogs);
        // Give app catalogs private lookup keys outside the language-tag
        // grammar. Chord can then try them before the untouched host chain,
        // keeping each catalog's identity, formatter handling and attribution.
        const appTags = new Map(language.chain.map(tag => ["app:" + tag, tag]));
        for (const [namespace, overrides] of entries) {
            const locales = new Map(catalogs.get(namespace));
            for (const [key, tag] of appTags) {
                const messages = overrides.get(tag);
                if (messages) locales.set(key, { plugin: id, value: { namespace, locale: tag, messages } });
            }
            catalogs.set(namespace, locales);
        }
        const chain = [...appTags.keys(), ...language.chain];
        const report = event => {
            // The extra lookup steps are local. An app match or an exact
            // host match is still a success in the selected language.
            if (event.kind === "fallback" && (appTags.has(event.used) || event.used === locale)) return;
            if (event.kind === "failed" && appTags.has(event.locale)) {
                return language.report({ ...event, locale: appTags.get(event.locale) });
            }
            return language.report(event);
        };
        const scoped = { ...language, chain, report, translations: { ...translations, catalogs } };
        snapshots.set(language, scoped);
        return scoped;
    };
}`;

// Keep Chord's subscription, memoization, settling and data validation intact.
const hooks = `import { useMessages as useChordMessages } from "@earendil-works/chord/react";
import { useContext } from "react";
import { AppLanguage } from "./apps.js";

export function useMessages(messages) {
    const local = useContext(AppLanguage);
    const scoped = useMemo(() => local
        ? { reading: read => messages.reading(() => local(read())) }
        : messages, [messages, local]);
    return useChordMessages(scoped);
}`;

export const appMessagesTargets = [
  patch('dist/src/things/apps.d.ts',
    once('    readonly listed?: boolean;',
      '    readonly listed?: boolean;\n    readonly dictionary?: { readonly [namespace: string]: { readonly [locale: string]: import("@earendil-works/pi-roam/v1").Catalog } };')),
  patch('dist/src/things/apps.js',
    once('component: drawnBy(app.id, app.component),', 'component: drawnBy(app.id, app.component, app.dictionary),'),
    once('export const DrawingApp = createContext(undefined);',
      'export const DrawingApp = createContext(undefined);\n' + appLanguage),
    once('function drawnBy(id, View) {', 'function drawnBy(id, View, dictionary) {\n    const local = localize(id, dictionary);'),
    once('createElement(DrawingApp.Provider, { value: id }, createElement(View, props))',
      'createElement(DrawingApp.Provider, { value: id }, createElement(AppLanguage.Provider, { value: local }, createElement(View, props)))')),
  // The prefix is shared by the stock export and the app gate's useRegistry override.
  patch('dist/src/api/v1/web.js',
    once('export { useEvents, useHost, useMessages, ',
      'export { useMessages } from "../../things/texts.js";\nexport { useEvents, useHost, ')),
  patch('dist/src/api/v1/web/text-editor.js',
    once('import { useMessages } from "@earendil-works/chord/react";',
      'import { useMessages } from "../../../things/texts.js";')),
  patch('dist/src/things/texts.js',
    once('import { useSettled } from "@earendil-works/chord/react";',
      'import { useSettled } from "@earendil-works/chord/react";\n' + hooks),
    once('export function useMessageText() {', 'export function useMessageText() {\n    const local = useContext(AppLanguage);'),
    once('messageText(message, state.read()), [state, language]',
      'messageText(message, local ? local(state.read()) : state.read()), [state, language, local]')),
];
