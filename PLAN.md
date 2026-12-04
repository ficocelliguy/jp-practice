# JP Practice — Plan

A hands-free phone app for **short daily spoken Japanese practice**. I talk to a Claude agent that plays
a conversation partner (shopkeeper, station attendant, waiter…) and a bilingual teacher. It hears my
Japanese, answers out loud within a few seconds, and corrects me without derailing the conversation.

> Status: planning. Decided items are in §2; remaining open items in §13.

---

## 0. TODO
- marking feedback as completed somehow
- chrome also blocks the mic entirely if the feature to listen in both english and japanese is enabled
- app gets cut off sometimes when it starts speaking when used over bluetooth (needs testing)
- No real way to end lesson (needs testing)
- Teacher jumps in every line - make many lines just between me and the roleplayer, with the teacher largely providing corrections. premptive teacher comments should be more for hard concepts or other things I am likely to miss just from an in-world remark (needs testing)
- make a simple local command for all of the buttons like pause or end lesson (needs testing)

## 0b. Bug fixes — remove each item once completed
From a code review on 2026-12-03, worst first. Delete a line when its fix lands; delete the section when it's empty.

**Wrong things taught or tracked**
- Homographs: first TSV row wins (`adjectives-2.tsv` sorts before `adjectives.tsv`), so 辛い is taught as つらい in the food scenes and 一日 as ついたち; also 何, 紅葉, 〜時, 開く. Key vocab by `word|reading` or let scenes pick the reading. `pipeline/build-scenes.mjs:16,77`, `worker/src/forms.ts:9`
- 大変 and 暇 still get no な class: `build-vocab.mjs` keeps only the first JMdict sense's part of speech (大変 → adv, 暇 → n). Keep the union of all senses' `partOfSpeech`, then re-check the classes `build-scenes.mjs` assigns. `pipeline/build-vocab.mjs:238`

**Hands-free loop**
- Pause/Feedback/Resume during a loading step (next scene, grading, warm-up fetch) bails the step and later `listen()`s with no session. `main.ts:834,872,1024`
- STT drops genuine repeats (「はい、はい」) and can stop emitting finals if Android re-segments earlier results. `app/src/stt.ts:58`

## 1. Requirements

**Conversation**
- Realistic voice conversations: good Japanese TTS and speech recognition.
- **Fully hands-free** after starting a session (usable in a car).
- Quick responses: < 5 s from when I stop speaking to when the reply starts playing.
- Works in a noisy environment (car).
- Claude roleplays the partner + teacher.

**Teaching**
- Premade curriculum as a starting point: common everyday words, N5/N4 vocab, travel/shop situations first.
- Each lesson works a few target words/themes into a conversation.
- Teacher is **bilingual, defaults to Japanese**; uses English only when I ask for an explanation, or when a
  concept is hard to convey in basic Japanese.
- Feedback: **significant mistakes → teacher asks me to say the corrected sentence**; **simple mistakes →
  quick spoken correction** and the conversation continues; **wrap-up** at the end. Pronunciation feedback
  kept simple.

**Display**
- Conversation as Japanese text for both speakers, furigana over kanji.
- Tap a word → English; tap a kanji → its radicals/components.

**Storage, hosting, cost**
- Serverless; durable things (curriculum, prompts) in source; transient things (progress, hard words,
  my requests) in a store updatable during lessons, with backup.
- No secrets or sessions in source control. Password-protected.
- **Start free; no subscriptions.** One-time purchases (e.g. a TTS voice pack, prepaid API credits) are
  acceptable later (see §11, §12).

---

## 2. Decisions so far

