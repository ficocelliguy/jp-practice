// Builds app/src/data/kanji.json from KANJIDIC2 + KRADFILE (EDRDG, CC BY-SA 4.0, via jmdict-simplified)
// and KanjiVG (Ulrich Apel, CC BY-SA 3.0) for how kanji nest inside each other.
// Downloads into data/raw/ (gitignored) when the files are missing.
//
//   node pipeline/build-kanji.mjs
//
// Output: { kanji: { 語: {m, on, kun, s, g?, j?, f?, r, c} }, parts: { 汁: {g: "氵", m: "water"} } }
//   m meanings, on/kun readings, s strokes, g school grade, j old JLPT level (4 = easiest), f frequency rank,
//   r classical (Kangxi) radical number, c components from KRADFILE (smallest parts),
//   glyphs: meanings for tree pieces that aren't kanji (丿 → slash).
//   t KanjiVG tree of the larger pieces: a leaf is "口", a branch is ["吾", ...children].

import { execFileSync } from "node:child_process";
import { existsSync, mkdirSync, readFileSync, readdirSync, writeFileSync } from "node:fs";

const RELEASE = "3.6.2+20261201004531";
const KANJIVG_RELEASE = "20260714";
const RAW = "data/raw";
const OUT = "app/src/data/kanji.json";

function raw(name) {
  const find = () => readdirSync(RAW).find((f) => f.startsWith(`${name}-`) && f.endsWith(".json"));
  if (!find()) {
    mkdirSync(RAW, { recursive: true });
    const url = `https://github.com/scriptin/jmdict-simplified/releases/download/${encodeURIComponent(RELEASE)}/${name}-${encodeURIComponent(RELEASE)}.json.tgz`;
    console.log(`downloading ${url}`);
    execFileSync("curl", ["-sSfL", "-o", `${RAW}/${name}.tgz`, url]);
    execFileSync("tar", ["-xzf", `${name}.tgz`], { cwd: RAW });
  }
  return JSON.parse(readFileSync(`${RAW}/${find()}`, "utf8"));
}

function kanjivgXml() {
  const file = `${RAW}/kanjivg-${KANJIVG_RELEASE}.xml`;
  if (!existsSync(file)) {
    const url = `https://github.com/KanjiVG/kanjivg/releases/download/r${KANJIVG_RELEASE}/kanjivg-${KANJIVG_RELEASE}.xml.gz`;
    console.log(`downloading ${url}`);
    execFileSync("curl", ["-sSfL", "-o", `${file}.gz`, url]);
    execFileSync("gunzip", ["-f", `${file}.gz`]);
  }
  return readFileSync(file, "utf8");
}

/**
 * KanjiVG element tree for each kanji, simplified for display: unnamed wrapper groups are flattened,
 * a part split around another (衣 in 衷) is merged back into one, and stroke paths are ignored.
 */
function kanjivgTrees() {
  const trees = new Map();
  const xml = kanjivgXml();
  for (const m of xml.matchAll(/<kanji id="kvg:kanji_([0-9a-f]+)">([\s\S]*?)<\/kanji>/g)) {
    const lit = String.fromCodePoint(parseInt(m[1], 16));
    const root = { e: lit, c: [] };
    const stack = [root];
    for (const tag of m[2].matchAll(/<g\s([^>]*?)(\/?)>|<\/g>/g)) {
      if (tag[0] === "</g>") {
        stack.pop();
        continue;
      }
      const attr = (name) => tag[1].match(new RegExp(`kvg:${name}="([^"]*)"`))?.[1];
      // Group without its own element (a position wrapper): its children belong to the parent.
      const e = attr("element") ?? (attr("phon") && [...attr("phon")].length === 1 ? attr("phon") : undefined);
      const node = e && !tag[1].includes(`id="kvg:${m[1]}"`) ? { e, part: Number(attr("part") ?? 0), c: [] } : null;
      if (node) stack.at(-1).c.push(node);
      if (tag[2] !== "/") stack.push(node ?? stack.at(-1));
    }
    trees.set(lit, root.c);
  }
  return trees;
}

/** Merges split parts (part 2, 3… join part 1's node) and converts to the compact output form. */
function compactTree(nodes) {
  const merged = [];
  const firstPart = new Map();
  const walk = (list, out) => {
    for (const n of list) {
      if (n.part > 1 && firstPart.has(n.e)) {
        walk(n.c, firstPart.get(n.e).c);
        continue;
      }
      const copy = { e: n.e, c: [] };
      if (n.part === 1) firstPart.set(n.e, copy);
      out.push(copy);
      walk(n.c, copy.c);
    }
  };
  walk(nodes, merged);
  const dedupe = (list) => list.filter((n, i) => list.findIndex((o) => o.e === n.e && o.c.length === n.c.length) === i);
  const out = (n) => {
    const kids = dedupe(n.c).filter((k) => k.e !== n.e);
    return kids.length ? [n.e, ...kids.map(out)] : n.e;
  };
  return dedupe(merged).map(out);
}

