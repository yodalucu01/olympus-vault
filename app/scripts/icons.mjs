// Builds the app icons from the gold laurel wreath (assets/logo-source.jpg): crop the wreath to a square on pure black,
// then 512/256 PNGs, a multi-size .ico (PNG entries) and the header mark used inside the app.
import sharp from "sharp";
import { writeFileSync, mkdirSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { dirname, join } from "node:path";

const root = join(dirname(fileURLToPath(import.meta.url)), "..");
const src = join(root, "..", "assets", "logo-source.jpg");
mkdirSync(join(root, "build"), { recursive: true });
mkdirSync(join(root, "src", "renderer", "img"), { recursive: true });

// The wreath sits around (368, 655) in the 736×1308 source, about 680 px across.
const square = await sharp(src).extract({ left: 0, top: 288, width: 736, height: 736 })
  .linear(1.08, -6) // a touch more contrast: blacks go to pure black, gold stays bright
  .png().toBuffer();

const size = (n) => sharp(square).resize(n, n, { kernel: "lanczos3" }).png({ compressionLevel: 9 }).toBuffer();
writeFileSync(join(root, "build", "icon.png"), await size(512));
writeFileSync(join(root, "build", "icon-256.png"), await size(256));
writeFileSync(join(root, "src", "renderer", "img", "mark.png"), await size(192));
// A wide, soft backdrop for the lock screen (the full wreath, darkened at the edges by CSS).
writeFileSync(join(root, "src", "renderer", "img", "wreath.jpg"), await sharp(square).resize(900, 900).jpeg({ quality: 84 }).toBuffer());

// ICO with PNG entries (Windows Vista and newer read these).
const sizes = [16, 24, 32, 48, 64, 128, 256];
const pngs = await Promise.all(sizes.map(size));
const head = Buffer.alloc(6 + 16 * sizes.length);
head.writeUInt16LE(0, 0); head.writeUInt16LE(1, 2); head.writeUInt16LE(sizes.length, 4);
let off = head.length;
sizes.forEach((s, i) => {
  const e = 6 + 16 * i;
  head.writeUInt8(s >= 256 ? 0 : s, e); head.writeUInt8(s >= 256 ? 0 : s, e + 1);
  head.writeUInt8(0, e + 2); head.writeUInt8(0, e + 3); head.writeUInt16LE(1, e + 4); head.writeUInt16LE(32, e + 6);
  head.writeUInt32LE(pngs[i].length, e + 8); head.writeUInt32LE(off, e + 12); off += pngs[i].length;
});
writeFileSync(join(root, "build", "icon.ico"), Buffer.concat([head, ...pngs]));
console.log("icons: build/icon.png (512), build/icon-256.png, build/icon.ico (" + sizes.join("/") + "), src/renderer/img/mark.png, wreath.jpg");
