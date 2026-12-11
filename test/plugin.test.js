import assert from "node:assert/strict";
import { mkdtemp, readFile, rm, stat } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { after, before, beforeEach, describe, test } from "node:test";
import plugin from "../audiomuse/index.js";
import { AudioMuse } from "../audiomuse/lib/audiomuse.js";
import { forgetIndex } from "../audiomuse/lib/aurral.js";
import { fakeAudioMuse, fakeAurral } from "./fakes.js";

let audiomuse;
let aurral;
let dataFolder;
let base;

const admin = { id: 1, username: "zach", role: "admin" };
const listener = { id: 2, username: "listener", role: "user" };

before(async () => {
  audiomuse = await fakeAudioMuse();
  aurral = await fakeAurral();
});

after(async () => {
  await audiomuse.close();
  await aurral.close();
});

beforeEach(async () => {
  dataFolder = await mkdtemp(path.join(tmpdir(), "audiomuse-plugin-"));
  forgetIndex();
  audiomuse.requests.length = 0;
  aurral.requests.length = 0;
  aurral.playlists.length = 0;
  aurral.memberAttempts = 0;
  base = {
    settings: { url: audiomuse.url, apiToken: "secret", server: "", playlistSize: 5, ignoreMood: false, analyzeDownloads: false },
    libraryFolder: "/music",
    dataFolder,
    api: { url: `${aurral.url}/api`, key: "plugin-key" },
  };
});

