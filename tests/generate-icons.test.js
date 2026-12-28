import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import test from 'node:test';
import { readPixels } from '../scripts/generate-icons.js';

const root = path.resolve(import.meta.dirname, '..');
const icons = path.join(root, 'assets', 'icons');

test('checked-in PNGs, favicon.svg, and the Icon Composer vector match the canonical artwork', () => {
  execFileSync(process.execPath, ['scripts/generate-icons.js', '--check'], { cwd: root });
});

test('favicon.svg uses 4x4 crispEdges viewBox and 2A Stride + G·C·Y palette', () => {
  const svg = fs.readFileSync(path.join(icons, 'favicon.svg'), 'utf8');
  assert.match(svg, /<svg\b[^>]*\bviewBox="0 0 4 4"/);
  assert.match(svg, /\bshape-rendering="crispEdges"/);
  assert.deepEqual(svg.match(/<path [^>]+>/g), [
    '<path fill="#44A579" d="M0 0H3V2H2V1H0Z"/>',
    '<path fill="#E48A7A" d="M0 1H1V2H2V3H1V4H0Z"/>',
    '<path fill="#EAB65D" d="M2 3H4V4H2Z"/>',
  ]);
});

test('every icon uses the 10-cell 2A Stride + G·C·Y mark with the intended padding, palette, and PNG headers', () => {
  const widths = new Map([
    [120, 76],
    [152, 96],
    [167, 104],
    [180, 112],
  ]);
  const rows = ['GGG.', 'C.G.', 'CC..', 'C.YY'];
  const files = fs.readdirSync(icons).filter(name => name.endsWith('.png'));
  assert.equal(files.length, 22);
  assert.ok(files.includes('maskable-1024.png'));
  assert.ok(files.includes('apple-touch-icon.png'));

  for (const name of files) {
    const size = name === 'apple-touch-icon.png' ? 180 : Number(name.match(/-(\d+)\.png$/)[1]);
    const maskable = name.startsWith('maskable-');
    const width = maskable ? (size * 9) / 16 : widths.get(size) ?? size;
    if (maskable) assert.ok(width * Math.SQRT2 <= size * 0.8, name);
    const pad = Math.floor((size - width) / 2);
    const channels = width === size ? 4 : 3;
    const bytes = fs.readFileSync(path.join(icons, name));

    // Verify IHDR color type and ensure RGB Apple/maskable icons have no tRNS chunk.
    const ihdrColorType = bytes[8 + 8 + 9];
    assert.equal(ihdrColorType, channels === 4 ? 6 : 2, `${name} IHDR color type`);
    if (channels === 3) {
      assert.equal(bytes.includes(Buffer.from('tRNS')), false, `${name} must not contain tRNS chunk`);
    }

    const pixels = readPixels(bytes, size, channels);
    assert.ok(pixels, `${name} failed lossless pixel decode`);
    const colors = { G: '44a579', Y: 'eab65d', C: 'e48a7a', '.': 'ffffff' };
    if (channels === 4) {
      Object.assign(colors, { G: '44a579ff', Y: 'eab65dff', C: 'e48a7aff', '.': '00000000' });
    }
    for (let y = 0; y < size; y++) {
      const row = rows[Math.floor(((y - pad) * 4) / width)];
      const glyph = (row ?? '....')
        .split('')
        .map(key => colors[key].repeat(width / 4))
        .join('');
      const line = colors['.'].repeat(pad) + glyph + colors['.'].repeat(size - width - pad);
      assert.ok(
        pixels.subarray(y * size * channels, (y + 1) * size * channels).equals(Buffer.from(line, 'hex')),
        `${name} row ${y}`,
      );
    }
  }
});