const kanjidic = raw("kanjidic2-en");
const krad = raw("kradfile").kanji;
const radk = raw("radkfile").radicals;

// RADKFILE writes some components with a stand-in kanji (化 means the ⺅ person radical, and so on),
// and a few have no KANJIDIC entry or only a "… radical (no. N)" description. Glyph + plain meaning.
const PART_OVERRIDES = {
  "｜": ["｜", "line"],
  "ノ": ["ノ", "slash"],
  "ハ": ["ハ", "eight; divide"],
  "マ": ["マ", "(ma shape)"],
  "ユ": ["ユ", "(yu shape)"],
  "ヨ": ["ヨ", "snout; hand"],
  "化": ["亻", "person"],
  "个": ["𠆢", "person (top)"],
  "并": ["丷", "horns; eight (top)"],
  "刈": ["刂", "knife"],
  "込": ["辶", "road; movement"],
  "尚": ["⺌", "small (top)"],
  "忙": ["忄", "heart"],
  "扎": ["扌", "hand"],
  "汁": ["氵", "water"],
  "犯": ["犭", "dog; beast"],
  "艾": ["艹", "grass; plant"],
  "邦": ["阝", "village (right side)"],
  "阡": ["阝", "hill (left side)"],
  "老": ["耂", "old (top)"],
  "杰": ["灬", "fire (bottom)"],
  "礼": ["礻", "altar; spirit"],
  "疔": ["疒", "sickness"],
  "禹": ["禸", "track"],
  "初": ["衤", "clothing"],
  "買": ["罒", "net; eye (top)"],
  "滴": ["啇", "root; base"],
  "乞": ["𠂉", "hook (top)"],
  "亠": ["亠", "lid"],
  "宀": ["宀", "roof"],
  "冖": ["冖", "cover"],
  "儿": ["儿", "legs"],
  "冂": ["冂", "upside-down box"],
  "冫": ["冫", "ice"],
  "勹": ["勹", "wrap"],
  "匕": ["匕", "spoon"],
  "匚": ["匚", "box (side)"],
  "厂": ["厂", "cliff"],
  "广": ["广", "dotted cliff; building"],
  "廴": ["廴", "long stride"],
  "廾": ["廾", "two hands"],
  "弋": ["弋", "ceremony; stake"],
  "彑": ["彑", "pig's head"],
  "彡": ["彡", "hair; decoration"],
  "彳": ["彳", "step; going"],
  "攵": ["攵", "strike; action"],
  "夂": ["夂", "go slowly; winter"],
  "尢": ["尢", "lame"],
  "尸": ["尸", "corpse; flag"],
  "屮": ["屮", "sprout"],
  "卩": ["卩", "seal"],
  "卜": ["卜", "divination"],
  "厶": ["厶", "private; I"],
  "亅": ["亅", "hook"],
  "丶": ["丶", "dot"],
  "幺": ["幺", "short thread"],
  "几": ["几", "table; wind"],
  "凵": ["凵", "open box"],
  "囗": ["囗", "enclosure"],
  "癶": ["癶", "footsteps"],
  "疋": ["疋", "bolt of cloth; foot"],
  "禾": ["禾", "grain"],
  "无": ["无", "nothing"],
  "殳": ["殳", "weapon; strike"],
  "气": ["气", "steam; spirit"],
  "爿": ["爿", "split wood"],
  "缶": ["缶", "jar"],
  "耒": ["耒", "plough"],
  "艮": ["艮", "stopping; good"],
  "虍": ["虍", "tiger"],
  "豕": ["豕", "pig"],
  "豸": ["豸", "badger; beast"],
  "釆": ["釆", "separate"],
  "舛": ["舛", "dance; opposite"],
  "隹": ["隹", "old bird"],
  "髟": ["髟", "long hair"],
  "鬥": ["鬥", "fight"],
  "韋": ["韋", "tanned leather"],
  "韭": ["韭", "leek"],
  "黹": ["黹", "sewing"],
  "牙": ["牙", "fang"],
};

const meaningsOf = (c) => (c?.readingMeaning?.groups ?? []).flatMap((g) => g.meanings.filter((m) => m.lang === "en").map((m) => m.value));
const readingsOf = (c, type) => (c?.readingMeaning?.groups ?? []).flatMap((g) => g.readings.filter((r) => r.type === type).map((r) => r.value));
/** Drops KANJIDIC's "… radical (no. N)" phrasing from a meaning. */
const cleanMeaning = (m) =>
  /^(radical number \d+|variant of radical \d+|the 1st form is radical \d+)$/i.test(m.trim())
    ? ""
    : m
        .replace(/\s*radical\s*(variant\s*)?\((no|n)\.\s*\d+\)?/i, "")
        .replace(/\s+or\s+katakana \w+$/i, "")
        .trim();

const trees = kanjivgTrees();
const byLiteral = new Map(kanjidic.characters.map((c) => [c.literal, c]));

