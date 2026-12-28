import { readdirSync } from 'node:fs';

export function verifyArchiveMembership(root, plugins) {
  const entries = readdirSync(root);
  if (entries.length !== Object.keys(plugins).length || entries.some(name => !Object.hasOwn(plugins, name))) {
    throw Error('Archive membership differs from the plugin receipt');
  }
}
