// Marks app feedback in the remote D1 `requests` table as done, then drops the debug log from rows closed over a
// month ago (the feedback text and last turns stay).
//
//   npm run feedback:done -- 6 7    close #6 and #7, then prune
//   npm run feedback:done           prune only
//   add --local to run against the local dev database

import { execFileSync } from "node:child_process";

const LOG_KEEP_DAYS = 30;

const args = process.argv.slice(2);
const local = args.includes("--local");
const ids = args.filter((a) => a !== "--local");
const bad = ids.filter((a) => !/^\d+$/.test(a));
if (bad.length) {
  console.error(`Not a feedback id: ${bad.join(", ")}`);
  process.exit(1);
}

const now = new Date();
const cutoff = new Date(now.getTime() - LOG_KEEP_DAYS * 86_400_000).toISOString();
const sql = [];
if (ids.length) {
  sql.push(`UPDATE requests SET status = 'done', closed = '${now.toISOString()}' WHERE status = 'open' AND id IN (${ids.join(", ")})`);
}
// Rows saved without a log hold a bare array, where json_type(..., '$.log') is NULL.
sql.push(
  `UPDATE requests SET context_json = json_extract(context_json, '$.context') ` +
    `WHERE status <> 'open' AND closed < '${cutoff}' AND json_type(context_json, '$.log') IS NOT NULL`,
);

execFileSync("npx", ["wrangler", "d1", "execute", "jp-practice", local ? "--local" : "--remote", "--command", sql.join("; ")], {
  stdio: "inherit",
});
