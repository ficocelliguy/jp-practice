// Validates curriculum/scenarios/*.yaml against the pattern list and the vocab dictionary.
//
//   node pipeline/check-scenes.mjs
//
// Checks: required fields, unique ids, pattern ids exist, every produce word ('word' or 'word|reading') is in curriculum/vocab/core.json
// (run build-vocab.mjs first), ≥2 verbs and ≥1 adjective in produce (not for free chats), ≥1 ladder pattern, reviews_from ids exist.
// Prints a summary table and exits non-zero on errors.

import { readFileSync, readdirSync } from "node:fs";
import { parse } from "yaml";

const DIR = "curriculum/scenarios";
const patterns = parse(readFileSync("curriculum/patterns.yaml", "utf8"));
const patternById = new Map(patterns.map((p) => [p.id, p]));
const vocab = JSON.parse(readFileSync("curriculum/vocab/core.json", "utf8")).words;
const byWord = new Map();
for (const w of vocab) (byWord.get(w.word) ?? byWord.set(w.word, []).get(w.word)).push(w);

const REQUIRED = ["id", "type", "stage", "title", "title_en", "place", "partner", "goal_en", "patterns", "produce", "recognize", "opening", "flow", "twists", "smalltalk"];
const isVerb = (w) => w.pos?.some((p) => /^v/.test(p)) || w.cat.startsWith("verbs");
const isAdj = (w) => w.pos?.some((p) => /^adj/.test(p)) || w.cat.startsWith("adjectives");

const files = readdirSync(DIR).filter((f) => f.endsWith(".yaml")).sort();
const scenes = files.map((f) => ({ file: f, ...parse(readFileSync(`${DIR}/${f}`, "utf8")) }));
const ids = new Set();
const errors = [];
const warnings = [];
const missingWords = new Map();

for (const s of scenes) {
  const where = s.file;
  for (const k of REQUIRED) if (s[k] == null) errors.push(`${where}: missing ${k}`);
  if (ids.has(s.id)) errors.push(`${where}: duplicate id ${s.id}`);
  ids.add(s.id);
  if (!["scene", "chat", "free"].includes(s.type)) errors.push(`${where}: type must be scene, chat or free`);
  // Free chats get their words from the learner's review pile each session, so produce stays empty.
  const free = s.type === "free";
  if (free && s.produce?.length) warnings.push(`${where}: free chats pick review words per session; produce is ignored`);
  // An unquoted "label: text" list item parses as a map; it has to be a string.
  for (const k of ["flow", "twists", "smalltalk", "recognize", "produce"])
    (s[k] ?? []).forEach((v, i) => typeof v !== "string" && errors.push(`${where}: ${k}[${i}] isn't a string (quote it): ${JSON.stringify(v)}`));

  for (const p of s.patterns ?? []) if (!patternById.has(p)) errors.push(`${where}: unknown pattern ${p}`);
  if (!(s.patterns ?? []).some((p) => patternById.get(p)?.rung)) warnings.push(`${where}: no ladder pattern`);

  const words = (s.produce ?? []).map((w) => {
    const [word, reading] = w.split("|");
    const hits = byWord.get(word) ?? [];
    const hit = reading ? hits.find((h) => h.reading === reading) : hits[0];
    if (!hit) (missingWords.get(w) ?? missingWords.set(w, []).get(w)).push(s.id);
    else if (!reading && hits.length > 1)
      warnings.push(`${where}: ${word} has ${hits.length} readings (${hits.map((h) => h.reading).join(", ")}); build-scenes picks by pri, write ${word}|<reading> to choose`);
    return hit;
  });
  const found = words.filter(Boolean);
  if (!free && found.filter(isVerb).length < 2) warnings.push(`${where}: fewer than 2 verbs in produce`);
  if (!free && found.filter(isAdj).length < 1) warnings.push(`${where}: no adjective in produce`);
  s._n = { produce: s.produce?.length ?? 0, verbs: found.filter(isVerb).length, adjs: found.filter(isAdj).length };
}
for (const s of scenes) for (const r of s.reviews_from ?? []) if (!ids.has(r)) errors.push(`${s.file}: reviews_from unknown id ${r}`);

console.log(`${scenes.length} scenes`);
for (const s of scenes) console.log(`  ${s.file.padEnd(28)} ${s.type.padEnd(5)} st${s.stage}  produce ${s._n.produce} (v${s._n.verbs} a${s._n.adjs})  ${s.title}`);
if (missingWords.size) {
  console.log(`\nproduce words not in the dictionary (${missingWords.size}):`);
  for (const [w, where] of missingWords) console.log(`  ${w}  ← ${where.join(", ")}`);
  errors.push(`${missingWords.size} produce words missing from the dictionary`);
}
if (warnings.length) console.log(`\nwarnings:\n  ${warnings.join("\n  ")}`);
if (errors.length) {
  console.log(`\nerrors:\n  ${errors.join("\n  ")}`);
  process.exit(1);
}
