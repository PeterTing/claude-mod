/**
 * crew walking QA's way to a picture for the person: a Chrome window of its
 * own (walk.mjs), the steps QA took to that screenshot, the test account's
 * values found again in the file (in memory, handed over on stdin alone), and
 * the window let go once there. One window at a time: a new walk closes the
 * one before, as does the app kept for acceptance closing.
 */

import { credsFor, type CredValues, type Entry, pageAt, shotAsTaken, stepSaid, stepsTo, trailOf, wayPlan } from './trail'

/** A walk as the card says it. */
export type PageWalk = {
  /** The item, from 1, the walk goes to. */
  item: number
  state: 'starting' | 'walking' | 'there' | 'stuck' | 'failed'
  /** The step under way or where it stopped, from 1, of how many. */
  n?: number
  of?: number
  /** That step in the person's words (never what was typed). */
  said?: string
  why?: string
}

type Walk = PageWalk & { feature: string; round: number; gen: number; pid?: number; profile?: string; steps: readonly Entry[]; stop?: () => void; ended?: boolean }

const walks: { now?: Walk; gen: number } = { gen: 0 }

/** The walk of a feature's card this round, as the page shows it: none when crew walks another feature's, an earlier round's, or none. */
export function walkOf(feature: string, round: number): PageWalk | undefined {
  const w = walks.now
  if (w === undefined || w.feature !== feature || w.round !== round) return undefined
  return { item: w.item, state: w.state, ...(w.n === undefined ? {} : { n: w.n }), ...(w.of === undefined ? {} : { of: w.of }), ...(w.said === undefined ? {} : { said: w.said }), ...(w.why === undefined ? {} : { why: w.why }) }
}

/** A screenshot an item shows, as QA took it: its desktop one first, the person's own screen. */
export const itemShots = (item: { desktop?: { file: string }; phone?: { file: string } }, feature: string, round: number): string[] =>
  [item.desktop?.file, item.phone?.file].filter((f): f is string => typeof f === 'string').map(f => shotAsTaken(f, feature, round))

/** The steps to an item's picture and the page it was taken on (when the browser said), read from the trail's text: none when the trail has no mark of it. */
export function wayTo(raw: string | undefined, shots: readonly string[], feature: string, round: number): { steps: readonly Entry[]; page?: { url: string; title?: string; gone?: true }; origin: string } | undefined {
  const t = trailOf(raw)
  if (t === undefined || t.feature !== feature || t.round !== round) return undefined
  for (const s of shots) {
    const n = stepsTo(t, s)
    const at = n === undefined ? undefined : t.steps[n]
    if (n === undefined || at === undefined) continue
    const steps = t.steps.slice(0, n)
    const page = pageAt(steps, at)
    return { steps, ...(page === undefined ? {} : { page }), origin: t.origin }
  }
  return undefined
}

/**
 * Whether walking to an item's picture may do again what changed the app's
 * data, and how crew goes about it, as the card says before the press: `jump`,
 * it logs in and opens the page by its address (QA's steps, the change among
 * them, only when that address is not the page any more); `redo`, it does
 * QA's steps (the change came before a login, or the page's address is not
 * known); none, nothing on the way changes data.
 */
export function walkKind(way: { steps: readonly Entry[]; page?: { url: string } } | undefined): 'jump' | 'redo' | undefined {
  if (way === undefined) return undefined
  const plan = wayPlan(way.steps)
  if (!plan.risky) return undefined
  return plan.jumps && way.page !== undefined && onThisMachine(way.page.url) ? 'jump' : 'redo'
}

export type WalkJob = {
  feature: string
  item: number
  round: number
  /** QA's report's item, for its screenshots. */
  shots: readonly string[]
  trail: string | undefined
  /** The app's address now. */
  origin: string
  creds: () => Promise<CredValues>
  /** The pinned Playwright MCP package QA's browser is, and crew's own folder. */
  pkg: string
  root: string
  now: number
  /** The card shows what the walk does. */
  shown: () => Promise<void>
  log: (line: string) => Promise<void>
}

