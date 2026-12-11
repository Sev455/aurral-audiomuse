// Song matching between AudioMuse-AI (media server tags) and the Aurral Library.
// Both sides read the same files' tags, so a normalized title and artist match
// nearly always. Normalizing removes what differs between tag styles: case,
// accents, punctuation, "feat." credits, and edition suffixes like "(Remastered 2011)".

const EDITION_WORDS =
  /\b(remaster(ed)?|re-?master(ed)?|mono|stereo|deluxe|edition|version|mix|edit|live|demo|bonus|single|explicit|clean|anniversary|expanded)\b/;

export function normalize(value) {
  return String(value ?? "")
    .normalize("NFKD")
    .replace(/[̀-ͯ]/g, "")
    .toLowerCase()
    .replace(/&/g, " and ")
    .replace(/[^\p{L}\p{N}]+/gu, " ")
    .replace(/\s+/g, " ")
    .trim();
}

// "Song (Remastered 2011)" -> "Song", "Song - 2011 Remaster" -> "Song",
// "Song (feat. X)" -> "Song". Parts that are part of the name ("(Don't Fear) The Reaper") stay.
export function baseTitle(title) {
  let text = String(title ?? "");
  text = text.replace(/\s*[([{][^)\]}]*\b(feat|ft|featuring|with)\b\.?[^)\]}]*[)\]}]/gi, "");
  text = text.replace(/\s*[([{]([^)\]}]*)[)\]}]\s*$/g, (whole, inner) =>
    EDITION_WORDS.test(normalize(inner)) || /^\d{4}$/.test(inner.trim()) ? "" : whole,
  );
  text = text.replace(/\s+[-–—]\s+(.*)$/g, (whole, tail) =>
    EDITION_WORDS.test(normalize(tail)) ? "" : whole,
  );
  return normalize(text) || normalize(title);
}

// "A feat. B", "A & B", "A; B", "A, B" -> ["a", "b"]
export function artistNames(artist) {
  return String(artist ?? "")
    .split(/\s*(?:;|,|\/|&|\+|\bfeat\.?|\bft\.?|\bfeaturing\b|\bwith\b|\bx\b|\band\b)\s*/i)
    .map(normalize)
    .filter(Boolean);
}

function artistsOverlap(left, right) {
  const a = artistNames(left);
  const b = artistNames(right);
  if (!a.length || !b.length) return false;
  if (normalize(left) === normalize(right)) return true;
  return a.some((name) => b.includes(name));
}

// Library entries are [id, title, artist, album].
export class LibraryMatcher {
  constructor(entries = []) {
    this.byId = new Map();
    this.byTitle = new Map();
    for (const entry of entries) {
      const [id, title, artist, album] = entry;
      this.byId.set(id, { id, title, artist, album });
      const key = baseTitle(title);
      if (!key) continue;
      const list = this.byTitle.get(key);
      const item = { id, artist, album: normalize(album), exact: normalize(title) };
      if (list) list.push(item);
      else this.byTitle.set(key, [item]);
    }
  }

  get size() {
    return this.byId.size;
  }

  track(id) {
    return this.byId.get(Number(id)) ?? null;
  }

  // Returns the Library track id for a song, or null. A song needs the same
  // base title and a shared artist; ties go to the same exact title, then album.
  find({ title, artist, album }) {
    const candidates = this.byTitle.get(baseTitle(title));
    if (!candidates) return null;
    const sameArtist = candidates.filter((item) => artistsOverlap(item.artist, artist));
    if (!sameArtist.length) return null;
    const exactTitle = normalize(title);
    const albumKey = normalize(album);
    const score = (item) =>
      (item.exact === exactTitle ? 2 : 0) + (albumKey && item.album === albumKey ? 1 : 0);
    let best = sameArtist[0];
    for (const item of sameArtist) if (score(item) > score(best)) best = item;
    return best.id;
  }
}
