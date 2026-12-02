// Package apps/extension/dist as a zip the website serves itself:
//   apps/web/public/downloads/cdd-extension.zip   (+ extension.json: version, size)
// Run after `npm run build:extension` (or use `npm run package:extension`).
//
// Entry names always use forward slashes (a zip written with backslashes
// unpacks into a broken folder on many tools), and files sit at the zip root so
// the unzipped folder is the one to pick in "Load unpacked".
import { mkdirSync, readFileSync, readdirSync, statSync, writeFileSync } from "node:fs";
import { dirname, join, relative, resolve, sep } from "node:path";
import { fileURLToPath } from "node:url";
import { crc32, deflateRawSync } from "node:zlib";

const repo = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const dist = join(repo, "apps/extension/dist");
const outDir = join(repo, "apps/web/public/downloads");
const outZip = join(outDir, "cdd-extension.zip");

const files = [];
(function walk(dir) {
  for (const name of readdirSync(dir).sort()) {
    const p = join(dir, name);
    if (statSync(p).isDirectory()) walk(p);
    else files.push(p);
  }
})(dist);
if (!files.some((f) => relative(dist, f) === "manifest.json")) throw new Error("apps/extension/dist has no manifest.json: run `npm run build:extension` first");

// DOS date/time for "now"
const d = new Date();
const dosTime = (d.getHours() << 11) | (d.getMinutes() << 5) | (d.getSeconds() >> 1);
const dosDate = ((d.getFullYear() - 1980) << 9) | ((d.getMonth() + 1) << 5) | d.getDate();

const chunks = [];
const central = [];
let offset = 0;
for (const f of files) {
  const name = Buffer.from(relative(dist, f).split(sep).join("/"), "utf8");
  const data = readFileSync(f);
  const deflated = deflateRawSync(data, { level: 9 });
  const useDeflate = deflated.length < data.length;
  const body = useDeflate ? deflated : data;
  const crc = crc32(data) >>> 0;

  const local = Buffer.alloc(30);
  local.writeUInt32LE(0x04034b50, 0);
  local.writeUInt16LE(20, 4); // version needed
  local.writeUInt16LE(0x0800, 6); // UTF-8 names
  local.writeUInt16LE(useDeflate ? 8 : 0, 8);
  local.writeUInt16LE(dosTime, 10);
  local.writeUInt16LE(dosDate, 12);
  local.writeUInt32LE(crc, 14);
  local.writeUInt32LE(body.length, 18);
  local.writeUInt32LE(data.length, 22);
  local.writeUInt16LE(name.length, 26);
  local.writeUInt16LE(0, 28);
  chunks.push(local, name, body);

  const cen = Buffer.alloc(46);
  cen.writeUInt32LE(0x02014b50, 0);
  cen.writeUInt16LE(20, 4); // version made by
  cen.writeUInt16LE(20, 6);
  cen.writeUInt16LE(0x0800, 8);
  cen.writeUInt16LE(useDeflate ? 8 : 0, 10);
  cen.writeUInt16LE(dosTime, 12);
  cen.writeUInt16LE(dosDate, 14);
  cen.writeUInt32LE(crc, 16);
  cen.writeUInt32LE(body.length, 20);
  cen.writeUInt32LE(data.length, 24);
  cen.writeUInt16LE(name.length, 28);
  cen.writeUInt32LE(offset, 42);
  central.push(cen, name);
  offset += local.length + name.length + body.length;
}
const cenSize = central.reduce((n, b) => n + b.length, 0);
const end = Buffer.alloc(22);
end.writeUInt32LE(0x06054b50, 0);
end.writeUInt16LE(files.length, 8);
end.writeUInt16LE(files.length, 10);
end.writeUInt32LE(cenSize, 12);
end.writeUInt32LE(offset, 16);

const zip = Buffer.concat([...chunks, ...central, end]);
mkdirSync(outDir, { recursive: true });
writeFileSync(outZip, zip);
const version = JSON.parse(readFileSync(join(dist, "manifest.json"), "utf8")).version;
writeFileSync(join(outDir, "extension.json"), JSON.stringify({ version, bytes: zip.length }) + "\n");
console.log(`[package] cdd-extension.zip v${version}: ${files.length} files, ${(zip.length / 1e6).toFixed(1)} MB -> ${relative(repo, outZip)}`);
