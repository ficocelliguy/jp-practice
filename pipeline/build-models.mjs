// npm run models: fetch the Vosk models for the on-device recognizer and stage them as static assets.
// alphacephei.com serves .zip without CORS, and both models are over Workers' 25 MiB static-asset cap, so:
// download the official zips → repack as .tar.gz (what vosk-browser loads) → split into ≤20 MiB parts in
// app/public/models/ (gitignored) with a manifest.json. The app joins the parts and caches the archive.
// Uses the system `tar` (bsdtar on Windows and macOS reads zips; elsewhere `unzip` extracts them).
import { execFileSync } from "node:child_process";
import { existsSync, mkdirSync, readFileSync, readdirSync, rmSync, statSync, writeFileSync } from "node:fs";
import { join } from "node:path";

const MODELS = [
  { name: "vosk-model-small-ja-0.22", lang: "ja" },
  { name: "vosk-model-small-en-us-0.15", lang: "en" },
];
const PART_BYTES = 20 * 1024 * 1024;
const RAW = "data/raw/vosk";
const OUT = "app/public/models";

mkdirSync(RAW, { recursive: true });
rmSync(OUT, { recursive: true, force: true });
mkdirSync(OUT, { recursive: true });

function extract(zip, dir) {
  try {
    execFileSync("tar", ["-xf", zip, "-C", dir], { stdio: "pipe" });
  } catch {
    execFileSync("unzip", ["-q", "-o", zip, "-d", dir], { stdio: "inherit" }); // GNU tar can't read zips
  }
}

const manifest = { models: [] };
for (const m of MODELS) {
  const zip = join(RAW, `${m.name}.zip`);
  if (!existsSync(zip)) {
    console.log(`Downloading ${m.name}…`);
    const res = await fetch(`https://alphacephei.com/vosk/models/${m.name}.zip`);
    if (!res.ok) throw new Error(`${m.name}: HTTP ${res.status}`);
    writeFileSync(zip, Buffer.from(await res.arrayBuffer()));
  }
  const dir = join(RAW, m.name);
  if (!existsSync(dir)) extract(zip, RAW);
  for (const need of ["am", "conf/model.conf", "graph"]) {
    if (!existsSync(join(dir, need))) throw new Error(`${m.name}: missing ${need} (unexpected zip layout)`);
  }
  if (!existsSync(join(dir, "ivector"))) console.warn(`${m.name}: no ivector/ folder; vosk-browser may still load it`);

  // The archive's top folder must be the model folder itself (am/, conf/, graph/, ivector/ inside it).
  const tgz = join(RAW, `${m.name}.tar.gz`);
  execFileSync("tar", ["-czf", tgz, "-C", RAW, m.name]);
  const bytes = readFileSync(tgz);
  const parts = [];
  for (let i = 0; i * PART_BYTES < bytes.length; i++) {
    const part = `${m.name}.tar.gz.${String(i).padStart(3, "0")}`;
    writeFileSync(join(OUT, part), bytes.subarray(i * PART_BYTES, (i + 1) * PART_BYTES));
    parts.push(part);
  }
  manifest.models.push({ name: m.name, lang: m.lang, bytes: bytes.length, parts });
  console.log(`${m.name}: ${(bytes.length / 1048576).toFixed(1)} MiB in ${parts.length} parts`);
}
writeFileSync(join(OUT, "manifest.json"), JSON.stringify(manifest, null, 2) + "\n");
const total = readdirSync(OUT).reduce((s, f) => s + statSync(join(OUT, f)).size, 0);
console.log(`Wrote ${OUT} (${(total / 1048576).toFixed(1)} MiB). Deploy to publish them.`);
