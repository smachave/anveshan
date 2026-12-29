// Assemble the 2-minute demo video from Playwright takes, voiceover, music, captions and labels.
import { execFileSync } from 'node:child_process'
import { mkdir, readFile, writeFile } from 'node:fs/promises'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

const __dirname = path.dirname(fileURLToPath(import.meta.url))
const RAW_DIR = path.join(__dirname, 'raw')
const SEG_DIR = path.join(__dirname, 'tmp', 'segments')
const TMP_DIR = path.join(__dirname, 'tmp')
const OUT_FILE = path.join(__dirname, 'anveshan-demo.mp4')
const W = 1920
const H = 1080
const FPS = 30

await mkdir(SEG_DIR, { recursive: true })
const takes = JSON.parse(await readFile(path.join(RAW_DIR, 'takes.json'), 'utf8'))
const timeline = JSON.parse(await readFile(path.join(__dirname, 'script', 'timeline.json'), 'utf8'))

function run(args, { quiet = false } = {}) {
  if (!quiet) console.log(`$ ffmpeg ${args.map((a) => (/\s/.test(a) ? JSON.stringify(a) : a)).join(' ')}`)
  execFileSync('ffmpeg', ['-y', '-hide_banner', '-loglevel', 'error', ...args], {
    cwd: __dirname,
    stdio: 'inherit',
  })
}

function probeDuration(file) {
  const out = execFileSync(
    'ffprobe',
    ['-v', 'error', '-show_entries', 'format=duration', '-of', 'default=nw=1:nk=1', file],
    { cwd: __dirname, encoding: 'utf8' },
  )
  return Number.parseFloat(out.trim())
}

const VIDEO_ENCODE = [
  '-an',
  '-c:v', 'libx264',
  '-preset', 'medium',
  '-crf', '16',
  '-profile:v', 'high',
  '-level', '4.1',
  '-pix_fmt', 'yuv420p',
  '-r', String(FPS),
  '-g', '60',
  '-keyint_min', '30',
  '-sc_threshold', '0',
  '-movflags', '+faststart',
]

const rawPath = (name) => `raw/${name}.webm`

async function renderSimple(name, rawName, ss, duration) {
  const out = path.join(SEG_DIR, `${name}.mp4`)
  run([
    '-ss', ss.toFixed(3),
    '-t', (duration + 0.5).toFixed(3),
    '-i', rawPath(rawName),
    '-vf', `fps=${FPS},scale=${W}:${H}:flags=lanczos,setsar=1,tpad=stop_mode=clone:stop_duration=0.6,format=yuv420p`,
    '-frames:v', String(Math.round(duration * FPS)),
    ...VIDEO_ENCODE,
    path.relative(__dirname, out),
  ])
  return out
}

async function renderSubclip(outPath, rawName, ss, rawDuration, { speed = 1, slow = 1 } = {}) {
  const pts = `(PTS-STARTPTS)/${speed}*${slow}`
  const vf = `setpts=${pts},fps=${FPS},scale=${W}:${H}:flags=lanczos,setsar=1,tpad=stop_mode=clone:stop_duration=0.6,format=yuv420p`
  const outDuration = (rawDuration / speed) * slow
  run([
    '-ss', ss.toFixed(3),
    '-t', (rawDuration + 0.6).toFixed(3),
    '-i', rawPath(rawName),
    '-vf', vf,
    '-frames:v', String(Math.round(outDuration * FPS)),
    ...VIDEO_ENCODE,
    path.relative(__dirname, outPath),
  ])
  return outPath
}

async function xfadeClips(outPath, clipA, clipB, durationA, durationB, xfadeDur) {
  const offset = durationA - xfadeDur
  const total = durationA + durationB - xfadeDur
  run([
    '-i', path.relative(__dirname, clipA),
    '-i', path.relative(__dirname, clipB),
    '-filter_complex',
    `[0:v][1:v]xfade=transition=fade:duration=${xfadeDur.toFixed(3)}:offset=${offset.toFixed(3)},fps=${FPS},tpad=stop_mode=clone:stop_duration=0.4,format=yuv420p[v]`,
    '-map', '[v]',
    '-frames:v', String(Math.round(total * FPS)),
    ...VIDEO_ENCODE,
    path.relative(__dirname, outPath),
  ])
  return outPath
}

async function concatClips(outPath, clipPaths) {
  const listFile = path.join(TMP_DIR, `concat-${path.basename(outPath, '.mp4')}.txt`)
  await writeFile(
    listFile,
    clipPaths.map((file) => `file '${path.resolve(file).replace(/\\/g, '/')}'`).join('\n') + '\n',
  )
  run([
    '-f', 'concat',
    '-safe', '0',
    '-i', path.relative(__dirname, listFile),
    '-c', 'copy',
    path.relative(__dirname, outPath),
  ])
  return outPath
}

