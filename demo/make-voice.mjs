// Generate the voiceover segments with edge-tts (invoked through uvx per repo Python rules).
import { execFileSync } from 'node:child_process'
import { mkdir, readFile, writeFile } from 'node:fs/promises'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

const __dirname = path.dirname(fileURLToPath(import.meta.url))
const script = JSON.parse(await readFile(path.join(__dirname, 'script', 'voiceover.json'), 'utf8'))
const audioDir = path.join(__dirname, 'audio')
await mkdir(audioDir, { recursive: true })

function probeDuration(file) {
  const output = execFileSync(
    'ffprobe',
    ['-v', 'error', '-show_entries', 'format=duration', '-of', 'default=nw=1:nk=1', file],
    { encoding: 'utf8' },
  )
  return Number.parseFloat(output.trim())
}

const timings = []
for (const segment of script.segments) {
  const out = path.join(audioDir, `${segment.id}.mp3`)
  const srtOut = path.join(audioDir, `${segment.id}.srt`)
  console.log(`Generating ${segment.id}…`)
  execFileSync(
    'uvx',
    [
      'edge-tts',
      '--voice',
      script.voice,
      '--rate',
      script.rate,
      '--text',
      segment.text,
      '--write-media',
      out,
      '--write-subtitles',
      srtOut,
    ],
    { stdio: ['ignore', 'ignore', 'inherit'] },
  )
  const duration = probeDuration(out)
  timings.push({ id: segment.id, text: segment.text, file: out, srt: srtOut, duration })
  console.log(`  ${duration.toFixed(2)}s`)
}

const total = timings.reduce((sum, item) => sum + item.duration, 0)
await writeFile(
  path.join(audioDir, 'timings.json'),
  JSON.stringify({ voice: script.voice, rate: script.rate, total, segments: timings }, null, 2),
)
console.log(`Total speech: ${total.toFixed(2)}s`)
