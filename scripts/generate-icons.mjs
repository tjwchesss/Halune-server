// Generates the Halune icon set (PNG + ICO) from one original vector drawing:
// a little red stick-figure with a tiny head, two little black eyes and a huge round chest.
// Run with: npm run icons
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import sharp from 'sharp';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const root = path.resolve(__dirname, '..');
const iconsDir = path.join(root, 'build', 'icons');
const publicDir = path.join(root, 'client', 'public');

const BODY_PATH =
  'M 256 190 C 342 190 410 238 412 308 C 414 384 348 430 256 430 C 164 430 98 384 100 308 C 102 238 170 190 256 190 Z';

const SVG = `<svg xmlns="http://www.w3.org/2000/svg" width="512" height="512" viewBox="0 0 512 512">
  <defs>
    <linearGradient id="bg" x1="0" y1="0" x2="1" y2="1">
      <stop offset="0" stop-color="#ffffff"/>
      <stop offset="0.55" stop-color="#faf5f6"/>
      <stop offset="1" stop-color="#efe4e7"/>
    </linearGradient>
    <radialGradient id="bgGlow" cx="0.28" cy="0.18" r="0.85">
      <stop offset="0" stop-color="#ffffff" stop-opacity="0.95"/>
      <stop offset="1" stop-color="#ffffff" stop-opacity="0"/>
    </radialGradient>
    <filter id="groundShadow" x="-40%" y="-300%" width="180%" height="700%">
      <feGaussianBlur stdDeviation="9"/>
    </filter>
    <filter id="figShadow" x="-30%" y="-30%" width="160%" height="180%">
      <feDropShadow dx="0" dy="10" stdDeviation="12" flood-color="#7c0c17" flood-opacity="0.32"/>
    </filter>
    <filter id="soft2" x="-30%" y="-60%" width="160%" height="220%">
      <feGaussianBlur stdDeviation="2.4"/>
    </filter>
    <filter id="soft6" x="-40%" y="-60%" width="180%" height="220%">
      <feGaussianBlur stdDeviation="7"/>
    </filter>
    <linearGradient id="body" x1="128" y1="188" x2="392" y2="432" gradientUnits="userSpaceOnUse">
      <stop offset="0" stop-color="#ff9a8a"/>
      <stop offset="0.24" stop-color="#ff5a50"/>
      <stop offset="0.52" stop-color="#e5202e"/>
      <stop offset="0.8" stop-color="#c11424"/>
      <stop offset="1" stop-color="#8d0b19"/>
    </linearGradient>
    <radialGradient id="head" cx="0.36" cy="0.3" r="0.8">
      <stop offset="0" stop-color="#ffb7a8"/>
      <stop offset="0.5" stop-color="#ff5a50"/>
      <stop offset="1" stop-color="#d61c2a"/>
    </radialGradient>
    <radialGradient id="shine" cx="0" cy="0" r="1" gradientUnits="userSpaceOnUse" gradientTransform="translate(198 250) rotate(-22) scale(150 82)">
      <stop offset="0" stop-color="#ffffff" stop-opacity="0.6"/>
      <stop offset="0.55" stop-color="#ffffff" stop-opacity="0.16"/>
      <stop offset="1" stop-color="#ffffff" stop-opacity="0"/>
    </radialGradient>
    <radialGradient id="rimShade" cx="0" cy="0" r="1" gradientUnits="userSpaceOnUse" gradientTransform="translate(336 424) scale(190 92)">
      <stop offset="0" stop-color="#4d050d" stop-opacity="0.55"/>
      <stop offset="1" stop-color="#4d050d" stop-opacity="0"/>
    </radialGradient>
    <linearGradient id="floorGlow" x1="0" y1="0" x2="0" y2="1">
      <stop offset="0" stop-color="#ff8a7a" stop-opacity="0"/>
      <stop offset="1" stop-color="#ff8a7a" stop-opacity="0.16"/>
    </linearGradient>
    <clipPath id="bodyClip">
      <path d="${BODY_PATH}"/>
    </clipPath>
  </defs>

  <!-- White rounded-square tile with soft depth -->
  <rect x="14" y="14" width="484" height="484" rx="112" fill="url(#bg)"/>
  <rect x="14" y="14" width="484" height="484" rx="112" fill="url(#bgGlow)"/>
  <rect x="14" y="14" width="484" height="484" rx="112" fill="url(#floorGlow)"/>
  <rect x="16.5" y="16.5" width="479" height="479" rx="109.5" fill="none" stroke="#ffffff" stroke-opacity="0.95" stroke-width="3"/>
  <rect x="15" y="15" width="482" height="482" rx="111" fill="none" stroke="#1b1020" stroke-opacity="0.10" stroke-width="2.5"/>

  <!-- Ground shadow -->
  <ellipse cx="256" cy="488" rx="150" ry="13" fill="#8f1220" opacity="0.28" filter="url(#groundShadow)"/>

  <!-- Stick legs + feet -->
  <g stroke="#b81624" stroke-width="28" stroke-linecap="round" fill="none">
    <path d="M 208 414 L 186 468"/>
    <path d="M 304 414 L 326 468"/>
  </g>
  <ellipse cx="180" cy="474" rx="30" ry="15" fill="#8d0b19"/>
  <ellipse cx="332" cy="474" rx="30" ry="15" fill="#8d0b19"/>

  <!-- Stick arms + hands -->
  <g stroke="#c11b29" stroke-width="26" stroke-linecap="round" fill="none">
    <path d="M 152 264 L 76 338"/>
    <path d="M 360 264 L 436 338"/>
  </g>
  <circle cx="70" cy="344" r="18" fill="#c11b29"/>
  <circle cx="442" cy="344" r="18" fill="#c11b29"/>
  <ellipse cx="66" cy="338" rx="7" ry="4" fill="#ffffff" opacity="0.28" transform="rotate(-40 66 338)" filter="url(#soft2)"/>
  <ellipse cx="438" cy="338" rx="7" ry="4" fill="#ffffff" opacity="0.28" transform="rotate(40 438 338)" filter="url(#soft2)"/>

  <!-- Massive round chest / body -->
  <g filter="url(#figShadow)">
    <path d="${BODY_PATH}" fill="url(#body)"/>
  </g>
  <g clip-path="url(#bodyClip)">
    <ellipse cx="198" cy="250" rx="150" ry="84" fill="url(#shine)" transform="rotate(-22 198 250)"/>
    <ellipse cx="336" cy="424" rx="190" ry="92" fill="url(#rimShade)"/>
    <ellipse cx="206" cy="230" rx="58" ry="13" fill="#ffffff" opacity="0.5" transform="rotate(-16 206 230)" filter="url(#soft2)"/>
    <ellipse cx="264" cy="220" rx="13" ry="6" fill="#ffffff" opacity="0.8" transform="rotate(-18 264 220)"/>
    <path d="M 118 342 C 164 402 218 416 262 416 C 314 416 372 396 404 340" fill="none" stroke="#ffb3a8" stroke-opacity="0.4" stroke-width="5" stroke-linecap="round" filter="url(#soft2)"/>
    <path d="M 176 222 C 204 198 232 194 260 198" fill="none" stroke="#ffe1da" stroke-opacity="0.55" stroke-width="4" stroke-linecap="round" filter="url(#soft2)"/>
  </g>

  <!-- Tiny neck + tiny head -->
  <rect x="243" y="170" width="26" height="30" rx="12" fill="#c11b29"/>
  <circle cx="256" cy="142" r="40" fill="url(#head)" filter="url(#figShadow)"/>
  <ellipse cx="240" cy="122" rx="18" ry="8" fill="#ffffff" opacity="0.42" transform="rotate(-24 240 122)" filter="url(#soft2)"/>

  <!-- Two little black eyes -->
  <circle cx="241" cy="143" r="7.2" fill="#150b10"/>
  <circle cx="271" cy="143" r="7.2" fill="#150b10"/>
  <circle cx="238.6" cy="140.4" r="1.9" fill="#ffffff" opacity="0.85"/>
  <circle cx="268.6" cy="140.4" r="1.9" fill="#ffffff" opacity="0.85"/>
</svg>`;