// ---------------------------------------------------------------------------
// 03-create: speed up the form, crossfade into the real "Queued" workspace screen
// ---------------------------------------------------------------------------
async function renderCreate() {
  const form = path.join(SEG_DIR, '03a-form.mp4')
  const build = path.join(SEG_DIR, '03b-build.mp4')
  const formStart = 3.244
  const formEnd = 19.95
  const formSpeed = 1.48
  const buildStart = 21.0
  const buildEnd = 25.52
  const buildSlow = 1.31
  const xfadeDur = 0.25
  await renderSubclip(form, 'create', formStart, formEnd - formStart, { speed: formSpeed })
  await renderSubclip(build, 'create', buildStart, buildEnd - buildStart, { slow: buildSlow })
  const formDur = probeDuration(form)
  const buildDur = probeDuration(build)
  const out = path.join(SEG_DIR, '03-create.mp4')
  await xfadeClips(out, form, build, formDur, buildDur, xfadeDur)
  // Pad/trim to the exact timeline duration.
  const target = timeline.segments.find((s) => s.id === '03-create').duration
  const actual = probeDuration(out)
  if (Math.abs(actual - target) > 0.005) {
    const fixed = path.join(SEG_DIR, '03-create-fixed.mp4')
    run([
      '-i', path.relative(__dirname, out),
      '-vf', `fps=${FPS},tpad=stop_mode=clone:stop_duration=${Math.max(0.2, target - actual + 0.4).toFixed(3)},format=yuv420p`,
      '-frames:v', String(Math.round(target * FPS)),
      ...VIDEO_ENCODE,
      path.relative(__dirname, fixed),
    ])
    return fixed
  }
  return out
}

// ---------------------------------------------------------------------------
// 06-explore: keep selection + click + Researching, cut to the grown branch
// ---------------------------------------------------------------------------
async function renderExplore() {
  const ev = takes.explore.events
  const trim = takes.explore.trimStart
  const aStart = trim
  const aDur = ev.expandClickRel + 3.0
  const bStart = trim + ev.expandDoneRel - 0.3
  const xfadeDur = 0.25
  const bDur = 16.8 - aDur + xfadeDur
  const clipA = path.join(SEG_DIR, '06a-explore.mp4')
  const clipB = path.join(SEG_DIR, '06b-explore.mp4')
  await renderSubclip(clipA, 'explore', aStart, aDur)
  await renderSubclip(clipB, 'explore', bStart, bDur)
  const durA = probeDuration(clipA)
  const durB = probeDuration(clipB)
  const out = path.join(SEG_DIR, '06-explore.mp4')
  await xfadeClips(out, clipA, clipB, durA, durB, xfadeDur)
  const target = 16.8
  const actual = probeDuration(out)
  if (Math.abs(actual - target) > 0.005) {
    const fixed = path.join(SEG_DIR, '06-explore-fixed.mp4')
    run([
      '-i', path.relative(__dirname, out),
      '-vf', `fps=${FPS},tpad=stop_mode=clone:stop_duration=${Math.max(0.2, target - actual + 0.3).toFixed(3)},format=yuv420p`,
      '-frames:v', String(Math.round(target * FPS)),
      ...VIDEO_ENCODE,
      path.relative(__dirname, fixed),
    ])
    return fixed
  }
  return out
}

// ---------------------------------------------------------------------------
// 07-ask: typing -> brief Thinking -> streamed answer -> citation popover
// Raw timings were inspected frame-by-frame: Thinking 22.2–31.7, stream 31.7–34.2,
// answer + click 34.2–36.55, settled citation popover 36.55–40.75.
// ---------------------------------------------------------------------------
async function renderAsk() {
  const clipA = path.join(SEG_DIR, '07a-ask.mp4')
  const clipB = path.join(SEG_DIR, '07b-ask.mp4')
  const clipC = path.join(SEG_DIR, '07c-ask.mp4')
  const clipD = path.join(SEG_DIR, '07d-ask.mp4')
  const clipE = path.join(SEG_DIR, '07e-ask.mp4')
  await renderSubclip(clipA, 'ask', 14.5, 7.65, { speed: 1.1 })
  await renderSubclip(clipB, 'ask', 22.2, 3.0)
  await renderSubclip(clipC, 'ask', 31.7, 2.5, { slow: 1.65 })
  // Stop just before the citation popover renders at its transient top-left position.
  await renderSubclip(clipD, 'ask', 34.2, 1.4)
  await renderSubclip(clipE, 'ask', 36.55, 4.6)

  const durations = []
  for (const clip of [clipA, clipB, clipC, clipD, clipE]) durations.push(probeDuration(clip))
  const target = 20.0
  const desiredE = target - durations.slice(0, 4).reduce((sum, value) => sum + value, 0)
  const fixedE = path.join(SEG_DIR, '07e-ask-fixed.mp4')
  run([
    '-i', path.relative(__dirname, clipE),
    '-vf', `fps=${FPS},tpad=stop_mode=clone:stop_duration=${Math.max(0.2, desiredE - durations[4] + 0.3).toFixed(3)},format=yuv420p`,
    '-frames:v', String(Math.round(desiredE * FPS)),
    ...VIDEO_ENCODE,
    path.relative(__dirname, fixedE),
  ])
  const out = path.join(SEG_DIR, '07-ask.mp4')
  await concatClips(out, [clipA, clipB, clipC, clipD, fixedE])
  return out
}

