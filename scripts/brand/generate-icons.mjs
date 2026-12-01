#!/usr/bin/env node
/**
 * The ONE generator of every Dominevo brand raster (and the favicon SVGs).
 * Sources: viewer/assets/brand/app-icon-light.svg (default) and app-icon.svg (dark).
 * The mark scale is a parameter of each output: SQUARE (0.925) for tiles the
 * platform shows whole, CIRCLE (0.86) for anything cropped to a circle or a
 * maskable safe zone. Light is the default; dark exists only where a surface
 * has a dark variant (Home Assistant dark_icon, the favicon media query).
 *
 * The admin app is the same mark plus a gear badge (adminSvg); `--admin-only`
 * rewrites just its files, `--web-only` the viewer and admin files.
 *
 * Favicons and PWA `purpose: any` icons are transparent (kind 'bare'); the
 * maskable, apple-touch and native icons keep the tile background.
 *
 * Run: node scripts/brand/generate-icons.mjs   (writes into this repo, the
 * viewer submodule and the sibling docs / homeassistant-component /
 * unraid-templates checkouts (BRAND_UNRAID_DIR overrides); a missing sibling is skipped).
 */
import { createRequire } from 'node:module';
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..');
// The viewer checkout holds the source SVGs and the sharp install. A worktree
// without the submodule points BRAND_VIEWER_DIR at a checkout that has it.
const VIEWER_DIR = process.env.BRAND_VIEWER_DIR ?? path.join(ROOT, 'viewer');
const ADMIN_ONLY = process.argv.includes('--admin-only');
// Viewer + admin only: leaves the desktop, Alexa and sibling-repo outputs alone.
const WEB_ONLY = process.argv.includes('--web-only');
const require = createRequire(path.join(VIEWER_DIR, 'package.json'));
const sharp = require('sharp');

const SQUARE = 0.925;
const CIRCLE = 0.86;
const BARE = 1;
const LIGHT_BG = { r: 0xe7, g: 0xe5, b: 0xe4, alpha: 1 };
const sibling = (name) => path.resolve(ROOT, '..', name);

const sourceOf = (file) => fs.readFileSync(path.join(VIEWER_DIR, 'assets/brand', file), 'utf8');
const RECT = /<rect width="64" height="64" fill="(#[0-9a-f]{6})"\/>/;

/** kind: tile (square, full bleed) | rounded (tile with rx) | bare (no background) */
function svgOf(variant, scale, kind) {
  const src = sourceOf(variant === 'dark' ? 'app-icon.svg' : 'app-icon-light.svg').replace(/scale\(0\.925\)/, `scale(${scale})`);
  const m = RECT.exec(src);
  if (!m) throw new Error('background rect not found in source');
  if (kind === 'bare') return src.replace(RECT, '');
  if (kind === 'rounded') return src.replace(RECT, `<rect width="64" height="64" rx="14.5" fill="${m[1]}"/>`);
  return src;
}

/** Light by default, dark through prefers-color-scheme, in one SVG. */
function adaptiveSvg(scale, kind) {
  const light = svgOf('light', scale, kind).replace(/stroke="#57534e"/g, 'class="o" stroke="#57534e"');
  const rx = kind === 'rounded' ? ' rx="14.5"' : '';
  const style = '<style>.b{fill:#e7e5e4}.o{stroke:#57534e}@media (prefers-color-scheme:dark){.b{fill:#292524}.o{stroke:#a8a29e}}</style>';
  // A bare SVG has no background rect to carry the style: put it right after the root tag.
  if (kind === 'bare') return light.replace(/(<svg\b[^>]*>)/, `$1${style}`);
  return light.replace(RECT, `${style}<rect class="b" width="64" height="64"${rx}/>`);
}


/**
 * Admin variant: the same mark plus a gear badge in the bottom-right corner,
 * so the admin PWA is told apart from the viewer on a Home screen. The badge is
 * a solid circle ringed in the tile colour, with the lucide `settings` gear.
 * `inset` shrinks the whole composition (mark and badge) about the tile centre
 * so the badge stays inside a maskable icon's 80 % safe circle.
 */
