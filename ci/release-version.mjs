// Prints the dotenv lines the release jobs use, after checking that the tag,
// package.json and audiomuse/manifest.json all carry the same version.
// Usage (CI): node ci/release-version.mjs > release.env

import { readFile } from "node:fs/promises";

const readJson = async (file) => JSON.parse(await readFile(file, "utf8"));
const pkg = await readJson("package.json");
const manifest = await readJson("audiomuse/manifest.json");
const tag = process.env.CI_COMMIT_TAG ?? "";
const tagVersion = tag.replace(/^v/, "");

const problems = [];
if (!tag) problems.push("CI_COMMIT_TAG is empty: this job only runs for release tags");
if (tagVersion !== pkg.version) problems.push(`tag ${tag} != package.json version ${pkg.version}`);
if (tagVersion !== manifest.version) problems.push(`tag ${tag} != manifest.json version ${manifest.version}`);
if (problems.length) {
  console.error(`Version mismatch, bump package.json and audiomuse/manifest.json before tagging:\n- ${problems.join("\n- ")}`);
  process.exit(1);
}

console.log(`PLUGIN_ID=${manifest.id}`);
console.log(`PLUGIN_VERSION=${pkg.version}`);
console.log(`PLUGIN_ZIP=${pkg.name}-${pkg.version}.zip`);
