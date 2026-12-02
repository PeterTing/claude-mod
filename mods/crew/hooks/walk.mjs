// crew's walk to a page for the person: a Chrome window of its own (a fresh,
// throwaway profile, never the person's), driven by the same Playwright QA's
// browser runs on (run as `npx -y -p @playwright/mcp@<pinned> node walk.mjs`),
// through the steps QA took, then let go: the window is the person's, an
// ordinary Chrome with nothing driving it.
//
// stdin: one line of JSON, the job: { origin, was, steps, creds, waitMs, jump? }.
// jump: { after, start, from?, url, title?, gone? }: once step `after` is done
// (the login; -1 for none) and the page it leads to reached, the picture's
// page is opened by its address instead of doing again the steps after it,
// which may change the app's data; the login done once more, from step
// `start`, when the window is still on the page QA logged in on (`from`), and
// back to the steps when that address is not that page any more. `gone`: the page said then that what it
// shows is not there (an empty list), so saying so now is no sign it is gone.
// stdout: one line of JSON per event: open, step, jump, there, stuck, error.
// Nothing of the job is written anywhere: the values typed (a test account's
// password among them) live in this process alone. While crew drives it, the
// window loads nothing but this machine's addresses, as QA's browser does.

import { spawn } from 'node:child_process'
import { createRequire } from 'node:module'
import { existsSync, lstatSync, mkdtempSync, readdirSync, readFileSync, readlinkSync, rmSync, statSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'

const say = o => process.stdout.write(`${JSON.stringify(o)}\n`)
/** The walk's Chrome, once started; `handed`: the window is the person's (let go), never closed by this process after. */
let chromePid
let handed = false
const closeChrome = () => {
  if (chromePid === undefined || handed) return
  try {
    process.kill(chromePid)
  } catch {}
}
const fail = why => {
  say({ t: 'error', why })
  closeChrome()
  process.exit(1)
}
// What nobody here expected ends the walk the same way: its Chrome closed, unless the window is the person's already.
process.on('uncaughtException', err => fail(`crew 的走法出錯：${String(err && err.message ? err.message : err).slice(0, 160)}`))
process.on('unhandledRejection', err => fail(`crew 的走法出錯：${String(err && err.message ? err.message : err).slice(0, 160)}`))

/** Playwright's core where npx put the pinned package: beside its `.bin` on PATH. */
function playwright() {
  for (const d of (process.env.PATH || '').split(':')) {
    if (!d.endsWith('/node_modules/.bin')) continue
    const pkg = join(dirname(d), 'playwright-core', 'package.json')
    if (existsSync(pkg)) return createRequire(pkg)('playwright-core')
  }
  return undefined
}

/** The Chrome QA's browser runs (Playwright's `chrome` channel), else Playwright's own Chromium. */
function chromePath(pw) {
  const candidates =
    process.platform === 'darwin'
      ? ['/Applications/Google Chrome.app/Contents/MacOS/Google Chrome', join(process.env.HOME || '', 'Applications/Google Chrome.app/Contents/MacOS/Google Chrome')]
      : process.platform === 'linux'
        ? ['/opt/google/chrome/chrome', '/usr/bin/google-chrome', '/usr/bin/google-chrome-stable']
        : []
  for (const c of candidates) if (existsSync(c)) return c
  try {
    const own = pw.chromium.executablePath()
    if (own && existsSync(own)) return own
  } catch {}
  return undefined
}

const PREFIX = 'crew-walk-'

/**
 * Chrome holds a lock link on a profile while it runs, to `<host>-<pid>` (a
 * link to nothing: read, not followed). A Chrome closed by a signal (crew
 * closing its window) leaves it behind: held only while that Chrome runs.
 */
function lockHeld(dir) {
  const lock = join(dir, 'SingletonLock')
  try {
    lstatSync(lock)
  } catch {
    return false
  }
  let to
  try {
    to = readlinkSync(lock)
  } catch {
    return true
  }
  const pid = Number(String(to).split('-').pop())
  if (!Number.isInteger(pid) || pid <= 0) return true
  try {
    process.kill(pid, 0)
    return true
  } catch (e) {
    return !!e && e.code === 'EPERM'
  }
}

/** Throwaway profiles of earlier walks whose Chrome is gone: removed. One whose window is still open stays, as does one made in the last ten minutes (another walk's Chrome may not hold it yet). */
function tidy() {
  const base = tmpdir()
  let names = []
  try {
    names = readdirSync(base).filter(n => n.startsWith(PREFIX))
  } catch {
    return
  }
  for (const n of names) {
    const dir = join(base, n)
    try {
      const held = lockHeld(dir)
      const fresh = Date.now() - statSync(dir).mtimeMs < 10 * 60_000
      if (!held && !fresh) rmSync(dir, { recursive: true, force: true })
    } catch {}
  }
}

/** Only this machine's pages: a walk opens nothing else. */
function local(url) {
  if (url === 'about:blank') return true
  try {
    const u = new URL(url)
    if (u.protocol !== 'http:' && u.protocol !== 'https:') return false
    const h = u.hostname.toLowerCase()
    return h === 'localhost' || h === '127.0.0.1' || h === '[::1]' || h === '::1' || h.endsWith('.localhost')
  } catch {
    return false
  }
}

async function readJob() {
  let raw = ''
  // Read as text: a character cut between two chunks is put back together, not broken.
  process.stdin.setEncoding('utf8')
  for await (const chunk of process.stdin) {
    raw += chunk
    if (raw.length > 4_000_000) fail('工作內容太大')
    const nl = raw.indexOf('\n')
    if (nl >= 0) {
      raw = raw.slice(0, nl)
      break
    }
  }
  try {
    return JSON.parse(raw)
  } catch {
    return fail('讀不懂 crew 給的工作內容')
  }
}

const job = await readJob()
if (typeof job !== 'object' || job === null || !Array.isArray(job.steps) || typeof job.origin !== 'string' || !local(job.origin)) fail('crew 給的工作內容不對')
const waitMs = Number.isFinite(job.waitMs) && job.waitMs >= 1000 && job.waitMs <= 60000 ? job.waitMs : 15000
const creds = typeof job.creds === 'object' && job.creds !== null ? job.creds : {}
const jump = typeof job.jump === 'object' && job.jump !== null && Number.isInteger(job.jump.after) && typeof job.jump.url === 'string' ? job.jump : undefined

const pw = playwright()
if (pw === undefined) fail('找不到 Playwright（npx 沒有裝好 @playwright/mcp）')
const chrome = chromePath(pw)
if (chrome === undefined) fail('這台電腦找不到 Google Chrome，也沒有 Playwright 的 Chromium')

tidy()
const profile = mkdtempSync(join(tmpdir(), PREFIX))
const child = spawn(
  chrome,
  [
    `--user-data-dir=${profile}`,
    '--remote-debugging-port=0',
    '--no-first-run',
    '--no-default-browser-check',
    '--disable-sync',
    '--window-size=1440,960',
    '--new-window',
    'about:blank',
  ],
  { detached: true, stdio: 'ignore' },
)
child.unref()
chromePid = child.pid
// crew knows which Chrome is the walk's at once: a walk ended while it comes up closes it.
say({ t: 'open', pid: child.pid, profile })
// Till the window is let go, a walk stopped (crew ends this process) closes it.
for (const sig of ['SIGTERM', 'SIGINT', 'SIGHUP'])
  process.on(sig, () => {
    closeChrome()
    process.exit(1)
  })

// Chrome writes the port it picked in its profile.
let port
for (let k = 0; k < 200 && port === undefined; k++) {
  await new Promise(r => setTimeout(r, 100))
  try {
    const first = readFileSync(join(profile, 'DevToolsActivePort'), 'utf8').split('\n')[0]
    if (/^\d{2,5}$/.test(first ?? '')) port = Number(first)
  } catch {}
}
// Not left running with nobody to close it.
if (port === undefined) fail('Chrome 開了，但 20 秒內沒有回應')

let browser
try {
  browser = await pw.chromium.connectOverCDP(`http://127.0.0.1:${port}`)
} catch (err) {
  fail(`連不上 crew 開的 Chrome：${String(err && err.message ? err.message : err).slice(0, 160)}`)
}
const context = browser.contexts()[0]
// Only this machine's addresses load while crew drives the window: a click, a redirect or a new tab to another site is stopped.
await context.route('**/*', route => {
  const u = route.request().url()
  return (local(u) || /^(data|blob):/i.test(u) ? route.continue() : route.abort('blockedbyclient')).catch(() => {})
})
let page = context.pages()[0] ?? (await context.newPage())
// A link that opens a new tab: the walk goes on there, as QA's browser does.
context.on('page', p => {
  page = p
})

const steps = job.steps
const was = typeof job.was === 'string' ? job.was : ''
/** The address QA saw after a step, and the one this walk saw after the same step. */
const seen = new Map()
/** QA's app address as the app's now (another port, say). */
function swapOrigin(url) {
  try {
    const u = new URL(url)
    const w = new URL(was)
    const now = new URL(job.origin)
    if (u.origin === w.origin) return `${now.origin}${u.pathname}${u.search}${u.hash}`
  } catch {}
  return url
}

const name = v => (typeof v === 'string' ? v : v && typeof v.re === 'string' && /^[dgimsuvy]*$/.test(v.flags || '') ? new RegExp(v.re, v.flags) : '')
/** A value to type: a test account's only into a page of this machine. */
const value = v => {
  if (typeof v === 'string') return v
  if (!v || typeof v.cred !== 'string') return undefined
  if (!local(page.url())) throw new Error('這時的畫面不是這台電腦上的網址，crew 不填測試帳號')
  return creds[v.cred]
}

function locate(loc) {
  let l = page
  for (const x of loc) {
    switch (x.by) {
      case 'role': {
        const o = {}
        for (const [k, v] of Object.entries(x.opts || {})) o[k] = typeof v === 'object' ? name(v) : v
        l = l.getByRole(x.role, o)
        break
      }
      case 'text':
        l = l.getByText(name(x.text), x.exact === undefined ? undefined : { exact: x.exact })
        break
      case 'label':
        l = l.getByLabel(name(x.text), x.exact === undefined ? undefined : { exact: x.exact })
        break
      case 'placeholder':
        l = l.getByPlaceholder(name(x.text), x.exact === undefined ? undefined : { exact: x.exact })
        break
      case 'title':
        l = l.getByTitle(name(x.text), x.exact === undefined ? undefined : { exact: x.exact })
        break
      case 'alt':
        l = l.getByAltText(name(x.text), x.exact === undefined ? undefined : { exact: x.exact })
        break
      case 'testid':
        l = l.getByTestId(name(x.id))
        break
      case 'css':
        l = l.locator(x.sel, x.hasText === undefined ? undefined : { hasText: name(x.hasText) })
        break
      case 'first':
        l = l.first()
        break
      case 'last':
        l = l.last()
        break
      case 'nth':
        l = l.nth(x.n)
        break
      case 'filter':
        l = l.filter({ ...(x.hasText === undefined ? {} : { hasText: name(x.hasText) }), ...(x.hasNotText === undefined ? {} : { hasNotText: name(x.hasNotText) }) })
        break
      case 'frame':
        l = l.contentFrame()
        break
      default:
        throw new Error('crew 看不懂的定位方式')
    }
  }
  return l
}

function clickOpts(o) {
  const out = { timeout: waitMs }
  if (!o) return out
  if (typeof o.button === 'string') out.button = o.button
  if (Array.isArray(o.modifiers)) out.modifiers = o.modifiers
  if (typeof o.clickCount === 'number') out.clickCount = o.clickCount
  if (typeof o.force === 'boolean') out.force = o.force
  if (Array.isArray(o.position) && o.position.length === 2) out.position = { x: Number(o.position[0]), y: Number(o.position[1]) }
  return out
}

/** The dialog answers still to give, in order: the next dialog the page opens gets the first. */
const dialogs = steps.filter(e => e && e.step && e.step.do === 'dialog').map(e => e.step)
const onDialog = d => {
  const next = dialogs.shift()
  let v
  try {
    v = next === undefined || !next.accept ? undefined : value(next.value)
  } catch {
    // A test account's value asked for on a page not of this machine: not given.
    d.dismiss().catch(() => {})
    return
  }
  if (next === undefined || !next.accept) d.dismiss().catch(() => {})
  else d.accept(v).catch(() => {})
}
context.on('page', p => p.on('dialog', onDialog))
for (const p of context.pages()) p.on('dialog', onDialog)

async function run(step) {
  switch (step.do) {
    case 'goto': {
      const target = seen.get(step.url) ?? swapOrigin(step.url)
      if (!local(target)) throw new Error('這一步要開的不是這台電腦上的網址，crew 不開')
      await page.goto(target, { timeout: Math.max(waitMs, 30000) })
      return
    }
    case 'back':
      await page.goBack({ timeout: waitMs })
      return
    case 'forward':
      await page.goForward({ timeout: waitMs })
      return
    case 'reload':
      await page.reload({ timeout: Math.max(waitMs, 30000) })
      return
    case 'close': {
      await context.clearCookies()
      const old = page
      page = await context.newPage()
      page.on('dialog', onDialog)
      await old.close().catch(() => {})
      return
    }
    case 'viewport':
      await page.setViewportSize({ width: step.width, height: step.height })
      return
    case 'key':
      await page.keyboard.press(step.key)
      return
    case 'keys': {
      const v = value(step.value)
      if (v === undefined) throw new Error('測試帳號檔裡找不到這一格要填的值')
      await page.keyboard.type(v)
      return
    }
    case 'dialog':
    case 'shot':
      return
    case 'act': {
      const l = locate(step.loc)
      const o = step.opts || {}
      switch (step.act) {
        case 'click':
          await l.click(clickOpts(o))
          return
        case 'dblclick':
          await l.dblclick(clickOpts(o))
          return
        case 'check':
          await l.check({ timeout: waitMs })
          return
        case 'uncheck':
          await l.uncheck({ timeout: waitMs })
          return
        case 'hover':
          await l.hover({ timeout: waitMs })
          return
        case 'focus':
          await l.focus({ timeout: waitMs })
          return
        case 'blur':
          await l.blur({ timeout: waitMs })
          return
        case 'clear':
          await l.clear({ timeout: waitMs })
          return
        case 'fill':
        case 'type': {
          const v = value(step.value)
          if (v === undefined) throw new Error('測試帳號檔裡找不到這一格要填的值')
          if (step.act === 'fill') await l.fill(v, { timeout: waitMs })
          else await l.pressSequentially(v, { timeout: waitMs })
          return
        }
        case 'press':
          await l.press(String(step.value), { timeout: waitMs })
          return
        case 'select': {
          const vs = (step.values || []).map(value)
          if (vs.some(v => v === undefined)) throw new Error('測試帳號檔裡找不到這一格要選的值')
          await l.selectOption(vs, { timeout: waitMs })
          return
        }
        case 'wait':
          await l.waitFor({ state: typeof o.state === 'string' ? o.state : 'visible', timeout: waitMs })
          return
      }
      throw new Error('crew 看不懂的動作')
    }
    case 'odd':
      throw new Error('QA 這一步用了 crew 看不懂的寫法')
  }
  throw new Error('crew 看不懂的一步')
}

/** Words a page says when what it shows is not there (an app that answers every address with its own page). */
const GONE = /找不到|不存在|已刪除|已被刪除|查無|無此|not found|does not exist|no longer exists|\b404\b/i

/** The page says what it shows is not there: in its headings or an alert, or its main text when that is short. QA's own title saying so is no sign. */
async function gone() {
  if (jump.gone === true || (typeof jump.title === 'string' && GONE.test(jump.title))) return false
  try {
    const said = await page.evaluate(() => {
      const t = el => (el && el.innerText ? el.innerText : '')
      const heads = [...document.querySelectorAll('h1,h2,h3,[role=heading],[role=alert]')].slice(0, 8).map(t).join(' ')
      const main = t(document.querySelector('main,[role=main]')) || t(document.body)
      return `${heads} ${main.length < 600 ? main : ''}`
    })
    return GONE.test(said)
  } catch {
    return false
  }
}

/** The picture's page opened by its address after the login: true when it is that page (its address stays, and its title is QA's). */
async function tryJump(n) {
  const target = swapOrigin(jump.url)
  if (!local(target)) return false
  say({ t: 'jump', n })
  const from = page.url()
  try {
    const resp = await page.goto(target, { timeout: Math.max(waitMs, 30000) })
    await page.waitForLoadState('load', { timeout: waitMs }).catch(() => {})
    await page.waitForTimeout(600)
    const want = new URL(target)
    const got = new URL(page.url())
    const same = got.origin === want.origin && got.pathname === want.pathname && got.search === want.search
    if ((resp === null || resp.status() < 400) && same && (typeof jump.title !== 'string' || (await page.title()) === jump.title) && !(await gone())) return true
  } catch {}
  // Not that page any more (an id the app no longer has): back where the login left the window, and on with QA's steps.
  if (local(from) && from !== 'about:blank') await page.goto(from, { timeout: Math.max(waitMs, 30000) }).catch(() => {})
  return false
}

/** The same page, by origin and path. */
function samePage(a, b) {
  try {
    const x = new URL(a)
    const y = new URL(b)
    return x.origin === y.origin && x.pathname === y.pathname
  } catch {
    return false
  }
}

/**
 * The login's form on screen again: on the page QA filled it on, its password
 * field showing (a dashboard at the login's own address may have an Email box);
 * on the page the login once more opens (a two-step login sent back to its
 * first page), the first field QA filled there.
 */
async function loginShows(start, end) {
  const fields = []
  for (let k = start; k <= end; k++) {
    const s = steps[k] && steps[k].step
    if (s && s.do === 'act' && (s.act === 'fill' || s.act === 'type') && Array.isArray(s.loc)) fields.push(s)
  }
  const secret = fields.filter(s => s.value && typeof s.value === 'object' && s.value.user !== true)
  const open = steps[start] && steps[start].step && steps[start].step.do === 'goto' ? swapOrigin(steps[start].step.url) : undefined
  const at = typeof jump.from === 'string' ? swapOrigin(jump.from) : undefined
  let want
  if (at !== undefined && samePage(page.url(), at)) want = secret.length > 0 ? secret : fields
  else if (open !== undefined && samePage(page.url(), open)) want = fields.slice(0, 1)
  else return false
  for (const s of want) {
    try {
      await locate(s.loc).first().waitFor({ state: 'visible', timeout: 3000 })
      return true
    } catch {}
  }
  return false
}

/** The login done: the page QA's login left it on reached (a login sent by a script moves later), and the requests it started over. */
async function settle(e) {
  const want = typeof e.url === 'string' ? swapOrigin(e.url) : undefined
  if (want !== undefined && local(want)) await page.waitForURL(u => samePage(String(u), want), { timeout: waitMs }).catch(() => {})
  await page.waitForLoadState('networkidle', { timeout: 5000 }).catch(() => {})
}

/** The window as the person's: its own size again (no size QA set), in front, and nothing of crew's on its requests. */
async function letGo() {
  handed = true
  await context.unrouteAll({ behavior: 'ignoreErrors' }).catch(() => {})
  try {
    const s = await context.newCDPSession(page)
    await s.send('Emulation.clearDeviceMetricsOverride')
    await s.detach()
  } catch {}
  await page.bringToFront().catch(() => {})
}

let stuck
let landed = jump !== undefined && jump.after < 0 && (await tryJump(0))
let tries = 0
for (let k = 0; k < steps.length && !landed; k++) {
  const e = steps[k]
  if (!e || !e.step) continue
  say({ t: 'step', n: k + 1, of: steps.length })
  try {
    await run(e.step)
    // A moment for what the step started (a page, a list loading) before the next.
    await page.waitForLoadState('domcontentloaded', { timeout: waitMs }).catch(() => {})
    if (typeof e.url === 'string') seen.set(e.url, page.url())
    if (jump !== undefined && k === jump.after && tries < 2) {
      tries += 1
      await settle(e)
      landed = await tryJump(k + 1)
      // Still on the page QA logged in on, its login form showing (a login the jump cut short): the login once more, from the address that opened that page, then the page once more.
      const start = Number.isInteger(jump.start) ? jump.start : -1
      if (!landed && tries === 1 && start >= 0 && start <= k && (await loginShows(start, k))) k = start - 1
    }
  } catch (err) {
    const why = String(err && err.message ? err.message : err).split('\n')[0].slice(0, 160)
    stuck = { t: 'stuck', n: k + 1, of: steps.length, why: /Timeout|timeout/.test(why) ? `等了 ${Math.round(waitMs / 1000)} 秒，畫面上找不到` : why }
    break
  }
}
await letGo()
say(stuck ?? { t: 'there', of: steps.length })
// Let go of the window: Chrome stays open, the person's to use.
await browser.close().catch(() => {})
process.exit(0)
