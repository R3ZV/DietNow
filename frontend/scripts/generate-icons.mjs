// A simple code-drawn sprout mark. No font, image tool or third-party dependency needed.
import { mkdirSync, writeFileSync } from 'node:fs';
import { deflateSync } from 'node:zlib';

const output = new URL('../public/icons/', import.meta.url);
mkdirSync(output, { recursive: true });

function crc32(bytes) {
  let crc = 0xffffffff;
  for (const byte of bytes) {
    crc ^= byte;
    for (let bit = 0; bit < 8; bit++) crc = (crc >>> 1) ^ ((crc & 1) ? 0xedb88320 : 0);
  }
  return (crc ^ 0xffffffff) >>> 0;
}

function chunk(type, data) {
  const name = Buffer.from(type);
  const length = Buffer.alloc(4);
  length.writeUInt32BE(data.length);
  const crc = Buffer.alloc(4);
  crc.writeUInt32BE(crc32(Buffer.concat([name, data])));
  return Buffer.concat([length, name, data, crc]);
}

function icon(size) {
  const pixels = Buffer.alloc(size * (1 + size * 3));
  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      const u = (x + .5) / size;
      const v = (y + .5) / size;
      // Entire sprout fits inside the central maskable safe circle.
      const left = ((u - .405) / .135) ** 2 + ((v - .405 + .55 * (u - .405)) / .075) ** 2 <= 1;
      const right = ((u - .595) / .135) ** 2 + ((v - .365 - .55 * (u - .595)) / .075) ** 2 <= 1;
      const stem = Math.abs(u - .5) < .023 && v > .41 && v < .66;
      const soil = ((u - .5) / .18) ** 2 + ((v - .685) / .025) ** 2 <= 1;
      const color = left || right || stem || soil ? [62, 207, 110] : [14, 21, 18];
      const index = y * (1 + size * 3) + 1 + x * 3;
      pixels.set(color, index);
    }
  }
  const header = Buffer.alloc(13);
  header.writeUInt32BE(size, 0);
  header.writeUInt32BE(size, 4);
  header[8] = 8;
  header[9] = 2; // RGB, opaque background for Apple and maskable icons.
  return Buffer.concat([
    Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]),
    chunk('IHDR', header), chunk('IDAT', deflateSync(pixels)), chunk('IEND', Buffer.alloc(0)),
  ]);
}

for (const [name, size] of [['icon-192.png', 192], ['icon-512.png', 512], ['maskable-512.png', 512], ['apple-touch-icon.png', 180]]) {
  writeFileSync(new URL(name, output), icon(size));
}
console.log('Generated DietNow app icons.');
