// Apply after the role and provider settings overlays. Validate at commit
// against the applied server catalog, including requests from stale pages.
import { join } from 'node:path';

const reject = 'throw invalid("args","Choose an app registered on this Pi.", {message: {namespace: "pi.things.page", key: "registeredApp", params: []}});';
function before(from, check) {
  return { from, to: check + '\n' + from, count: 1 };
}
const rules = [
  before('const target=asks.reads.persons.get({person});',
    'if(role!==null && !puiRegisteredApp(app)) ' + reject),
  before('if(["pi.things.pi","pi.coding.project","pi.sessions.session"].includes(kind)',
    'if(app!==null && !puiRegisteredApp(app)) ' + reject),
  // A removed app can stay in a provider's allowlist when editing other
  // choices. Removing the last one leaves [] (deny all), never null.
  {
    from: 'for(const app of apps??[]) puiCheckApp(caller,app);',
    to: `const previous=new Set(asks.reads.providerLocks.get({thing})?.apps);
    for(const app of apps??[]) {
      puiCheckApp(caller,app);
      if(!previous.has(app) && !puiRegisteredApp(app)) ${reject}
    }`,
    count: 1,
  },
];

export const appRegistrySettingsTargets = [
  { rel: join('dist', 'src', 'things', 'store.js'), rules },
  { rel: join('dist', 'main.js'), rules },
];
