// The Worker's front door: the passcode gate (fails closed), routing, and the lesson-plan endpoint end to end.
import { beforeEach, describe, expect, it, vi } from "vitest";
import { TestD1, asD1, post } from "./helpers/d1";
import worker from "../worker/src/index";

const PASS = "correct horse battery";
let db: TestD1;
const assets = { fetch: vi.fn(async () => new Response("asset")) };
const env = (over: Record<string, unknown> = {}) =>
  ({ APP_PASSCODE: PASS, ANTHROPIC_API_KEY: "test", DB: asD1(db), ASSETS: assets, TTS_MONTHLY_CHAR_LIMIT: "0", ...over }) as never;
const fetch = (req: Request, e = env()) => worker.fetch(req as never, e, {} as never);
const get = (path: string, passcode?: string) =>
  new Request(`https://test${path}`, { headers: passcode === undefined ? {} : { "x-passcode": passcode } });

beforeEach(() => {
  db = new TestD1();
  assets.fetch.mockClear();
});

describe("passcode gate", () => {
  it("lets the right passcode through", async () => {
    const res = await fetch(get("/api/ping", PASS));
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ ok: true });
  });

  it.each([
    ["no passcode", undefined],
    ["a wrong passcode", "wrong"],
    ["a wrong one of the same length", PASS.replace("c", "x")],
    ["a prefix", PASS.slice(0, -1)],
  ])("refuses %s", async (_, passcode) => {
    expect((await fetch(get("/api/ping", passcode))).status).toBe(401);
  });

  it("fails closed when no passcode is configured", async () => {
    expect((await fetch(get("/api/ping", ""), env({ APP_PASSCODE: "" }))).status).toBe(401);
    expect((await fetch(get("/api/ping", "anything"), env({ APP_PASSCODE: undefined }))).status).toBe(401);
  });

  it("guards the data endpoints too", async () => {
    for (const path of ["/api/export", "/api/words", "/api/import", "/api/session/end", "/api/turn"]) {
      expect((await fetch(post(path, {}))).status, path).toBe(401);
    }
  });

  it("serves the app itself without a passcode", async () => {
    const res = await fetch(get("/index.html"));
    expect(await res.text()).toBe("asset");
    expect(assets.fetch).toHaveBeenCalledOnce();
  });

  it("unknown API paths are 404", async () => {
    expect((await fetch(get("/api/nope", PASS))).status).toBe(404);
  });
});

describe("POST /api/lesson/plan", () => {
  it("returns today's plan, the scene list and warm-up status", async () => {
    db.addProgress("konbini", 1, 2, "2026-12-01");
    const res = await fetch(post("/api/lesson/plan", { today: "2026-12-03", sceneId: "konbini" }, { "x-passcode": PASS }));
    expect(res.status).toBe(200);
    const body = (await res.json()) as { plan: { sceneId: string; tier: number }; scenes: { id: string; runs: number }[]; quickcheck: { active: boolean } };
    expect(body.plan).toMatchObject({ sceneId: "konbini", tier: 2 });
    expect(body.scenes.find((s) => s.id === "konbini")).toMatchObject({ runs: 2 });
    expect(body.quickcheck.active).toBe(true);
  });

  it("rejects bad JSON", async () => {
    const req = new Request("https://test/api/lesson/plan", { method: "POST", headers: { "x-passcode": PASS }, body: "{" });
    expect((await fetch(req)).status).toBe(400);
  });
});
