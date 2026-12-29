// Pre-seed a dedicated recording workspace on the live app through its public API.
// Saves the anonymous session cookie + workspace id in demo/tmp/session.json (gitignored).
import { mkdir, readFile, writeFile } from 'node:fs/promises'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

const __dirname = path.dirname(fileURLToPath(import.meta.url))
const BASE_URL = process.env.ANVESHAN_BASE_URL ?? 'https://anveshan-livid.vercel.app'
const TITLE = process.env.DEMO_TITLE ?? 'How We Remember What We Read'
const PROMPT = 'A practical guide to remembering what you read.'
const SESSION_FILE = path.join(__dirname, 'tmp', 'session.json')
const DOCUMENT_FILE = path.join(__dirname, 'assets', 'how-we-remember.txt')

function getCookieValue(response) {
  const setCookies =
    typeof response.headers.getSetCookie === 'function'
      ? response.headers.getSetCookie()
      : [response.headers.get('set-cookie')].filter(Boolean)
  for (const header of setCookies) {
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
    // non-JSON error body
  }
  if (!response.ok) {
    throw new Error(`${method} ${pathname} -> ${response.status}: ${text.slice(0, 400)}`)
  }
  return { json, cookie: setCookie ?? cookie }
}

async function waitForReady(cookie, workspaceId, timeoutMs = 300_000) {
  const started = Date.now()
  let lastStatus = null
  while (Date.now() - started < timeoutMs) {
    const { json: snapshot } = await api(`/api/workspaces/${workspaceId}`, { cookie })
    const status = snapshot.workspace.status
    if (status !== lastStatus) {
      console.log(`  status: ${status}`)
      lastStatus = status
    }
    if (status === 'error') {
      throw new Error(`Workspace failed: ${snapshot.workspace.error_message ?? 'unknown error'}`)
    }
    if (status === 'ready' && !snapshot.active_job) {
      return snapshot
    }
    await new Promise((resolve) => setTimeout(resolve, 2500))
  }
  throw new Error('Timed out waiting for workspace')
}

async function main() {
  await mkdir(path.dirname(SESSION_FILE), { recursive: true })
  console.log(`Base URL: ${BASE_URL}`)

  const initial = await api('/api/workspaces')
  let cookie = initial.cookie
  if (!cookie) throw new Error('No session cookie returned by /api/workspaces')
  console.log('Got anonymous session cookie.')

  const documentBytes = await readFile(DOCUMENT_FILE)
  const form = new FormData()
  form.append('mode', 'hybrid')
  form.append('language_code', 'en-IN')
  form.append('title', TITLE)
  form.append('prompt', PROMPT)
  form.append(
    'file',
    new Blob([documentBytes], { type: 'text/plain' }),
    'how-we-remember.txt',
  )

  console.log('Creating workspace…')
  const created = await api('/api/workspaces', { cookie, method: 'POST', body: form })
  cookie = created.cookie
  const workspaceId = created.json.workspace_id
  console.log(`  workspace: ${workspaceId}`)

  let snapshot = await waitForReady(cookie, workspaceId)
  console.log(`  ready: ${snapshot.nodes.length} nodes, ${snapshot.sources.length} sources`)

  const expandedTitles = []
  // Expand one top-level branch so the tour has an explored branch with children.
  for (let round = 0; round < 2; round += 1) {
    const target = snapshot.nodes
      .filter((node) => node.depth === 1 && !node.explored_at)
      .sort((a, b) => (a.sort_order ?? 0) - (b.sort_order ?? 0))[0]
    if (!target) break
    console.log(`Expanding branch: ${target.title}`)
    const expanded = await api(`/api/workspaces/${workspaceId}/expand`, {
      cookie,
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ node_id: target.id }),
    })
    cookie = expanded.cookie
    snapshot = await waitForReady(cookie, workspaceId)
    expandedTitles.push(target.title)
    console.log(`  now: ${snapshot.nodes.length} nodes, ${snapshot.sources.length} sources`)
  }

  const result = {
    baseUrl: BASE_URL,
    cookie,
    workspaceId,
    title: snapshot.workspace.title,
    expandedTitles,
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
  }
  await writeFile(SESSION_FILE, JSON.stringify(result, null, 2))
  console.log(`Saved session to ${SESSION_FILE}`)
  console.log(`Nodes: ${result.nodeCount}; sources: ${result.sourceCount}`)
}

main().catch((error) => {
  console.error(error.message)
  process.exit(1)
})
