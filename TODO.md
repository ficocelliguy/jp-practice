- play a little sound for correct answers during warm-up (needs testing)
- increase patience time during warm-up (needs testing)
- chrome also blocks the mic entirely if the feature to listen in both english and japanese is enabled (cause and
  fix plan in "Recognizer options" below)
- make a simple local command for all of the buttons like pause or end lesson (needs testing)

## Open app feedback (from D1 `requests`, pulled 2026-12-04)

Each item is a row in the remote D1 `requests` table with `status = 'open'`. Read the full row, including the
transcript and debug log in `context_json`, with:

    npx wrangler d1 execute jp-practice --remote --json --command "SELECT * FROM requests WHERE id = <id>"

When an item is fixed and deployed, close it so `npm run feedback` stops listing it. This also drops the debug log
from items closed over a month ago:

    npm run feedback:done -- <id> [<id> ...]

### #7: Workshop asks English-answer questions but the mic listens for Japanese (needs testing)
- Said (2026-12-04, word workshop): "the app is asking questions that are answered in English but it can't understand
  my reply since it is listening for Japanese"
- Example from the transcript: the teacher asked "is 食べる 'to eat' or 'to drink'?" and the Japanese recognizer heard
  the reply as 水入れ. Earlier English replies were heard as 癒し.
- Where: `listen()` in `app/src/main.ts` (~448) picks `listener.lang` as `en-US` only when `englishNext` or feedback
  is set; otherwise it uses `ja-JP`. `prompts/workshop.md` lets the teacher ask questions in English ([TE]).
- Ideas: have the workshop prompt mark turns that expect an English answer (e.g. a tag the client reads to set
  `englishNext`), or stop the prompt from asking English-answer questions; or reuse the dual-ASR path. Dual ASR
  currently has its own mic bug (see the Chrome item above).
- Fix: `prompts/workshop.md` now has the teacher end a reply with `[ANSWER-EN]` when it expects an English answer;
  `app/src/main.ts` sets `englishNext` on that tag, so the next listen uses `en-US`. Doesn't use dual ASR.
- Debug log in this row: settings `dualAsr: false`, `continuousMic: true`, Android 10 Chrome; the mic log shows
  `not-allowed` errors after pauses.


Rows #9–#13 don't carry a debug log. Their `context_json` is the 6-turn opening of workshop `fea33c54…`, because
that workshop ended (graded at 21:41) after two learner turns and the later notes were typed into the settings
Feedback box afterwards. The full transcripts of the two afternoon lessons are in the D1 `sessions` table:

    npx wrangler d1 execute jp-practice --remote --json --command "SELECT transcript_json, review_json FROM sessions WHERE id IN ('7a44c9da-2c00-498b-816f-7faea73b80c2', 'fea33c54-a6c4-45ac-bb10-93ef1b5e764d')"

- `7a44c9da…`: konbini, tier 1, 21:35–21:38. That's where the `[WRAPUP]` glitch in #9 and the stray words in #12
  came from. `item_events` for this session show the word moves and the end-of-lesson quiz.
- `fea33c54…`: workshop, 21:40–21:41, two learner turns ("feedback", then "I want to submit feedback for the app").

### #9: Spoken feedback command ignored; partner read `[WRAPUP]` aloud; no audible ending (needs testing)
- Said (2026-12-04, word workshop): "the word Workshop does not recognize the feedback command also the wrap up token
  was read aloud by the Japanese speaker and then restarted the prior Japanese section instead of smoothly moving to a
  wrap up finally there was no conclusion at the very end of the lesson to tell me audibly it was done"
