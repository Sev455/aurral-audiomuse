# aurral-audiomuse

An [Aurral](https://github.com/lklynet/aurral) plugin that brings sonic analysis from
[AudioMuse-AI](https://github.com/NeptuneHub/AudioMuse-AI) into Aurral.

This is a native Aurral plugin (plugin API 1), not a patch or a sidecar. Aurral loads it
from `<data dir>/plugins/audiomuse` and calls it through its typed plugin capabilities.
It talks to AudioMuse-AI over AudioMuse-AI's HTTP API and to Aurral over Aurral's public API.

## What it adds

| Where in Aurral | What it does |
| --- | --- |
| **Song radio** | Radio started from a Library song plays songs AudioMuse-AI says sound like it, in AudioMuse-AI's order. When AudioMuse-AI doesn't know the song, is slow or is down, Aurral plays its own radio as usual. |
| **Track menu: Sonic analysis** | Shows each selected song's tempo, key, energy, top moods (happy, sad, danceable, party, relaxed, aggressive) and the styles AudioMuse-AI hears. Up to 10 songs at a time. |
| **Track menu: Sonic playlist from song** | Makes an Aurral playlist named `Sonic: <song> by <artist>` from the song plus the closest-sounding songs in your Library. Runs in the background. |
| **Schedule (every 6 hours)** | Refreshes the plugin's Library index (see [How songs are matched](#how-songs-are-matched)). With **Analyze new downloads** on, also asks AudioMuse-AI to analyse its recent albums after Aurral filed new downloads. |
| **Test button** | Checks the URL and token and shows AudioMuse-AI's version and the index size. |

## Requirements

- Aurral with plugins (plugin API 1). Plugins are in beta in Aurral, so a future Aurral release can need an update here.
- AudioMuse-AI v1.x that has analysed the same music Aurral plays, through Jellyfin, Navidrome, Plex, Emby or Lyrion. Matching is by title and artist, so both apps have to see the same tags.
- AudioMuse-AI's `API_TOKEN`, unless AudioMuse-AI runs with authentication off. See AudioMuse-AI's [AUTH.md](https://github.com/NeptuneHub/AudioMuse-AI/blob/main/docs/AUTH.md).
- Aurral has to be able to reach AudioMuse-AI's web container (port 8000 by default).

## Install

**From the link (recommended).** In Aurral, open **Settings > Plugins**, paste
`https://github.com/Sev455/aurral-audiomuse` and install **AudioMuse-AI**. Aurral uses the
latest release's `.zip`, or the default branch when there is no release. **Update** on the
plugin's page fetches the link again.

> The repository is private. Aurral downloads plugins without GitHub credentials, so either
> make the repository public or use the manual install below.

**By hand.** Copy the `audiomuse` folder into the `plugins` folder of Aurral's data folder,
so you have `<data dir>/plugins/audiomuse/manifest.json`. In Docker that is
`/config/plugins/audiomuse`. Then open **Settings > Plugins**.

```sh
# from a release zip
unzip aurral-audiomuse-0.1.0.zip -d /path/to/aurral/config/plugins/
# or from a checkout
cp -r audiomuse /path/to/aurral/config/plugins/
```

Then, on the plugin's page:

1. Fill in the settings below and press **Test**.
2. Turn the plugin on. Aurral shows that it asks for **Admin access** to Aurral's API; it
   needs that to read your Library and to make playlists.
3. Wait for the first index build. It runs within 15 minutes of turning the plugin on.
   **Test** shows how many songs it has. Radio uses Aurral's own radio until then.

## Settings

| Setting | Required | What it does |
| --- | --- | --- |
| AudioMuse-AI URL | Yes | AudioMuse-AI's web app, like `http://192.168.1.20:8000`. `http://` is added when left out. |
| API token | When auth is on | AudioMuse-AI's `API_TOKEN`, sent as `Authorization: Bearer <token>`. |
| Media server in AudioMuse-AI | No | Only when AudioMuse-AI analyses more than one media server: the server's name from its setup. Sent as `server=` on every call. |
| Songs per sonic playlist | No | 5 to 100. Empty means 25. |
| Match sound only, not mood | No | Off: AudioMuse-AI keeps mood close too (its default). On: sends `mood_similarity=false`. |
| Analyze new downloads | No | Off by default. On: after Aurral files downloads, the next scheduled run calls AudioMuse-AI's `POST /api/analysis/start`. If AudioMuse-AI is busy or down, it tries again on the next run. Your media server has to have scanned the new files first. |

Each capability (radio, both menu actions, the event, the schedule) can be turned off on its
own on the plugin's page.

## How songs are matched

AudioMuse-AI knows songs by its media server's item ids, and Aurral knows them by Library
track ids. The plugin joins them by title and artist:

- Titles are compared after folding case, accents and punctuation, and after dropping
  edition suffixes such as `(Remastered 2011)`, `- 2008 Remaster`, `[Live]` and `(feat. X)`.
  Parts of a real title, like `(Don't Fear) The Reaper`, stay.
- Artists match when they share a name, so `M83; Zola Jesus` matches `M83`.
- When several Library songs fit, the one with the exact same title wins, then the same album.

Song radio gets only a Library track id and has 2.5 seconds to answer, so the plugin keeps an
index of the Library (id, title, artist, album) in `<data dir>/plugin-data/audiomuse/library-index.json`.
It is rebuilt every 6 hours by paging `GET /api/library?kind=tracks` (100 songs per request).
Songs added since the last rebuild reach radio after the next one. **Sonic playlist from song**
builds the index first when it doesn't exist yet.

## AudioMuse-AI endpoints used

| Call | Used for |
| --- | --- |
| `GET /api/version` | Test button |
| `GET /api/similar_tracks?title=&artist=&n=` | Radio and sonic playlists |
| `GET /api/search_tracks?search_query=` | Finding a song's item id for Sonic analysis |
| `GET /external/get_score?id=` | Tempo, key, scale, energy, mood and style tags |
| `POST /api/analysis/start` | Analyze new downloads (only when turned on) |

## Things to know

- **Playlists belong to Aurral.** A plugin's API key acts as a system admin, so playlists it
  makes have no owner: admins see them, and the plugin adds a regular user who asked for one as
  a member. To keep one, rename it or copy its songs into your own playlist.
- **Aurral's message limit.** Aurral shows at most 500 characters from a menu action, so Sonic
  analysis on many songs ends with "And N more."
- **Trust.** Aurral doesn't sandbox plugins. This one reads only what the tables above list,
  keeps its index and a small flag file in its data folder, and writes nothing to AudioMuse-AI
  except the optional analysis start.

## Development

No dependencies and no build step: the `audiomuse` folder is the plugin. Node 22 or newer.

```sh
npm test            # unit and end-to-end tests against fake AudioMuse-AI and Aurral servers
npm run check       # checks manifest.json against index.js the way Aurral loads it
npm run package     # writes dist/aurral-audiomuse-<version>.zip for a release
```

Layout:

```
audiomuse/            the plugin folder Aurral installs
  manifest.json       capabilities and settings
  index.js            the functions Aurral calls
  lib/audiomuse.js    AudioMuse-AI client
  lib/aurral.js       Aurral API client and the Library index
  lib/match.js        title and artist matching
test/                 node:test suites and fake servers
scripts/              check-manifest.js, package.js
```

### Releases

Releases use semver tags (`v0.1.0`). To cut one: bump `version` in both `package.json` and
`audiomuse/manifest.json` (`npm run check` fails when they differ), run `npm test`,
`npm run check` and `npm run package`, tag `vX.Y.Z`, and attach
`dist/aurral-audiomuse-X.Y.Z.zip` to the release. Aurral installs the first `.zip` asset of the
latest release.

### GitLab CI

`.gitlab-ci.yml` does those steps on every `vX.Y.Z` tag pushed to a GitLab CE project: check,
test, package, verify the zip loads, upload the zip and its `.sha256` to the project's package
registry, and create the GitLab Release with both linked. The tag has to match the version in
`package.json` and `manifest.json`, or the build stops. Turn on the project's Package registry
before the first tag. The helpers live in `ci/`.

## License

MIT. AudioMuse-AI is AGPL-3.0 and Aurral is MIT; this plugin contains no code from either and
only calls their HTTP APIs.
