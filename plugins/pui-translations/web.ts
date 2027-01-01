import { defineFacet, Translations } from "@earendil-works/pi-roam/v1";
import { PluginTexts } from "@earendil-works/pi-roam/v1/web";
import { russian } from "./catalogs/ru.ts";
import { pluginTexts } from "./plugin-texts.ts";
import { additions } from "./runtime.ts";

export default defineFacet((_host, self) => {
  // Chord chooses one catalog per locale and namespace. Merge before registration.
  const catalogs = russian.catalogs.map(catalog => {
    const extra = additions[catalog.namespace];
    return extra ? { ...catalog, messages: { ...catalog.messages, ...extra } } : catalog;
  });
  self.contribute(Translations, catalogs);
  self.contribute(PluginTexts, [russian.pluginTexts, ...pluginTexts]);
});
