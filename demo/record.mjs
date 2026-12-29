// Record real Playwright interactions against the live Anveshan app.
// Usage: node record.mjs [all|create|hook|how|map|digest|explore|ask|listen|sources|sidebar|outro ...]
import { chromium } from 'playwright'
import { execFileSync } from 'node:child_process'
import { mkdir, readFile, rm, writeFile, copyFile } from 'node:fs/promises'
import path from 'node:path'
import { fileURLToPath, pathToFileURL } from 'node:url'

const __dirname = path.dirname(fileURLToPath(import.meta.url))
const BASE_URL = process.env.ANVESHAN_BASE_URL ?? 'https://anveshan-livid.vercel.app'
const EXECUTABLE =
  process.env.CHROME_PATH ??
  'C:/Users/saura/AppData/Local/ms-playwright/chromium-1259/chrome-win64/chrome.exe'
const VIEWPORT = { width: 1920, height: 1080 }
const DOCUMENT_FILE = path.join(__dirname, 'assets', 'how-we-remember.txt')
const TITLE = 'How We Remember What We Read'
const PROMPT = 'A practical guide to remembering what you read.'
const ASK_QUESTION =
  'How do I combine active recall and spaced repetition in one weekly routine?'
const EXPLORE_TITLE = 'The testing effect: the evidence that retrieval beats rereading'
const RAW_DIR = path.join(__dirname, 'raw')
const TMP_DIR = path.join(__dirname, 'tmp')
const SHOTS_DIR = path.join(TMP_DIR, 'shots')
const TAKES_FILE = path.join(RAW_DIR, 'takes.json')
const TOUR_SESSION_FILE = path.join(TMP_DIR, 'tour-session.json')
const BACKUP_SESSION_FILE = path.join(TMP_DIR, 'session.json')
const OUTRO_URL = pathToFileURL(path.join(__dirname, 'overlays', 'outro.html')).href

await mkdir(RAW_DIR, { recursive: true })
await mkdir(SHOTS_DIR, { recursive: true })

function probeDuration(file) {
  const out = execFileSync(
    'ffprobe',
    ['-v', 'error', '-show_entries', 'format=duration', '-of', 'default=nw=1:nk=1', file],
    { encoding: 'utf8' },
  )
  return Number.parseFloat(out.trim())
}

async function readJson(file, fallback = null) {
  try {
    return JSON.parse(await readFile(file, 'utf8'))
  } catch {
    return fallback
  }
}

async function saveTakeMeta(meta) {
  const all = (await readJson(TAKES_FILE, {})) ?? {}
  all[meta.name] = meta
  await writeFile(TAKES_FILE, JSON.stringify(all, null, 2))
}

function getCookieValue(response) {
  const headers =
    typeof response.headers.getSetCookie === 'function'
      ? response.headers.getSetCookie()
      : [response.headers.get('set-cookie')].filter(Boolean)
  for (const header of headers) {
    const match = header.match(/anveshan_session=([^;]+)/)
    if (match) return match[1]
  }
  return null
}

async function api(pathname, { cookie, method = 'GET', body, headers } = {}) {
  const response = await fetch(`${BASE_URL}${pathname}`, {
    method,
    body,
    headers: {
      ...(cookie ? { Cookie: `anveshan_session=${cookie}` } : {}),
      ...headers,
    },
  })
  const setCookie = getCookieValue(response)
  const text = await response.text()
  let json = null
  try {
    json = text ? JSON.parse(text) : null
  } catch {
    // non-JSON body
  }
  if (!response.ok) throw new Error(`${method} ${pathname} -> ${response.status}: ${text.slice(0, 300)}`)
  return { json, cookie: setCookie ?? cookie }
}

async function waitForReadyApi(cookie, workspaceId, timeoutMs = 300_000) {
  const started = Date.now()
  let lastStatus = null
  while (Date.now() - started < timeoutMs) {
    const { json: snapshot } = await api(`/api/workspaces/${workspaceId}`, { cookie })
    const status = snapshot.workspace.status
    if (status !== lastStatus) {
      console.log(`  api status: ${status}`)
      lastStatus = status
    }
    if (status === 'error') throw new Error(`Workspace failed: ${snapshot.workspace.error_message}`)
    if (status === 'ready' && !snapshot.active_job) return snapshot
    await new Promise((resolve) => setTimeout(resolve, 2500))
  }
  throw new Error('Timed out waiting for workspace')
}

