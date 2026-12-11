// AudioMuse-AI plugin for Aurral (plugin API 1).
// Aurral imports this file and calls the functions the manifest declares.
// No packages: Node's built-ins and fetch only, so no build step is needed.

import { mkdir, readFile, rm, writeFile } from "node:fs/promises";
import path from "node:path";
import { AudioMuse, AudioMuseError, parseWeights } from "./lib/audiomuse.js";
import { Aurral, buildIndex, loadIndex } from "./lib/aurral.js";
import { baseTitle, normalize } from "./lib/match.js";

const RADIO_TIMEOUT_MS = 2300;
const PENDING_FILE = "analysis-pending.json";
const MAX_ANALYSIS_TRACKS = 10;

const MESSAGE_MAX = 500;

const log = (...args) => console.log("[audiomuse]", ...args);

// Aurral refuses an answer whose message is longer than 500 characters, and a
// refused answer counts against the plugin, so every message is cut to fit.
export function fitMessage(lines) {
  const kept = [];
  let length = 0;
  for (let index = 0; index < lines.length; index += 1) {
    const added = (kept.length ? 1 : 0) + lines[index].length;
    const isLast = index === lines.length - 1;
    // Leave room to say how many lines didn't fit.
    const reserve = isLast ? 0 : `\nAnd ${lines.length - index} more.`.length;
    if (kept.length && length + added + reserve > MESSAGE_MAX) {
      kept.push(`And ${lines.length - index} more.`);
      break;
    }
    kept.push(lines[index]);
    length += added;
  }
  const text = kept.join("\n");
  return text.length <= MESSAGE_MAX ? text : `${text.slice(0, MESSAGE_MAX - 1)}…`;
}

function playlistSize(settings) {
  const value = Math.trunc(Number(settings?.playlistSize));
  if (!Number.isFinite(value) || value <= 0) return 25;
  return Math.max(5, Math.min(100, value));
}

function songName(track) {
  return track.artist ? `${track.title} by ${track.artist}` : track.title;
}

// Turns AudioMuse-AI neighbours into Library track ids, in AudioMuse-AI's order,
// without repeats and without the excluded ids.
export function toLibraryIds(neighbours, matcher, { exclude = [], limit = Infinity } = {}) {
  const seen = new Set(exclude.map(Number));
  const ids = [];
  let missing = 0;
  for (const row of neighbours) {
    const id = matcher.find({ title: row.title, artist: row.author, album: row.album });
    if (id == null) {
      missing += 1;
      continue;
    }
    if (seen.has(id)) continue;
    seen.add(id);
    ids.push(id);
    if (ids.length >= limit) break;
  }
  return { ids, missing };
}

// Finds the AudioMuse-AI item for a Library track: same base title, shared artist.
async function findItem(audiomuse, track) {
  const rows = await audiomuse.search(`${track.artist ?? ""} ${track.title}`.trim(), 15);
  const title = baseTitle(track.title);
  const artist = normalize(track.artist);
  const album = normalize(track.album);
  const sameTitle = rows.filter((row) => baseTitle(row.title) === title);
  const sameArtist = sameTitle.filter(
    (row) => !artist || normalize(row.author).includes(artist) || artist.includes(normalize(row.author)),
  );
  const pool = sameArtist.length ? sameArtist : [];
  return pool.find((row) => album && normalize(row.album) === album) ?? pool[0] ?? null;
}

const round = (value, digits = 2) =>
  Number.isFinite(Number(value)) ? Number(Number(value).toFixed(digits)) : null;

export function describeScore(track, score) {
  const parts = [];
  const tempo = round(score.tempo, 0);
  if (tempo) parts.push(`${tempo} BPM`);
  if (score.key) parts.push(`${score.key}${score.scale ? ` ${score.scale}` : ""}`);
  const energy = round(score.energy);
  if (energy !== null) parts.push(`energy ${energy}`);
  const moods = parseWeights(score.other_features)
    .slice(0, 3)
    .map(([name, weight]) => `${name} ${round(weight)}`);
  const tags = parseWeights(score.mood_vector)
    .slice(0, 4)
    .map(([name]) => name);
  let line = `${songName(track)}: ${parts.join(", ") || "no tempo or key"}`;
  if (moods.length) line += `. Mood: ${moods.join(", ")}`;
  if (tags.length) line += `. Sounds like: ${tags.join(", ")}`;
  return `${line}.`;
}

async function pending(dataFolder) {
  const raw = await readFile(path.join(dataFolder, PENDING_FILE), "utf8").catch(() => null);
  if (!raw) return null;
  try {
    return JSON.parse(raw);
  } catch {
    return null;
  }
}

async function getIndex(api, dataFolder, { build = false } = {}) {
  const existing = await loadIndex(dataFolder).catch((error) => {
    log("couldn't read the Library index:", error.message);
    return null;
  });
  if (existing || !build) return existing;
  return buildIndex(new Aurral(api), dataFolder);
}

