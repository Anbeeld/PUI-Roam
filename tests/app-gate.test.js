import assert from 'node:assert/strict';
import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import test from 'node:test';
import { transformSync } from 'esbuild';
import * as React from 'react';
import * as jsxRuntime from 'react/jsx-runtime';
import { renderToStaticMarkup } from 'react-dom/server';
import { applyRules } from '../scripts/branding.js';
import { appGateTargets } from '../scripts/app-gate.js';

const root = join(import.meta.dirname, '../node_modules/@earendil-works/pi-roam');
function patched(file) {
  const rel = join(file), path = join(root, rel);
  const source = readFileSync(existsSync(path + '.pui-original') ? path + '.pui-original' : path, 'utf8');
  return applyRules(source, rel, appGateTargets.find(t => t.rel === rel)?.rules ?? []);
}

// Render the page's actual registry hook and provider with fixed Chord reads.
function evaluate(source, imports = {}, loader = 'js') {
  const mod = {};
  const { code } = transformSync(source, { loader, format: 'cjs' });
  Function('module', 'require', code)(mod, name => imports[name] ?? {});
  return mod.exports;
}

const coding = 'pi.coding.app', custom = 'acme.board', home = 'pi.home.app', tools = 'acme.tools';
const system = ['pi.chrome.plugins', 'pi.onboarding.app'];
const stamp = id => id.startsWith('pi.') ? id.split('.')[1] : 'third-party-board';
const icon = () => React.createElement('svg', { 'data-board-icon': '' });
const make = (id, listed) => [id, { plugin: stamp(id), value: { id, listed, title: id + '.name', icon } }];
const byId = new Map([make(coding, true), make(custom, true), make(home, true),
  ...[tools, ...system].map(id => make(id, false))]);
const original = { byId, first: byId.get(coding).value };
const other = {}, Me = {};
const registered = [...byId].map(([id, { plugin }]) => ({ id, plugin }));
function allowed(blockedApps, registeredApps = registered, catalog = original) {
  const gate = evaluate(patched('dist/src/things/apps.js'), {
    react: React,
    './plugin.js': { thingsPlugin: { registry: () => ({}) } },
    './me.js': { Me },
    '@earendil-works/chord/react': { useRegistry: id => id === gate.Apps ? catalog : other },
    '../api/v1/web/held.js': { useHeld: (type, params, read) => {
      assert.equal(type, Me);
      assert.deepEqual(params, {});
      assert.deepEqual(read, ['blockedApps', 'registeredApps']);
      return Array.isArray(blockedApps) ? { kind: 'ready', held: { data: { blockedApps, registeredApps } } } : { kind: blockedApps };
    } },
  });
  let result;
  function Reader() {
    result = gate.useRegistry(gate.Apps);
    assert.equal(gate.useRegistry(other), other);
    return null;
  }
  renderToStaticMarkup(React.createElement(gate.PuiAppGate, null, React.createElement(Reader)));
  return result;
}

const order = evaluate(patched('dist/src/things/app-order.js'));
const unavailable = { kind: 'unavailable' };
const page = evaluate(patched('dist/src/things/page-view.js') + '\nexport { decide };', {
  './app-order.js': order, '../api/v1/web/held.js': { UNAVAILABLE: unavailable },
});
const face = app => ({ kind: 'app', app });
const rows = [{ workspace: 'pi', opensWith: face(custom) }, { workspace: 'project', opensWith: face(coding) }];

test('the frame supplies the gated Apps registry to chrome, page holds and plugins', () => {
  const web = patched('dist/src/api/v1/web.js'), frame = patched('plugins/chrome/frame.tsx');
  assert.match(web, /export \{ PuiAppGate, useRegistry \} from "\.\.\/\.\.\/things\/apps\.js"/);
  assert.match(patched('dist/src/api/v1/web.d.ts'), /export declare const PuiAppGate: FunctionComponent/);
  assert.doesNotMatch(web, /useRegistry, useWatch \} from "@earendil-works\/chord\/react"/);
  assert.match(frame, /<PuiAppGate>[\s\S]*<Chrome \/>[\s\S]*<HoldBoundary[\s\S]*<\/PuiAppGate>/);
  transformSync(frame, { loader: 'tsx' });
  transformSync(web);
  assert.equal(allowed([]), original);
  assert.equal(allowed('loading'), undefined);
  assert.deepEqual([...allowed('failed').byId.keys()], [home, ...system]);
  assert.deepEqual([...allowed([...byId.keys()]).byId.keys()], [home, ...system]);
});