function summarizeSession(snapshot, extra = {}) {
  return {
    baseUrl: BASE_URL,
    workspaceId: snapshot.workspace.id,
    title: snapshot.workspace.title,
    nodeCount: snapshot.nodes.length,
    sourceCount: snapshot.sources.length,
    nodes: snapshot.nodes.map((node) => ({
      id: node.id,
      parentId: node.parent_id,
      depth: node.depth,
      title: node.title,
      explored: Boolean(node.explored_at),
      childCount: snapshot.nodes.filter((child) => child.parent_id === node.id).length,
    })),
    ...extra,
  }
}

async function prepareTourSession(cookie, workspaceId) {
  let snapshot = await waitForReadyApi(cookie, workspaceId)
  console.log(`  ready: ${snapshot.nodes.length} nodes, ${snapshot.sources.length} sources`)
  for (let round = 0; round < 2; round += 1) {
    const target = snapshot.nodes
      .filter((node) => node.depth === 1 && !node.explored_at)
      .sort((a, b) => (a.sort_order ?? 0) - (b.sort_order ?? 0))[0]
    if (!target) break
    console.log(`  expanding via API: ${target.title}`)
    await api(`/api/workspaces/${workspaceId}/expand`, {
      cookie,
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ node_id: target.id }),
    })
    snapshot = await waitForReadyApi(cookie, workspaceId)
    console.log(`  now: ${snapshot.nodes.length} nodes, ${snapshot.sources.length} sources`)
  }
  const session = summarizeSession(snapshot, { cookie })
  await writeFile(TOUR_SESSION_FILE, JSON.stringify(session, null, 2))
  return session
}

async function loadTourSession() {
  let session = await readJson(TOUR_SESSION_FILE)
  if (!session) {
    const backup = await readJson(BACKUP_SESSION_FILE)
    if (!backup) throw new Error('No tour session. Run `node record.mjs create` or `node preseed.mjs` first.')
    console.log('Using backup pre-seeded workspace.')
    await copyFile(BACKUP_SESSION_FILE, TOUR_SESSION_FILE)
    session = backup
  }
  return session
}

function installDemoOverlay() {
  const mount = () => {
    if (document.getElementById('__demo_cursor_layer')) return
    const style = document.createElement('style')
    style.textContent = `
      #__demo_cursor_layer { position: fixed; inset: 0; pointer-events: none; z-index: 2147483647; overflow: hidden; }
      #__demo_cursor { position: fixed; left: 0; top: 0; width: 30px; height: 30px; will-change: transform; filter: drop-shadow(0 2px 3px rgba(0,0,0,.35)); }
      .__demo_ripple { position: fixed; width: 46px; height: 46px; margin-left: -23px; margin-top: -23px; border-radius: 9999px; border: 3px solid rgba(47,93,63,.8); background: rgba(47,93,63,.12); animation: __demo_ripple .55s ease-out forwards; }
      @keyframes __demo_ripple { 0% { transform: scale(.35); opacity: 1; } 100% { transform: scale(1.7); opacity: 0; } }
      .__demo_spot { position: fixed; border: 2.5px solid rgba(47,93,63,.85); border-radius: 14px; box-shadow: 0 0 0 6px rgba(47,93,63,.13), 0 0 24px rgba(47,93,63,.18); transition: opacity .45s ease; pointer-events: none; }
    `
    document.documentElement.appendChild(style)
    const layer = document.createElement('div')
    layer.id = '__demo_cursor_layer'
    layer.innerHTML = `<div id="__demo_cursor"><svg viewBox="0 0 24 24" width="30" height="30" aria-hidden="true"><path d="M4 2.2 L4.2 19.4 L8.7 15.3 L11.8 21.8 L14.9 20.4 L11.8 14 L18.6 13.8 Z" fill="#ffffff" stroke="#1c1917" stroke-width="1.5" stroke-linejoin="round"/></svg></div>`
    document.documentElement.appendChild(layer)
    const cursorEl = layer.querySelector('#__demo_cursor')

    document.addEventListener(
      'mousemove',
      (event) => {
        cursorEl.style.transform = `translate3d(${event.clientX - 5}px, ${event.clientY - 3}px, 0)`
      },
      true,
    )

    document.addEventListener(
      'mousedown',
      (event) => {
        const ripple = document.createElement('div')
        ripple.className = '__demo_ripple'
        ripple.style.left = `${event.clientX}px`
        ripple.style.top = `${event.clientY}px`
        layer.appendChild(ripple)
        window.setTimeout(() => ripple.remove(), 650)
      },
      true,
    )

    document.addEventListener(
      'click',
      (event) => {
        const target = event.target instanceof Element ? event.target : null
        const interactive = target?.closest(
          'button, a, input, textarea, select, summary, [role="button"], [role="tab"]',
        )
        const el = interactive ?? target
        if (!el) return
        const rect = el.getBoundingClientRect()
        if (rect.width < 6 || rect.height < 6 || rect.width > 1840 || rect.height > 820) return
        const spot = document.createElement('div')
        spot.className = '__demo_spot'
        spot.style.left = `${rect.left - 4}px`
        spot.style.top = `${rect.top - 4}px`
        spot.style.width = `${rect.width + 8}px`
        spot.style.height = `${rect.height + 8}px`
        layer.appendChild(spot)
        window.setTimeout(() => {
          spot.style.opacity = '0'
        }, 850)
        window.setTimeout(() => spot.remove(), 1400)
      },
      true,
    )
  }
  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', mount)
  } else {
    mount()
  }
}