/** Only this machine's addresses: crew's walk opens, loads and types into nothing else. */
export const onThisMachine = (url: string): boolean => {
  try {
    const u = new URL(url)
    const h = u.hostname.toLowerCase()
    return (u.protocol === 'http:' || u.protocol === 'https:') && (h === 'localhost' || h === '127.0.0.1' || h === '[::1]' || h.endsWith('.localhost'))
  } catch {
    return false
  }
}

/** The longest a walk may take, all steps: past it crew stops it where it is. */
export const WALK_MAX_MS = 5 * 60_000

/**
 * Starts the walk to an item's picture. Says at once whether it started; what
 * it does then reaches the card through `shown`.
 */
export async function startWalk($: any, j: WalkJob): Promise<{ ok: boolean; text: string }> {
  const way = wayTo(j.trail, j.shots, j.feature, j.round)
  if (way === undefined) return { ok: false, text: `crew 沒有 QA 走到第 ${j.item} 件的步驟（QA 那一輪沒有留下，或這件沒有截圖）：照「怎麼看」自己點。` }
  if (!onThisMachine(j.origin)) return { ok: false, text: 'app 的網址不是這台電腦上的：crew 只在這台電腦上幫你走。' }
  const steps = way.steps
  // The new walk is crew's at once, before anything is waited on: a press a moment after this one ends it, never one left untracked.
  const before = walks.now
  const gen = (walks.gen += 1)
  const w: Walk = { feature: j.feature, round: j.round, item: j.item, state: 'starting', gen, steps, of: steps.length }
  walks.now = w
  if (before !== undefined) await closeWalk($, before, j.log)
  await j.shown()
  const creds = await j.creds()
  const { found } = await credsFor(steps, creds)
  // Steps after the login that may change the app's data are not done again when the picture's page opens by its address.
  const plan = wayPlan(steps)
  const jump = walkKind(way) === 'jump' && way.page !== undefined ? { after: plan.login, start: plan.again, ...(plan.at === undefined ? {} : { from: plan.at }), ...way.page } : undefined
  const job = { origin: j.origin, was: way.origin, steps, creds: found, waitMs: 15_000, ...(jump === undefined ? {} : { jump }) }
  // What the page is told never holds a test account's value or an address's login.
  const hidden = [...new Set([...creds.secrets, ...creds.accounts, ...creds.plain, ...(creds.weak ?? []), ...(creds.users ?? [])])].filter(v => v.length >= 3).sort((x, y) => y.length - x.length)
  const clean = (t: string): string => hidden.reduce((s, v) => s.split(v).join('（測試帳號）'), t.replace(/\/\/[^/\s@]+@/g, '//'))
  if (w.ended === true || walks.now !== w) return { ok: false, text: '這一次被下一次［打開這一頁］或關掉 app 取代了。' }
  void (async () => {
    const mine = () => walks.now === w && walks.gen === gen && w.ended !== true
    // The page is told what the walk does at most every 700 ms; where it ends, at once.
    let told = 0
    let later: { cancel: () => void } | undefined
    const tell = async (now = false) => {
      const t: number = await $.clock.now()
      if (!now && t - told < 700) {
        // The step under way is told a moment later, so a long one is not left showing the one before.
        later ??= $.clock.after(700, () => {
          later = undefined
          if (mine()) void j.shown()
        })
        return
      }
      later?.cancel()
      later = undefined
      told = t
      await j.shown()
    }
    let held = ''
    let ended = false
    const limit = $.clock.after(WALK_MAX_MS, () => {
      if (ended || !mine()) return
      w.state = 'failed'
      w.why = `走了 ${Math.round(WALK_MAX_MS / 60_000)} 分鐘還沒走到，crew 停下來了`
      w.stop?.()
      void j.shown()
    })
    try {
      const child = $.process.spawn({ argv: ['npx', '-y', '-p', j.pkg, 'node', `${j.root}/hooks/walk.mjs`], cwd: j.root, input: `${JSON.stringify(job)}\n` })
      w.stop = () => void (child as any).return?.({ code: null, signal: null })
      if (w.ended === true) w.stop()
      let said = ''
      for await (const piece of child) {
        if (piece.stream === 'stderr') {
          said = `${said}${piece.text}`.slice(-1_000)
          continue
        }
        const text = `${held}${piece.text}`
        const lines = text.split('\n')
        held = lines.pop() ?? ''
        for (const line of lines) {
          let ev: { t?: unknown; n?: unknown; of?: unknown; why?: unknown; pid?: unknown; profile?: unknown }
          try {
            ev = JSON.parse(line)
          } catch {
            continue
          }
          if (ev.t === 'open') {
            if (typeof ev.pid === 'number') w.pid = ev.pid
            if (typeof ev.profile === 'string') w.profile = ev.profile
            // Ended while its Chrome was coming up: that Chrome is closed as soon as crew knows which it is.
            if (!mine()) await killChrome($, w, j.log)
            continue
          }
          if (!mine()) continue
          let now = true
          if (ev.t === 'step' && typeof ev.n === 'number') {
            w.state = 'walking'
            w.n = ev.n
            const s = steps[ev.n - 1]?.step
            if (s !== undefined) w.said = clean(stepSaid(s))
            now = false
          } else if (ev.t === 'jump') {
            w.state = 'walking'
            w.n = typeof ev.n === 'number' ? ev.n : w.n
            w.said = '直接打開那一頁（不再做一次 QA 改過資料的步驟）'
          } else if (ev.t === 'there') {
            w.state = 'there'
            delete w.n
            delete w.said
          } else if (ev.t === 'stuck' && typeof ev.n === 'number') {
            w.state = 'stuck'
            w.n = ev.n
            const s = steps[ev.n - 1]?.step
            if (s !== undefined) w.said = clean(stepSaid(s))
            w.why = typeof ev.why === 'string' ? clean(ev.why).slice(0, 160) : '原因不明'
          } else if (ev.t === 'error') {
            w.state = 'failed'
            w.why = typeof ev.why === 'string' ? clean(ev.why).slice(0, 160) : '原因不明'
          } else continue
          await tell(now)
        }
      }
      if (mine() && (w.state === 'starting' || w.state === 'walking')) {
        w.state = 'failed'
        w.why = said.trim() === '' ? '走到一半就結束了' : clean(`走到一半就結束了：${said.trim().split('\n').pop()?.slice(0, 120) ?? ''}`)
        await j.shown()
      }
    } catch (err) {
      if (mine()) {
        w.state = 'failed'
        w.why = clean(`沒辦法開 crew 的 Chrome：${String(err).slice(0, 120)}`)
        await j.shown()
      }
    } finally {
      ended = true
      limit.cancel()
      later?.cancel()
    }
  })().catch((err: unknown) => j.log(`crew: the walk failed: ${String(err)}`))
  return { ok: true, text: `crew 開了一個 Chrome 視窗，照 QA 的 ${steps.length} 步走到第 ${j.item} 件，好了就交給你。` }
}