export default {
  async test({ settings, api, dataFolder }) {
    const audiomuse = new AudioMuse(settings);
    const version = await audiomuse.version();
    let indexNote = "";
    if (api) {
      const index = await getIndex(api, dataFolder);
      indexNote = index
        ? ` The Library index has ${index.size} songs.`
        : " The Library index builds within 15 minutes of turning the plugin on.";
    }
    return { message: `Connected to AudioMuse-AI ${version}.${indexNote}` };
  },

  actions: {
    async analysis({ settings, tracks }) {
      const audiomuse = new AudioMuse(settings);
      const chosen = (tracks ?? []).filter((track) => track?.title).slice(0, MAX_ANALYSIS_TRACKS);
      if (!chosen.length) return { message: "Pick a song with a title." };
      const lines = [];
      for (const track of chosen) {
        const item = await findItem(audiomuse, track);
        if (!item) {
          lines.push(`${songName(track)}: AudioMuse-AI hasn't analysed it yet.`);
          continue;
        }
        const score = await audiomuse.score(item.item_id);
        lines.push(
          score ? describeScore(track, score) : `${songName(track)}: AudioMuse-AI has no analysis for it.`,
        );
      }
      const extra = (tracks?.length ?? 0) - chosen.length;
      if (extra > 0) lines.push(`Showing the first ${MAX_ANALYSIS_TRACKS} songs.`);
      return { message: fitMessage(lines) };
    },

    async playlist({ settings, api, dataFolder, user, tracks }) {
      const seed = (tracks ?? []).find((track) => track?.title);
      if (!seed) return { message: "Pick a song with a title." };
      const size = playlistSize(settings);
      const audiomuse = new AudioMuse(settings);
      const neighbours = await audiomuse.similar(
        { title: seed.title, artist: seed.artist ?? "" },
        { n: size * 3, ignoreMood: settings.ignoreMood === true },
      );
      if (!neighbours.length) {
        return { message: fitMessage([`AudioMuse-AI hasn't analysed ${songName(seed)} yet, so it has nothing to compare.`]) };
      }
      const index = await getIndex(api, dataFolder, { build: true });
      const { ids, missing } = toLibraryIds(neighbours, index, { exclude: [seed.id], limit: size - 1 });
      if (!ids.length) {
        return {
          message: `None of the ${neighbours.length} songs AudioMuse-AI found are in your Aurral Library.`,
        };
      }
      const songs = [
        { id: seed.id, title: seed.title, artist: seed.artist, album: seed.album },
        ...ids.map((id) => index.track(id)),
      ];
      const aurral = new Aurral(api);
      const name = `Sonic: ${songName(seed)}`;
      const playlistId = await aurral.createPlaylist(name, songs);
      if (user?.role !== "admin" && user?.username) {
        await aurral.addMember(playlistId, user.username);
      }
      const skipped =
        missing === 1
          ? " 1 close match isn't in your Library."
          : missing > 1
            ? ` ${missing} close matches aren't in your Library.`
            : "";
      return { message: fitMessage([`Made "${name}" with ${songs.length} songs.${skipped}`]) };
    },
  },

  async radio({ settings, api, dataFolder, seed, count }) {
    const index = await getIndex(api, dataFolder);
    if (!index) {
      log("radio: no Library index yet, leaving radio to Aurral");
      return null;
    }
    const track = index.track(seed?.trackId);
    if (!track) {
      log(`radio: track ${seed?.trackId} isn't in the Library index yet`);
      return null;
    }
    const want = Math.max(1, Math.min(500, Math.trunc(count) || 25));
    let neighbours;
    try {
      neighbours = await new AudioMuse(settings).similar(
        { title: track.title, artist: track.artist ?? "" },
        { n: Math.min(500, want * 2), ignoreMood: settings.ignoreMood === true, timeoutMs: RADIO_TIMEOUT_MS },
      );
    } catch (error) {
      // Aurral plays its own radio when this one fails; a slow or offline
      // AudioMuse-AI shouldn't count against the plugin.
      log("radio:", error.message);
      return null;
    }
    const { ids } = toLibraryIds(neighbours, index, { exclude: [track.id], limit: want });
    return ids.length ? { trackIds: ids } : null;
  },

  events: {
    async "download.finished"({ settings, dataFolder, track }) {
      if (settings.analyzeDownloads !== true) return;
      await mkdir(dataFolder, { recursive: true });
      const previous = await pending(dataFolder);
      await writeFile(
        path.join(dataFolder, PENDING_FILE),
        JSON.stringify({ since: previous?.since ?? Date.now(), count: (previous?.count ?? 0) + 1, last: track?.title ?? null }),
      );
    },
  },

  async scheduled({ settings, api, dataFolder }) {
    if (api) {
      const index = await buildIndex(new Aurral(api), dataFolder);
      log(`Library index rebuilt with ${index.size} songs`);
    }
    const waiting = await pending(dataFolder);
    if (!waiting) return;
    if (settings.analyzeDownloads !== true) {
      await rm(path.join(dataFolder, PENDING_FILE), { force: true });
      return;
    }
    try {
      const answer = await new AudioMuse(settings).startAnalysis();
      await rm(path.join(dataFolder, PENDING_FILE), { force: true });
      log(`asked AudioMuse-AI to analyse ${waiting.count} new downloads (task ${answer?.task_id ?? "?"})`);
    } catch (error) {
      // Busy or offline: keep the flag and try on the next run.
      if (!(error instanceof AudioMuseError)) throw error;
      log("analysis not started, will try next run:", error.message);
    }
  },
};