const browser = await chromium.launch({ headless: true, executablePath: EXECUTABLE })

async function withTake(name, { cookie = null, overlay = true } = {}, fn) {
  const stamp = Date.now()
  const videoDir = path.join(TMP_DIR, `video-${name}-${stamp}`)
  await mkdir(videoDir, { recursive: true })
  const context = await browser.newContext({
    viewport: VIEWPORT,
    deviceScaleFactor: 1,
    recordVideo: { dir: videoDir, size: VIEWPORT },
  })
  if (cookie) {
    await context.addCookies([
      {
        name: 'anveshan_session',
        value: cookie,
        domain: new URL(BASE_URL).hostname,
        path: '/',
        httpOnly: true,
        secure: true,
        sameSite: 'Lax',
      },
    ])
  }
  if (overlay) await context.addInitScript(installDemoOverlay)
  await context.addInitScript(() => {
    try {
      localStorage.setItem('anveshan-sidebar-open', 'false')
      localStorage.setItem('anveshan-panel-open', 'true')
    } catch {
      // ignore storage failures
    }
  })
  const page = await context.newPage()
  const video = page.video()
  const start = Date.now()
  const elapsed = () => (Date.now() - start) / 1000
  page.on('console', (msg) => {
    if (msg.type() === 'error') console.log(`[${name}] console error: ${msg.text()}`)
  })
  page.on('pageerror', (error) => console.log(`[${name}] page error: ${error.message}`))
  const meta = { name, events: {}, error: null }
  let result = null
  let failure = null
  try {
    result = await fn({ page, context, elapsed, meta })
  } catch (error) {
    failure = error
    meta.error = error.message
    console.error(`[${name}] failed: ${error.message}`)
    try {
      await page.screenshot({ path: path.join(SHOTS_DIR, `error-${name}.png`) })
    } catch {
      // ignore screenshot errors
    }
  } finally {
    await context.close()
  }
  const rawPath = path.join(RAW_DIR, `${name}.webm`)
  await video.saveAs(rawPath)
  await rm(videoDir, { recursive: true, force: true })
  meta.rawPath = rawPath
  meta.duration = probeDuration(rawPath)
  meta.recordedAt = new Date().toISOString()
  await saveTakeMeta(meta)
  console.log(
    `[${name}] saved ${path.basename(rawPath)} (${meta.duration.toFixed(2)}s)` +
      (meta.trimStart != null ? `, trimStart=${meta.trimStart.toFixed(2)}s` : ''),
  )
  if (failure) throw failure
  return result
}

async function waitAppReady(page) {
  await page.waitForLoadState('networkidle')
  await page.evaluate(() => document.fonts?.ready)
  await page.waitForTimeout(650)
}

async function waitWorkspaceReady(page) {
  await page.waitForLoadState('networkidle')
  await page.locator('[data-testid="workspace-status"]').waitFor({ state: 'visible', timeout: 30000 })
  await page.waitForFunction(
    () => document.querySelector('[data-testid="workspace-status"]')?.textContent?.toLowerCase().includes('ready'),
    null,
    { timeout: 45000 },
  )
  await page.getByRole('button', { name: /^(Branch|Root):/ }).first().waitFor({ state: 'visible', timeout: 30000 })
  await page.waitForTimeout(1400)
}