describe("test", () => {
  test("reports the AudioMuse-AI version and the index state", async () => {
    const answer = await plugin.test(base);
    assert.match(answer.message, /Connected to AudioMuse-AI v1\.0\.3/);
    assert.match(answer.message, /builds within 15 minutes/);
    assert.equal(audiomuse.requests[0].headers.authorization, "Bearer secret");
  });

  test("explains a wrong token", async () => {
    await assert.rejects(plugin.test({ ...base, settings: { ...base.settings, apiToken: "nope" } }), /refused the API token/);
  });

  test("explains a missing token", async () => {
    await assert.rejects(plugin.test({ ...base, settings: { ...base.settings, apiToken: "" } }), /needs an API token/);
  });

  test("explains an unreachable server", async () => {
    await assert.rejects(plugin.test({ ...base, settings: { ...base.settings, url: "http://127.0.0.1:9" } }), /can't be reached/);
  });
});

describe("AudioMuse client", () => {
  test("sends the media server name with every read when set", async () => {
    const client = new AudioMuse({ url: `${audiomuse.url}/`, apiToken: "secret", server: "Jellyfin" });
    await client.similar({ title: "Midnight City", artist: "M83" }, { n: 3, ignoreMood: true });
    const request = audiomuse.requests.at(-1);
    assert.equal(request.query.server, "Jellyfin");
    assert.equal(request.query.mood_similarity, "false");
    assert.equal(request.query.n, "3");
  });

  test("a song AudioMuse-AI doesn't know gives no neighbours", async () => {
    const client = new AudioMuse(base.settings);
    assert.deepEqual(await client.similar({ title: "Unknown", artist: "Nobody" }), []);
  });

  test("adds http:// to a bare host", () => {
    assert.equal(new AudioMuse({ url: "audiomuse.lan:8000/" }).base, "http://audiomuse.lan:8000");
  });
});

describe("scheduled", () => {
  test("pages through the Library into the index", async () => {
    await plugin.scheduled(base);
    const file = JSON.parse(await readFile(path.join(dataFolder, "library-index.json"), "utf8"));
    assert.equal(file.tracks.length, 7);
    assert.deepEqual(file.tracks[0], [1, "Midnight City", "M83", "Hurry Up, We're Dreaming"]);
    const pages = aurral.requests.filter((r) => r.path === "/api/library");
    assert.deepEqual(pages.map((r) => r.query.page), ["1", "2", "3"]);
    assert.equal(pages[0].query.kind, "tracks");
    assert.equal(pages[0].query.availableOnly, "true");
  });

  test("asks AudioMuse-AI to analyse after downloads when turned on", async () => {
    const settings = { ...base.settings, analyzeDownloads: true };
    await plugin.events["download.finished"]({ ...base, settings, event: "download.finished", track: { title: "Kids" }, source: "plugin:x" });
    await plugin.events["download.finished"]({ ...base, settings, event: "download.finished", track: { title: "Wait" }, source: "plugin:x" });
    await plugin.scheduled({ ...base, settings });
    const starts = audiomuse.requests.filter((r) => r.path === "/api/analysis/start");
    assert.equal(starts.length, 1);
    await assert.rejects(stat(path.join(dataFolder, "analysis-pending.json")));
    await plugin.scheduled({ ...base, settings });
    assert.equal(audiomuse.requests.filter((r) => r.path === "/api/analysis/start").length, 1);
  });

  test("ignores downloads while the setting is off", async () => {
    await plugin.events["download.finished"]({ ...base, event: "download.finished", track: { title: "Kids" }, source: null });
    await plugin.scheduled(base);
    assert.equal(audiomuse.requests.filter((r) => r.path === "/api/analysis/start").length, 0);
  });
});

describe("radio", () => {
  test("leaves radio to Aurral before the index exists", async () => {
    assert.equal(await plugin.radio({ ...base, user: admin, seed: { trackId: 1 }, count: 10 }), null);
  });

  test("returns Library tracks that sound like the seed, in AudioMuse-AI's order", async () => {
    await plugin.scheduled(base);
    const answer = await plugin.radio({ ...base, user: admin, seed: { trackId: 1 }, count: 10 });
    assert.deepEqual(answer, { trackIds: [5, 6, 3] });
    const similar = audiomuse.requests.find((r) => r.path === "/api/similar_tracks");
    assert.equal(similar.query.title, "Midnight City");
    assert.equal(similar.query.artist, "M83");
    assert.equal(similar.query.n, "20");
  });

  test("respects count", async () => {
    await plugin.scheduled(base);
    const answer = await plugin.radio({ ...base, user: admin, seed: { trackId: 1 }, count: 2 });
    assert.deepEqual(answer, { trackIds: [5, 6] });
  });

  test("leaves radio to Aurral when AudioMuse-AI doesn't know the song", async () => {
    await plugin.scheduled(base);
    assert.equal(await plugin.radio({ ...base, user: admin, seed: { trackId: 7 }, count: 10 }), null);
  });

  test("leaves radio to Aurral when AudioMuse-AI is down", async () => {
    await plugin.scheduled(base);
    const down = await fakeAudioMuse({ down: true });
    try {
      const settings = { ...base.settings, url: down.url };
      assert.equal(await plugin.radio({ ...base, settings, user: admin, seed: { trackId: 1 }, count: 10 }), null);
    } finally {
      await down.close();
    }
  });
});

describe("actions", () => {
  const seed = { id: 1, path: "/music/m83/midnight.flac", title: "Midnight City", artist: "M83", album: "Hurry Up, We're Dreaming", durationMs: 243000, mbid: null, trackNumber: 1, discNumber: 1 };

  test("sonic analysis describes tempo, key, energy and mood", async () => {
    const answer = await plugin.actions.analysis({ ...base, user: admin, tracks: [seed, { ...seed, id: 7, title: "Dancing On My Own", artist: "Robyn" }] });
    const [first, second] = answer.message.split("\n");
    assert.equal(
      first,
      "Midnight City by M83: 105 BPM, C# minor, energy 0.73. Mood: happy 0.62, danceable 0.45, party 0.3. Sounds like: electronic, synthpop, indie, pop.",
    );
    assert.equal(second, "Dancing On My Own by Robyn: AudioMuse-AI hasn't analysed it yet.");
  });

  test("sonic playlist builds the index, pins Library tracks and leaves admins as they are", async () => {
    const answer = await plugin.actions.playlist({ ...base, user: admin, tracks: [seed] });
    assert.equal(answer.message, 'Made "Sonic: Midnight City by M83" with 4 songs. 1 close match isn\'t in your Library.');
    const [created] = aurral.playlists;
    assert.equal(created.name, "Sonic: Midnight City by M83");
    assert.equal(created.downloadMissing, false);
    assert.deepEqual(
      created.tracks.map((t) => t.libraryTrackId),
      ["1", "5", "6", "3"],
    );
    assert.equal(aurral.memberAttempts, 0);
  });

  test("sonic playlist adds a regular user as a member once the playlist exists", async () => {
    await plugin.actions.playlist({ ...base, user: listener, tracks: [seed] });
    assert.equal(aurral.memberAttempts, 2);
    const member = aurral.requests.filter((r) => r.path.endsWith("/members")).at(-1);
    assert.deepEqual(member.body, { username: "listener" });
  });

  test("sonic playlist says when AudioMuse-AI doesn't know the song", async () => {
    const answer = await plugin.actions.playlist({ ...base, user: admin, tracks: [{ ...seed, id: 7, title: "Dancing On My Own", artist: "Robyn" }] });
    assert.match(answer.message, /hasn't analysed Dancing On My Own by Robyn/);
    assert.equal(aurral.playlists.length, 0);
  });
});

after(async () => {
  if (dataFolder) await rm(dataFolder, { recursive: true, force: true });
});
