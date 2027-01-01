# PUI translations

Choose **Your settings → Preferences → Language and region → Language → Русский**, or use **Browser language** with Russian preferred in your browser. The selection follows your Roam account. The signed-out page stays in English.

The web facet supplies Russian catalogs for the signed-in interface and Russian titles and descriptions for built-in plugins. It also translates the names and descriptions of managed plugins into German, Spanish, French, Japanese, Korean, Russian, Simplified Chinese and Traditional Chinese. Agent prompts, commands, logs and user content keep their original language.

## Maintaining the Russian catalogs

See [upstream provenance](UPSTREAM.md), the [Russian glossary](catalogs/ru/GLOSSARY.md) and the [license](LICENSE). When updating Pi Roam, compare the Russian keys and function signatures with its English sources. Keep app-specific wording in [app dictionaries](../../docs/app-messages-patch.md).

Edit PUI runtime translations in [ui-translations.js](../../scripts/ui-translations.js). Run `npm exec -- node scripts/generate-russian-ui.js` to refresh the Russian additions bundled with this plugin. The other seven languages receive these additions through the built-in translations plugin. Maintain managed plugin titles and descriptions in [plugin-texts.ts](plugin-texts.ts).

Run the catalog and registration checks from the repository root with `npm exec -- node --disable-warning=ExperimentalWarning --import @earendil-works/pi-roam/v1/testing/register --test tests/russian.test.js tests/ui-translations.test.js tests/translation-coverage.test.js`.