function createMover(page, start = { x: 960, y: 540 }) {
  let current = { ...start }
  const ease = (t) => (t < 0.5 ? 4 * t * t * t : 1 - Math.pow(-2 * t + 2, 3) / 2)
  return {
    get position() {
      return { ...current }
    },
    async reset(x, y) {
      current = { x, y }
      await page.mouse.move(x, y)
      await page.waitForTimeout(120)
    },
    async moveTo(x, y, duration = 600) {
      const from = { ...current }
      const steps = Math.max(10, Math.round(duration / 16))
      for (let i = 1; i <= steps; i += 1) {
        const t = ease(i / steps)
        await page.mouse.move(from.x + (x - from.x) * t, from.y + (y - from.y) * t)
        await page.waitForTimeout(16)
      }
      current = { x, y }
    },
    async toLocator(locator, { duration = 650, rx = 0.5, ry = 0.5 } = {}) {
      await locator.scrollIntoViewIfNeeded().catch(() => {})
      const box = await locator.boundingBox()
      if (!box) throw new Error('Locator has no bounding box')
      const x = box.x + box.width * rx
      const y = box.y + box.height * ry
      await this.moveTo(x, y, duration)
      return { x, y, box }
    },
    async click(locator, { duration = 600, pre = 120, post = 260, rx = 0.5, ry = 0.5 } = {}) {
      const point = await this.toLocator(locator, { duration, rx, ry })
      await page.waitForTimeout(pre)
      await page.mouse.click(point.x, point.y)
      await page.waitForTimeout(post)
      return point
    },
  }
}

async function wheel(page, deltaY, { steps = 8, delay = 28 } = {}) {
  for (let i = 0; i < steps; i += 1) {
    await page.mouse.wheel(0, deltaY / steps)
    await page.waitForTimeout(delay)
  }
}

async function selectAndFocus(page, mover, branchPattern) {
  const card = page.getByRole('button', { name: branchPattern }).first()
  await card.waitFor({ state: 'visible', timeout: 15000 })
  await mover.click(card, { duration: 650, post: 450 })
  const focus = page.getByRole('button', { name: 'Focus', exact: true })
  await mover.click(focus, { duration: 600, post: 1500 })
}

async function waitRemaining(elapsed, trimStart, minimum, page) {
  const remaining = minimum - (elapsed() - trimStart)
  if (remaining > 0) await page.waitForTimeout(remaining * 1000)
}

// ---------------------------------------------------------------------------
// Takes
// ---------------------------------------------------------------------------

async function recordCreate() {
  console.log('Recording 03-create from a fresh anonymous session…')
  const created = await withTake('create', {}, async ({ page, context, elapsed, meta }) => {
    await page.goto(BASE_URL, { waitUntil: 'domcontentloaded' })
    await waitAppReady(page)
    const mover = createMover(page, { x: 1280, y: 420 })
    await mover.reset(1280, 420)
    await page.waitForTimeout(250)
    const trimStart = elapsed()
    meta.trimStart = trimStart
    meta.events.trimStart = trimStart

    const newButton = page.getByRole('button', { name: 'New workspace' }).first()
    await mover.click(newButton, { duration: 700, post: 550 })
    const dialog = page.getByRole('dialog', { name: 'New workspace' })
    await dialog.waitFor({ state: 'visible' })
    await page.waitForTimeout(350)

    await mover.click(dialog.getByRole('tab', { name: 'Both' }), { duration: 620, post: 500 })
    await page.locator('#workspace-file').setInputFiles(DOCUMENT_FILE)
    await mover.toLocator(dialog.getByText('how-we-remember.txt', { exact: true }).first(), {
      duration: 650,
    })
    await page.waitForTimeout(600)

    await mover.click(page.locator('#workspace-prompt'), { duration: 620, post: 150 })
    await page.locator('#workspace-prompt').pressSequentially(PROMPT, { delay: 34 })
    await page.waitForTimeout(420)

    await mover.click(page.locator('#workspace-title'), { duration: 520, post: 150 })
    await page.locator('#workspace-title').pressSequentially(TITLE, { delay: 36 })
    await page.waitForTimeout(450)

    await mover.click(dialog.getByRole('button', { name: 'Create workspace' }), {
      duration: 680,
      post: 150,
    })
    meta.events.createClick = elapsed()
    await page.waitForURL(/\/workspaces\/[0-9a-f-]+/i, { timeout: 30000 })
    meta.events.urlAt = elapsed()
    await page.waitForTimeout(2200)
    await page.screenshot({ path: path.join(SHOTS_DIR, 'create-building.png') })
    meta.events.buildingStatus = (
      await page.locator('[data-testid="workspace-status"]').innerText().catch(() => 'unknown')
    ).trim()
    await page.waitForTimeout(2600)
    await page.screenshot({ path: path.join(SHOTS_DIR, 'create-building-2.png') })
    meta.events.buildingStatus2 = (
      await page.locator('[data-testid="workspace-status"]').innerText().catch(() => 'unknown')
    ).trim()
    await waitRemaining(elapsed, trimStart, 19.5, page)
    meta.events.end = elapsed()

    const cookies = await context.cookies(BASE_URL)
    const cookie = cookies.find((item) => item.name === 'anveshan_session')?.value
    const match = page.url().match(/\/workspaces\/([0-9a-f-]+)/i)
    if (!cookie || !match) throw new Error('Could not capture session cookie or workspace id')
    return { cookie, workspaceId: match[1] }
  })

  console.log(`  created workspace ${created.workspaceId}; preparing tour session…`)
  try {
    const session = await prepareTourSession(created.cookie, created.workspaceId)
    console.log(`Tour session ready: ${session.nodeCount} nodes, ${session.sourceCount} sources`)
    return session
  } catch (error) {
    console.error(`Could not prepare created workspace: ${error.message}`)
    console.log('Falling back to the backup pre-seeded workspace for tour takes.')
    return loadTourSession()
  }
}

