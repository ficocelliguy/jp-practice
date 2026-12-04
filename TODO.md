- play a little sound for correct answers during warm-up (needs testing)
- increase patience time during warm-up (needs testing)
- chrome also blocks the mic entirely if the feature to listen in both english and japanese is enabled (cause and
  fix plan in "Recognizer options" below)
- No real way to end lesson (needs testing)
- make a simple local command for all of the buttons like pause or end lesson (needs testing)

## Open app feedback (from D1 `requests`, pulled 2026-12-04)

Each item is a row in the remote D1 `requests` table with `status = 'open'`. Read the full row, including the
transcript and debug log in `context_json`, with:

    npx wrangler d1 execute jp-practice --remote --json --command "SELECT * FROM requests WHERE id = <id>"

When an item is fixed and deployed, close it so `npm run feedback` stops listing it. This also drops the debug log
from items closed over a month ago:

    npm run feedback:done -- <id> [<id> ...]

### #6: Android Auto resumes the podcast mid-lesson (needs testing)
- Said (2026-12-04, workshop lesson): "when connected to Android auto it is trying to resume my podcast while during
  the lesson which is interrupting some of the things I say"
- Likely cause: when the app stops playing audio (TTS ends, or `Speaker.sleep()` in `app/src/tts.ts` stops the
  keep-awake hiss before the mic opens), Android hands media focus back and the car resumes the previous player.
  TTS plays through `new Audio(url)` and an `AudioContext` (`app/src/tts.ts` ~120–185, ~306).
- Ideas: register `navigator.mediaSession` metadata and action handlers so the app keeps the session for the whole
  lesson; keep a silent or near-silent stream playing through listening turns rather than sleeping; check whether
  the hiss stopping in `sleep()` is what releases focus. Needs testing in the car.
- Fix: `Speaker.holdFocus()` plays a looping 30 s near-silent track from Start (and Resume) until `stop()`, so
  Chrome holds long-term media focus instead of the transient focus short TTS clips get. Media Session pause/play
  handlers map the car buttons to pausing and resuming the lesson. Check in the car that the mic still works
  while the track plays.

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

### #8: Back button should close the settings window (needs testing)
- Said (2026-12-04): "Make the back button close the settings window"
- Where: `<dialog id="settings">` in `app/index.html`; opened with `settingsDialog.showModal()` in `app/src/main.ts`
  (~848, ~1430), closed by `#close-settings` (~1431). Nothing handles `popstate` today, so Android's back gesture
  leaves the page instead of closing the dialog.
- Fix: push a history entry on open and close the dialog on `popstate`; when the dialog closes another way, pop that
  entry. The "My words" dialog (`#words`) probably needs the same treatment.
- Done: `closeOnBack()` in `app/src/back.ts` does this for both `#settings` and `#words`. Check on the phone that
  back closes the dialog, and that closing it with ✕ and then pressing back leaves the page in one press.

## Recognizer options: Soniox (cloud) and Vosk (on-device)

Planned 2026-12-04, not started. Add two speech recognizers next to Chrome's Web Speech one, picked in settings, so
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