test('a page-only, removed, denied, or mismatched contribution cannot draw or replace a registered app', () => {
  const impostor = { ...original, byId: new Map(byId) };
  impostor.byId.set(custom, { ...byId.get(custom), plugin: 'rogue' });
  for (const apps of [
    allowed([], registered.filter(row => row.id !== custom)),
    allowed([], registered, impostor),
    allowed([custom]),
  ]) {
    assert.equal(apps.byId.has(custom), false);
    assert.equal(apps.byId.has(coding), true);
    assert.equal(page.decide({ kind: 'home', app: face(custom), piece: ['keep-private'] },
      undefined, true, false, apps, order.pickHomeApp(custom, coding, apps), {}).shown, unavailable);
    const loading = { kind: 'loading' };
    assert.equal(page.drawnPage(loading, order.pickHomeApp(custom, custom, original), {}, apps), loading);
  }
  assert.deepEqual([...allowed([], []).byId.keys()], []);
  const fake = { ...original, byId: new Map(byId) };
  fake.byId.set(home, { ...byId.get(home), plugin: 'rogue' });
  assert.equal(allowed('failed', registered, fake).byId.has(home), false);
  assert.equal(allowed([]).byId.get(custom).plugin, 'third-party-board');
});

test('switcher, explicit app, installation default, Opens with and custom apps use the same policy', () => {
  const apps = allowed([coding, tools]);
  const { entriesOf } = evaluate(patched('plugins/chrome/switcher.ts') + '\nexport { entriesOf };', {}, 'ts');
  assert.deepEqual(entriesOf(apps, id => id).map(entry => entry.href), [custom, home]);
  assert.equal(order.pickHomeApp(undefined, coding, apps).app.id, custom);
  assert.equal(order.pickHomeApp(coding, coding, apps).app.id, custom);
  assert.equal(order.pickApp(face(coding), rows, apps).app.id, custom);
  assert.equal(order.pickApp({ kind: 'none' }, rows, apps).root, 'pi');
  assert.equal(order.pickApp(face(custom), [], allowed([custom])).kind, 'none');
  assert.equal(order.pickApp(face(tools), [], apps).kind, 'none');
  assert.equal(order.pickApp(face(tools), [], allowed([])).app.id, tools);
  assert.equal(original.byId.has(coding), true);
});

test('blocked links cannot pass route pieces to another app and revocation drops a kept page', () => {
  const apps = allowed([coding]);
  const piece = ['~new', 'project'], target = { kind: 'workspace', workspace: 'project' };
  const arrival = order.arrivalOf({ target, piece, face: face(coding) }, rows, apps);
  assert.deepEqual(arrival.piece, []);
  assert.equal(arrival.face.kind, 'none');
  const homeLink = { kind: 'home', app: face(coding), piece };
  const direct = { kind: 'target', face: face(coding), target, piece };
  for (const route of [homeLink, direct]) {
    const decided = page.decide(route, { kind: 'ready', path: rows }, true, false, apps,
      order.pickHomeApp(coding, custom, apps), { kind: 'none' });
    assert.equal(decided.shown, unavailable);
  }
  const last = order.pickHomeApp(coding, coding, original), loading = { kind: 'loading' };
  assert.equal(page.drawnPage(loading, last, direct, original), last);
  assert.equal(page.drawnPage(loading, last, direct, apps), loading);
  assert.equal(page.drawnPage(loading, last, direct, undefined), loading);
});

test('the global New session command only opens Coding when available', () => {
  const source = patched('plugins/coding/commands.tsx');
  transformSync(source, { loader: 'tsx' });
  const hold = source.slice(source.indexOf('function CodingCommandsHold'), source.indexOf('const INFO ='));
  for (const blocked of [[], [coding]]) {
    let run;
    Function('useRegistry', 'Apps', 'CodingApp', 'useCommand', 'NewSession',
      'navigate', 'homePath', hold + '\nCodingCommandsHold();')(
      () => allowed(blocked), {}, coding, (_, fn) => { run = fn; }, {}, x => x, (_, id) => id);
    assert.equal(run?.(), blocked.length ? undefined : coding);
  }
});

