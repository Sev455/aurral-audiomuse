// Fake AudioMuse-AI and Aurral servers for the tests. Each records the requests
// it gets, so tests can check what the plugin sent.

import http from "node:http";

async function readBody(req) {
  const chunks = [];
  for await (const chunk of req) chunks.push(chunk);
  const text = Buffer.concat(chunks).toString("utf8");
  return text ? JSON.parse(text) : null;
}

async function serve(handler) {
  const requests = [];
  const server = http.createServer(async (req, res) => {
    const url = new URL(req.url, "http://localhost");
    const body = await readBody(req);
    const entry = { method: req.method, path: url.pathname, query: Object.fromEntries(url.searchParams), headers: req.headers, body };
    requests.push(entry);
    const answer = await handler(entry);
    const status = answer?.status ?? 200;
    res.writeHead(status, { "Content-Type": "application/json" });
    res.end(answer?.json === undefined ? "" : JSON.stringify(answer.json));
  });
  await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
  const { port } = server.address();
  return {
    url: `http://127.0.0.1:${port}`,
    requests,
    close: () => new Promise((resolve) => server.close(resolve)),
  };
}

export const LIBRARY = [
  { id: 1, title: "Midnight City", artistName: "M83", album: 10 },
  { id: 2, title: "Wait", artistName: "M83", album: 10 },
  { id: 3, title: "Intro (feat. Zola Jesus)", artistName: "M83", album: 10 },
  { id: 4, title: "Kids", artistName: "MGMT", album: 20 },
  { id: 5, title: "Electric Feel", artistName: "MGMT", album: 20 },
  { id: 6, title: "Time to Pretend - 2008 Remaster", artistName: "MGMT", album: 20 },
  { id: 7, title: "Dancing On My Own", artistName: "Robyn", album: 30 },
];
const ALBUMS = { 10: "Hurry Up, We're Dreaming", 20: "Oracular Spectacular", 30: "Body Talk" };

export async function fakeAurral({ pageSize = 3 } = {}) {
  const fake = await serve(({ method, path, query, headers, body }) => {
    if (headers["x-api-key"] !== "plugin-key") return { status: 401, json: { error: "Unauthorized" } };
    if (method === "GET" && path === "/api/library") {
      const page = Number(query.page);
      const slice = LIBRARY.slice((page - 1) * pageSize, page * pageSize);
      return {
        json: {
          kind: "tracks",
          page,
          pageSize: Number(query.pageSize),
          total: LIBRARY.length,
          hasMore: page * pageSize < LIBRARY.length,
          albums: [...new Set(slice.map((t) => t.album))].map((id) => ({ id, title: ALBUMS[id] })),
          tracks: slice.map((t) => ({ id: t.id, title: t.title, artistName: t.artistName, albums: [{ albumId: t.album, discNumber: 1, trackNumber: 1 }] })),
        },
      };
    }
    if (method === "POST" && path === "/api/playlists/static-playlists") {
      fake.playlists.push(body);
      return { json: { success: true, playlistId: "pl-1", queued: true, operationId: "op-1" } };
    }
    if (method === "POST" && path === "/api/playlists/static-playlists/pl-1/members") {
      fake.memberAttempts += 1;
      if (fake.memberAttempts < 2) return { status: 404, json: { error: "Playlist not found" } };
      return { json: { members: [{ username: body.username }] } };
    }
    return { status: 404, json: { error: "Not found" } };
  });
  fake.playlists = [];
  fake.memberAttempts = 0;
  return fake;
}

// AudioMuse-AI with a few analysed songs. Similar tracks for Midnight City include
// songs the Library has (with tag differences) and one it doesn't.
export async function fakeAudioMuse({ token = "secret", down = false } = {}) {
  const fake = await serve(({ method, path, query, headers }) => {
    if (down) return { status: 503, json: { error_message: "Service warming up" } };
    if (token && headers.authorization !== `Bearer ${token}`) return { status: 401, json: { error_message: "Authentication required" } };
    if (path === "/api/version") return { json: { app_version: "v1.0.3" } };
    if (path === "/api/similar_tracks") {
      if (query.title === "Midnight City" || query.item_id === "am-1") {
        return {
          json: [
            { item_id: "am-1", title: "Midnight City", author: "M83", album: "Hurry Up", distance: 0 },
            { item_id: "am-5", title: "Electric Feel", author: "MGMT", album: "Oracular Spectacular", distance: 0.1 },
            { item_id: "am-9", title: "Song Not In Aurral", author: "Nobody", album: "x", distance: 0.2 },
            { item_id: "am-6", title: "Time to Pretend", author: "MGMT", album: "Oracular Spectacular", distance: 0.3 },
            { item_id: "am-3", title: "Intro", author: "M83; Zola Jesus", album: "Hurry Up", distance: 0.4 },
            { item_id: "am-5b", title: "Electric Feel", author: "MGMT", album: "Live", distance: 0.5 },
          ],
        };
      }
      return { status: 404, json: { error_message: "Track not found in the database." } };
    }
    if (path === "/api/search_tracks") {
      if (/Midnight City/.test(query.search_query)) {
        return { json: [{ item_id: "am-1", title: "Midnight City", author: "M83", album: "Hurry Up" }] };
      }
      return { json: [] };
    }
    if (path === "/external/get_score" && query.id === "am-1") {
      return {
        json: {
          item_id: "am-1",
          title: "Midnight City",
          author: "M83",
          tempo: 105.2,
          key: "C#",
          scale: "minor",
          energy: 0.734,
          mood_vector: "electronic:0.61,synthpop:0.52,indie:0.33,pop:0.2,rock:0.1",
          other_features: "danceable:0.45,happy:0.62,party:0.3,relaxed:0.12,sad:0.21,aggressive:0.05",
        },
      };
    }
    if (method === "POST" && path === "/api/analysis/start") {
      return { status: 202, json: { task_id: "task-1", task_type: "main_analysis", status: "queued" } };
    }
    return { status: 404, json: { error_message: "Not found" } };
  });
  return fake;
}