const GEAR = 'M9.671 4.136a2.34 2.34 0 0 1 4.659 0 2.34 2.34 0 0 0 3.319 1.915 2.34 2.34 0 0 1 2.33 4.033 2.34 2.34 0 0 0 0 3.831 2.34 2.34 0 0 1-2.33 4.033 2.34 2.34 0 0 0-3.319 1.915 2.34 2.34 0 0 1-4.659 0 2.34 2.34 0 0 0-3.32-1.915 2.34 2.34 0 0 1-2.33-4.033 2.34 2.34 0 0 0 0-3.831A2.34 2.34 0 0 1 6.35 6.051a2.34 2.34 0 0 0 3.319-1.915';
const BADGE_FILL = { amber: '#e67e22', stone: '#44403c' };
const BADGE = { cx: 48.5, cy: 48.5, r: 11.5, ring: 2.2 };

function badgeGroup(fill, ringAttr, inset) {
  const { cx, cy, r, ring } = BADGE;
  const k = (r * 2 * 0.62) / 24;
  return (
    `<g transform="translate(32 32) scale(${inset}) translate(-32 -32)">` +
    `<circle ${ringAttr} cx="${cx}" cy="${cy}" r="${r + ring}"/>` +
    `<circle cx="${cx}" cy="${cy}" r="${r}" fill="${fill}"/>` +
    `<g transform="translate(${cx} ${cy}) scale(${k}) translate(-12 -12)" fill="none" stroke="#fafaf9" stroke-width="2.3" stroke-linecap="round" stroke-linejoin="round">` +
    `<path d="${GEAR}"/><circle cx="12" cy="12" r="3"/></g></g>`
  );
}

/** adaptive: light by default, dark through prefers-color-scheme (favicon). */
function adminSvg({ kind = 'tile', inset = 1, badge = 'amber', adaptive = false, variant = 'light' }) {
  const fill = BADGE_FILL[badge];
  const base = adaptive ? adaptiveSvg(SQUARE * inset, kind) : svgOf(variant, SQUARE * inset, kind);
  const ringAttr = adaptive ? 'class="b"' : `fill="${variant === 'dark' ? '#292524' : '#e7e5e4'}"`;
  return base.replace('</svg>', `${badgeGroup(fill, ringAttr, inset)}</svg>`);
}

const png = (svg, size) => sharp(Buffer.from(svg), { density: Math.max(72, size * 6) }).resize(size, size).png();
const write = async (file, buf) => {
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, buf);
  console.log('wrote', path.relative(path.resolve(ROOT, '..'), file));
};
const emit = async (file, svg, size) => write(file, await png(svg, size).toBuffer());

function ico(buffers, sizes) {
  const head = Buffer.alloc(6);
  head.writeUInt16LE(1, 2);
  head.writeUInt16LE(sizes.length, 4);
  let offset = 6 + 16 * sizes.length;
  const entries = sizes.map((s, i) => {
    const e = Buffer.alloc(16);
    e[0] = s >= 256 ? 0 : s;
    e[1] = s >= 256 ? 0 : s;
    e.writeUInt16LE(1, 4);
    e.writeUInt16LE(32, 6);
    e.writeUInt32LE(buffers[i].length, 8);
    e.writeUInt32LE(offset, 12);
    offset += buffers[i].length;
    return e;
  });
  return Buffer.concat([head, ...entries, ...buffers]);
}

/**
 * Android themed icon: ONLY the alpha channel is used, so the mark is a white
 * silhouette with cut-outs that keep it legible (lens ring, orbit and node gaps).
 * Drawn white-on-black, then its luminance becomes the alpha of a white image.
 */
