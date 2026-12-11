// Prints the GitLab release description: the annotated tag's message when the
// tag has one, else a default line, plus install steps for the zip.
// Usage (CI): node ci/release-notes.mjs > dist/release-notes.md

const version = process.env.PLUGIN_VERSION;
const zip = process.env.PLUGIN_ZIP;
const message = process.env.CI_COMMIT_TAG_MESSAGE?.trim();

console.log(`${message || `AudioMuse-AI plugin for Aurral ${version}.`}

## Install

Unzip \`${zip}\` into the \`plugins\` folder of Aurral's data folder, so you have
\`<data dir>/plugins/audiomuse/manifest.json\`, then open **Settings > Plugins** in Aurral,
fill in the plugin's settings and turn it on. \`${zip}.sha256\` holds the checksum.`);