- Feedback command (workshop `fea33c54`): `[EN] feedback` went to the teacher, which replied "This workshop can't
  take app feedback". Cause: in `submitUtterance()` (`app/src/main.ts` ~489), `if (spokeEnglish) return sendTurn(...)`
  runs before `handleCommand(heard)`, so local commands never fire on an English-listening turn (e.g. after
  `[ANSWER-EN]` from #7). Fix: check `FEEDBACK_RE` (and probably the other short commands) before the English branch.
- `[WRAPUP]` read aloud (konbini `7a44c9da`, turn 13): after the receipt, the partner ended its reply with the line
  `[P] [WRAPUP]`. The learner never sent `[WRAPUP]`; the model wrote it as text. `LineParser` (`app/src/turn.ts`)
  treats it as P text, so the partner voice spoke it. Next came `[SILENCE]`, and the partner re-asked
  「レシートはご利用ですか？」, which is the "restarted the prior section". Fix: have the parser drop any line whose
  text is just a bracketed marker. Also have the client treat a model-written `[WRAPUP]` as a wrap-up request,
  either by sending `[WRAPUP]` next or by asking the partner prompt to end the scene with `[END]` itself.
- No audible ending (same konbini session): the last reply (turn 19) was the partner's thanks plus a teacher summary
  with no `[END]`, so the app went back to listening instead of finishing. Fix: the partner prompt should end the
  scene (goodbye, summary, `[END]`) once the task is complete, not only on `[WRAPUP]`. Also make sure the very end
  has a spoken closing line (e.g. 「おつかれさまでした！」), either in the prompt or spoken by the client on `[END]`.
- Done:
  - `submitUtterance()` runs `handleCommand()` before the English branch, so "feedback", "pause", "next" and the
    others work on English-listening turns.
  - `LineParser` never speaks a bare marker. A model-written `[WRAPUP]` emits a `WRAPUP` tag, and `sendTurn` then
    sends a real `[WRAPUP]` turn after the reply (never twice in a row). A stray `[END]` still ends the lesson.
  - `prompts/partner.md`: once the goal is done and the partner has said goodbye, the same reply gives the summary
    and `[END]`. The model must never write learner markers. `prompts/workshop.md` gets the same marker rule, and the
    mini-chat now spells out ending with `[END]`.
  - `stopAloud()` says 「おつかれさまでした！」 and "That's the end of today's lesson." before stopping, after the
    quiz or when there's no quiz.
- Check: finish a konbini scene without saying 終わり and confirm it wraps up, quizzes and says it's done.

### #10: Live dictation box doesn't scroll past three lines (needs testing)
- Said (2026-12-04): "my dictation at the top does not scroll down if it goes beyond three lines"
- Where: `#live` in `app/src/style.css` (~87) has `max-height: 4em; overflow-y: auto`, but nothing scrolls it as
  partials arrive, so the newest words are hidden. Fix: set `liveEl.scrollTop = liveEl.scrollHeight` wherever
  `liveEl.textContent` is updated in `app/src/main.ts` (~307, ~323).
- Done as described. Check on the phone with a long sentence.

### #11: Workshop: don't ask "do you know this word", ask for a translation (needs testing)
- Said (2026-12-04): "Don't ever ask \"do you know this word\" just ask if I can translate it"
- Where: `prompts/workshop.md` line 35 tells the teacher to start each word with 「『払う』、知っていますか？」. Change it
  to ask what the word means (e.g. 「『払う』は英語で何ですか？」 or "What does 払う mean?" with `[ANSWER-EN]`), and
  give the meaning if they can't.
- Done: the prompt now asks "What does 払う mean?" in [TE] with `[ANSWER-EN]`, and forbids 知っていますか.

### #12: Wrap-up and quiz include 持つ, matched only inside お持ちですか (needs testing)
- Said (2026-12-04): "The wrap up had some words that were not used in the exercise it seems"
- Clarified: words the partner said in passing are fine on the card (現金 from 「現金ですか、カードですか？」 is a
  fair "heard"). The confusing one was 持つ: it was matched inside 「ポイントカードはお持ちですか？」 (honorific お持ち,
  "do you have"), a long way from the "hold, carry" 持つ that was planned. It still appeared on the wrap-up card
  ("understood it when you heard it") and in the end quiz (`quiz_miss`). From konbini `7a44c9da` `item_events`:
  `持つ|もつ seen_heard`, though the grader had said `not_used`.
- Cause: `wordKeys` (`worker/src/familiarity.ts` ~92) adds the kanji stem for verbs, so 持つ's key is the single
  kanji 持, which matches anywhere: お持ち, 持ち帰り, 気持ち. In `saveReview` (`worker/src/review.ts` ~394–396), that
  `heard` count overrides the grader's `not_used`.
- Fix ideas: a single-kanji stem only counts when it isn't part of another known word (check the vocab for a longer
  entry at that spot, e.g. 持ち帰り, 気持ち) and isn't the honorific お〜 form; or let the grader's `not_used` win when
  the only evidence is a `heard` from a one-kanji stem. Add a test with お持ちですか / 持ち帰り / 気持ち.