function monochromeSvg(scale) {
  const orbit = 'cx="32" cy="41" rx="26" ry="8.2" fill="none" stroke-linecap="round"';
  const rot = 'transform="rotate(-14 32 41)"';
  const drop = 'M32 5 C44 19 53 29 53 40 a21 21 0 0 1 -42 0 C11 29 20 19 32 5 Z';
  return `<svg xmlns="http://www.w3.org/2000/svg" width="64" height="64" viewBox="0 0 64 64"><rect width="64" height="64" fill="#000"/>` +
    `<g transform="translate(32 33) scale(${scale}) translate(-32 -34)">` +
    `<ellipse ${orbit} stroke="#fff" stroke-width="3.6" ${rot}/>` +
    `<path d="${drop}" fill="#000" stroke="#000" stroke-width="3" stroke-linejoin="round"/>` +
    `<path d="${drop}" fill="#fff"/>` +
    `<circle cx="32" cy="42" r="10.5" fill="#000"/><circle cx="32" cy="42" r="5.6" fill="#fff"/><circle cx="32" cy="42" r="2.4" fill="#000"/>` +
    `<defs><clipPath id="f"><rect x="0" y="41" width="64" height="30"/></clipPath></defs>` +
    `<g ${rot}><g clip-path="url(#f)"><ellipse ${orbit} stroke="#000" stroke-width="6.6"/><ellipse ${orbit} stroke="#fff" stroke-width="3.6"/></g></g>` +
    `<circle cx="57.23" cy="34.71" r="7.5" fill="#000"/><circle cx="57.23" cy="34.71" r="6" fill="#fff"/>` +
    `<circle cx="6.77" cy="47.29" r="6.2" fill="#000"/><circle cx="6.77" cy="47.29" r="4.7" fill="#fff"/>` +
    `</g></svg>`;
}
async function monochromePng(size) {
  const lum = await png(monochromeSvg(CIRCLE), size).greyscale().extractChannel(0).raw().toBuffer();
  const rgba = Buffer.alloc(size * size * 4, 255);
  for (let i = 0; i < size * size; i++) rgba[i * 4 + 3] = lum[i];
  return sharp(rgba, { raw: { width: size, height: size, channels: 4 } }).png().toBuffer();
}

const light = (scale) => svgOf('light', scale, 'tile');
const squareTile = light(SQUARE);
const squareBare = svgOf('light', SQUARE, 'bare');
const circleTile = light(CIRCLE);
const roundedTile = svgOf('light', SQUARE, 'rounded');

const MASKABLE_INSET = 0.69;

async function writeViewer(viewer) {
  // Viewer: launcher / web / PWA
  await emit(path.join(viewer, 'assets/images/icon.png'), squareTile, 1024);
  await emit(path.join(viewer, 'assets/images/favicon.png'), squareBare, 192);
  await emit(path.join(viewer, 'public/favicon.png'), squareBare, 192);
  await write(path.join(viewer, 'public/favicon.svg'), adaptiveSvg(SQUARE, 'bare'));
  // iOS fills transparency with black, so the Home Screen icon keeps its tile.
  await emit(path.join(viewer, 'public/apple-touch-icon.png'), squareTile, 180);
  await write(
    path.join(viewer, 'assets/images/android-icon-background.png'),
    await sharp({ create: { width: 1024, height: 1024, channels: 4, background: LIGHT_BG } }).png().toBuffer(),
  );
  const adaptiveFg = svgOf('light', CIRCLE, 'bare');
  await emit(path.join(viewer, 'assets/images/android-icon-foreground.png'), adaptiveFg, 1024);
  await write(path.join(viewer, 'assets/images/android-icon-monochrome.png'), await monochromePng(1024));
  for (const s of [72, 96, 128, 144, 152, 192, 384, 512]) await emit(path.join(viewer, `public/icon-${s}.png`), squareBare, s);
  await emit(path.join(viewer, 'public/icon-512-maskable.png'), circleTile, 512);
}

