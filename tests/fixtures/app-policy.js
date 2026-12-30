// Reproduce the server portion of the app overlays against a disposable
// plugin directory. The installed SDK and runtime stay unchanged.
import { cpSync, existsSync, readFileSync, realpathSync, writeFileSync } from 'node:fs';
import { registerHooks } from 'node:module';
import { join, resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import { applyRules } from '../../scripts/branding.js';
import { approvalMainRules, approvalTargets } from '../../scripts/approval-routing.js';
import { grantTargets } from '../../scripts/role-grants.js';
import { roleRequestTargets } from '../../scripts/role-requests.js';
import { projectPolicyTargets } from '../../scripts/project-policy.js';
import { appRoleManagementTargets } from '../../scripts/app-role-management.js';
import { appRegistryTargets } from '../../scripts/app-registry.js';
import { appRoleTargets } from '../../scripts/app-roles.js';
import { providerAppTargets } from '../../scripts/provider-apps.js';
import { appNavigationSettingsTargets } from '../../scripts/app-navigation-settings.js';
import { appNavigationTargets } from '../../scripts/app-navigation.js';
import { appBoundaryTargets } from '../../scripts/app-boundary.js';
import { elevationFallbackTargets } from '../../scripts/elevation-fallback.js';
import { grantRevokeTargets } from '../../scripts/grant-revoke.js';
import { providerMoveTargets } from '../../scripts/provider-move.js';
import { appOwnershipTargets } from '../../scripts/app-ownership.js';
import { appWritePolicyTargets } from '../../scripts/app-write-policy.js';

const root = resolve(import.meta.dirname, '../../node_modules/@earendil-works/pi-roam');
const url = rel => pathToFileURL(realpathSync(join(root, rel))).href;

export function installAppPolicy(extraTargets = [], { writePolicy = true } = {}) {
  const sources = new Map();
  const plugins = new Set();
  for (const { rel, rules } of [
    { rel: join('dist', 'main.js'), rules: approvalMainRules }, ...approvalTargets, ...grantTargets,
    ...roleRequestTargets, ...projectPolicyTargets, ...appRoleManagementTargets, ...appRegistryTargets,
    ...appRoleTargets, ...providerAppTargets, ...appNavigationSettingsTargets, ...appNavigationTargets,
    ...appBoundaryTargets, ...elevationFallbackTargets, ...grantRevokeTargets, ...providerMoveTargets,
    ...appOwnershipTargets, ...(writePolicy ? appWritePolicyTargets : []), ...extraTargets,
  ]) {
    const path = join(root, rel);
    const original = existsSync(path + '.pui-original') ? path + '.pui-original' : path;
    const key = url(rel);
    sources.set(key, applyRules(sources.get(key) ?? readFileSync(original, 'utf8'), rel, rules));
    if (rel.startsWith('plugins')) plugins.add(rel);
  }
  function builtIns(dir) {
    const path = join(dir, 'plugins');
    cpSync(join(root, 'plugins'), path, { recursive: true });
    for (const rel of plugins) writeFileSync(join(dir, rel), sources.get(url(rel)));
    return path;
  }
  const hook = registerHooks({
    load: (name, context, next) => sources.has(name) && name.endsWith('.js')
      ? { shortCircuit: true, format: 'module', source: sources.get(name) }
      : next(name, context),
  });
  return { hook, sources, url, builtIns };
}