- Done: in `countUsage`, a conjugation stem (not the whole word or reading) only counts when it isn't right after
  お/ご and, for a kanji stem, isn't inside a kanji compound (`stemPattern`). So お持ちですか, 気持ち and 旅行 no
  longer count as 持つ / 行く, while 持ちます and お茶 still do. 持ち帰り still counts as 持つ; that seems fair.
  Tests in `tests/familiarity.test.ts`.

### #13: Workshop: ask open questions, not just yes/no (needs testing)
- Said (2026-12-04): "Ask more questions that aren't just yes or no, like what kind or how much"
- Where: `prompts/workshop.md` (word activities and the mini-chat at line 48). Add a rule to prefer open questions
  (何の / どんな / いくら / どのくらい / どこ) that make the learner produce the word, and keep yes/no questions rare.
- Done: added that rule after the activity list in `prompts/workshop.md`; it covers the word activities and the
  mini-chat.

Rows #14–#17 were typed into the settings Feedback box on the evening of 2026-12-04. Their `context_json` is the
same stale workshop `fea33c54…` opening as #9–#13, so it says nothing about them.

### #14: Too much debug text on the main screen (needs testing)
- Said (2026-12-04): "There's a lot of debug text on the screen still like stop talking → voice: 5.1s (wait 1.5s,
  model+tts 3.6s)"
- Where: `#latency` sat under the controls in `app/index.html`, filled by `showLatency()` in `app/src/main.ts`. The
  `#mic` line under the orb also appended the last recognizer cycle ("last mic 8.1 s, no-speech").
- Done: `#latency` moved into the settings section formerly "Phase 0 measurements", now "Debug: timing log". The
  `#mic` line shows only the mic stage ("mic: hearing speech"); per-cycle timing is still in the mic log that
  Copy log and Send feedback attach. Check on the phone that the main screen looks clean.

### #15: Tap words on the end-of-lesson summary to see translations (needs testing)
- Said (2026-12-04): "Make sure I can tap on words at the end of lesson summary and see their translations"
- Where: `renderWrapup()` (`app/src/lesson.ts`) builds plain `lang="ja"` spans. The card sits in `#transcript`, so
  `LookupSheet` already handles taps on `.w` words, but the card's words were never annotated.
- Done: after the card is shown (`app/src/main.ts`, end-of-session handler), every `lang="ja"` span on it is queued
  for `flushAnnotations()`, so the words, corrections, Remember lines and memory hooks get furigana and tap-to-look-
  up like transcript lines. Check that the word lists ("Practice these" etc.) open the lookup sheet.

### #16: Group the settings into collapsible sections (needs testing)
- Said (2026-12-04): "Organize the settings a bit to collapse different groups of options into dropdowns more"
- Done: in `app/index.html` the settings form keeps Passcode and Model at the top, then three collapsed
  `<details class="group">`: Voices (engine, voice pickers, speech rate, Test voices), Microphone (patience,
  continuous mic, dual ASR) and Lesson (quick-check, end quiz, furigana, audio-only). Styles in
  `app/src/style.css` (`form details.group`, `.group-body`). Check the layout on the phone.

