// Aurral's public API, reached with the key Aurral gives plugins with `apiAccess`.
// The plugin keeps a small index of the Library (id, title, artist, album) in its
// data folder, because song radio gets only a Library track id and has to answer
// within Aurral's 2.5 second radio budget. The index is rebuilt on the plugin's
// 6-hour schedule, and on demand before a sonic playlist when it is missing.

import { mkdir, readFile, rename, stat, writeFile } from "node:fs/promises";
import path from "node:path";
import { LibraryMatcher } from "./match.js";

const INDEX_FILE = "library-index.json";
const PAGE_SIZE = 100;
const MAX_PAGES = 5000;

export class AurralError extends Error {
  constructor(message, status = null) {
    super(message);
    this.name = "AurralError";
    this.status = status;
  }
}

export class Aurral {
  constructor(api, { fetchImpl = globalThis.fetch } = {}) {
    if (!api?.url || !api?.key) {
      throw new AurralError("Aurral's API access is off. Turn it on on the plugin's page.");
    }
    this.base = String(api.url).replace(/\/+$/, "");
    this.key = api.key;
    this.fetch = fetchImpl;
  }

  async request(pathname, { method = "GET", query = {}, body, timeoutMs = 30_000 } = {}) {
    const url = new URL(this.base + pathname);
    for (const [key, value] of Object.entries(query)) {
      if (value !== undefined && value !== null) url.searchParams.set(key, String(value));
    }
    const headers = { "X-Api-Key": this.key, Accept: "application/json" };
    if (body !== undefined) headers["Content-Type"] = "application/json";
    const response = await this.fetch(url, {
      method,
      headers,
      body: body === undefined ? undefined : JSON.stringify(body),
      signal: AbortSignal.timeout(timeoutMs),
    });
    const text = await response.text();
    let json = null;
    try {
      json = text ? JSON.parse(text) : null;
    } catch {
      json = null;
    }
    if (!response.ok) {
      const detail = json?.message || json?.error || text.slice(0, 200);
      throw new AurralError(`Aurral answered ${response.status} on ${pathname}: ${detail}`, response.status);
    }
    return json;
  }

  // Every playable Library track as [id, title, artist, album].
  async libraryTracks() {
    const entries = [];
    for (let page = 1; page <= MAX_PAGES; page += 1) {
      const answer = await this.request("/library", {
        query: { kind: "tracks", pageSize: PAGE_SIZE, page, availableOnly: true, compact: true },
      });
      const albums = new Map((answer?.albums ?? []).map((album) => [album.id, album.title]));
      const tracks = answer?.tracks ?? answer?.items ?? [];
      for (const track of tracks) {
        if (!Number.isInteger(track?.id) || !track.title) continue;
        const albumId = track.albums?.[0]?.albumId;
        entries.push([track.id, track.title, track.artistName ?? null, albums.get(albumId) ?? null]);
      }
      if (!answer?.hasMore || tracks.length === 0) break;
    }
    return entries;
  }

  // Makes a static playlist of Library tracks. Aurral queues the creation, so the
  // id comes back before the playlist exists.
  async createPlaylist(name, tracks) {
    const answer = await this.request("/playlists/static-playlists", {
      method: "POST",
      body: {
        name,
        downloadMissing: false,
        tracks: tracks.map((track) => ({
          libraryTrackId: String(track.id),
          title: track.title,
          artist: track.artist,
          album: track.album,
        })),
      },
    });
    if (!answer?.playlistId) throw new AurralError("Aurral didn't return the new playlist's id.");
    return answer.playlistId;
  }

  // Plugin playlists belong to Aurral itself, which admins see and other users
  // don't, so a non-admin who asked for one is added as a member.
  async addMember(playlistId, username, { attempts = 10, waitMs = 1500, sleep = delay } = {}) {
    for (let attempt = 1; attempt <= attempts; attempt += 1) {
      try {
        await this.request(`/playlists/static-playlists/${encodeURIComponent(playlistId)}/members`, {
          method: "POST",
          body: { username },
        });
        return true;
      } catch (error) {
        // 404 until the queued creation finishes.
        if (!(error instanceof AurralError) || error.status !== 404 || attempt === attempts) throw error;
        await sleep(waitMs);
      }
    }
    return false;
  }
}

const delay = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

// In-memory copy of the index, kept while the plugin process lives (Aurral stops
// it after 5 idle minutes) and reloaded when the file changes.
let cached = { file: null, mtimeMs: 0, matcher: null };

export async function loadIndex(dataFolder) {
  const file = path.join(dataFolder, INDEX_FILE);
  const info = await stat(file).catch(() => null);
  if (!info) return null;
  if (cached.file === file && cached.mtimeMs === info.mtimeMs) return cached.matcher;
  const parsed = JSON.parse(await readFile(file, "utf8"));
  const matcher = new LibraryMatcher(Array.isArray(parsed?.tracks) ? parsed.tracks : []);
  matcher.builtAt = parsed?.builtAt ?? null;
  cached = { file, mtimeMs: info.mtimeMs, matcher };
  return matcher;
}

export async function buildIndex(aurral, dataFolder) {
  const tracks = await aurral.libraryTracks();
  await mkdir(dataFolder, { recursive: true });
  const file = path.join(dataFolder, INDEX_FILE);
  const temp = `${file}.${process.pid}.tmp`;
  await writeFile(temp, JSON.stringify({ builtAt: Date.now(), tracks }));
  await rename(temp, file);
  return loadIndex(dataFolder);
}

export function forgetIndex() {
  cached = { file: null, mtimeMs: 0, matcher: null };
}
