// Soniox key minting and the speech-to-text usage cap.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { TestD1, asD1, post } from "./helpers/d1";
import worker from "../worker/src/index";

const PASS = "pass";
let db: TestD1;
const env = (over: Record<string, unknown> = {}) =>
  ({ APP_PASSCODE: PASS, DB: asD1(db), SONIOX_API_KEY: "real-key", STT_MONTHLY_SECONDS_LIMIT: "108000", ...over }) as never;
const call = (req: Request, e = env()) => worker.fetch(req as never, e, {} as never);
const auth = { "x-passcode": PASS };
const month = () => new Date().toISOString().slice(0, 7);
const setUsed = (seconds: number) => db.raw.prepare("INSERT INTO stt_usage (month, seconds) VALUES (?, ?)").run(month(), seconds);

let soniox: ReturnType<typeof vi.fn>;
beforeEach(() => {
  db = new TestD1();
  soniox = vi.fn(async () => Response.json({ api_key: "snx_temp_abc", expires_at: "later" }));
  vi.stubGlobal("fetch", soniox);
});
afterEach(() => vi.unstubAllGlobals());

describe("POST /api/stt/soniox-key", () => {
  it("returns a single-use key minted with the real one", async () => {
    const res = await call(post("/api/stt/soniox-key", {}, auth));
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ api_key: "snx_temp_abc" });
    const [url, init] = soniox.mock.calls[0] as [string, RequestInit];
    expect(url).toBe("https://api.soniox.com/v1/auth/temporary-api-key");
    expect((init.headers as Record<string, string>).authorization).toBe("Bearer real-key");
    expect(JSON.parse(init.body as string)).toMatchObject({ usage_type: "transcribe_websocket", single_use: true });
  });

  it("refuses once the monthly cap is reached, without calling Soniox", async () => {
    setUsed(108000);
    const res = await call(post("/api/stt/soniox-key", {}, auth));
    expect(res.status).toBe(429);
    expect(soniox).not.toHaveBeenCalled();
  });

  it("fails closed when no cap is configured", async () => {
    expect((await call(post("/api/stt/soniox-key", {}, auth), env({ STT_MONTHLY_SECONDS_LIMIT: undefined }))).status).toBe(429);
  });

  it("says so when no Soniox key is set up", async () => {
    expect((await call(post("/api/stt/soniox-key", {}, auth), env({ SONIOX_API_KEY: undefined }))).status).toBe(501);
  });

  it("passes on a Soniox failure as 502", async () => {
    soniox.mockResolvedValueOnce(new Response("bad key", { status: 401 }));
    expect((await call(post("/api/stt/soniox-key", {}, auth))).status).toBe(502);
  });

  it("needs the passcode", async () => {
    expect((await call(post("/api/stt/soniox-key", {}))).status).toBe(401);
  });
});

describe("/api/stt/usage", () => {
  it("adds reported seconds to this month", async () => {
    await call(post("/api/stt/usage", { seconds: 30 }, auth));
    const res = await call(post("/api/stt/usage", { seconds: 12 }, auth));
    expect(await res.json()).toMatchObject({ month: month(), seconds: 42, limit: 108000 });
  });

  it("shows usage and whether Soniox is set up", async () => {
    setUsed(600);
    const res = await call(new Request("https://test/api/stt/usage", { headers: auth }));
    expect(await res.json()).toEqual({ month: month(), seconds: 600, limit: 108000, configured: true });
  });

  it.each([[0], [-5], [1.5], [901], ["30"], [null]])("rejects seconds = %s", async (seconds) => {
    expect((await call(post("/api/stt/usage", { seconds }, auth))).status).toBe(400);
  });
});