### #17: Sakura night theme (deployed, needs testing)
- Said (2026-12-04): "Add a pixel art neon Sakura theme"
- Done (deployed 2026-12-04):
  - Settings → Display → Theme: Dark (the old look) or Neon sakura (pixel art). It's stored as `settings.theme` and
    sets `<html data-theme>`, and `THEME_COLOR` in `app/src/main.ts` updates the `theme-color` meta tag (Android
    status bar). Display also holds the furigana and audio-only switches now.
  - `app/src/style.css`: the hard-coded greys and blue became variables (`--field`, `--chip`, `--line`,
    `--accent`, `--on-accent`, `--group`, `--paused`), so a theme only overrides variables plus its own extras.
  - Reworked (2026-12-04) to match the PRDQ "yozakura" look: said "look at [PRDQ] at the sakura theme and re-work
    the alt theme on this app to be that style". Now called "Sakura night" (value is still `sakura`, so saved
    settings carry over).
  - A pixel-art night scene (`app/public/yozakura.png`, 320x180, scaled with `image-rendering: pixelated`) is a
    banner fixed behind the top of the page (status, Start, lesson card) that fades into plain navy below. Stars
    (`stars.svg`) twinkle and `petals.svg` drifts only inside the banner. Both animations stop with reduce-motion.
  - Said (2026-12-04): "keep the background on the transcript text solid and opaque so the text can be read. Use
    the theme to decorate the top area more ... and do less on the bottom area". The transcript (wrap-up cards
    included) sits on one solid panel; the dock and status card are more see-through so the scene shows there.
  - Said (2026-12-04): "the top area with the status button is still basically blank ... There can be some
    decoration around the edges of the screen where the transcript text doesn't go too". The status card shows
    a small scene on its right (darkened toward the text), and the idle orb is a pale pixel moon. A cherry branch with lanterns (`edge.png`,
    repeats vertically, mirrored on the right) runs down both screen edges outside the content column.
  - Said (2026-12-04): "the mountain behind the lesson summary also looks a bit odd, since it's mostly covered".
    The mountain and the moon's reflection came out of the scene; low hills and faint ripples replace them.
  - Said (2026-12-04): "remove the blossoms in the top left over the moon. maybe add something small to the very
    top? make the panel for the text fade out to the edges instead of a hard stop". The branch is gone; a string
    of five paper lanterns (`lanterns.png`) hangs across the left of the top bar; the transcript panel reaches past
    the text (16px on a phone, 44px on wider screens) and fades out on all four sides with a CSS mask.
  - Said (2026-12-04): "the transcript panel still looks like it has hard edges. you can only see a couple pixels
    of the pixel art behind it on my phone. Maybe make the whole thing very slightly transparent? and there's
    nothing on the right side of it visible". The panel is now a ::before layer at 88% opacity with a long fade
    (36px on a phone, 72px wider), so only the background fades, not the text. The edge strips are 44px wide on
    a phone with the branch drawn at half size (below 1024px), so blossoms show on both sides.
  - Said (2026-12-04): "make the lanterns at the top more minimal and the flowers at the edges of the transcript
    box less busy - fade out slightly less to not lose speakers' names", then "replace the torii and trees on the
    top right with a pagoda and water". Three small lanterns, no glow; the edge branch has two small blossom
    clusters and no lantern, at 70% opacity; the transcript fade is 14px on a phone (40px wider) so the
    Partner/You labels sit on solid background. The status card has its own scene (`status-scene.png`).
  - Said (2026-12-04): "make it a torii gate in water instead of the pagoda, the famous one". The status-card
    scene is now the Itsukushima (Miyajima) floating torii: black-capped kasagi with upturned ends, plaque post,
    nuki crossbeam, splayed main pillars with smaller support posts, standing in water with a rippled reflection.
  - Said (2026-12-04): "make the background behind the lesson summary also extend through behind the top panel
    with the speaking color icon and start button etc". The dock now paints the same scene at the same size and
    offset as the banner (`--scene-w`, `--scene-y`), so the scene runs unbroken behind it, yet the dock is still
    solid and hides the transcript scrolling underneath. The twinkling stars and petals don't show behind the dock.
  - Said (2026-12-04): "the torii gate doesn't look quite right. maybe make it slightly bigger and more detailed?"
    and "put a sakura tree branch slightly visible in the top left instead of the lanterns". The status scene is
    redrawn at 320x80: swept black kasagi over a red shimaki, gold-edged plaque, nuki with wedges, shaded pillars
    with black bands at the waterline, capped support posts with one tie beam. `corner-branch.png` replaces the
    lanterns and reaches in from the screen's top-left corner.
  - Panels are frosted glass (translucent navy, backdrop blur, faint pink border, rounded 14px, soft deep shadow).
    The sticky dock is a frosted bar with a glowing sunset-gradient line along its bottom. Pink accent (#ff9eb8)
    with dark ink; soft pink glow on Start. Font is IBM Plex Sans if installed, otherwise the system font.
  - The scene and sprites were generated by one-off Python scripts (not in the repo); edit the PNGs directly.
- Check on the phone: the edge sliver doesn't look like clutter, the status-card scene crop looks right at phone
  width, text stays readable over the scene, backdrop blur isn't sluggish, the orb glow is visible
  in each state, and the status bar colour (#0f1024) matches.

### #18: All Japanese in the app should be tappable for a translation (needs testing)
- Said (2026-12-04): "Make sure all Japanese on the app can be tapped to see the translation"
- Before: only transcript lines (and, after #15, the wrap-up card) had tappable words, because `LookupSheet` only
  listened for clicks on `#transcript`.
- Done:
  - `LookupSheet` now listens on `<main>`, so any `.w` word or `.k` kanji on the main screen opens it.
  - `annotateWithin(root)` in `app/src/main.ts` queues every `lang="ja"` element in a block for annotation. It
    runs on the wrap-up card and on the lesson card after `loadPlan()`.
  - `LessonCard.render()` (`app/src/lesson.ts`) puts the title and the Japanese word lists (workshop words,
    Review, Forms) in `lang="ja"` spans instead of one text string.
  - The status label under the orb (スタートを押してください, 聞いています…, 考え中…, 採点中…, 一時停止中…) goes
    through `setStatusLabel()`, which renders it with hard-coded tokens from `STATUS_TOKENS` (no annotate call).
    Furigana is hidden there (`#status-label rt`) so the one-row line doesn't grow. A tap on a word opens the lookup
    instead of interrupting the speaker; tapping elsewhere on the panel still interrupts.
- Still not tappable:
  - The live dictation box. It's transient, and the same text becomes a tappable "you" line.
  - Scene names in the Change lesson dropdown. They already show the English title.
  - The My words dialog. It already shows the gloss, and the lookup sheet would open behind the modal dialog.
- Check: the lesson card's words get furigana and open the lookup after the plan loads.

### #19: Neon city theme (needs testing)
- Said (2026-12-04): "using my preferences from above, make another theme, this one cyberpunk inspired", and
  "also capture in the codebase the preferences for themes to make this easier in the future".
- Done:
  - `THEMES.md` records the layout preferences from #17, the variables a theme sets, how to add one, and the art
    scripts. The art generators moved into `pipeline/art/` (with a small `pixel.py` canvas); assets are now named
    `<theme>-*.png` in `app/public/`.
  - `app/src/style.css`: the Sakura rules became a shared scenic layout under `[data-scenic]` (set by `main.ts` for
    any theme but Dark) driven by per-theme variables. Sakura night should look the same as before.
  - Neon city: rainy neon towers, signs and an elevated rail over a wet street; rain and distant flying traffic in
    the banner; a tall tower in the corner; a conduit with LEDs down the edges; neon-ring idle orb; flickering cyan-magenta line under the dock;
    6px corners and monospace UI labels.
  - Said (2026-12-04): "the background looks good - make it slightly larger with a better layout to fill space,
    and show through the status bar at the top (slightly transparent) instead of having it have its own art".
    The banner is taller (`min(560px, 72vh)`) and the city is dense across the whole width, since a phone only
    shows the middle third; bright signs stay out of the strip behind the status text. The status card has no
    scene of its own: it's 60% opaque with no blur, so the city shows through. `neon-status.png` is gone.
  - Said (2026-12-04): "the top-left feels a bit empty still, maybe a neon sign or something?". The corner piece
    is now a カラオケ neon sign hanging off the cables that flickers now and then.
  - Said (2026-12-04): "make it about twice that large, it's fine if it is partly cut off as if hanging over /
    into the scene". Shown at 320x96 and pushed up and left (`--corner-x`, `--corner-y`): the cables run
    off-screen and the bottom of the sign tucks behind the see-through status card.
  - Said (2026-12-04): "make it slightly bigger and slightly further up and left, to make the characters a bit
    clearer. make it dimmer as if it is far away". Now 400x120, offset -50px/-54px, no glow on the letters, and
    dimmed with `--corner-filter: brightness(0.6) saturate(0.85)` (a filter, so the flicker can still animate
    opacity).
  - Said (2026-12-04): "make the flicker effect less prominent, and move it up and left more slightly off the
    screen". The corner uses `flicker-soft` (dips to 86%/93% instead of 55%/85%); offset now -70px/-66px.
  - Said (2026-12-04): "it's really not working. remove that sign and make a tall building going up through and
    past there instead". The corner is now a tall tower at the left edge (`neon-corner.png`, 24x60 at 96x240):
    lit windows, pink and violet neon ledges, a cyan strip up its edge. It runs past the top of the screen, sits
    under everything in the dock (z-index -1), shows through the status card, and fades out before Start.
- Check on the phone: the rain isn't distracting, the status text reads over the city, the corner sign doesn't
  crowd the status card, and Sakura night is unchanged.

### #20: Kyoto rain theme (needs testing)
- Said (2026-12-04): "one more new theme - do a gentle kyoto rain rustic scene theme"
- Done (follows `THEMES.md`):
  - Banner (`kyoto-scene.png`), first draft: a stone lane of machiya toward the Yasaka pagoda (replaced, below).
    Content sits high so it shows through the see-through status card; `--scene-anchor: 0.1` for desktop.
  - Straight-down gentle rain (4.5s loop, 20%) and slow drifting mist in the banner; bamboo at the edges; a corner
    piece running down the left margin behind the status card.
  - Warm muted palette (washi text, amber accent, moss/rain-blue/plum speakers), 10px corners, serif headings and
    status label, paper-lantern idle orb.
  - `style.css`: a see-through status card is now just `--status-bg` + `--status-glass` (Neon city uses them
    too), and the sparkle layer takes `--sparkle-opacity`.
  - Said (2026-12-04): "make it more rural and traditional and less urban and brick". The banner is now a rural
    village in the hills north of Kyoto: thatched farmhouses (white plaster, dark timber, warm doorways) under
    layered cedar mountains and mist, flooded rice terraces with young rice and rain rings, a winding earth path
    with puddles, a jizō in a red bib and the walker under a red umbrella. The corner is a thatched eave with a
    string of dried persimmons hanging down the left margin. The machiya lane and the pagoda are gone.
  - Said (2026-12-04): "make it more like the feel and style of this live wallpaper" (a convenience store in the
    rain under trees). Original art in that mood: a small old wooden shop under a heavy green canopy, its shelves
    lit warm, a vending machine, a stone lantern, hydrangeas and wet flagstones streaked with reflected light.
    Palette is now deep green with amber; the corner is a leafy branch with a trailing vine; mist is green-grey.
    The shop stands right of centre for desktop, and a new `--scene-x` (80% on phones) pans it into view there.
  - Said (2026-12-04): "the top left feels a bit empty". The leafy corner branch used the canopy's greens and
    vanished into it. It's now a close maple branch along the top bar: darker leaves with lit edges and a few
    turned red-orange. (A glass wind chime hanging from it was tried and dropped: it hung under the mic orb.)
  - Said (2026-12-04): "the start lesson button is too similar to the color of the windows". The shop's light is
    now a pale fluorescent cream (window, door, glow and reflections), so it no longer reads as the amber button
    sitting in front of it on a phone. The stone lantern stays warm.
- Check on the phone: the shop roof shows in the status card and its window between Start and the lesson card;
  the red maple leaves show in the top-left corner.

## Recognizer options: Soniox (cloud) and Vosk (on-device)

Planned 2026-12-04. **Built 2026-12-05, not yet tested on the phone.** Code: `app/src/mic.ts`, `app/src/soniox.ts`,
`app/src/vosk.ts`, the engine interface in `app/src/stt.ts`, routes in `worker/src/index.ts`, migration
`0007_stt_usage.sql` (0006 was already taken), `pipeline/build-models.mjs`, tests in `tests/recognizers.test.ts` and
`tests/stt-api.test.ts`. Differences from the plan below: Soniox emits a final only at `<end>` (partials show the
final-so-far plus non-final text), closes on every turn instead of sending keepalives, and a new `onTick` event
keeps the mic watchdog quiet through silence. Vosk's pick rule gives Japanese a 0.1 confidence margin (flipped
when the app expects English); both results go in the mic log's `alt`. The turn log has `engine` and `sttMs` (last
partial → final), and the latency line shows them.

Add two speech recognizers next to Chrome's Web Speech one, picked in settings, so
they can be compared in the car for accuracy, delay and cost. Both hear English and Japanese in the same turn, which
fixes the `dualAsr` mic bug above and TODO #7 when they're selected.

### Why the current English option kills the mic
With `dualAsr` on, `recorder.start()` (`app/src/main.ts` ~291) opens a second mic stream for the Whisper retry. On
Android, Chrome's `SpeechRecognition` is the system Google speech service, a separate app. Android gives concurrent
mic audio to the foreground app (the page) and silence to the other, so the recognizer hears nothing. Starting the
recording after the recognizer's `audio` event doesn't help. Chrome, Brave, and a native app using the system
recognizer all hit this on Android 10 (the test phone). `SpeechRecognition.start(audioTrack)`, which would let the
page feed its own audio, isn't supported on Chrome for Android.

### Decisions
- Cloud: **Soniox** real-time (`stt-rt-v6`), about $0.12 per hour of audio, Japanese supported, per-token language
  tags, code-switching in one stream.
- On-device: **Vosk** (`vosk-browser` 0.0.8) running the small Japanese and small English models side by side.
- **SenseVoice (sherpa-onnx WASM) dropped.** Its 229 MiB model and an estimated 2–5 s decode per 5 s phrase on the
  phone would break the conversation's flow.
- Switching is a settings dropdown, Recognizer: Phone (Chrome) / Cloud (Soniox) / On-device (Vosk). No side-by-side
  mode. **Phone** is today's Web Speech `Listener`, kept as is (including `dualAsr` and the English-next-turn
  switching) and the default, so the new engines can always be switched off.
