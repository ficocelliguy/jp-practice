# JP Practice

Hands-free spoken Japanese practice on a phone. See [PLAN.md](PLAN.md) for the full plan.

**Current stage: Phase 2b, learning loop** (2b adds My words, backup, word workshops, the quick-check warm-up,
verb-form tracking, per-scene partner voices, familiarity scores and the end-of-lesson quiz; after pulling it, run
`npm run migrate` once for the new `quickcheck` table and familiarity columns). The hands-free voice loop now runs any of the 34 scenes in
`curriculum/scenarios/`. The Worker picks today's scene, tier and due review words from D1. When a session ends
(終わり, or Stop after a few turns), one Haiku call grades the transcript, moves each word through the Leitner
boxes (CURRICULUM.md §5), updates the scene's tier, and the app shows a wrap-up card.

## Layout

```
app/        PWA (Vite + TypeScript): voice loop, transcript, settings, latency log
worker/     Cloudflare Worker: serves the built app and /api/turn (Claude proxy)
prompts/    partner.md (scene rules), workshop.md (word-workshop rules), tiers.md (per-tier text), review.md (grading), annotate.md
curriculum/ scenarios/*.yaml, patterns.yaml, vocab/*.tsv → scenes.json + vocab-index.json (generated: npm run scenes)
pipeline/   build-vocab, build-scenes, check-scenes; art/ generates the theme pixel art (see THEMES.md)
tests/      Vitest unit tests for the pure logic (npm test)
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
4. **Database:** `npm run migrate` (applies `worker/migrations/` to the D1 database; rerun after pulling new migrations)
5. **Deploy:** `npm run deploy` → prints `https://jp-practice.<your-subdomain>.workers.dev`

Local development: copy `.dev.vars.example` to `.dev.vars`, fill it in, `npm run dev` → http://127.0.0.1:8787.
Speech recognition needs Chrome; the phone needs the HTTPS deployed URL.

## Phase 0 test checklist (on the Pixel)

Open the URL in Chrome → Settings → enter passcode → **Test voices** → ⋮ menu → *Add to Home screen*.

- [ ] Start lesson; the clerk greets you. Reply by voice only from here on.
- [ ] Recognizer restarts on its own every turn, with no taps (note any beeps).
- [ ] Not cut off mid-sentence; try pausing with えーと. Tune *Patience* in Settings.
- [ ] Voice commands: もう一度, ゆっくり, ちょっと待って (pause), 終わり (wrap-up).
- [ ] Say 説明して or "break that down" after a partner line: the teacher takes that line apart in English, then the partner says it again.
- [ ] A deliberate simple mistake gets a quick spoken fix; a big one gets "say it again" (green line).
- [ ] "英語で説明して" gets a short English explanation, then back to Japanese.
- [ ] Silence ~15 s → clerk prompts you; ~60 s → pauses.
- [ ] Voices: how many Japanese voices are listed? Are partner and teacher distinguishable? Quality OK?
- [ ] Latency: "stop talking → voice" under ~5 s? Compare Haiku vs Sonnet for a few turns.
- [ ] In the car (phone mic, then Bluetooth): recognition accuracy with road noise.
- [ ] Settings → Phase 0 measurements → **Copy log**, and paste it back to Claude Code for analysis.

## Phase 2a test checklist

- [ ] The lesson card above the transcript shows today's scene, tier and reason. *Change lesson* lets you pick a scene/tier.
- [ ] Start: the teacher names the scene's place (not always the コンビニ), and the partner fits the scene's role.
- [ ] Say 次: the next scene starts without a tap, and a wrap-up card for the previous one appears in the transcript.
- [ ] Say フィードバック (or tap Feedback), then speak in English: "Saved." plays, the lesson carries on, and `npm run feedback` shows it. Saying "cancel" saves nothing.
- [ ] Say 終わり: spoken wrap-up, then a wrap-up card (tier result, corrections, words up/down).
- [ ] Next session: the picker suggests a different scene or a replay, and words you missed come back as warm-up.
- [ ] Tier 3 (pick it in the menu): a twist shows up partway through.

## Phase 2b test checklist

- [ ] Quick check: Start shows "Quick check first" on the lesson card; the teacher says English words, you answer in
      Japanese. A fast right answer gets 「はい！」, a slow one 「はい、〜。」, a miss hears the word. "skip"/スキップ
      goes straight to the lesson; わからない or 次 skips one word. A summary line appears, then the scene starts.
- [ ] Settings → untick the quick check: Start goes straight to the scene.
- [ ] A scene with a male partner (タクシー, ラーメン屋…) uses the male partner voice; Settings lists both partner voices.
- [ ] Change lesson → 📝 Word workshop: the teacher works through 3–5 words, offers hooks, asks for your own; making
      one shows "Memory hook saved…". Then a short chat, then 終わり: the wrap-up card lists your hooks.
- [ ] My words: the struggling / learning / confident / forms tabs fill in after graded sessions. Mark hard, I know
      this and Add hook all stick after reopening.
- [ ] Tap a word in the transcript → ★ Mark as hard → it shows up under Struggling.
- [ ] After a scene, the wrap-up card has a "Verb and adjective forms" list (e.g. 払う·た), and the lesson card shows
      "Forms: …" for the next one.
- [ ] Untick the quick check, do a lesson, say 終わり: after the goodbye, "採点中…", the wrap-up card, then a ~5-word
      quiz on the words you struggled with. Each answer moves familiarity (a "Familiarity: 袋 38→50…" line at the end).
- [ ] Wrap-up card: words show what happened ("used 2× · corrected 1×", "understood 3×") and familiarity before → after.
- [ ] My words: each word has a familiarity bar and its counts; Struggling is sorted least familiar first.
- [ ] Settings → Backup → Export downloads a JSON file. Import of that file shows a confirm button, then "Imported …".