// Every kanji taught in Japanese schools (jōyō + jinmeiyō) plus anything ranked in the top-2500 frequency list.
const wanted = kanjidic.characters.filter((c) => c.misc.grade || c.misc.frequency).map((c) => c.literal);
// Components that are kanji themselves get entries too, so tapping a component can open it.
const partChars = Object.keys(radk);

const kanji = {};
function addKanji(lit) {
  const c = byLiteral.get(lit);
  if (!c) return false;
  const m = [...new Set(meaningsOf(c).map(cleanMeaning).filter(Boolean))].slice(0, 5);
  const entry = {
    m,
    on: readingsOf(c, "ja_on").slice(0, 4),
    kun: readingsOf(c, "ja_kun").slice(0, 6),
    s: c.misc.strokeCounts[0],
  };
  if (c.misc.grade) entry.g = c.misc.grade;
  if (c.misc.jlptLevel) entry.j = c.misc.jlptLevel;
  if (c.misc.frequency) entry.f = c.misc.frequency;
  const classical = c.radicals.find((r) => r.type === "classical");
  if (classical) entry.r = classical.value;
  if (krad[lit] && !(krad[lit].length === 1 && krad[lit][0] === lit)) entry.c = krad[lit];
  const tree = trees.has(lit) ? compactTree(trees.get(lit)) : [];
  // Worth showing only when the kanji splits into more than one piece.
  if (tree.length > 1 || (tree.length === 1 && Array.isArray(tree[0]))) entry.t = tree;
  kanji[lit] = entry;
  return true;
}
for (const lit of new Set([...wanted, ...partChars])) addKanji(lit);

// Shapes KanjiVG uses for pieces that aren't kanji on their own (mostly radical variants).
const GLYPH_MEANINGS = {
  "丿": "slash", "丨": "line", "乂": "cross", "⺕": "hand (ヨ shape)", "⻌": "road; movement", "𠂊": "hook (top)",
  "⻖": "hill (left side)", "⺤": "claw (top)", "䒑": "horns (top)", "龶": "life (top)", "龰": "foot (bottom)",
  "氺": "water (bottom)", "⻏": "village (right side)", "⺨": "dog; beast", "⺍": "small (top)", "覀": "cover; west",
  "⺦": "split wood", "飠": "eat; food", "𧘇": "clothing (bottom)", "𡗗": "spring (top)", "⺮": "bamboo (top)",
  "⺡": "water", "⺅": "person", "⺖": "heart", "⺘": "hand", "⺾": "grass; plant", "⺩": "king; jewel",
  "⺹": "old (top)", "⺣": "fire (bottom)", "⻗": "rain (top)", "⺼": "flesh; body", "⺪": "bolt of cloth",
  "⻊": "foot", "⻑": "long", "⻞": "eat; food", "⺧": "cow", "⺺": "brush", "⻂": "clothing", "⺭": "altar; spirit",
};

// Tree pieces: real kanji get full entries (tappable); other shapes get a meaning if we know one.
const glyphs = {};
const visit = (n) => {
  const e = Array.isArray(n) ? n[0] : n;
  if (!kanji[e] && !addKanji(e) && GLYPH_MEANINGS[e]) glyphs[e] = GLYPH_MEANINGS[e];
  if (Array.isArray(n)) n.slice(1).forEach(visit);
};
for (const lit of Object.keys(kanji)) (kanji[lit].t ?? []).forEach(visit);

const parts = {};
for (const [p, info] of Object.entries(radk)) {
  const [glyph, meaning] = PART_OVERRIDES[p] ?? [p, [...new Set(meaningsOf(byLiteral.get(p)).map(cleanMeaning).filter(Boolean))].slice(0, 2).join("; ")];
  parts[p] = { g: glyph, m: meaning || "?", s: info.strokeCount };
}

// Radical-shape characters (亻, 艹, 飠…) have thin KANJIDIC meanings; use the plain radical meaning.
const radicalMeaning = new Map([...Object.values(parts).map((x) => [x.g, x.m]), ...Object.entries(GLYPH_MEANINGS)]);
for (const [lit, entry] of Object.entries(kanji)) {
  const better = radicalMeaning.get(lit);
  if (better && entry.m.length <= 1) entry.m = better.split("; ");
}

mkdirSync("app/src/data", { recursive: true });
writeFileSync(OUT, JSON.stringify({ source: `KANJIDIC2 + KRADFILE (EDRDG, CC BY-SA 4.0) via jmdict-simplified ${RELEASE}; KanjiVG r${KANJIVG_RELEASE} (CC BY-SA 3.0)`, kanji, parts, glyphs }));
const size = readFileSync(OUT).length;
console.log(`${OUT}: ${Object.keys(kanji).length} kanji, ${Object.keys(parts).length} parts, ${(size / 1024).toFixed(0)} KB`);
for (const p of Object.keys(parts)) if (parts[p].m === "?") console.warn(`no meaning for part ${p}`);
