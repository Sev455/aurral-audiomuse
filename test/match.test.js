import assert from "node:assert/strict";
import { test } from "node:test";
import { artistNames, baseTitle, LibraryMatcher, normalize } from "../audiomuse/lib/match.js";
import { parseWeights } from "../audiomuse/lib/audiomuse.js";

test("normalize folds case, accents and punctuation", () => {
  assert.equal(normalize("Beyoncé — Déjà Vu!"), "beyonce deja vu");
  assert.equal(normalize("Simon & Garfunkel"), "simon and garfunkel");
});

test("baseTitle drops edition and feature suffixes but keeps real names", () => {
  for (const [input, expected] of [
    ["Time to Pretend - 2008 Remaster", "time to pretend"],
    ["Song (Remastered 2011)", "song"],
    ["Intro (feat. Zola Jesus)", "intro"],
    ["Song [Live]", "song"],
    ["(Don't Fear) The Reaper", "don t fear the reaper"],
    ["Hey Jude (1968)", "hey jude"],
    ["Love - Song", "love song"],
  ]) {
    assert.equal(baseTitle(input), expected, input);
  }
});

test("artistNames splits credits", () => {
  assert.deepEqual(artistNames("M83 feat. Zola Jesus"), ["m83", "zola jesus"]);
  assert.deepEqual(artistNames("A; B & C"), ["a", "b", "c"]);
});

test("LibraryMatcher needs the title and a shared artist, and prefers exact title then album", () => {
  const matcher = new LibraryMatcher([
    [1, "Kids", "MGMT", "Oracular Spectacular"],
    [2, "Kids - Live", "MGMT", "Live at Red Rocks"],
    [3, "Kids", "Kylie Minogue", "Light Years"],
    [4, "Kids (Remastered)", "MGMT", "Oracular Spectacular (Deluxe)"],
  ]);
  assert.equal(matcher.find({ title: "Kids", artist: "MGMT", album: "Oracular Spectacular" }), 1);
  assert.equal(matcher.find({ title: "Kids", artist: "Kylie Minogue & Robbie Williams" }), 3);
  assert.equal(matcher.find({ title: "Kids - Live", artist: "MGMT", album: "Live at Red Rocks" }), 2);
  assert.equal(matcher.find({ title: "Kids", artist: "Somebody Else" }), null);
  assert.equal(matcher.find({ title: "Other", artist: "MGMT" }), null);
  assert.deepEqual(matcher.track(3), { id: 3, title: "Kids", artist: "Kylie Minogue", album: "Light Years" });
});

test("parseWeights reads AudioMuse-AI's key:value lists, highest first", () => {
  assert.deepEqual(parseWeights("rock:0.2,indie:0.5,bad,:1"), [
    ["indie", 0.5],
    ["rock", 0.2],
  ]);
  assert.deepEqual(parseWeights(null), []);
  assert.deepEqual(parseWeights({ happy: 0.1, sad: "0.3" }), [
    ["sad", 0.3],
    ["happy", 0.1],
  ]);
});

test("fitMessage keeps messages within Aurral's 500 characters", async () => {
  const { fitMessage } = await import("../audiomuse/index.js");
  assert.equal(fitMessage(["one", "two"]), "one\ntwo");
  const lines = Array.from({ length: 10 }, (_, i) => `${i}: ${"x".repeat(150)}`);
  const text = fitMessage(lines);
  assert.ok(text.length <= 500, String(text.length));
  assert.match(text, /\nAnd 7 more\.$/);
  assert.equal(fitMessage(["y".repeat(800)]).length, 500);
});
