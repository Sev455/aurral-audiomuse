// Checks that manifest.json and index.js agree, the way Aurral does when it
// loads the plugin: every declared capability needs its function, ids and keys
// use the characters Aurral accepts, and the version matches package.json.
// Usage: node scripts/check-manifest.js

import { readFile } from "node:fs/promises";
import path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

const root = path.dirname(path.dirname(fileURLToPath(import.meta.url)));
const folder = path.join(root, "audiomuse");
const manifest = JSON.parse(await readFile(path.join(folder, "manifest.json"), "utf8"));
const pkg = JSON.parse(await readFile(path.join(root, "package.json"), "utf8"));
const plugin = (await import(pathToFileURL(path.join(folder, "index.js")).href)).default;

const problems = [];
const need = (ok, message) => ok || problems.push(message);
const isFn = (value) => typeof value === "function";

need(/^[a-z0-9][a-z0-9-]{0,62}$/.test(manifest.id), "id: lowercase letters, numbers, or -");
need(manifest.id === path.basename(folder), `id "${manifest.id}" must match the folder name`);
need(manifest.api === 1, "api must be 1");
need(manifest.version === pkg.version, `manifest version ${manifest.version} != package.json ${pkg.version}`);
need(String(manifest.repository).startsWith("https://"), "repository must be an https link");
need((manifest.description ?? "").length <= 300, "description is longer than 300 characters");
for (const setting of manifest.settings ?? []) {
  need(/^[a-zA-Z][a-zA-Z0-9_-]{0,39}$/.test(setting.key), `setting key ${setting.key}`);
  need(["text", "password", "number", "boolean"].includes(setting.type), `setting type ${setting.type}`);
  need(setting.label.length <= 60, `setting label ${setting.key} is over 60 characters`);
  need(!setting.help || setting.help.length <= 300, `setting help ${setting.key} is over 300 characters`);
  need(!setting.placeholder || setting.placeholder.length <= 60, `placeholder ${setting.key} is over 60`);
}
if (manifest.test) need(isFn(plugin.test), "test: true but test isn't exported");
for (const action of manifest.actions ?? []) {
  need(action.label.length <= 40, `action label ${action.id} is over 40 characters`);
  need(isFn(plugin.actions?.[action.id]), `actions.${action.id} isn't exported`);
}
for (const event of manifest.events ?? []) need(isFn(plugin.events?.[event]), `events["${event}"] isn't exported`);
if (manifest.radio) need(isFn(plugin.radio), "radio: true but radio isn't exported");
if (manifest.schedule) need(isFn(plugin.scheduled), "schedule set but scheduled isn't exported");
need((manifest.uses ?? []).length <= 10, "uses has more than 10 entries");

if (problems.length) {
  console.error(`manifest.json has ${problems.length} problem(s):\n- ${problems.join("\n- ")}`);
  process.exit(1);
}
console.log(`manifest.json ok: ${manifest.name} ${manifest.version}`);