test('returning Home hides blocked Coding and custom tiles and gates the Continue action', () => {
  const source = patched('plugins/home/first-run.tsx');
  transformSync(source, { loader: 'tsx' });
  assert.match(source, /import \{ Hero \} from "\.\/hero\.tsx";/);
  const actions = source.slice(source.indexOf('useHurry(entrance, parts,'), source.indexOf('const center: FloorCenter'));
  const tiles = source.slice(source.indexOf('<div className={styles.tiles}'), source.indexOf('</div>', source.indexOf('data-home-tiles')) + 6);
  const { code } = transformSync(actions + '\nconst row = (' + tiles + ');', { loader: 'tsx', jsxFactory: 'node' });
  const render = Function('node', 'useRegistry', 'Apps', 'CodingApp', 'homePath', 'others', 'moments', 'HomeParts', `
    const useMessageText = () => name => 'localized ' + name;
    const view = { phase: "returning", lit: true }, styles = {}, PIXEL_GLYPHS = {};
    const AppTile = "tile", CODING = "coding", t = x => x, useHurry = () => {}, entrance = null, parts = {};
    ${code}
    return { tiles: row.children.filter(Boolean), openCoding };
  `);
  for (const blocked of [[], [coding], [coding, custom], [custom]]) {
    const opened = [];
    const { tiles, openCoding } = render(
      (type, props, ...children) => ({ ...props, children: children.flat() }),
      id => id === 'parts' ? new Map([['board', { plugin: stamp(custom) }], ['tour', { plugin: stamp(system[1]) }]]) : allowed(blocked), {}, coding, (_, id) => '/?app=' + id,
      { tiles: [{ part: 'board', tile: { path: '/?app=' + custom } }, { part: 'tour', tile: { path: '/?app=' + system[1] } }] },
      { open: (key, path) => opened.push(path) }, 'parts',
    );
    const ids = [coding, custom, system[1]].filter(id => !blocked.includes(id));
    assert.deepEqual(tiles.map(tile => tile.data['data-app-tile']), ids.map(id => id === coding ? 'coding' : id === custom ? 'board' : 'tour'));
    for (const tile of tiles) tile.onPress();
    assert.deepEqual(opened, ids.map(id => '/?app=' + id));
    opened.length = 0;
    openCoding();
    assert.deepEqual(opened, blocked.includes(coding) ? [] : ['/?app=' + coding]);
  }

  const opened = [];
  const fake = { path: '/?app=' + custom };
  const tilesOf = (apps, told = []) => render(
    (type, props, ...children) => ({ ...props, children: children.flat() }),
    id => id === 'parts' ? new Map(told.map(row => [row.part, row])) : apps,
    {}, coding, (_, id) => '/?app=' + id, { tiles: told },
    { open: (key, path) => opened.push(path) }, 'parts',
  ).tiles;
  for (const told of [[], [{ part: 'rogue', tile: fake, plugin: 'rogue' }]]) {
    const [tile] = tilesOf(allowed([coding]), told);
    assert.equal(tile.title, 'localized ' + custom + '.name');
    assert.equal(tile.glyph, icon);
    assert.equal(tile.state, 'lit');
    tile.onPress();
    assert.equal(opened.pop(), '/?app=' + custom);
  }
  const duplicates = ['board', 'alias'].map(part => ({ part, tile: fake, plugin: stamp(custom) }));
  assert.deepEqual(tilesOf(allowed([]), duplicates).map(t => t.data['data-app-tile']), ['coding', 'board']);
  assert.deepEqual(tilesOf(allowed([], registered.filter(r => r.id !== custom)), duplicates)
    .map(t => t.data['data-app-tile']), ['coding']);
});

test('registered icons use the same keyboard-accessible tile and coding retains its pixel glyph', () => {
  const { code } = transformSync(patched('plugins/home/app-tile.tsx'), { loader: 'tsx', format: 'cjs', jsx: 'automatic' });
  const mod = {};
  Function('module', 'require', code)(mod, key => key === 'react/jsx-runtime'
    ? jsxRuntime : key === 'react' ? React : {});
  const draw = glyph => renderToStaticMarkup(React.createElement(mod.exports.AppTile, {
    glyph, title: 'Studio', state: 'lit', readyNote: 'Ready', onPress() {},
  }));
  assert.match(draw(icon), /<button[^>]*type="button"[^>]*>.*aria-hidden="true".*data-board-icon=.*Studio/);
  assert.match(draw(mod.exports.PIXEL_GLYPHS.coding), /data-color="coral"/);
});

test('an app grant opens Guest Home even before the first project exists', () => {
  const source = patched('plugins/home/guest-home.tsx');
  const { code } = transformSync(source, { format: 'cjs', loader: 'tsx', jsx: 'automatic' });
  const render = apps => {
    const mod = {};
    Function('module', 'require', code)(mod, key => key === 'react/jsx-runtime' ?
      jsxRuntime : {
        useMessages: () => ({ t: key => key }), useRegistry: () => apps,
        Greeting: () => null, Text: ({ children }) => children, AppTiles: () => 'AppTiles',
      });
    return renderToStaticMarkup(React.createElement(mod.exports.GuestHome, { reach: 'none' }));
  };
  assert.match(render(allowed([coding])), /AppTiles/);
  assert.match(render(allowed([coding, custom])), /guestNothing/);
});
