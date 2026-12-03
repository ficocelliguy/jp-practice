# JP Practice

Hands-free spoken Japanese practice on a phone. See [PLAN.md](PLAN.md) for the full plan.

**Current stage: Phase 0 spike.** Voice loop only: Chrome speech recognition (ja-JP) → Claude (streamed, via a
Cloudflare Worker) → Android text-to-speech. One convenience-store scene, latency logging, voice testing.

## Layout

```
app/        PWA (Vite + TypeScript): voice loop, transcript, settings, latency log
worker/     Cloudflare Worker: serves the built app and /api/turn (Claude proxy)
prompts/    partner.md: partner + teacher system prompt (bundled into the Worker)
```

## One-time setup

1. **Anthropic API key.** In the Claude Console (platform.claude.com), in the workspace named `workspace`, set a
   monthly spend limit and create an API key. Don't paste it into chat or any file in the repo.
2. **Cloudflare login:** `npx wrangler login`
3. **Secrets** (each command prompts for the value, which never touches the repo):
   ```
   npx wrangler secret put ANTHROPIC_API_KEY
   npx wrangler secret put APP_PASSCODE
   ```
   `APP_PASSCODE` is any long passphrase you choose; you type it once into the app's Settings. (Phase 1 replaces
   it with Cloudflare Access.)
4. **Deploy:** `npm run deploy` → prints `https://jp-practice.<your-subdomain>.workers.dev`

Local development: copy `.dev.vars.example` to `.dev.vars`, fill it in, `npm run dev` → http://127.0.0.1:8787.
Speech recognition needs Chrome; the phone needs the HTTPS deployed URL.

## Phase 0 test checklist (on the Pixel)

Open the URL in Chrome → Settings → enter passcode → **Test voices** → ⋮ menu → *Add to Home screen*.

- [ ] Start lesson; the clerk greets you. Reply by voice only from here on.
- [ ] Recognizer restarts on its own every turn, with no taps (note any beeps).
- [ ] Not cut off mid-sentence; try pausing with えーと. Tune *Patience* in Settings.
- [ ] Voice commands: もう一度, ゆっくり, ちょっと待って (pause), 終わり (wrap-up).
- [ ] A deliberate simple mistake gets a quick spoken fix; a big one gets "say it again" (green line).
- [ ] "英語で説明して" gets a short English explanation, then back to Japanese.
- [ ] Silence ~15 s → clerk prompts you; ~60 s → pauses.
- [ ] Voices: how many Japanese voices are listed? Are partner and teacher distinguishable? Quality OK?
- [ ] Latency: "stop talking → voice" under ~5 s? Compare Haiku vs Sonnet for a few turns.
- [ ] In the car (phone mic, then Bluetooth): recognition accuracy with road noise.
- [ ] Settings → Phase 0 measurements → **Copy log**, and paste it back to Claude Code for analysis.