// ---------------------------------------------------------------------------
// 08-listen: Listen -> Sources -> Library sidebar (10s total)
// ---------------------------------------------------------------------------
async function renderListenManage() {
  const l = takes.listen
  const lTrim = l.trimStart
  const lClick = lTrim + l.events.listenClickRel
  const lPlaying = lTrim + l.events.listenPlayingRel

  const clips = []
  const l1 = path.join(SEG_DIR, '08a-listen-click.mp4')
  const l2 = path.join(SEG_DIR, '08b-listen-playing.mp4')
  const s1 = path.join(SEG_DIR, '08c-sources.mp4')
  const b1 = path.join(SEG_DIR, '08d-sidebar.mp4')

  await renderSubclip(l1, 'listen', lTrim, lClick - lTrim + 0.35)
  await renderSubclip(l2, 'listen', lPlaying - 0.15, 1.34)
  // Start at the Sources click (raw 4.0) and at the sidebar click (raw 4.9) so
  // the modal/sidebar appear immediately after each cut.
  await renderSubclip(s1, 'sources', 4.0, 4.05)
  await renderSubclip(b1, 'sidebar', 4.9, 2.43)
  clips.push(l1, l2, s1, b1)
  const out = path.join(SEG_DIR, '08-listen.mp4')
  await concatClips(out, clips)
  // Pad/trim to exactly 10.0s.
  const target = timeline.segments.find((s) => s.id === '08-listen').duration
  const actual = probeDuration(out)
  if (Math.abs(actual - target) > 0.005) {
    const fixed = path.join(SEG_DIR, '08-listen-fixed.mp4')
    run([
      '-i', path.relative(__dirname, out),
      '-vf', `fps=${FPS},tpad=stop_mode=clone:stop_duration=${Math.max(0.2, target - actual + 0.3).toFixed(3)},format=yuv420p`,
      '-frames:v', String(Math.round(target * FPS)),
      ...VIDEO_ENCODE,
      path.relative(__dirname, fixed),
    ])
    return fixed
  }
  return out
}

// ---------------------------------------------------------------------------
// 1. Video segments
// ---------------------------------------------------------------------------
console.log('Rendering segments…')
const segmentFiles = []
const rendered = {}

rendered['01-hook'] = await renderSimple('01-hook', 'hook', 2.55, 8.6)
rendered['02-how'] = await renderSimple('02-how', 'how', 2.15, 9.8)
rendered['03-create'] = await renderCreate()
rendered['04-map'] = await renderSimple('04-map', 'map', takes.map.trimStart, 13.8)
rendered['05-digest'] = await renderSimple('05-digest', 'digest', takes.digest.trimStart, 14.0)
rendered['06-explore'] = await renderExplore()
rendered['07-ask'] = await renderAsk()
rendered['08-listen'] = await renderListenManage()
rendered['09-outro'] = await renderSimple('09-outro', 'outro', takes.outro.trimStart, 10.0)

for (const segment of timeline.segments) {
  const file = rendered[segment.id]
  const duration = probeDuration(file)
  console.log(`  ${segment.id}: ${duration.toFixed(3)}s (target ${segment.duration.toFixed(1)}s)`)
  segmentFiles.push(file)
}

const cleanVideo = path.join(TMP_DIR, 'video-clean.mp4')
await concatClips(cleanVideo, segmentFiles)
console.log(`Clean video: ${probeDuration(cleanVideo).toFixed(3)}s`)