| # | Decision | Why |
|---|---|---|
| Device | **Pixel 10, Chrome** | Chromium gives free built-in Japanese speech recognition and Google TTS voices |
| Hosting | **Standalone PWA on Cloudflare**: one Worker serving the static app + `/api/*` (Workers static assets), D1, Access. Not a Claude artifact | Artifact dictation must be restarted by a tap every turn → can't be hands-free |
| Speech | **Free, built into Chrome/Android**: Web Speech API (`ja-JP`) for STT, `speechSynthesis` with Google ja-JP voices for TTS | Free; one-time voice-pack upgrade path in §12 |
| English in speech | When a turn contains 英語 / English / "ego" (or looks like mangled English), the turn's recorded audio is also transcribed in English by **Whisper on Cloudflare Workers AI** (free daily allowance); Claude gets both transcripts and uses whichever makes sense. Chrome can't run two recognizers on the same speech, hence the recording. | Speaking English shouldn't need a separate step |
| Voices | **Google Cloud Text-to-Speech** through the Worker (`/api/tts`), defaulting to Chirp 3 HD voices: female clerk, male teacher, matching English voice. Inside the 1M-characters/month free tier at ~100k/month. **Hard cap: 1.5M characters per UTC month**, counted in D1 (`tts_usage`) and enforced by the Worker before calling Google; over the cap the app falls back to the phone voice. Set by `TTS_MONTHLY_CHAR_LIMIT` in `wrangler.jsonc`. Phone voice is the automatic fallback and a setting. Android Chrome exposes only one voice per language, which was the reason to move. | Phone voice was stiff and couldn't give the roles different voices |
| Mixed-language speech output | Lines are split into Japanese and English runs, each read by a voice for its language | Android voices can't read the other language |
| LLM | **Claude Haiku 5.5 for everything to start**, on one-time prepaid API credits | The only part with no free option; Haiku makes it cost cents per month (§11) |
| Pronunciation | **Simple**: inferred from what the recognizer heard; no scoring service | Keep it free and simple |
| Teacher language | Bilingual, Japanese by default (rules in §6) | |
| Feedback | Repeat-after-me for significant errors, quick spoken fix for simple ones, wrap-up (§6) | |
| Duolingo | Not scraped (no API, against ToS); mirror its topics instead | |

### Hosting options considered

| Option | Pros | Cons | Verdict |
|---|---|---|---|
| Claude artifact | No keys/backend/bill, claude.ai login, Claude Code reads its db | Tap per turn (dictation needs a click each start); no audio access | ✗ fails hands-free |
| **Cloudflare Pages + Worker + D1 + Access** | Free tier; Worker holds API key; Access = login with no code; D1 SQL storage; any speech provider | I own the voice loop; Claude API is pay-per-use | **✓ chosen** |
| GitHub Pages (+ key pasted into the app) | Simplest: push and it's live, no server code | Static only: API key must live on the phone; free tier needs a public repo/site, no login; progress only in browser storage (Claude Code can't read it) | viable, but weaker on key, login and memory |
| Vercel / Netlify | Same shape, good DX | Auth/storage are add-ons or paid | no advantage |
| Firebase / Supabase | Built-in auth + sync | More setup than a one-user app needs | overkill |
| Voice-agent platform (Vapi, Retell, LiveKit) | Best turn-taking/noise handling out of the box | Per-minute fees (est. $15–45/mo) | later, only if needed |
| Native app (Expo) | Best audio control (BT, background) | Slowest to build | overkill for v1 |

---

## 3. Architecture

```
 Pixel 10 · Chrome · installed PWA (screen on, wake lock)
 ┌───────────────────────────────────────────────────────────────────────────────┐
 │ Session controller (state machine: LISTENING → THINKING → SPEAKING → …)       │
 │                                                                               │
 │  Web Speech STT (ja-JP) ──final──► local command check ("もう一度", "英語で"…) │
 │        ▲  (mic off while speaking)          │ otherwise                       │
 │        │                                    ▼                                 │
 │  speechSynthesis ◄── line parser ◄── stream ── POST /api/turn ───────────┐    │
 │   (partner voice / teacher voice / en voice)                             │    │
 │                                                                          │    │
 │  Transcript UI ◄── annotations ◄──────────── POST /api/annotate ─────────┤    │
 │  (furigana, tap-lookup, kanji parts — local dictionary subset)           │    │
 └──────────────────────────────────────────────────────────────────────────┼────┘
                                          Cloudflare Access (login)         │
 ┌──────────────────────────────────────────────────────────────────────────▼────┐
 │ Worker: /api/turn (stream proxy → Claude Haiku 5.5; Sonnet 5.5 optional)      │
 │         /api/annotate (Claude Haiku 5.5, JSON)   /api/state (D1 read/write)   │
 │         secret: ANTHROPIC_API_KEY                                             │
 └──────────────────────────────┬────────────────────────────────────────────────┘
                                ▼
                    D1: settings, vocab state, sessions, requests
```

