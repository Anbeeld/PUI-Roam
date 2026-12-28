import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';

const icons = path.resolve(import.meta.dirname, '../assets/icons/macos');

test('Icon Composer source keeps the centered 63% 2A Stride + G·C·Y mark and opaque glass treatment', () => {
  const source = path.join(icons, 'PUI-Roam.icon');
  const icon = JSON.parse(fs.readFileSync(path.join(source, 'icon.json'), 'utf8'));
  assert.deepEqual(icon['fill-specializations'], [
    { value: 'system-light' },
    { appearance: 'dark', value: 'system-dark' },
  ]);
  assert.equal(icon.groups.length, 1);
  const [group] = icon.groups;
  assert.deepEqual(group.layers, [{ name: 'PUI-Roam', 'image-name': 'PUI-Roam.svg', glass: true }]);
  assert.deepEqual(group.shadow, { kind: 'neutral', opacity: 0.5 });
  assert.deepEqual(group.translucency, { enabled: false, value: 0 });
  const svg = fs.readFileSync(path.join(source, 'Assets', 'PUI-Roam.svg'), 'utf8');
  assert.match(svg, /<svg\b[^>]*\bwidth="646"/);
  assert.match(svg, /<svg\b[^>]*\bheight="646"/);
  const favicon = fs.readFileSync(path.join(icons, '..', 'favicon.svg'), 'utf8');
  assert.match(svg, /viewBox="0 0 4 4"/);
  assert.deepEqual(svg.match(/<path [^>]+>/g), favicon.match(/<path [^>]+>/g));
  assert.ok(svg.includes('fill="#44A579"'));
  assert.ok(svg.includes('fill="#EAB65D"'));
  assert.ok(svg.includes('fill="#E48A7A"'));
});

// Inspect the shipped asset on macOS 26+ (Darwin 25+).
test(
  'Shipped Mac icon preserves the foreground scale, lighting and opacity',
  { skip: process.platform !== 'darwin' || parseInt(os.release(), 10) < 25 },
  () => {
    const entries = JSON.parse(execFileSync('/usr/bin/assetutil', ['--info', path.join(icons, 'Assets.car')]));
    const stacks = entries.filter(e => e.AssetType === 'IconImageStack' && e.Name === 'PUI-Roam');
    const groups = entries.filter(e => e.AssetType === 'IconGroup' && e.Name === 'PUI-Roam/Group');
    for (const [appearance, background] of [
      ['NSAppearanceNameAqua', 'system-light'],
      ['NSAppearanceNameDarkAqua', 'system-dark'],
    ]) {
      const stack = stacks.find(e => e.Appearance === appearance);
      assert.equal(stack?.Layers[0].Name, 'PUI-Roam_Assets/' + background);
      assert.deepEqual([stack.CanvasWidth, stack.CanvasHeight], [1024, 1024]);
      assert.ok(groups.some(e => e.Appearance === appearance));
    }
    for (const stack of stacks) {
      const group = stack.Layers.find(e => e.Name === 'PUI-Roam/Group' && e.Appearance === stack.Appearance);
      assert.ok(group, stack.Appearance);
      assert.equal(group.LayerOpacity, 1);
      assert.equal(group.LayerTranslucency ?? 0, 0);
      assert.equal(group.LayerShadowOpacity, 0.5);
    }
    for (const group of groups) {
      assert.equal(group.Layers.length, 1);
      const [logo] = group.Layers;
      assert.equal(logo.Name, 'PUI-Roam_Assets/PUI-Roam');
      assert.equal(logo.LayerSize, '646,646');
      assert.equal(logo.LayerPosition, '189,189');
      assert.equal(logo.LayerOpacity, 1);
      assert.equal(logo.LayerHasLightingEffects, true);
    }
  },
);
