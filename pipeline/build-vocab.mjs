// Builds curriculum/vocab/core.json from the hand-curated lists in curriculum/vocab/*.tsv,
// enriched with JMdict (EDRDG, CC BY-SA 4.0, via jmdict-simplified) and JLPT levels
// (Jonathan Waller's lists, CC BY, via jamsinclair/open-anki-jlpt-decks, MIT).
// Downloads into data/raw/ (gitignored) when the files are missing.
//
//   node pipeline/build-vocab.mjs            build + report
//   node pipeline/build-vocab.mjs --gaps     also list common N5/N4 verbs and adjectives not yet curated
//
// TSV columns: word, reading, pri (1 learn first · 2 useful · 3 nice to have), note, hook, jmdict.
//   note: the sense we mean, shown instead of the JMdict gloss when present.
//   hook: starter mnemonic, English sound-alike + image (see CURRICULUM.md §3b).
//   jmdict: optional entry id, to pin the right entry when the automatic pick is wrong or ambiguous.
// Words starting with 〜 (counters, suffixes) and multi-word phrases are kept without a JMdict match.

import { execFileSync } from "node:child_process";
import { existsSync, mkdirSync, readFileSync, readdirSync, writeFileSync } from "node:fs";

const RELEASE = "3.6.2+20261201004531";
const RAW = "data/raw";
const SRC = "curriculum/vocab";
const OUT = "curriculum/vocab/core.json";
const JLPT_URL = "https://raw.githubusercontent.com/jamsinclair/open-anki-jlpt-decks/main/src";

function fetchTo(url, path) {
  console.log(`downloading ${url}`);
  execFileSync("curl", ["-sSfL", "-o", path, url]);
}

function jmdict() {
  const find = () => readdirSync(RAW).find((f) => /^jmdict-eng-\d/.test(f) && f.endsWith(".json"));
  if (!find()) {
    mkdirSync(RAW, { recursive: true });
    const tag = encodeURIComponent(RELEASE);
    fetchTo(`https://github.com/scriptin/jmdict-simplified/releases/download/${tag}/jmdict-eng-${tag}.json.tgz`, `${RAW}/jmdict-eng.tgz`);
    execFileSync("tar", ["-xzf", "jmdict-eng.tgz"], { cwd: RAW });
  }
  return JSON.parse(readFileSync(`${RAW}/${find()}`, "utf8")).words;
}

function jlptLevels() {
  mkdirSync(`${RAW}/jlpt`, { recursive: true });
  const byWord = new Map(); // "word|reading" and "word" → easiest level
  const lists = {};
  for (const n of [5, 4, 3]) {
    const path = `${RAW}/jlpt/n${n}.csv`;
    if (!existsSync(path)) fetchTo(`${JLPT_URL}/n${n}.csv`, path);
    lists[n] = [];
    for (const line of readFileSync(path, "utf8").split(/\r?\n/).slice(1)) {
      const m = line.match(/^([^,]*),([^,]*),("(?:[^"]|"")*"|[^,]*)/);
      if (!m) continue;
      const [, expr, reading, meaning] = m;
      lists[n].push({ expr, reading, meaning: meaning.replace(/^"|"$/g, "") });
      for (const key of [`${expr}|${reading}`, expr]) if (!byWord.has(key)) byWord.set(key, n);
    }
  }
  return { byWord, lists };
}

function readTsv(file) {
  const [header, ...rows] = readFileSync(`${SRC}/${file}`, "utf8").split(/\r?\n/).filter((l) => l.trim());
  const cols = header.split("\t");
  return rows.map((r, i) => {
    const vals = r.split("\t");
    const o = Object.fromEntries(cols.map((c, j) => [c, (vals[j] ?? "").trim()]));
    return { ...o, pri: Number(o.pri) || 3, cat: file.replace(/\.tsv$/, ""), line: i + 2 };
  });
}

const hasKanji = (s) => /[一-鿿々]/.test(s);
const POS_HINT = { verbs: /^v/, adjectives: /^adj/ };

function indexJmdict(words) {
  const idx = new Map();
  const add = (k, w) => (idx.get(k) ?? idx.set(k, []).get(k)).push(w);
  for (const w of words) {
    for (const k of w.kanji) add(k.text, w);
    for (const k of w.kana) add(k.text, w);
  }
  return idx;
}