Speech, LLM and storage sit behind small adapter interfaces (`Stt`, `Tts`, `Llm`, `Store`) so a provider
can be swapped (e.g. paid STT/TTS) without touching lesson logic.

---

## 4. Hands-free turn-taking

1. **One tap** on "Start lesson" (browsers require a gesture to unlock mic + audio). Everything after is
   voice-only until the session ends.
2. **Listening:** Web Speech recognition `ja-JP`, interim results on. Live partial text shown on screen.
3. **End of my turn:** recognizer's own end-of-speech, then a **patience window** (~1.5 s, tunable): the
   recognizer restarts immediately, and if I keep talking the new text is appended. Saying "えーと…" also
   extends the turn. Prevents cutting me off while I search for a word.
4. **Local commands first** (instant, no LLM): もう一度 / "again" (replay last line), ゆっくり / "slower",
   英語で / "in English", 次 / "next" (next scene), ちょっと待って / "pause" (mic stays on for "再開"/"resume"),
   ストップ / "stop" (same as the Stop button: save now, resumable), 終わり / "end the lesson" (goodbye and
   wrap-up, then save), フィードバック / "feedback". Everything else goes to the LLM.
5. **Thinking → Speaking:** mic is off while TTS plays (no hearing itself); restarts automatically when the
   last line finishes. A short earcon marks "your turn".
6. **Silence handling:** if I say nothing for ~12 s, the partner prompts gently (「どうですか？」); after
   ~45 s of silence the session pauses itself.

**Car notes:** phone mounted, screen on (Wake Lock API), Chrome in the foreground (Android stops the mic
for background tabs). Audio-only mode hides the transcript behind a big status display. Test both the
phone mic and car Bluetooth mic in Phase 0 — Bluetooth may switch to low-quality call audio.

---

## 5. One turn, and the latency budget

The Worker calls Claude with a **line-tagged streaming format** so each line can be spoken as soon as it
completes, in the right voice and language:

```
[P]  いらっしゃいませ！何にしますか？        ← partner, ja voice A
[T]  「コーヒーを二つ」ですね。              ← teacher, ja voice B (simple correction)
[TE] "Futatsu" is the counter for things.   ← teacher, English voice (only when needed)
[R]  コーヒーを二つください。                ← repeat-after-me target (teacher asks, then listens)
```

In parallel, `/api/annotate` (Haiku) returns, for my utterance and the reply: tokens with readings and
glosses (for furigana and tap-lookup), the mistakes it found, and which target words I used correctly.

| Step | Target |
|---|---|
| End of speech + patience window | ~1.5–2 s |
| Claude first line (Haiku 5.5, thinking off, short replies, cached prompt) | ~0.5–1.5 s |
| On-device TTS starts | < 0.3 s |
| **Total to first audio** | **≈ 3–4 s**, measured and logged per turn |

Keeping it fast: replies 1–3 short sentences; prompt caching on the stable system prompt + lesson; history
trimmed to the last ~12 turns plus a running summary; thinking off for the partner call
(low effort; on Sonnet 5.5, `thinking: {type: "between_tools"}`).

---

## 6. Teacher & feedback rules (go into the system prompt)

**Roles:** the **partner** stays in character, Japanese only. The **teacher** is a separate voice that
mostly stays quiet: it corrects mistakes, answers questions about the language, helps when the partner's
rephrasing didn't unstick me, and gives an occasional heads-up on things I'd miss from the scene alone
(keigo hiding a familiar verb, counters, meaning-changing grammar, cultural expectations). Most replies are
partner-only.

**Language:** teacher speaks Japanese by default, simple N5–N4 level. Switches to English only when
(a) I ask (英語で, "what does X mean", "explain"), or (b) explaining a grammar concept that basic Japanese
can't carry. One or two English sentences, then back to Japanese.