- Monthly Soniox cap: **30 hours** (about $3.60), confirmed 2026-12-04. Set `STT_MONTHLY_SECONDS_LIMIT` to `108000`.

### Build steps
1. **Shared mic capture** (`app/src/mic.ts`): `getUserMedia` plus an AudioWorklet that emits 16 kHz mono Float32
   chunks. Soniox and Vosk both use it; the Phone engine keeps opening its own mic. Close the stream before the app
   speaks (same reason as in `recorder.ts`: Android stays in call-audio mode otherwise).
2. **One engine interface** in `app/src/stt.ts`, matching the existing `Listener`: `start()`, `abort()`, `active`,
   `lang`, `continuous`, and the `ListenerEvents` callbacks (`onPartial`, `onFinal`, `onEnd`, `onError`, `onStage`).
   The rest of `main.ts` (patience window, silence nudges, mic log, watchdog) then works unchanged. Let `onFinal`
   optionally report the detected language.
3. **Soniox engine.**
   - Worker route `/api/stt/soniox-key`: `POST https://api.soniox.com/v1/auth/temporary-api-key` with
     `Authorization: Bearer $SONIOX_API_KEY` and body
     `{"usage_type":"transcribe_websocket","expires_in_seconds":60,"single_use":true,"max_session_duration_seconds":900}`.
     Response is `{"api_key":"snx_temp_..."}`. Refuse with 429 once the monthly cap is reached.
   - Browser connects straight to `wss://stt-rt.soniox.com/transcribe-websocket`, first frame JSON:
     `{"api_key":<temp>,"model":"stt-rt-v6","audio_format":"pcm_s16le","sample_rate":16000,"num_channels":1,
     "language_hints":["ja","en"],"enable_language_identification":true,"enable_endpoint_detection":true}`, then
     binary PCM frames. Soniox's own web SDK (1.4.0) sends the key this way, but the docs say keys sent only in the
     config are refused from 2027-01-15, so check the WebSocket API page for the replacement before then.
   - Responses carry `tokens[]` with `text`, `is_final`, `language`, `confidence`. Concatenate `text` directly
     (subwords). Non-final tokens are resent and replaced; final ones never change. Drop the `<end>` and `<fin>`
     tokens. Use `<end>` (endpoint detected) to start the patience window.
   - End with an empty text frame (`ws.send("")`) and read until `finished: true`. Idle timeout is 20 s by default;
     send `{"type":"keepalive"}` while the app is speaking if the socket stays open.
   - Count seconds of audio sent and POST them to a new `/api/stt/usage` route. New D1 migration
     `0006_stt_usage.sql` with table `stt_usage (month TEXT PRIMARY KEY, seconds INTEGER)`, mirroring `tts_usage`, and
     a `STT_MONTHLY_SECONDS_LIMIT` var in `wrangler.jsonc`. Show minutes used and cost in settings.
