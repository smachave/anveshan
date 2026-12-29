// Build the final SRT and ASS caption files from edge-tts sentence timings.
import { readFile, writeFile } from 'node:fs/promises'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

const __dirname = path.dirname(fileURLToPath(import.meta.url))
const timeline = JSON.parse(await readFile(path.join(__dirname, 'script', 'timeline.json'), 'utf8'))

function parseTimestamp(value) {
  const [hh, mm, rest] = value.trim().split(':')
  const [ss, ms] = rest.split(',')
  return Number(hh) * 3600 + Number(mm) * 60 + Number(ss) + Number(ms) / 1000
}

function formatSrt(seconds) {
  const totalMs = Math.max(0, Math.round(seconds * 1000))
  const hh = Math.floor(totalMs / 3_600_000)
  const mm = Math.floor((totalMs % 3_600_000) / 60_000)
  const ss = Math.floor((totalMs % 60_000) / 1000)
  const ms = totalMs % 1000
  return `${String(hh).padStart(2, '0')}:${String(mm).padStart(2, '0')}:${String(ss).padStart(2, '0')},${String(ms).padStart(3, '0')}`
}

function formatAss(seconds) {
  const totalCs = Math.max(0, Math.round(seconds * 100))
  const hh = Math.floor(totalCs / 360_000)
  const mm = Math.floor((totalCs % 360_000) / 6000)
  const ss = Math.floor((totalCs % 6000) / 100)
  const cs = totalCs % 100
  return `${hh}:${String(mm).padStart(2, '0')}:${String(ss).padStart(2, '0')}.${String(cs).padStart(2, '0')}`
}

function parseSrt(text) {
  const cues = []
  const blocks = text.replace(/\r/g, '').trim().split(/\n\n+/)
  for (const block of blocks) {
    const lines = block.split('\n')
    const timingIndex = lines.findIndex((line) => line.includes('-->'))
    if (timingIndex < 0) continue
    const [start, end] = lines[timingIndex].split('-->').map(parseTimestamp)
    const caption = lines.slice(timingIndex + 1).join(' ').replace(/\s+/g, ' ').trim()
    if (caption) cues.push({ start, end, text: caption })
  }
  return cues
}

function splitCaption(text, maxChars = 86) {
  if (text.length <= maxChars) return text
  // Prefer splitting at a sentence boundary, then at a comma, then at a word near the middle.
  const sentences = text.match(/[^.!?]+[.!?]+["']?|\S[^.!?]*$/g) ?? [text]
  if (sentences.length > 1) {
    const first = sentences[0].trim()
    const rest = sentences.slice(1).join(' ').trim()
    if (first.length <= maxChars && rest.length <= maxChars) return `${first}\n${rest}`
  }
  const words = text.split(' ')
  let best = -1
  let bestDiff = Infinity
  let length = 0
  for (let i = 0; i < words.length - 1; i += 1) {
    length += words[i].length + 1
    const diff = Math.abs(length - text.length / 2)
    if (diff < bestDiff) {
      bestDiff = diff
      best = i
    }
  }
  return `${words.slice(0, best + 1).join(' ')}\n${words.slice(best + 1).join(' ')}`
}

const allCues = []
for (const segment of timeline.segments) {
  const srtPath = path.join(__dirname, 'audio', `${segment.id}.srt`)
  const raw = parseSrt(await readFile(srtPath, 'utf8'))
  const offset = segment.start + segment.voStart
  const segCues = raw.map((cue) => ({
    start: cue.start + offset,
    end: cue.end + offset,
    text: splitCaption(cue.text),
  }))
  // Clamp within the segment and remove tiny overlaps.
  for (let i = 0; i < segCues.length; i += 1) {
    const cue = segCues[i]
    cue.start = Math.max(segment.start + 0.05, cue.start)
    cue.end = Math.min(segment.start + segment.duration - 0.08, cue.end)
    if (i + 1 < segCues.length && segCues[i + 1].start < cue.end) {
      cue.end = Math.max(cue.start + 0.3, segCues[i + 1].start - 0.03)
    }
  }
  allCues.push(...segCues)
}

const srt = allCues
  .map((cue, index) => `${index + 1}\n${formatSrt(cue.start)} --> ${formatSrt(cue.end)}\n${cue.text}\n`)
  .join('\n')
await writeFile(path.join(__dirname, 'anveshan-demo.srt'), srt, 'utf8')

const assHeader = `[Script Info]
Title: Anveshan — 2 minute demo
ScriptType: v4.00+
PlayResX: 1920
PlayResY: 1080
WrapStyle: 0
ScaledBorderAndShadow: yes
YCbCr Matrix: TV.709

[V4+ Styles]
Format: Name, Fontname, Fontsize, PrimaryColour, SecondaryColour, OutlineColour, BackColour, Bold, Italic, Underline, StrikeOut, ScaleX, ScaleY, Spacing, Angle, BorderStyle, Outline, Shadow, Alignment, MarginL, MarginR, MarginV, Encoding
Style: Caption,Noto Sans,45,&H00FFFFFF,&H000000FF,&H001C1917,&H80000000,-1,0,0,0,100,100,0,0,1,3.0,1.2,2,180,180,44,1

[Events]
Format: Layer, Start, End, Style, Name, MarginL, MarginR, MarginV, Effect, Text
`
const assEvents = allCues
  .map((cue) => {
    const text = cue.text.replace(/\n/g, '\\N').replace(/[{}]/g, '')
    return `Dialogue: 0,${formatAss(cue.start)},${formatAss(cue.end)},Caption,,0,0,0,,{\\fad(140,120)}${text}`
  })
  .join('\n')
await writeFile(path.join(__dirname, 'tmp', 'captions.ass'), `${assHeader}${assEvents}\n`, 'utf8')
console.log(`Captions: ${allCues.length} cues; wrote anveshan-demo.srt and tmp/captions.ass`)