async function recordHook(session) {
  await withTake('hook', { cookie: session.cookie }, async ({ page, elapsed, meta }) => {
    await page.goto(BASE_URL, { waitUntil: 'domcontentloaded' })
    await waitAppReady(page)
    const mover = createMover(page, { x: 1280, y: 400 })
    await mover.reset(1280, 400)
    await page.waitForTimeout(300)
    const trimStart = elapsed()
    meta.trimStart = trimStart

    await mover.toLocator(page.getByRole('button', { name: 'New workspace' }).first(), {
      duration: 900,
      rx: 0.35,
      ry: 0.5,
    })
    await page.waitForTimeout(700)
    await mover.toLocator(page.getByRole('link', { name: 'See how it works' }).first(), {
      duration: 700,
      rx: 0.3,
      ry: 0.5,
    })
    await page.waitForTimeout(650)
    const art = page.getByText('Learning map', { exact: true }).first()
    await mover.toLocator(art, { duration: 800, rx: 0.5, ry: 0.5 })
    await page.waitForTimeout(900)
    await mover.toLocator(page.getByText('Your topic', { exact: true }).first(), {
      duration: 650,
      rx: 0.5,
      ry: 0.5,
    })
    await page.waitForTimeout(900)
    await waitRemaining(elapsed, trimStart, 10.2, page)
    await page.screenshot({ path: path.join(SHOTS_DIR, 'hook.png') })
  })
}

async function recordHow(session) {
  await withTake('how', { cookie: session.cookie }, async ({ page, elapsed, meta }) => {
    await page.goto(BASE_URL, { waitUntil: 'domcontentloaded' })
    await waitAppReady(page)
    const mover = createMover(page, { x: 1500, y: 360 })
    await mover.reset(1500, 360)
    await page.waitForTimeout(250)
    const trimStart = elapsed()
    meta.trimStart = trimStart

    await mover.click(page.getByRole('link', { name: 'How it works' }).first(), {
      duration: 700,
      post: 1100,
    })
    const cards = page.locator('#how-it-works li')
    await cards.first().waitFor({ state: 'visible' })
    for (let index = 0; index < 3; index += 1) {
      await mover.toLocator(cards.nth(index), { duration: 650, rx: 0.5, ry: 0.62 })
      await page.waitForTimeout(850)
    }
    await waitRemaining(elapsed, trimStart, 11.4, page)
    await page.screenshot({ path: path.join(SHOTS_DIR, 'how.png') })
  })
}

