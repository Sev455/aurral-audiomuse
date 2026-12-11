// Checks a release zip the way Aurral will use it: every entry sits inside one
// audiomuse/ folder, the zip is under Aurral's 20 MB limit, and the plugin
// loads from an unpacked copy outside the repo with every capability the
// manifest declares. Loading from outside the repo proves index.js needs no
// packages, because Aurral installs none.
// Usage: node ci/verify-zip.mjs dist/aurral-audiomuse-X.Y.Z.zip

import { mkdir, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { pathToFileURL } from "node:url";
import { crc32, inflateRawSync } from "node:zlib";

const MAX_BYTES = 20 * 1024 * 1024;
const FOLDER = "audiomuse";
const file = process.argv[2];
if (!file) throw new Error("usage: node ci/verify-zip.mjs <zip>");

function fail(message) {
  console.error(`verify-zip: ${message}`);
  process.exit(1);
}

const zip = await readFile(file);
if (zip.length > MAX_BYTES) fail(`${file} is ${zip.length} bytes; Aurral refuses plugins over 20 MB`);

// End of central directory: the last 0x06054b50 signature.
let eocd = -1;
for (let i = zip.length - 22; i >= Math.max(0, zip.length - 22 - 0xffff); i--) {
  if (zip.readUInt32LE(i) === 0x06054b50) {
    eocd = i;
    break;
  }
}
if (eocd < 0) fail("not a zip file (no end of central directory)");
const count = zip.readUInt16LE(eocd + 10);
let pos = zip.readUInt32LE(eocd + 16);

const out = await mkdtemp(path.join(tmpdir(), "aurral-plugin-"));
const names = [];
for (let n = 0; n < count; n++) {
  if (zip.readUInt32LE(pos) !== 0x02014b50) fail("broken central directory");
  const method = zip.readUInt16LE(pos + 10);
  const crc = zip.readUInt32LE(pos + 16);
  const packedSize = zip.readUInt32LE(pos + 20);
  const nameLength = zip.readUInt16LE(pos + 28);
  const extraLength = zip.readUInt16LE(pos + 30);
  const commentLength = zip.readUInt16LE(pos + 32);
  const localOffset = zip.readUInt32LE(pos + 42);
  const name = zip.toString("utf8", pos + 46, pos + 46 + nameLength);
  pos += 46 + nameLength + extraLength + commentLength;

  const normalized = path.posix.normalize(name);
  if (path.posix.isAbsolute(normalized) || normalized.startsWith("..") || name.includes("\\"))
    fail(`unsafe path in zip: ${name}`);
  if (!normalized.startsWith(`${FOLDER}/`)) fail(`${name} is outside the ${FOLDER}/ folder`);
  if (name.endsWith("/")) continue;

  const dataStart =
    localOffset + 30 + zip.readUInt16LE(localOffset + 26) + zip.readUInt16LE(localOffset + 28);
  const packed = zip.subarray(dataStart, dataStart + packedSize);
  let data;
  if (method === 0) data = packed;
  else if (method === 8) data = inflateRawSync(packed);
  else fail(`${name} uses compression method ${method}; Aurral reads stored or deflated entries`);
  if (crc32(data) !== crc) fail(`${name} fails its CRC check`);

  const target = path.join(out, normalized);
  await mkdir(path.dirname(target), { recursive: true });
  await writeFile(target, data);
  names.push(normalized);
}

for (const required of ["manifest.json", "index.js"]) {
  if (!names.includes(`${FOLDER}/${required}`)) fail(`zip has no ${FOLDER}/${required}`);
}

const folder = path.join(out, FOLDER);
const manifest = JSON.parse(await readFile(path.join(folder, "manifest.json"), "utf8"));
if (manifest.id !== FOLDER) fail(`manifest id ${manifest.id} must match the folder name ${FOLDER}`);
if (process.env.PLUGIN_VERSION && manifest.version !== process.env.PLUGIN_VERSION)
  fail(`zip holds version ${manifest.version}, expected ${process.env.PLUGIN_VERSION}`);

let plugin;
try {
  plugin = (await import(pathToFileURL(path.join(folder, "index.js")).href)).default;
} catch (error) {
  fail(`the plugin doesn't load from the unpacked zip:\n${error.stack}`);
}
if (!plugin || typeof plugin !== "object") fail("index.js has no default export object");

const missing = [];
const need = (value, label) => typeof value === "function" || missing.push(label);
if (manifest.test) need(plugin.test, "test");
for (const action of manifest.actions ?? []) need(plugin.actions?.[action.id], `actions.${action.id}`);
for (const event of manifest.events ?? []) need(plugin.events?.[event], `events["${event}"]`);
if (manifest.downloadSource) need(plugin.downloadSource?.download, "downloadSource.download");
if (manifest.importList) need(plugin.importList?.fetch, "importList.fetch");
if (manifest.radio) need(plugin.radio, "radio");
if (manifest.schedule) need(plugin.scheduled, "scheduled");
if (missing.length) fail(`the zipped plugin is missing: ${missing.join(", ")}`);

await rm(out, { recursive: true, force: true });
console.log(`${file}: ${names.length} files in ${FOLDER}/, ${zip.length} bytes, loads with every declared capability`);
