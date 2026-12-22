# Milestone 2: Voice (plan, waiting for approval)

**Done when:** 20 Bangla, English and Banglish commands are tested with Emon.

## What the docs say (checked 2026-12-22, learn.microsoft.com, Azure AI Speech)

- Free tier speech-to-text is the short-audio REST API: 60 seconds, one request at a time,
  5 audio hours a month. You must name the language; it does not detect it.
- Bangla recognition is listed as `bn-IN` only, not `bn-BD`. Bangladeshi accent and
  Banglish accuracy are unknown until tested.
- Text-to-speech has Bangladeshi voices (`bn-BD-NabanitaNeural`, `bn-BD-PradeepNeural`).
  Free tier: 0.5 million characters a month, 20 requests a minute.

**Changed 2026-12-22:** Emon chose the browser's own speech (free, no account) over Azure.
The browser listens (`bn-BD` or `en-US`) and reads replies; steps 2, 3 and "You need" below
describe the Azure version, which is kept but unused.

## How it works

1. Pick **বাংলা** or **English**, hold the talk button, speak, release. Banglish uses বাংলা.
2. The browser makes a 16 kHz WAV (no new library, no ffmpeg) and sends it to Laravel.
3. Laravel asks Azure for the text. The transcript appears in the chat and goes to JARVIS.
4. JARVIS returns `display_text` and `speech_text` (Bangla script for Banglish speech).
5. A spoken command gets a spoken reply; a typed one gets text only. A stop button mutes it.

- Each voice command is one Codex run and counts against the 20 a day.
- Audio goes to Microsoft. It is not stored on this PC.
- Messages record that they came from voice, so voice can never approve anything (M4).
- The kill switch blocks voice too. The key stays on the server.

## Approaches

| Approach | Trade-off | Choice |
|---|---|---|
| Azure for both, language button | As specified and free; Bangla listening is `bn-IN` | **Chosen** |
| Browser speech recognition for listening | May offer `bn-BD`; audio goes to the browser maker, not every browser has it | Fallback if tests fail |
| Paid Azure fast transcription | Accepts browser audio and picks between listed languages; not on the free tier, still no `bn-BD` | No |

## Files

```
compose.yaml, .env.example                     AZURE_SPEECH_KEY, AZURE_SPEECH_REGION
app/app/Services/Speech.php                    Azure listen and speak
app/app/Http/Controllers/VoiceController.php
app/database/migrations/…_add_voice.php        messages: source, speech_text
app/app/Services/Jarvis.php                    display_text and speech_text
app/resources/js/Voice.jsx                     push-to-talk and playback
app/tests/Feature/VoiceTest.php                with a fake Azure
evals/voice-commands.md                        the 20 commands and results
```

## Order

1. Server side with a fake Azure, tests shown.
2. Talk button and playback.
3. You add the key; one real Bangla and one English check.
4. We run the 20 commands together and record what was heard.

## You need

A free (F0) Azure Speech resource. Put `AZURE_SPEECH_KEY` and `AZURE_SPEECH_REGION`
(for example `southeastasia`) in `.env` yourself.