async function recordMap(session) {
  await withTake('map', { cookie: session.cookie }, async ({ page, elapsed, meta }) => {
    await page.goto(`${BASE_URL}/workspaces/${session.workspaceId}`, { waitUntil: 'domcontentloaded' })
    await waitWorkspaceReady(page)
    const mover = createMover(page, { x: 420, y: 280 })
    await mover.reset(420, 280)
    await page.waitForTimeout(300)
    const trimStart = elapsed()
    meta.trimStart = trimStart

    await mover.toLocator(page.getByRole('button', { name: /^Root:/ }).first(), {
      duration: 900,
      rx: 0.55,
      ry: 0.55,
    })
    await page.waitForTimeout(500)
    await mover.toLocator(page.getByRole('button', { name: /^Branch: Active recall/ }).first(), {
      duration: 800,
      rx: 0.55,
      ry: 0.5,
    })
    await page.waitForTimeout(550)
    await mover.toLocator(page.getByRole('button', { name: /^Branch: Spaced repetition/ }).first(), {
      duration: 750,
      rx: 0.55,
      ry: 0.5,
    })
    await page.waitForTimeout(550)
    await mover.toLocator(page.getByRole('button', { name: /^Branch: Elaboration/ }).first(), {
      duration: 750,
      rx: 0.55,
      ry: 0.5,
    })
    await page.waitForTimeout(550)
    await mover.moveTo(700, 520, 700)
    await wheel(page, -170, { steps: 6 })
    await page.waitForTimeout(750)
    await wheel(page, 170, { steps: 6 })
    await page.waitForTimeout(750)
    await mover.click(page.getByRole('button', { name: /^Branch: Active recall/ }).first(), {
      duration: 750,
      post: 950,
      rx: 0.55,
      ry: 0.5,
    })
    await waitRemaining(elapsed, trimStart, 15.6, page)
    await page.screenshot({ path: path.join(SHOTS_DIR, 'map.png') })
  })
}

async function recordDigest(session) {
  await withTake('digest', { cookie: session.cookie }, async ({ page, elapsed, meta }) => {
    await page.goto(`${BASE_URL}/workspaces/${session.workspaceId}`, { waitUntil: 'domcontentloaded' })
    await waitWorkspaceReady(page)
    const mover = createMover(page, { x: 420, y: 280 })
    await mover.reset(420, 280)
    await selectAndFocus(page, mover, /^Branch: Active recall/)
    await page.waitForTimeout(350)
    const trimStart = elapsed()
    meta.trimStart = trimStart

    const panel = page.locator('[data-testid="branch-panel"]')
    await mover.toLocator(panel.getByText('In short', { exact: true }), {
      duration: 750,
      rx: 0.5,
      ry: 0.5,
    })
    await page.waitForTimeout(900)
    await mover.moveTo(1720, 520, 500)
    await wheel(page, 230, { steps: 7 })
    await page.waitForTimeout(750)
    await wheel(page, -230, { steps: 7 })
    await page.waitForTimeout(600)
    const summary = page.locator('[data-testid="branch-explanation"] summary')
    await summary.scrollIntoViewIfNeeded()
    await mover.click(summary, { duration: 600, post: 650 })
    await mover.moveTo(1720, 700, 400)
    await wheel(page, 240, { steps: 7 })
    await page.waitForTimeout(700)
    await wheel(page, 230, { steps: 7 })
    await page.waitForTimeout(1000)
    await mover.moveTo(1690, 520, 600)
    await page.waitForTimeout(600)
    await waitRemaining(elapsed, trimStart, 16.5, page)
    await page.screenshot({ path: path.join(SHOTS_DIR, 'digest.png') })
  })
}

async function recordExplore(session) {
  await withTake('explore', { cookie: session.cookie }, async ({ page, elapsed, meta }) => {
    await page.goto(`${BASE_URL}/workspaces/${session.workspaceId}`, { waitUntil: 'domcontentloaded' })
    await waitWorkspaceReady(page)
    const mover = createMover(page, { x: 420, y: 280 })
    await mover.reset(420, 280)
    await selectAndFocus(page, mover, /^Branch: Active recall/)
    await page.waitForTimeout(300)
    const trimStart = elapsed()
    meta.trimStart = trimStart

    const child = page.getByRole('button', { name: new RegExp(`^Branch: ${EXPLORE_TITLE}`) }).first()
    await child.waitFor({ state: 'visible', timeout: 15000 })
    await mover.click(child, { duration: 800, post: 800, rx: 0.5, ry: 0.45 })
    await page.screenshot({ path: path.join(SHOTS_DIR, 'explore-selected.png') })
    const exploreButton = page.locator('[data-testid="branch-explore-button"]')
    await exploreButton.waitFor({ state: 'visible', timeout: 10000 })
    await mover.click(exploreButton, { duration: 650, post: 450 })
    meta.events.expandClickRel = elapsed() - trimStart
    await page.screenshot({ path: path.join(SHOTS_DIR, 'explore-researching.png') })
    await page.waitForTimeout(2600)
    await page.screenshot({ path: path.join(SHOTS_DIR, 'explore-researching-2.png') })
    // Expansion is complete when the selected branch is explored and the explore button disappears.
    await exploreButton.waitFor({ state: 'hidden', timeout: 150000 })
    meta.events.expandDoneRel = elapsed() - trimStart
    await page.waitForTimeout(1800)
    await page.screenshot({ path: path.join(SHOTS_DIR, 'explore-done.png') })
    // Glide across the new children and the refreshed digest.
    await mover.moveTo(760, 330, 700)
    await page.waitForTimeout(600)
    await mover.moveTo(1080, 400, 650)
    await page.waitForTimeout(600)
    await mover.moveTo(1700, 420, 750)
    await page.waitForTimeout(700)
    await mover.moveTo(1700, 640, 500)
    await page.waitForTimeout(700)
    await page.waitForTimeout(1600)
    await page.screenshot({ path: path.join(SHOTS_DIR, 'explore-done-2.png') })
    meta.events.endRel = elapsed() - trimStart
  })
}