function buildIco(pngs) {
  // pngs: array of { size, buffer }
  const header = Buffer.alloc(6);
  header.writeUInt16LE(0, 0); // reserved
  header.writeUInt16LE(1, 2); // type: icon
  header.writeUInt16LE(pngs.length, 4);
  const entries = [];
  let offset = 6 + 16 * pngs.length;
  for (const { size, buffer } of pngs) {
    const entry = Buffer.alloc(16);
    entry.writeUInt8(size >= 256 ? 0 : size, 0);
    entry.writeUInt8(size >= 256 ? 0 : size, 1);
    entry.writeUInt8(0, 2); // palette colors
    entry.writeUInt8(0, 3); // reserved
    entry.writeUInt16LE(1, 4); // color planes
    entry.writeUInt16LE(32, 6); // bits per pixel
    entry.writeUInt32LE(buffer.length, 8);
    entry.writeUInt32LE(offset, 12);
    entries.push(entry);
    offset += buffer.length;
  }
  return Buffer.concat([header, ...entries, ...pngs.map((p) => p.buffer)]);
}

async function main() {
  fs.mkdirSync(iconsDir, { recursive: true });
  fs.mkdirSync(publicDir, { recursive: true });
  const sizes = [16, 32, 48, 64, 128, 256, 512];
  const pngs = new Map();
  const svgBuffer = Buffer.from(SVG);
  for (const size of sizes) {
    const buffer = await sharp(svgBuffer, { density: 384 }).resize(size, size).png({ compressionLevel: 9 }).toBuffer();
    pngs.set(size, buffer);
    fs.writeFileSync(path.join(iconsDir, `halune-${size}.png`), buffer);
  }

  const ico = buildIco([16, 32, 48, 64, 128, 256].map((size) => ({ size, buffer: pngs.get(size) })));
  fs.writeFileSync(path.join(root, 'build', 'icon.ico'), ico);
  fs.writeFileSync(path.join(publicDir, 'favicon.ico'), buildIco([16, 32, 48].map((size) => ({ size, buffer: pngs.get(size) }))));
  fs.writeFileSync(path.join(publicDir, 'favicon-16.png'), pngs.get(16));
  fs.writeFileSync(path.join(publicDir, 'favicon-32.png'), pngs.get(32));
  fs.writeFileSync(path.join(publicDir, 'apple-touch-icon.png'), pngs.get(256));
  fs.writeFileSync(path.join(publicDir, 'logo-512.png'), pngs.get(512));
  fs.writeFileSync(path.join(publicDir, 'logo-256.png'), pngs.get(256));
  fs.writeFileSync(path.join(publicDir, 'logo-64.png'), pngs.get(64));
  fs.writeFileSync(path.join(publicDir, 'logo.svg'), SVG);
  fs.writeFileSync(path.join(root, 'build', 'icon.png'), pngs.get(512));
  fs.writeFileSync(path.join(root, 'build', 'icon.svg'), SVG);

  console.log('Halune icons written:');
  console.log('  build/icon.ico (16, 32, 48, 64, 128, 256)');
  console.log('  build/icons/halune-{16,32,48,64,128,256,512}.png');
  console.log('  client/public/favicon.ico, favicon-*.png, apple-touch-icon.png, logo-*.png, logo.svg');
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