function resolve(item, idx, byId) {
  if (item.jmdict) return byId.has(item.jmdict) ? { status: "ok", entry: byId.get(item.jmdict) } : { status: "missing" };
  if (item.word.startsWith("〜")) return { status: "skip" };
  let cands = (idx.get(item.word) ?? []).filter((w) => w.kana.some((k) => k.text === item.reading));
  if (!cands.length) return { status: "missing" };
  // A kana-only word should match an entry usually written in kana, or any entry if that's all there is.
  if (!hasKanji(item.word) && cands.length > 1) {
    const kanaFirst = cands.filter((w) => !w.kanji.length || w.sense.some((s) => s.misc.includes("uk")));
    if (kanaFirst.length) cands = kanaFirst;
  }
  if (cands.length > 1) {
    const common = cands.filter((w) => [...w.kanji, ...w.kana].some((k) => k.common));
    if (common.length) cands = common;
  }
  const hint = POS_HINT[item.cat];
  if (cands.length > 1 && hint) {
    const pos = cands.filter((w) => w.sense[0].partOfSpeech.some((p) => hint.test(p)));
    if (pos.length) cands = pos;
  }
  if (cands.length > 1 && item.note) {
    // Pick the entry whose first gloss shares a word with the note.
    const words = new Set(item.note.toLowerCase().match(/[a-z]+/g) ?? []);
    const hit = cands.filter((w) => (w.sense[0].gloss[0]?.text.toLowerCase().match(/[a-z]+/g) ?? []).some((g) => words.has(g)));
    if (hit.length) cands = hit;
  }
  return { status: cands.length > 1 ? "ambiguous" : "ok", entry: cands[0], cands };
}

const files = readdirSync(SRC).filter((f) => f.endsWith(".tsv")).sort();
const items = files.flatMap(readTsv);
const { byWord: jlpt, lists } = jlptLevels();
const dict = jmdict();
const idx = indexJmdict(dict);
const byId = new Map(dict.map((w) => [w.id, w]));

// JLPT lists sometimes use a different spelling (居る for いる), so try every form of the entry.
function jlptOf(it, e) {
  const forms = [it.word, ...(e ? [...e.kanji, ...e.kana].map((k) => k.text) : [])];
  const levels = forms.map((f) => jlpt.get(`${f}|${it.reading}`)).filter(Boolean);
  return levels.length ? Math.max(...levels) : (jlpt.get(it.word) ?? undefined);
}

const out = [];
const report = { missing: [], ambiguous: [], dupes: [] };
const seen = new Map();
for (const it of items) {
  const key = `${it.word}|${it.reading}`;
  if (seen.has(key)) report.dupes.push(`${key} (${seen.get(key)} and ${it.cat})`);
  seen.set(key, it.cat);

  const r = resolve(it, idx, byId);
  // Set phrases are expected to have no single dictionary entry.
  if (r.status === "missing" && (it.jmdict || (hasKanji(it.word) && it.cat !== "phrases"))) report.missing.push(`${it.cat}:${it.line} ${key}`);
  if (r.status === "ambiguous") report.ambiguous.push(`${it.cat}:${it.line} ${key} → ${r.cands.map((c) => c.id).join(", ")} (picked ${r.entry.id})`);
  const e = r.entry;
  const sense = e?.sense[0];
  out.push({
    id: key,
    word: it.word,
    reading: it.reading,
    cat: it.cat,
    pri: it.pri,
    gloss: it.note || sense?.gloss.slice(0, 3).map((g) => g.text).join("; ") || "",
    hook: it.hook || undefined,
    pos: sense?.partOfSpeech,
    jlpt: jlptOf(it, e),
    common: e ? [...e.kanji, ...e.kana].some((k) => k.common) : undefined,
    jmdict: e?.id,
  });
}

writeFileSync(
  OUT,
  JSON.stringify(
    {
      source: `Curated list; glosses/ids from JMdict (EDRDG, CC BY-SA 4.0) via jmdict-simplified ${RELEASE}; JLPT levels from Jonathan Waller's lists (CC BY)`,
      words: out,
    },
    null,
    0,
  ).replace(/\},\{/g, "},\n{"),
);

const count = (f) => out.filter(f).length;
console.log(`${out.length} items from ${files.length} files → ${OUT}`);
console.log(`  pri 1/2/3: ${count((w) => w.pri === 1)}/${count((w) => w.pri === 2)}/${count((w) => w.pri === 3)}`);
console.log(`  JLPT N5/N4/N3/none: ${count((w) => w.jlpt === 5)}/${count((w) => w.jlpt === 4)}/${count((w) => w.jlpt === 3)}/${count((w) => !w.jlpt)}`);
console.log(`  with hooks: ${count((w) => w.hook)}`);
for (const [k, v] of Object.entries(report)) if (v.length) console.log(`\n${k} (${v.length}):\n  ${v.join("\n  ")}`);

if (process.argv.includes("--gaps")) {
  // Common JLPT N5/N4 verbs and adjectives that aren't curated yet: candidates to add.
  const curated = new Set(items.flatMap((i) => [i.word, i.reading]));
  for (const n of [5, 4]) {
    const gaps = lists[n].filter((w) => {
      if (curated.has(w.expr)) return false;
      const e = (idx.get(w.expr) ?? []).find((x) => x.kana.some((k) => k.text === w.reading));
      return e && e.sense[0].partOfSpeech.some((p) => /^(v[15k]|vs-i|adj-[ina])/.test(p));
    });
    console.log(`\nN${n} verbs/adjectives not curated (${gaps.length}):`);
    console.log("  " + gaps.map((w) => `${w.expr}（${w.reading}）${w.meaning.split(",")[0]}`).join(" · "));
  }
}