// ---------------------------------------------------------------------------
// 2. Audio mix: voiceover at exact offsets + quiet original music bed
// ---------------------------------------------------------------------------
console.log('Mixing audio…')
const audioInputs = []
const filterParts = []
for (let i = 0; i < timeline.segments.length; i += 1) {
  const segment = timeline.segments[i]
  audioInputs.push('-i', `audio/${segment.id}.mp3`)
  const delayMs = Math.round((segment.start + segment.voStart) * 1000)
  filterParts.push(
    `[${i}:a]aresample=48000,aformat=channel_layouts=stereo,adelay=${delayMs}|${delayMs},volume=1.0[a${i}]`,
  )
}
const musicIndex = timeline.segments.length
audioInputs.push('-i', 'audio/music.wav')
filterParts.push(
  `[${musicIndex}:a]aresample=48000,aformat=channel_layouts=stereo,volume=0.11,atrim=0:120,afade=t=in:st=0:d=2,afade=t=out:st=116:d=4[a${musicIndex}]`,
)
const mixInputs = [...Array(timeline.segments.length).keys(), musicIndex].map((i) => `[a${i}]`).join('')
filterParts.push(
  `${mixInputs}amix=inputs=${timeline.segments.length + 1}:normalize=0:dropout_transition=0,atrim=0:120,apad=whole_dur=120,loudnorm=I=-16:TP=-1.5:LRA=11,aresample=48000,atrim=0:120[mix]`,
)
const mixWav = path.join(TMP_DIR, 'mix.wav')
run([
  ...audioInputs,
  '-filter_complex', filterParts.join(';'),
  '-map', '[mix]',
  '-c:a', 'pcm_s16le',
  '-ar', '48000',
  path.relative(__dirname, mixWav),
])
console.log(`Audio mix: ${probeDuration(mixWav).toFixed(3)}s`)

// ---------------------------------------------------------------------------
// 3. Final pass: chapter labels + captions + fades + audio
// ---------------------------------------------------------------------------
console.log('Final pass…')
const labels = timeline.segments.filter((segment) => segment.label)
const finalInputs = ['-i', 'tmp/video-clean.mp4', '-i', 'tmp/mix.wav']
for (const segment of labels) {
  finalInputs.push('-loop', '1', '-framerate', String(FPS), '-t', '120', '-i', `overlays/chapter-${segment.label}.png`)
}

const finalFilters = []
let current = '[0:v]fps=30,format=yuv420p[base0]'
finalFilters.push(current)
let baseLabel = 'base0'
for (let i = 0; i < labels.length; i += 1) {
  const segment = labels[i]
  const inputIndex = 2 + i
  const start = segment.start + 0.12
  // The library sidebar opens over the left edge near the end of chapter 08,
  // so fade that chapter label out before the sidebar appears.
  const end = segment.label === '08' ? 107.65 : segment.start + segment.duration - 0.12
  const fadeIn = 0.3
  const fadeOut = 0.3
  finalFilters.push(
    `[${inputIndex}:v]format=rgba,fade=t=in:st=${start.toFixed(2)}:d=${fadeIn}:alpha=1,fade=t=out:st=${(end - fadeOut).toFixed(2)}:d=${fadeOut}:alpha=1[label${i}]`,
  )
  finalFilters.push(
    `[${baseLabel}][label${i}]overlay=x=12:y=62:enable='between(t,${start.toFixed(2)},${end.toFixed(2)})'[base${i + 1}]`,
  )
  baseLabel = `base${i + 1}`
}
finalFilters.push(
  `[${baseLabel}]subtitles=tmp/captions.ass:fontsdir=fonts,fade=t=in:st=0:d=0.45:color=0xfafaf9,fade=t=out:st=119.35:d=0.65:color=0xfafaf9,format=yuv420p[vout]`,
)

run([
  ...finalInputs,
  '-filter_complex', finalFilters.join(';'),
  '-map', '[vout]',
  '-map', '1:a',
  '-t', '120',
  '-c:v', 'libx264',
  '-preset', 'slow',
  '-crf', '18',
  '-profile:v', 'high',
  '-level', '4.1',
  '-pix_fmt', 'yuv420p',
  '-r', String(FPS),
  '-g', '60',
  '-c:a', 'aac',
  '-b:a', '192k',
  '-ar', '48000',
  '-ac', '2',
  '-movflags', '+faststart',
  '-metadata', 'title=Anveshan — Read more. Remember more.',
  '-metadata', 'comment=2-minute interactive product demo recorded with Playwright against https://anveshan-livid.vercel.app',
  path.relative(__dirname, OUT_FILE),
])

console.log(`Done: ${OUT_FILE} (${probeDuration(OUT_FILE).toFixed(2)}s)`)