async function writeAdmin() {
  // Admin UI (PWA, favicon): the mark with a gear badge
  const admin = path.join(ROOT, 'packages/addon-admin-ui/public');
  // The badge ring stays in the tile colour: it separates the gear from the mark on a transparent icon too.
  const adminTile = adminSvg({});
  const adminBare = adminSvg({ kind: 'bare' });
  await emit(path.join(admin, 'icons/apple-touch-icon.png'), adminTile, 180);
  await emit(path.join(admin, 'icons/icon-192.png'), adminBare, 192);
  await emit(path.join(admin, 'icons/icon-512.png'), adminBare, 512);
  await emit(path.join(admin, 'icons/icon-512-maskable.png'), adminSvg({ inset: MASKABLE_INSET }), 512);
  await write(path.join(admin, 'favicon.svg'), adminSvg({ adaptive: true, kind: 'bare' }));
}

async function main() {
  if (!ADMIN_ONLY) await writeViewer(VIEWER_DIR);
  await writeAdmin();
  if (ADMIN_ONLY || WEB_ONLY) return;
  await writeRest();
}

async function writeRest() {
  const viewer = VIEWER_DIR;
  // Desktop (rounded tile: the platform shows it as is)
  const desktop = path.join(ROOT, 'packages/desktop/assets');
  await emit(path.join(desktop, 'icon.png'), roundedTile, 1024);
  await write(path.join(desktop, 'icon.svg'), roundedTile);
  await write(path.join(desktop, 'icon.ico'), ico(await Promise.all([16, 32, 48, 64, 128, 256].map((s) => png(roundedTile, s).toBuffer())), [16, 32, 48, 64, 128, 256]));
  if (process.platform === 'darwin') {
    const set = fs.mkdtempSync(path.join(os.tmpdir(), 'dominevo-icon-')) + '/icon.iconset';
    fs.mkdirSync(set);
    for (const s of [16, 32, 128, 256, 512]) {
      await png(roundedTile, s).toFile(path.join(set, `icon_${s}x${s}.png`));
      await png(roundedTile, s * 2).toFile(path.join(set, `icon_${s}x${s}@2x.png`));
    }
    execFileSync('iconutil', ['-c', 'icns', set, '-o', path.join(desktop, 'icon.icns')]);
    console.log('wrote packages/desktop/assets/icon.icns');
  }

  // Alexa skill (shown in a circle)
  const alexa = path.join(ROOT, 'packages/addon-export-alexa/lambda-template/icons');
  await emit(path.join(alexa, 'alexa-skill-icon-108.png'), circleTile, 108);
  await emit(path.join(alexa, 'alexa-skill-icon-512.png'), circleTile, 512);

  // Docs site
  const docs = sibling('docs');
  if (fs.existsSync(docs)) {
    await emit(path.join(docs, 'app/icon.png'), squareTile, 512);
    await emit(path.join(docs, 'app/apple-icon.png'), squareTile, 180);
    await emit(path.join(docs, 'public/brand/og-mark.png'), squareTile, 512);
    await write(path.join(docs, 'app/icon.svg'), adaptiveSvg(SQUARE, 'tile'));
    await write(path.join(docs, 'app/favicon.ico'), ico(await Promise.all([16, 32, 48].map((s) => png(squareTile, s).toBuffer())), [16, 32, 48]));
  }

  // Home Assistant brand folder: transparent marks, light default + dark variant
  const ha = path.join(sibling('homeassistant-component'), 'custom_components/dominevo/brand');
  if (fs.existsSync(ha)) {
    for (const [name, variant] of [['icon', 'light'], ['dark_icon', 'dark']]) {
      const svg = svgOf(variant, BARE, 'bare');
      await emit(path.join(ha, `${name}.png`), svg, 256);
      await emit(path.join(ha, `${name}@2x.png`), svg, 512);
    }
  }

  // Unraid template icon (rounded tile)
  const unraid = process.env.BRAND_UNRAID_DIR ?? ['unraid-templates', 'dominevo-unraid-templates'].map(sibling).find((p) => fs.existsSync(p)) ?? sibling('unraid-templates');
  if (fs.existsSync(unraid)) await emit(path.join(unraid, 'icon.png'), roundedTile, 512);
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