**Mistake handling:**
| Kind | Examples | Response |
|---|---|---|
| **Simple** | wrong particle that doesn't change meaning, small conjugation slip, slightly off word, likely mispronunciation (ビル vs ビール, missing っ or long vowel) | Teacher says the corrected phrase once, quickly (`[T]`); partner continues. Logged. |
| **Significant** | meaning breaks or changes, wrong tense, wrong word, rude politeness level | Teacher gives the correct sentence and asks me to say it (`[R]`). Next turn is judged against the target (allowing kana/kanji differences); up to 2 tries, then teacher says it slowly once more and moves on. Logged as hard. |
| None | | Partner just continues. At most one correction per turn, so it never becomes a lecture. |

**Pronunciation (simple):** only from what the recognizer heard. If it heard a different but similar word
than context implies, treat it as a simple correction: model the word slowly at TTS rate 0.7.

**Wrap-up** (on "終わり", or after the session timer, default 8 min): teacher gives a 20–30 s spoken summary
in Japanese plus one English line (what went well, the 2–3 things to remember). The screen shows the full
list: every correction, the target words with ✓/✗, and new words seen. Saved to D1.

---

## 7. Lesson design

A daily session ≈ 5–10 min:
1. **Warm-up (1 min):** partner greets, reuses 2–3 *due* review words.
2. **Scenario roleplay (5–7 min):** one travel scene (konbini, ramen shop, ticket machine, directions,
   hotel check-in, pharmacy…) with 3–5 target words/patterns.
3. **Wrap-up (1 min)** as above.

Settings (stored in D1): session length, speech rate, politeness (です/ます default), furigana on/off,
patience window, voices.

---

## 8. Curriculum & vocab tracking

> Expanded in [CURRICULUM.md](CURRICULUM.md): stages, scene list, tiers/twists, and the review scheduling.

In source (`curriculum/`), human-editable:
- `scenarios/*.yaml` — setting, partner persona, goals, target words/patterns, opening line.
- `vocab/core.json` — id (JMdict seq), kana, kanji, gloss, JLPT level, frequency rank, tags.

Order: travel usefulness first, then N5 → N4, then frequency. ~30–40 starter scenarios.

**Per-word state** (D1): `new → learning → known` + `hard` flag, Leitner-box spacing. Used correctly →
box+1; corrected → box reset + `hard`. Lesson picker = due review words + next new words that fit the
scenario.

---

## 9. Text display

- **Furigana:** from the annotate call (`{surface, reading, base, pos, gloss}`), rendered with `<ruby>`;
  readings cross-checked against the local dictionary subset. Add kuromoji later only if needed.
- **Tap a word:** reading, gloss, JLPT level, "mark as hard", speak button.
- **Tap a kanji:** meanings, on/kun readings, stroke count, components (KRADFILE).

### Data sources

| Data | Source | License |
|---|---|---|
| Words | JMdict via `jmdict-simplified` JSON | CC BY-SA 4.0 |
| Kanji | KANJIDIC2 | CC BY-SA 4.0 |
| Kanji components | KRADFILE / RADKFILE (the EDRDG data Yomitan dictionaries come from) | CC BY-SA 4.0 |
| JLPT N5/N4 | Jonathan Waller's lists (tanos.co.uk), as CSV via jamsinclair/open-anki-jlpt-decks (MIT); no official lists since 2010 | CC BY |
| Frequency | permissively licensed list (TBD) | check |
| Stroke order (later) | KanjiVG | CC BY-SA 3.0 |

Raw downloads go to gitignored `data/raw/`; only generated subsets (curriculum words + jōyō kanji,
< 2 MB) are committed and bundled. An attribution page is included.

---

## 10. Storage & persistence

Cloudflare **D1** (SQLite), accessed only through the Worker:

```
settings(key, value)
vocab(word_id, box, hard, seen, correct, last_seen, due)
sessions(id, date, scenario, summary, corrections_json, words_json, latency_json)
requests(id, created, text, status)        -- "note to teacher", spoken or typed
```

- **Backup:** Export/Import JSON from the settings screen; Claude Code can also dump D1 with
  `wrangler d1 export` into a gitignored `backups/` folder.
