import { mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

// Use a real plugin folder so the server sees both the applied manifest
// namespace and the stamped contributor, as it would on an installation.
export function appFixture(directory, manifest = 'test.studio', names = ['app']) {
  mkdirSync(directory, { recursive: true });
  writeFileSync(join(directory, 'plugin.json'), JSON.stringify({ name: manifest, version: '1.0.0', title: 'Fixture app', description: 'Synthetic app registry test', icon: 'apps' }));
  writeFileSync(join(directory, 'server.ts'), `
    import { defineFacet, plugin } from '@earendil-works/pi-roam/v1';
    import { appServer } from '@earendil-works/pi-roam/v1/server';
    const app = plugin(${JSON.stringify(manifest)});
    export default defineFacet((_host, self) => {
      for (const name of ${JSON.stringify(names)}) appServer(self, app.app(name));
    });
  `);
  return directory;
}