async function recordAsk(session) {
  await withTake('ask', { cookie: session.cookie }, async ({ page, elapsed, meta }) => {
    await page.goto(`${BASE_URL}/workspaces/${session.workspaceId}`, { waitUntil: 'domcontentloaded' })
    await waitWorkspaceReady(page)
    const mover = createMover(page, { x: 420, y: 280 })
    await mover.reset(420, 280)
    await selectAndFocus(page, mover, /^Branch: Active recall/)
    await mover.click(page.getByRole('button', { name: 'Ask', exact: true }), {
      duration: 650,
      post: 650,
    })
    const clear = page.getByRole('button', { name: 'Clear node context' })
    if (await clear.count()) {
      await mover.click(clear, { duration: 550, post: 350 })
    }
    await mover.reset(420, 280)
    await page.waitForTimeout(250)
    const trimStart = elapsed()
    meta.trimStart = trimStart

    const input = page.locator('#chat-message-input')
    await mover.click(input, { duration: 700, post: 180 })
    await input.pressSequentially(ASK_QUESTION, { delay: 30 })
    await page.waitForTimeout(450)
    await mover.click(page.getByRole('button', { name: 'Send', exact: true }), {
      duration: 600,
      post: 100,
    })
    meta.events.sendRel = elapsed() - trimStart
    // Wait for streaming to start and finish.
    let sawStreaming = false
    for (let i = 0; i < 360; i += 1) {
      await page.waitForTimeout(200)
      const streaming = (await page.locator('[data-testid="chat-streaming-message"]').count()) > 0
      if (streaming) sawStreaming = true
      if (sawStreaming && !streaming) break
      if (!sawStreaming && i > 25) break
    }
    meta.events.sawStreaming = sawStreaming
    meta.events.streamDoneRel = elapsed() - trimStart
    await page.waitForTimeout(700)
    await page.screenshot({ path: path.join(SHOTS_DIR, 'ask-answer.png') })

    const sups = page.locator('[data-testid^="citation-sup-"]')
    const supCount = await sups.count()
    meta.events.citationSupCount = supCount
    console.log(`  ask finished (streaming=${sawStreaming}), citation superscripts: ${supCount}`)
    if (supCount > 0) {
      await mover.click(sups.last(), { duration: 650, post: 1300 })
      meta.events.citationClickRel = elapsed() - trimStart
      await page.screenshot({ path: path.join(SHOTS_DIR, 'ask-citation.png') })
      await page.waitForTimeout(3200)
      const closeCitation = page.getByRole('button', { name: 'Close citation details' })
      if (await closeCitation.count()) {
        await mover.click(closeCitation, { duration: 500, post: 500 })
      }
    }
    await waitRemaining(elapsed, trimStart, 20.8, page)
    meta.events.endRel = elapsed() - trimStart
  })
}

async function recordListen(session) {
  await withTake('listen', { cookie: session.cookie }, async ({ page, elapsed, meta }) => {
    await page.goto(`${BASE_URL}/workspaces/${session.workspaceId}`, { waitUntil: 'domcontentloaded' })
    await waitWorkspaceReady(page)
    const mover = createMover(page, { x: 420, y: 280 })
    await mover.reset(420, 280)
    await selectAndFocus(page, mover, /^Branch: Active recall/)
    await page.waitForTimeout(300)
    const trimStart = elapsed()
    meta.trimStart = trimStart

    const panel = page.locator('[data-testid="branch-panel"]')
    const listen = panel.getByRole('button', { name: 'Listen', exact: true }).first()
    await mover.click(listen, { duration: 600, post: 120 })
    meta.events.listenClickRel = elapsed() - trimStart
    const stop = panel.getByRole('button', { name: 'Stop audio', exact: true }).first()
    await stop.waitFor({ state: 'visible', timeout: 40000 })
    meta.events.listenPlayingRel = elapsed() - trimStart
    await page.waitForTimeout(2400)
    await page.screenshot({ path: path.join(SHOTS_DIR, 'listen.png') })
    await waitRemaining(elapsed, trimStart, meta.events.listenPlayingRel + 3.2, page)
    meta.events.endRel = elapsed() - trimStart
  })
}