4. **Vosk engine.**
   - API: `createModel(absoluteUrl)` (relative URLs break, issue #82), `model.KaldiRecognizer(16000)`,
     `recognizer.setWords(true)`, `recognizer.on("result" | "partialresult")`,
     `recognizer.acceptWaveformFloat(samples, 16000)` (floats in -1..1; it scales them itself). Each model runs in
     its own blob worker; no SharedArrayBuffer or COOP/COEP needed.
   - Run the ja and en models on the same audio. Show partials from ja. For each final, keep whichever result has the
     higher mean word confidence, and record both in the debug log so the rule can be tuned.
   - Models: `vosk-model-small-ja-0.22` (47 MiB) and `vosk-model-small-en-us-0.15` (39 MiB). Both are over the 25 MiB
     static asset cap, and alphacephei.com serves `.zip` without CORS. Add `npm run models`
     (`pipeline/build-models.mjs`): download the official zips, repack as `.tar.gz` (top folder must hold `am/`,
     `conf/model.conf`, `graph/`, `ivector/`), split into parts of 20 MiB or less in `app/public/models/`
     (gitignored), and write a manifest. The client fetches the parts, joins them into a Blob, caches it in Cache
     Storage, and passes a blob URL to `createModel`. Add a "Download models now" button so the first download can
     happen on Wi-Fi.
   - `vosk-browser` hasn't had a library release since 2022, and the ja model is untested with it. Build it anyway
     and test on the phone; if the ja model won't load or runs too slowly, note what failed here and drop Vosk.
5. **Language handling in `main.ts`.** With Soniox or Vosk, send a turn that is mostly English (per-token languages,
   or `looksLikeEnglish`) as `[EN] ...`, like an English-mode Phone turn. Mixed turns go through as heard.
   `englishNext`, `askForEnglish` and `dualAsr` stay Phone-only. Label the `dualAsr` setting as Phone-only and note it
   breaks the mic on Android.
6. **Debug log.** Per turn, record the engine and the time from the end of speech to the final text (`englishAsrMs`
   in `TurnLog` is the closest existing field).
7. **Tests** (`tests/`): Soniox token assembly (non-final replacement, `<end>`/`<fin>` filtering, language share),
   the Vosk pick rule, and the key and usage routes including the cap (`tests/helpers/d1.ts`).
8. **Docs.** Add a decision row to PLAN.md's table next to "English in speech", and update that row.

### Setup the user does
- Create a Soniox account, add credit, then `wrangler secret put SONIOX_API_KEY`. Add `SONIOX_API_KEY=` to
  `.dev.vars.example`.
- `npm run migrate` for the new table.

### If we keep Soniox after testing
The plan above is built for a trial. Before Soniox becomes the everyday recognizer:
- **Key handling (deadline 2027-01-15).** The temporary key goes in the config frame's `api_key` field, which the
  docs say stops working on its own from 2027-01-15. Move it to whatever the WebSocket API page then documents for
  browsers (the key in the WebSocket protocols list, `new WebSocket(url, [...])`), or check what the current
  `@soniox/speech-to-text-web` does and copy that. Until this is done, the Soniox option breaks on that date.
- **Model updates.** `stt-rt-v6` is pinned. Soniox retires old models on short notice (`stt-rt-v5` is removed
  2026-12-15), so check https://docs.soniox.com/stt/models.mdx for deprecations, or make the model id a Worker var
  so it can change without a client deploy.
- **Dead zones.** The trial just reports a dropped connection as a mic error. For daily driving, either fall back to
  the Phone recognizer when the socket fails or the phone goes offline, or use `enable_reconnect`
  (`reconnect_token`, `last_seq`) to resume the stream.
- **Cost tracking.** The trial counts seconds the client sent, which drifts from Soniox's bill if a POST is lost.
  Compare against the Soniox Console usage after a month; if they differ, move counting to the Worker (count when
  minting keys with a per-session `client_reference_id`, then reconcile with the Console) and set a matching budget
  limit in the Console as a second cap.
- **Vocabulary.** Pass the lesson's scene words as `context.terms` (and a short `context.text` describing the
  scene) so Soniox favors them. Check the accuracy difference with the debug log.
