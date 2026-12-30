// Keep the installed dependency untouched. The SDK's test harness imports
// compiled built-ins, but loads the selected subagents plugin from disk.
import { cp, mkdtemp, rm, writeFile } from 'node:fs/promises';
import { existsSync, readFileSync, realpathSync } from 'node:fs';
import { registerHooks } from 'node:module';
import { tmpdir } from 'node:os';
import { basename, join, resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import { applyRules } from '../scripts/branding.js';
import { subagentProfileTargets } from '../scripts/subagent-profiles.js';

const root = resolve(import.meta.dirname, '../node_modules/@earendil-works/pi-roam');
const sources = new Map();
const compiled = new Map();
for (const { rel, rules } of subagentProfileTargets) {
  const file = join(root, rel);
  const baseline = existsSync(file + '.pui-original') ? file + '.pui-original' : file;
  const source = applyRules(readFileSync(baseline, 'utf8'), rel, rules);
  if (rel.endsWith('.js')) compiled.set(pathToFileURL(realpathSync(file)).href, source);
  if (rel.startsWith(join('plugins', 'subagents'))) sources.set(rel, source);
}

const hook = registerHooks({
  load: (url, context, next) => compiled.has(url)
    ? { shortCircuit: true, format: 'module', source: compiled.get(url) }
    : next(url, context),
});
const { testHarness, testServer: server, TEST_MODEL_PROVIDER } =
  await import('@earendil-works/pi-roam/v1/testing').finally(() => hook.deregister());

export { testHarness, TEST_MODEL_PROVIDER };

// A pi.* plugin must replace the shipped copy, not load as a user plugin.
export function testServer({ plugins }, ctx) {
  const shipped = plugins.filter(path => basename(path) === 'subagents');
  if (shipped.length !== 1) throw Error('Pass one patched subagents fixture to the server');
  return server({ plugins: plugins.filter(path => path !== shipped[0]), leaveOut: ['subagents'], shipped }, ctx);
}

export async function subagentFixture(t) {
  const dir = await mkdtemp(join(tmpdir(), 'pui-subagents-'));
  t.after(() => rm(dir, { recursive: true, force: true }));
  const plugin = join(dir, 'plugins', 'subagents');
  await cp(join(root, 'plugins', 'subagents'), plugin, { recursive: true });
  for (const [rel, source] of sources) await writeFile(join(dir, rel), source);
  return plugin;
}
