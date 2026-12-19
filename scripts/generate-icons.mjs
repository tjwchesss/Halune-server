// Generates the Halune icon set (PNG + ICO + SVG wrapper) from the circular
// logo master at build/logo-source.png.
// Run with: npm run icons
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import sharp from 'sharp';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const root = path.resolve(__dirname, '..');
const iconsDir = path.join(root, 'build', 'icons');
const publicDir = path.join(root, 'client', 'public');
const SOURCE = path.join(root, 'build', 'logo-source.png');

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

function svgWrapper(pngBuffer) {
  const b64 = pngBuffer.toString('base64');
  return `<svg xmlns="http://www.w3.org/2000/svg" width="512" height="512" viewBox="0 0 512 512">
  <image href="data:image/png;base64,${b64}" x="0" y="0" width="512" height="512" preserveAspectRatio="xMidYMid meet"/>
</svg>
`;
}

// Solid dark background so phones never show white corners around the round logo.
const DARK_BG = { r: 11, g: 12, b: 16, alpha: 1 };

async function main() {
  fs.mkdirSync(iconsDir, { recursive: true });
  fs.mkdirSync(publicDir, { recursive: true });
  const sizes = [16, 32, 48, 64, 128, 256, 512];
  const pngs = new Map();
  const solidPngs = new Map();
  for (const size of sizes) {
    const buffer = await sharp(SOURCE).resize(size, size, { fit: 'contain', background: { r: 0, g: 0, b: 0, alpha: 0 } }).png({ compressionLevel: 9 }).toBuffer();
    pngs.set(size, buffer);
    const solid = await sharp(SOURCE).resize(size, size, { fit: 'contain', background: DARK_BG }).flatten({ background: DARK_BG }).png({ compressionLevel: 9 }).toBuffer();
    solidPngs.set(size, solid);
    fs.writeFileSync(path.join(iconsDir, `halune-${size}.png`), buffer);
  }

  const ico = buildIco([16, 32, 48, 64, 128, 256].map((size) => ({ size, buffer: pngs.get(size) })));
  fs.writeFileSync(path.join(root, 'build', 'icon.ico'), ico);
  fs.writeFileSync(path.join(publicDir, 'favicon.ico'), buildIco([16, 32, 48].map((size) => ({ size, buffer: pngs.get(size) }))));
  fs.writeFileSync(path.join(publicDir, 'favicon-16.png'), pngs.get(16));
  fs.writeFileSync(path.join(publicDir, 'favicon-32.png'), pngs.get(32));
  // Phone home screen and notification icons use the solid dark background (no white corners).
  fs.writeFileSync(path.join(publicDir, 'apple-touch-icon.png'), solidPngs.get(256));
  fs.writeFileSync(path.join(publicDir, 'logo-512.png'), solidPngs.get(512));
  fs.writeFileSync(path.join(publicDir, 'logo-256.png'), solidPngs.get(256));
  fs.writeFileSync(path.join(publicDir, 'logo-64.png'), pngs.get(64));
  // Phone app icons: 192px for the home screen and a maskable 512px icon on a solid background.
  const logo192 = await sharp(SOURCE).resize(192, 192, { fit: 'contain', background: DARK_BG }).flatten({ background: DARK_BG }).png({ compressionLevel: 9 }).toBuffer();
  fs.writeFileSync(path.join(publicDir, 'logo-192.png'), logo192);
  const maskableInner = await sharp(SOURCE).resize(384, 384, { fit: 'contain', background: { r: 0, g: 0, b: 0, alpha: 0 } }).png().toBuffer();
  const maskable = await sharp({ create: { width: 512, height: 512, channels: 4, background: { r: 11, g: 12, b: 16, alpha: 1 } } })
    .composite([{ input: maskableInner, gravity: 'center' }])
    .png({ compressionLevel: 9 })
    .toBuffer();
  fs.writeFileSync(path.join(publicDir, 'logo-maskable-512.png'), maskable);
  const svg = svgWrapper(pngs.get(256));
  fs.writeFileSync(path.join(publicDir, 'logo.svg'), svg);
  fs.writeFileSync(path.join(root, 'build', 'icon.png'), pngs.get(512));
  fs.writeFileSync(path.join(root, 'build', 'icon.svg'), svg);

  console.log('Halune icons written:');
  console.log('  build/icon.ico (16, 32, 48, 64, 128, 256)');
  console.log('  build/icons/halune-{16,32,48,64,128,256,512}.png');
  console.log('  client/public/favicon.ico, favicon-*.png, apple-touch-icon.png, logo-*.png, logo.svg');
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
