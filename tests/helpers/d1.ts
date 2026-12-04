// An in-memory D1Database for tests: Node's built-in SQLite behind the slice of the D1 API the Worker uses
// (prepare/bind/all/first/run, batch as one transaction, exec), with worker/migrations applied in order.
// D1 is SQLite too, so the Worker's SQL (?1 parameters, ON CONFLICT, json_each, PRAGMA) runs unchanged.
import { readFileSync, readdirSync } from "node:fs";
import { DatabaseSync } from "node:sqlite";

const MIGRATIONS = new URL("../../worker/migrations/", import.meta.url);

type Value = string | number | bigint | null | Uint8Array;

class Statement {
  constructor(
    private db: TestD1,
    readonly sql: string,
    readonly params: Value[] = [],
  ) {}
  bind(...params: unknown[]): Statement {
    return new Statement(this.db, this.sql, params.map((p) => (typeof p === "boolean" ? Number(p) : (p as Value))));
  }
  private stmt() {
    this.db.beforeQuery?.(this.sql);
    return this.db.raw.prepare(this.sql);
  }
  async all<T = Record<string, unknown>>(): Promise<{ results: T[]; success: true; meta: object }> {
    return { results: this.allSync() as T[], success: true, meta: {} };
  }
  allSync(): Record<string, unknown>[] {
    return this.stmt().all(...this.params).map((r) => ({ ...r }));
  }
  async first<T = Record<string, unknown>>(col?: string): Promise<T | null> {
    const row = this.allSync()[0];
    if (!row) return null;
    return (col ? row[col] : row) as T;
  }
  async run() {
    const r = this.stmt().run(...this.params);
    return { success: true, meta: { changes: Number(r.changes), last_row_id: Number(r.lastInsertRowid) } };
  }
}

export class TestD1 {
  readonly raw = new DatabaseSync(":memory:");
  /** Called before every statement runs; throw from it to simulate a D1 failure. */
  beforeQuery?: (sql: string) => void;

  constructor() {
    for (const f of readdirSync(MIGRATIONS).filter((f) => f.endsWith(".sql")).sort()) {
      this.raw.exec(readFileSync(new URL(f, MIGRATIONS), "utf8"));
    }
  }
  prepare(sql: string): Statement {
    return new Statement(this, sql);
  }
  /** All statements in one transaction, like D1: any failure rolls back the whole batch. */
  async batch(stmts: Statement[]) {
    this.raw.exec("BEGIN");
    try {
      const out = [];
      for (const s of stmts) out.push(/^\s*(SELECT|PRAGMA)/i.test(s.sql) ? await s.all() : await s.run());
      this.raw.exec("COMMIT");
      return out;
    } catch (e) {
      this.raw.exec("ROLLBACK");
      throw e;
    }
  }
  async exec(sql: string) {
    this.raw.exec(sql);
    return { count: 0, duration: 0 };
  }

  // ---- test conveniences ----
  rows<T = Record<string, unknown>>(sql: string, ...params: Value[]): T[] {
    return this.prepare(sql).bind(...params).allSync() as T[];
  }
  row<T = Record<string, unknown>>(sql: string, ...params: Value[]): T | undefined {
    return this.rows<T>(sql, ...params)[0];
  }
  /** Insert a tracked item with sensible defaults. */
  addItem(i: { id: string; text?: string; kind?: string; box?: number; due?: string; familiarity?: number; hard?: number; gloss?: string; reading?: string }) {
    const text = i.text ?? i.id.split("|")[0];
    this.raw
      .prepare("INSERT INTO items (id, kind, text, reading, gloss, box, hard, due, familiarity) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)")
      .run(i.id, i.kind ?? "produce", text, i.reading ?? i.id.split("|")[1] ?? "", i.gloss ?? "gloss", i.box ?? 1, i.hard ?? 0, i.due ?? "2026-12-01", i.familiarity ?? 40);
  }
  addSession(id: string, sceneId: string, ended: string) {
    this.raw.prepare("INSERT INTO sessions (id, started, ended, scene_id, tier) VALUES (?, ?, ?, ?, 2)").run(id, ended, ended, sceneId);
  }
  addProgress(sceneId: string, tierReached: number, runs: number, lastRun: string) {
    this.raw.prepare("INSERT INTO scene_progress (scene_id, tier_reached, runs, last_run) VALUES (?, ?, ?, ?)").run(sceneId, tierReached, runs, lastRun);
  }
}

/** The Worker's types want a D1Database; the shim covers what it uses. */
export const asD1 = (db: TestD1) => db as unknown as D1Database;

export const post = (path: string, body: unknown, headers: Record<string, string> = {}) =>
  new Request(`https://test${path}`, { method: "POST", headers: { "content-type": "application/json", ...headers }, body: JSON.stringify(body) });