- **Loop with Claude Code:** periodically have Claude Code read `sessions` + `requests` and adjust
  prompts/scenarios in source → durable changes land in git, transient state stays in D1.
- **Secrets:** `ANTHROPIC_API_KEY` only as a Worker secret (`wrangler secret put`); local `.dev.vars`
  gitignored. Login handled by Cloudflare Access (email one-time code or Google), so there's no session
  code of our own.

---

## 11. Models & cost

| Role | Model | Settings |
|---|---|---|
| Partner + teacher (per turn, streamed) | **Claude Haiku 5.5** (`claude-haiku-5-5`) to start | thinking off, low effort, short `max_tokens`, prompt caching |
| Annotate (per turn, JSON) | Claude Haiku 5.5 | structured output |
| Wrap-up summary | Claude Haiku 5.5 | |

Model IDs live in one config file. Upgrade the partner to **Claude Sonnet 5.5** (`claude-sonnet-5-5`)
only if Haiku's Japanese or roleplay feels weak in Phase 0.

**Cost.** Everything except Claude is free: Chrome speech, Android voices, Cloudflare Pages/Workers/D1/Access
free tiers. Claude's API has no free tier, so this is the one unavoidable cost — paid as **one-time
prepaid credits**, not a subscription. API prices: Haiku 5.5 $0.10 in / $0.50 out per million tokens;
Sonnet 5.5 $2 / $10 (cache reads $0.10). Estimates for a 10-minute daily session (~30 turns, ~5k prompt
tokens per turn):
- **Haiku-only: roughly $0.01 per session, well under $1/month** → the smallest credit top-up lasts many months.
- Sonnet partner: roughly $0.05–0.30 per session, ~$2–10/month.

Turn **auto-reload off** in the Anthropic Console and set a monthly spend limit, so the credits are a hard cap.

**API account:** use the same Anthropic account Claude Code runs under. API keys come from the Claude
Console (platform.claude.com), billed separately from any claude.ai plan. Use the Console workspace named
**`workspace`**, with its own spend limit, and a key used only by the Worker
(`wrangler secret put ANTHROPIC_API_KEY`; locally in gitignored `.dev.vars`). If the account belongs to
an organization, confirm personal use is fine with its admins.

---

## 12. Upgrade paths (only if Phase 0 shows a need)

Preference order: free → one-time purchase → pay-as-you-go. No subscriptions.

| Problem | Upgrade |
|---|---|
| Android ja voices too robotic | **Free:** install/choose the higher-quality Google ja-JP voices in Android TTS settings. **One-time:** a paid Android TTS voice (e.g. Acapela or Vocalizer-style engine voice packs) set as the system engine; Chrome's `speechSynthesis` uses system voices (verify on the Pixel before buying). **Pay-as-you-go:** Google Cloud / Azure Neural ja-JP (free monthly tiers) |
| Recognition poor in car noise / cuts me off | Pay-as-you-go streaming STT (Deepgram or Azure, ja-JP) with `getUserMedia` noise suppression + own VAD; Worker mints short-lived tokens |
| Want to interrupt the partner (barge-in) | Same as STT upgrade with echo cancellation |
| Want real pronunciation scores | Azure Pronunciation Assessment (ja-JP) |

---

## 13. Open questions

- ~~Claude credits~~ → decided: use the existing Anthropic account's API (dedicated workspace + key, spend limit).
- **Session length** default: 8 min?
- **Frontend stack:** vanilla TypeScript + Vite PWA (recommended, small) vs Preact.

---

## 14. Milestones

**Phase 0 — Spike (1–2 evenings). Built; awaiting on-device testing (see README checklist).**
Gate for Phase 0 is a shared passcode header (`APP_PASSCODE` secret); Cloudflare Access replaces it in Phase 1. Bare PWA + Worker: hands-free loop with Web Speech ja-JP →
Haiku 5.5 stream → speechSynthesis. Test on the Pixel in the car (phone mic and Bluetooth): latency,
recognition in noise, whether the recognizer restarts reliably without taps, which ja-JP voices the Pixel
offers, and whether Haiku's Japanese is good enough (a few Sonnet turns for comparison).
**Go/no-go per component**; pick upgrades from §12 if needed.

