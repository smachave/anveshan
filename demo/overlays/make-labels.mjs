// Render transparent chapter-label PNG overlays with the app's typography.
import { chromium } from 'playwright'
import { mkdir, readFile } from 'node:fs/promises'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

const __dirname = path.dirname(fileURLToPath(import.meta.url))
const EXECUTABLE =
  process.env.CHROME_PATH ??
  'C:/Users/saura/AppData/Local/ms-playwright/chromium-1259/chrome-win64/chrome.exe'
const FONT_DIR = path.join(__dirname, '..', 'fonts')

const LABELS = [
  { id: '01', text: 'YOUR LIBRARY' },
  { id: '02', text: 'HOW IT WORKS' },
  { id: '03', text: 'BUILD A MAP' },
  { id: '04', text: 'EXPLORE THE MAP' },
  { id: '05', text: 'GO DEEPER' },
  { id: '06', text: 'GROW A BRANCH' },
  { id: '07', text: 'ASK THE TUTOR' },
  { id: '08', text: 'LISTEN & MANAGE' },
]

const fontBold = (await readFile(path.join(FONT_DIR, 'NotoSans-Bold.ttf'))).toString('base64')
const fontSemi = (await readFile(path.join(FONT_DIR, 'NotoSans-SemiBold.ttf'))).toString('base64')

const browser = await chromium.launch({ headless: true, executablePath: EXECUTABLE })
const page = await browser.newPage({ viewport: { width: 800, height: 200 }, deviceScaleFactor: 1 })
await page.setContent(`<!doctype html><html><head><style>
  @font-face { font-family: 'Noto Sans'; font-weight: 600; src: url(data:font/ttf;base64,${fontSemi}) format('truetype'); }
  @font-face { font-family: 'Noto Sans'; font-weight: 700; src: url(data:font/ttf;base64,${fontBold}) format('truetype'); }
  html, body { margin: 0; background: transparent; }
  body { padding: 20px; }
  .label {
    display: inline-flex; align-items: center; gap: 12px;
    padding: 7px 20px 7px 7px; border-radius: 999px;
    background: rgba(255, 255, 255, 0.94);
    border: 1px solid rgba(41, 37, 36, 0.14);
    box-shadow: 0 8px 22px rgba(28, 25, 23, 0.14);
    font-family: 'Noto Sans', 'Segoe UI', sans-serif;
    font-weight: 700; font-size: 19px; letter-spacing: 0.11em; color: #292524;
    white-space: nowrap;
  }
  .num {
    width: 36px; height: 36px; border-radius: 50%; background: #2f5d3f; color: #fff;
    display: inline-flex; align-items: center; justify-content: center;
    font-size: 14px; font-weight: 700; letter-spacing: 0.02em;
  }
</style></head><body><div class="label" id="label"><span class="num"></span><span class="text"></span></div></body></html>`)

await page.evaluate(() => document.fonts.ready)
for (const label of LABELS) {
  await page.evaluate(({ id, text }) => {
    document.querySelector('.num').textContent = id
    document.querySelector('.text').textContent = text
  }, label)
  const el = page.locator('#label')
  const out = path.join(__dirname, `chapter-${label.id}.png`)
  await el.screenshot({ path: out, omitBackground: true })
  console.log(`label ${label.id}: ${label.text}`)
}
await browser.close()
