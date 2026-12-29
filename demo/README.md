# Anveshan 2-minute demo video

**Final video:** [`anveshan-demo.mp4`](./anveshan-demo.mp4) — 1920×1080, 30 fps, H.264/AAC, 2:00.
**Captions:** [`anveshan-demo.srt`](./anveshan-demo.srt)
**Thumbnail:** [`anveshan-demo-thumbnail.jpg`](./anveshan-demo-thumbnail.jpg)

The product footage is a real Playwright session against <https://anveshan-livid.vercel.app>: it creates a workspace through the UI, then explores the map, opens a branch digest, expands a new branch, asks the tutor a question, inspects a citation, plays the digest audio, opens Sources, and shows the library sidebar. A visible cursor, click ripples, and focus rings are injected into the page so every interaction is legible.

## Storyboard

| Time | Chapter | What happens |
|---|---|---|
| 0:00–0:08 | 01 Your Library | Landing hero and value proposition |
| 0:08–0:18 | 02 How it works | Scroll to the three-step guide |
| 0:18–0:35 | 03 Build a map | New workspace modal → Both → upload notes → prompt/title → Create; real building status |
| 0:35–0:49 | 04 Explore the map | Whole-map overview, zoom, select Active recall → focus |
| 0:49–1:03 | 05 Go deeper | Digest, key points, full explanation |
| 1:03–1:20 | 06 Grow a branch | Select the testing-effect branch → Explore → real expansion → new sub-topics |
| 1:20–1:40 | 07 Ask the tutor | Ask a weekly-routine question → streamed answer → inline citation popover |
| 1:40–1:50 | 08 Listen & manage | Listen/Stop audio → Sources modal → library sidebar |
| 1:50–2:00 | Outro | Brand card + live URL |

## Pipeline

```bash
cd demo
npm install

# 1. Generate voiceover + sentence timings (edge-tts via uvx)
node make-voice.mjs

# 2. Generate the original music bed (uv via PEP 723)
uv run make-music.py

# 3. Pre-seed a backup workspace through the live public API (optional fallback)
node preseed.mjs

# 4. Record the real UI takes; `create` makes a fresh workspace and prepares the tour
node record.mjs create
node record.mjs map digest explore ask listen sources sidebar
node record.mjs hook how outro

# 5. Build captions, chapter labels, and the final MP4
node make-subs.mjs
node overlays/make-labels.mjs
node build.mjs
```

`record.mjs` uses Chromium at `C:/Users/saura/AppData/Local/ms-playwright/chromium-1259/chrome-win64/chrome.exe` by default; override with `CHROME_PATH`. Recorded takes, session cookies, audio intermediates, and segments live in gitignored `raw/`, `tmp/`, and `audio/`.

### Notes

- **Audio:** voiceover is `en-IN-NeerjaExpressiveNeural` via `edge-tts`; music is an original synthesized ambient pad (`make-music.py`). Final mix is loudness-normalized to about −16 LUFS.
- **Captions:** edge-tts sentence timings are shifted onto the segment timeline, wrapped, and burned in with libass using the bundled Noto Sans fonts. `anveshan-demo.srt` is the sidecar file.
- **Time compression:** map-building and branch-research waits are cut with fades; the Ask segment skips the long "Thinking…" wait and slows the streamed answer slightly so it stays readable.
- **Workspace lifecycle:** recording creates temporary anonymous workspaces on the live app. They are isolated by an anonymous signed cookie (never committed) and are not visible to other visitors.
- **Fonts:** Noto Sans static TTFs are from the Noto project (SIL Open Font License 1.1), used for captions and overlay labels.