**Phase 1 — MVP conversation.** Session state machine, patience window, voice commands, line-tagged
streaming with partner/teacher voices, feedback rules, 5 hand-written scenarios, transcript with furigana,
Cloudflare Access, deploy.

**Phase 2 — Learning loop.** *2a built:* scene-driven prompts (fixed rules + per-session Lesson block from
`curriculum/scenes.json`), lesson picker (`/api/lesson/plan`: next scene / replay / chat rotation, tier, due
review words as warm-up and cameos), end-of-session grading (`/api/session/end`, `prompts/review.md`; one Haiku
call per session instead of per-turn events), Leitner scheduling in D1 (`items`, `item_events`, `sessions`,
`scene_progress`), wrap-up card, scene/tier menu, 次 = next scene, spoken app feedback (say フィードバック or tap
Feedback; saved to `requests` with the scene and last turns; `npm run feedback` lists open ones). *2b built:* My
words screen (struggling / learning / confident / forms, last slip, mark hard or known, your own hooks; ★ Mark as hard
in the tap-lookup), Backup export/import (all learning tables as one JSON file, import is all-or-nothing), word
workshops (CURRICULUM.md §3b: `prompts/workshop.md`, picked when the hard pile passes 8, a word fails two sessions
running, or about one in four; `[HOOK]` lines save hooks to D1, `[CHAT]` marks the mini-chat that counts for grading),
quick-check warm-up (§5a: in-app, no model call; instant → box 5, hesitant → box 3; first 10 runs), verb/adjective
form tracking (items `f:<word id>#<form>`, graded per family, weak/new forms drawn out in scenes), partner voice by
scene gender (second Google partner voice), familiarity scores (0–100 per word from the transcript: uses with no
correction ↑, corrected on it or asked about it ↓, heard and answered sensibly small ↑, answered off-base ↓; under 35
= hard; CURRICULUM.md §5), and an end-of-lesson quiz when the lesson had no warm-up. Original scope: Data pipeline, tap-lookup + kanji parts, D1 persistence, Leitner picker,
wrap-up screen, export/import, "note to teacher", ~30 scenarios.

**Phase 3 — Polish.** Audio-only car mode, streak/stats view, any §12 upgrades.

---

## 15. Repo layout

```
jp_practice/
  PLAN.md
  app/          Vite + TypeScript PWA
    src/adapters/   stt.ts tts.ts llm.ts store.ts
    src/engine/     session state machine, turn-taking, commands, line parser, lesson picker, SRS
    src/ui/         transcript, ruby, word/kanji popovers, settings, wrap-up
  worker/       Cloudflare Worker (TypeScript, @anthropic-ai/sdk), D1 migrations (wrangler.jsonc at repo root)
  prompts/      partner.md, teacher-rules.md, annotate.md (+ JSON schema), wrapup.md
  curriculum/   scenarios/*.yaml, vocab/core.json
  pipeline/     fetch EDRDG/JLPT data → generate subsets into app/src/data/
  data/raw/     downloads (gitignored)
  .gitignore    data/raw, backups/, .dev.vars, .env, node_modules, dist, .wrangler, .idea/workspace.xml
```

---

## 16. Risks

| Risk | Mitigation |
|---|---|
| Chrome's recognizer won't restart without a tap, or beeps on every restart | Phase 0 test; fallback = streaming STT upgrade (§12) |
| Recognizer cuts me off mid-sentence | Patience window + "えーと" extension, tunable |
| Recognizer "auto-corrects" my mistakes, hiding them | Annotator flags odd/unlikely words; repeat drills catch the rest |
| Latency > 5 s | Thinking off, short replies, caching, line streaming; per-turn latency logged |
| Claude's furigana wrong | Cross-check with JMdict subset |
| Runaway API spend | Console spend limit; per-session token cap in Worker |
| Car Bluetooth mic poor | Use phone mic; test both in Phase 0 |
| CC BY-SA obligations | Attribution page; generated data under the same license |