- **Default and cleanup.** Make Soniox the default recognizer, and delete the Whisper path that only Soniox replaces:
  `dualAsr`, `Recorder` and `toWav16k` in `app/src/recorder.ts`, `dualTranscribe` in `main.ts`, and
  `/api/transcribe` with the Workers AI binding in `wrangler.jsonc`, unless the Phone engine still needs them.
- **Endpointing.** Compare Soniox's `<end>` timing with the app's patience window. If `<end>` is reliable, tune
  `max_endpoint_delay_ms` and `endpoint_sensitivity` and shorten the patience window for Soniox turns.

### Expected delay after you stop talking (estimates, to be checked with the debug log)
- Phone: about 0.3 s, plus the patience window.
- Soniox: about 0.3–0.5 s on a good signal, plus patience. Needs a connection the whole time.
- Vosk: about 0.2 s, plus patience. Works offline; less accurate on learner Japanese.

### References
- Soniox: https://docs.soniox.com/llms.txt (index), WebSocket API
  https://docs.soniox.com/api-reference/stt/websocket-api.mdx, temporary keys
  https://docs.soniox.com/authentication/temporary-api-keys.mdx, models https://docs.soniox.com/stt/models.mdx,
  pricing https://soniox.com/pricing
- vosk-browser: https://github.com/ccoreilly/vosk-browser (see `examples/modern-vanilla` for an AudioWorklet setup)
- Vosk models: https://alphacephei.com/vosk/models/model-list.json
- Chrome `start(audioTrack)` support: https://caniuse.com/mdn-api_speechrecognition_start_audiotrack
