import fs from 'node:fs/promises';
import path from 'node:path';
import vm from 'node:vm';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';

// Run with SHARP_MODULE pointing to an installed sharp package when this mobile
// workspace has no sharp dependency. No native mobile dependency is added.
const require = createRequire(import.meta.url);
const sharp = require(process.env.SHARP_MODULE || 'sharp');
const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const output = path.join(root, 'assets/reel-icons');
await fs.mkdir(output, { recursive: true });
const variants = [
  // One size down the rail (`RAIL_GLYPH_SIZE`): Save and Comment were 30 beside
  // the 28 of the rest until 2026-12-09, and read as a heavier pair.
  ['heart', 'Heart', 28, '#ffffff', 'none', true],
  ['heart', 'Heart', 28, '#ff3b64', '#ff3b64', true],
  ['heart', 'Heart', 28, 'rgba(255,255,255,0.5)', 'none', true],
  ['message-circle', 'MessageCircle', 28, '#ffffff', 'none', true],
  ['share', 'Share', 28, '#ffffff', 'none', true],
  ['share-2', 'Share2', 28, '#ffffff', 'none', true],
  ['ellipsis', 'Ellipsis', 28, '#ffffff', 'none', true],
  // Details and the owner's controls stand on the picture too since 2026-12-09
  // (the dark disc behind them drew the eye off the post), so each carries the halo.
  ['file-text', 'FileText', 28, '#ffffff', 'none', true],
  ['globe', 'Globe', 28, '#ffffff', 'none', true],
  // White like the rest: the halo holds white at 4.76:1 over a white picture,
  // and held the amber and green these three were drawn in at 2.7:1.
  ['wand-sparkles', 'WandSparkles', 28, '#ffffff', 'none', true],
  ['lock-keyhole', 'LockKeyhole', 28, '#ffffff', 'none', true],
  ['link-2', 'Link2', 28, '#ffffff', 'none', true],
  // On the coral disc, which is their ground: no halo.
  ['repeat-2', 'Repeat2', 26, '#050505', 'none', false],
  ['globe', 'Globe', 26, '#050505', 'none', false],
  ['lock', 'Lock', 26, '#050505', 'none', false],
  ['layers', 'Layers', 26, '#050505', 'none', false],
  // Back (each platform's shape) and the sound control, where they stand on the
  // top shade with no surface of their own (`components/viewer-top-control.tsx`).
  ['chevron-left', 'ChevronLeft', 24, '#ffffff', 'none', true],
  ['arrow-left', 'ArrowLeft', 24, '#ffffff', 'none', true],
  ['volume-2', 'Volume2', 24, '#ffffff', 'none', true],
  ['volume-x', 'VolumeX', 24, '#ffffff', 'none', true],
];
// How far the halo stands out from the glyph's own stroke, in points, at every
// size. The halo is drawn in the glyph's scaled group, so its stroke is divided
// by that scale: drawn at one width it was 1.2 pt round Back (24), 1.4 pt round
// the rail's glyphs (28) and 1.5 pt round Save and Comment (30), a quarter
// heavier on the rail than at the top of the same screen.
const HALO_OVERHANG = 1.2;
const lines = [];
for (const [file, name, size, color, fill, shadow] of variants) {
  const source = await fs.readFile(path.join(root, `node_modules/lucide-react-native/dist/esm/icons/${file}.mjs`), 'utf8');
  let nodes;
  vm.runInNewContext(source.replace(/^import .*$/mg, '').replace(/^export .*$/mg, ''), {
    createLucideIcon: (_, value) => { nodes = value; },
  });
  const shape = nodes.map(([tag, attrs]) => `<${tag} ${Object.entries(attrs).filter(([key]) => key !== 'key').map(([key, value]) => `${key}="${value}"`).join(' ')} />`).join('');
  // Padding carries the halo's overhang without clipping it.
  const pad = 3;
  const side = size + pad * 2;
  const group = (stroke, paint, weight, dy) => `<g transform="translate(${pad},${pad + dy}) scale(${size / 24})" stroke="${stroke}" fill="${paint}" stroke-width="${weight}" stroke-linecap="round" stroke-linejoin="round">${shape}</g>`;
  // The halo is CENTRED on the glyph (dy 0), not dropped below it. It used to be
  // 3.6 wide at dy 1.5, which put (3.6 - 2.2) / 2 = 0.7 pt of dark on each side
  // and then shifted the whole thing down 1.5 pt — so the top of every stroke had
  // 0.7 - 1.5 = none at all, and a white glyph over a pale picture lost its top
  // edge (the sticker sheets and the KAAPI KADA board, 2026-11-29). Centred, it
  // is HALO_OVERHANG all the way round: (4.6 - 2.2) / 2 = 1.2 pt at 24.
  //
  // The opacity was never the problem: black at 0.55 over white composites to
  // 0.45, a relative luminance of 0.171, which is 4.76:1 against white — above
  // the 4.5:1 floor `hig-type-and-contrast.test.ts` holds type to. Only the
  // geometry was wrong. On dark media the halo is invisible either way, so
  // nothing there changes.
  const haloWeight = 2.2 + (HALO_OVERHANG * 2) / (size / 24);
  // The halo's alpha is the group's, not each stroke's: stroked at 0.55 each,
  // two strokes crossing (the globe's lines, the wand's sparkles, an arrowhead)
  // were dark twice over, blots in an even rim (max review of PR 1057, finding 17).
  const halo = shadow ? `<g opacity="0.55">${group('#000000', fill === 'none' ? 'none' : '#000000', haloWeight, 0)}</g>` : '';
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="${side}" height="${side}">${halo}${group(color, fill, 2.2, 0)}</svg>`;
  const id = `${file}-${color.replace(/[^a-z0-9]/gi, '')}-${shadow ? 'shadow' : 'plain'}`;
  for (const scale of [1, 2, 3, 4]) {
    await sharp(Buffer.from(svg), { density: 72 * scale }).png().toFile(path.join(output, `${id}${scale === 1 ? '' : `@${scale}x`}.png`));
  }
  const key = [name, size, color, fill, 2.2, shadow].join('|');
  lines.push(`  ${JSON.stringify(key)}: require('../assets/reel-icons/${id}.png'),`);
}
await fs.writeFile(path.join(root, 'lib/reel-icon-assets.ts'), `// Generated by scripts/generate-reel-icons.mjs from the pinned Lucide package.\n// Lucide ISC license: assets/reel-icons/LICENSE.\nexport const reelIconAssets: Record<string, number> = {\n${lines.join('\n')}\n};\n`);
await fs.copyFile(path.join(root, 'node_modules/lucide-react-native/LICENSE'), path.join(output, 'LICENSE'));