/**
 * Ends crew's walk and closes its window: the Chrome it started, and only
 * that one (its command names the walk's own throwaway profile).
 */
export async function endWalk($: any, log: (line: string) => Promise<void>): Promise<void> {
  const w = walks.now
  if (w === undefined) return
  walks.now = undefined
  await closeWalk($, w, log)
}

/** Stops a walk and closes its Chrome; one still coming up is closed as it says which Chrome it is. */
async function closeWalk($: any, w: Walk, log: (line: string) => Promise<void>): Promise<void> {
  w.ended = true
  w.stop?.()
  await killChrome($, w, log)
}

/** The walk's Chrome closed: that one alone, its command naming the walk's own throwaway profile. */
async function killChrome($: any, w: Walk, log: (line: string) => Promise<void>): Promise<void> {
  if (w.pid === undefined || w.profile === undefined || !/\/crew-walk-[A-Za-z0-9]+$/.test(w.profile)) return
  try {
    const ps = await $.process.run(['/bin/ps', '-p', String(w.pid), '-o', 'command='], { timeoutMs: 10_000 })
    if (!String(ps.stdout).includes(`--user-data-dir=${w.profile}`)) return
    await $.process.run(['/bin/kill', String(w.pid)], { timeoutMs: 10_000 })
  } catch (err) {
    await log(`crew: could not close the walk's window: ${String(err)}`)
  }
}
