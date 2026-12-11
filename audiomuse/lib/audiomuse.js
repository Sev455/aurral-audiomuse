// A small client for the parts of AudioMuse-AI's HTTP API this plugin uses.
// Endpoints (AudioMuse-AI v1.x):
//   GET  /api/version                 authenticated version check
//   GET  /api/similar_tracks          neighbours by title+artist or item_id
//   GET  /api/search_tracks           analysed songs matching a text query
//   GET  /external/get_score          tempo, key, energy, mood for an item_id
//   POST /api/analysis/start          queue analysis of recent albums
// Machine callers authenticate with `Authorization: Bearer <API_TOKEN>`.

export class AudioMuseError extends Error {
  constructor(message, status = null) {
    super(message);
    this.name = "AudioMuseError";
    this.status = status;
  }
}

const DEFAULT_TIMEOUT_MS = 20_000;

export function baseUrl(settings) {
  const raw = String(settings?.url ?? "").trim();
  if (!raw) throw new AudioMuseError("Set the AudioMuse-AI URL on the plugin's page.");
  let url;
  try {
    url = new URL(/^https?:\/\//i.test(raw) ? raw : `http://${raw}`);
  } catch {
    throw new AudioMuseError(`"${raw}" is not a valid AudioMuse-AI URL.`);
  }
  return url.href.replace(/\/+$/, "");
}

async function readError(response) {
  const text = await response.text().catch(() => "");
  try {
    const body = JSON.parse(text);
    return body.error_message || body.message || body.error || text;
  } catch {
    return text.slice(0, 200);
  }
}

export class AudioMuse {
  constructor(settings, { fetchImpl = globalThis.fetch } = {}) {
    this.base = baseUrl(settings);
    this.token = String(settings?.apiToken ?? "").trim();
    this.server = String(settings?.server ?? "").trim();
    this.fetch = fetchImpl;
  }

  async request(path, { method = "GET", query = {}, body, timeoutMs = DEFAULT_TIMEOUT_MS } = {}) {
    const url = new URL(this.base + path);
    const params = { ...query };
    if (this.server && method === "GET") params.server = this.server;
    for (const [key, value] of Object.entries(params)) {
      if (value !== undefined && value !== null && value !== "") url.searchParams.set(key, String(value));
    }
    const headers = { Accept: "application/json" };
    if (this.token) headers.Authorization = `Bearer ${this.token}`;
    let payload;
    if (body !== undefined) {
      headers["Content-Type"] = "application/json";
      payload = JSON.stringify(this.server ? { server: this.server, ...body } : body);
    }
    let response;
    try {
      response = await this.fetch(url, {
        method,
        headers,
        body: payload,
        redirect: "manual",
        signal: AbortSignal.timeout(timeoutMs),
      });
    } catch (error) {
      const reason = error?.name === "TimeoutError" ? "didn't answer in time" : "can't be reached";
      throw new AudioMuseError(`AudioMuse-AI at ${this.base} ${reason}.`);
    }
    // A redirect here is AudioMuse-AI sending an unauthenticated caller to /login or /setup.
    if (response.status === 401 || (response.status >= 300 && response.status < 400)) {
      throw new AudioMuseError(
        this.token
          ? "AudioMuse-AI refused the API token. Check it matches API_TOKEN in AudioMuse-AI."
          : "AudioMuse-AI needs an API token. Set it on the plugin's page.",
        401,
      );
    }
    if (response.status === 404) return null;
    if (!response.ok) {
      const detail = await readError(response);
      throw new AudioMuseError(
        `AudioMuse-AI answered ${response.status}${detail ? `: ${detail}` : ""}`,
        response.status,
      );
    }
    const text = await response.text();
    try {
      return text ? JSON.parse(text) : null;
    } catch {
      throw new AudioMuseError(`AudioMuse-AI sent something other than JSON from ${path}.`);
    }
  }

  async version() {
    const answer = await this.request("/api/version", { timeoutMs: 10_000 });
    if (!answer || typeof answer.app_version !== "string") {
      throw new AudioMuseError(`${this.base} doesn't look like AudioMuse-AI.`);
    }
    return answer.app_version;
  }

  // Songs that sound like the seed. `seed` is { itemId } or { title, artist }.
  // Returns [] when AudioMuse-AI hasn't analysed the seed.
  async similar(seed, { n = 50, ignoreMood = false, timeoutMs } = {}) {
    const query = { n: Math.max(1, Math.min(500, Math.trunc(n))) };
    if (seed.itemId) query.item_id = seed.itemId;
    else {
      query.title = seed.title;
      query.artist = seed.artist;
    }
    if (ignoreMood) query.mood_similarity = "false";
    const answer = await this.request("/api/similar_tracks", { query, timeoutMs });
    return Array.isArray(answer) ? answer.filter((row) => row && row.title) : [];
  }

  async search(text, limit = 10) {
    const answer = await this.request("/api/search_tracks", {
      query: { search_query: text, start: 0, end: limit },
    });
    return Array.isArray(answer) ? answer.filter((row) => row && row.item_id) : [];
  }

  async score(itemId) {
    return this.request("/external/get_score", { query: { id: itemId } });
  }

  async startAnalysis() {
    return this.request("/api/analysis/start", { method: "POST", body: {}, timeoutMs: 30_000 });
  }
}

// "rock:0.54,indie:0.31" -> [["rock", 0.54], ["indie", 0.31]], highest first.
export function parseWeights(value) {
  if (!value) return [];
  if (typeof value === "object" && !Array.isArray(value)) {
    return Object.entries(value)
      .map(([key, weight]) => [key, Number(weight)])
      .filter(([, weight]) => Number.isFinite(weight))
      .sort((a, b) => b[1] - a[1]);
  }
  return String(value)
    .split(",")
    .map((pair) => {
      const at = pair.lastIndexOf(":");
      return at > 0 ? [pair.slice(0, at).trim(), Number(pair.slice(at + 1))] : null;
    })
    .filter((pair) => pair && pair[0] && Number.isFinite(pair[1]))
    .sort((a, b) => b[1] - a[1]);
}