async function recordSources(session) {
  await withTake('sources', { cookie: session.cookie }, async ({ page, elapsed, meta }) => {
    await page.goto(`${BASE_URL}/workspaces/${session.workspaceId}`, { waitUntil: 'domcontentloaded' })
    await waitWorkspaceReady(page)
    const mover = createMover(page, { x: 420, y: 280 })
    await mover.reset(420, 280)
    await page.waitForTimeout(250)
    const trimStart = elapsed()
    meta.trimStart = trimStart

    await mover.click(page.locator('[data-testid="sources-button"]'), {
      duration: 700,
      post: 850,
    })
    const modal = page.locator('[data-testid="sources-modal"]')
    await modal.waitFor({ state: 'visible', timeout: 10000 })
    await mover.toLocator(modal.getByText('how-we-remember.txt', { exact: true }).first(), {
      duration: 700,
    })
    await page.waitForTimeout(700)
    await mover.toLocator(modal.getByText(/Click to upload|Drop a file|Choose a file|Upload/i).first(), {
      duration: 650,
    })
    await page.waitForTimeout(700)
    await waitRemaining(elapsed, trimStart, 6.0, page)
    await page.screenshot({ path: path.join(SHOTS_DIR, 'sources.png') })
  })
}

async function recordSidebar(session) {
  await withTake('sidebar', { cookie: session.cookie }, async ({ page, elapsed, meta }) => {
    await page.goto(`${BASE_URL}/workspaces/${session.workspaceId}`, { waitUntil: 'domcontentloaded' })
    await waitWorkspaceReady(page)
    const mover = createMover(page, { x: 420, y: 280 })
    await mover.reset(420, 280)
    await page.waitForTimeout(250)
    const trimStart = elapsed()
    meta.trimStart = trimStart

    await mover.click(page.locator('[data-testid="sidebar-toggle"]'), {
      duration: 650,
      post: 850,
    })
    const card = page.getByRole('link', { name: new RegExp(session.title, 'i') }).first()
    await card.waitFor({ state: 'visible', timeout: 10000 })
    await mover.toLocator(card, { duration: 700, rx: 0.5, ry: 0.45 })
    await page.waitForTimeout(800)
    await waitRemaining(elapsed, trimStart, 3.6, page)
    await page.screenshot({ path: path.join(SHOTS_DIR, 'sidebar.png') })
  })
}

async function recordOutro() {
  await withTake('outro', { overlay: false }, async ({ page, elapsed, meta }) => {
    await page.goto(OUTRO_URL, { waitUntil: 'domcontentloaded' })
    await page.evaluate(() => document.fonts?.ready)
    await page.waitForTimeout(150)
    const trimStart = elapsed()
    meta.trimStart = trimStart
    await page.waitForTimeout(11200)
    await page.screenshot({ path: path.join(SHOTS_DIR, 'outro.png') })
    meta.events.endRel = elapsed() - trimStart
  })
}

// ---------------------------------------------------------------------------
// Orchestration
// ---------------------------------------------------------------------------

const args = process.argv.slice(2)
const requested = args.length === 0 || args.includes('all') ? null : args
const want = (name) => requested === null || requested.includes(name)

try {
  if (want('create')) {
    await recordCreate()
  }
  const needsTour = ['hook', 'how', 'map', 'digest', 'explore', 'ask', 'listen', 'sources', 'sidebar']
  if (needsTour.some(want)) {
    const session = await loadTourSession()
    console.log(`Tour workspace: ${session.title} (${session.workspaceId})`)
    if (want('hook')) await recordHook(session)
    if (want('how')) await recordHow(session)
    if (want('map')) await recordMap(session)
    if (want('digest')) await recordDigest(session)
    if (want('explore')) await recordExplore(session)
    if (want('ask')) await recordAsk(session)
    if (want('listen')) await recordListen(session)
    if (want('sources')) await recordSources(session)
    if (want('sidebar')) await recordSidebar(session)
  }
  if (want('outro')) await recordOutro()
} finally {
  await browser.close()
}
