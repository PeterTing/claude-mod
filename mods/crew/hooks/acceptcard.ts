/**
 * What a 待你驗收 card says beyond QA's items: what the feature is (the PM's
 * summary and what the person gets), each acceptance criterion and who
 * verified it (the person, item by item; QA in the app; the test commands),
 * each test case with QA's result, its screenshot and note and the test
 * commands' result, and which items crew can walk to in a window of its own.
 */

import type { CheckReport } from './app'
import { criteriaOf, methodOf, noneOf, resultOf, type PrdItem, type TestCase } from './board'
import { asTerminal, termRefused, type CaseRuns, type PageRun } from './termrun'
import { itemShots, walkKind, wayTo } from './walkapp'

/**
 * Who verified a criterion: the person (items they look at, or test cases
 * they tick as they accept), QA in the app, the test commands (for the cases
 * QA did not pass), a case that failed, the test commands failing one, or
 * nobody yet.
 */
export type CardBy = 'you' | 'tick' | 'qa' | 'tests' | 'testsfail' | 'failed' | 'open'

export type CardCriterion = { id: string; text: string; by: CardBy; items?: number[] }

/**
 * A test case on the card: QA's result in the app this round (none when QA
 * left none), and the test commands'. One the person ticks as they accept is
 * `tick` (QA does not check it); one QA was not given this round (its
 * criterion has no task yet) is `out`.
 */
export type CardCase = {
  id: string
  title: string
  criteria: string[]
  qa: 'passed' | 'failed' | 'blocked' | 'none' | 'tick' | 'out'
  note?: string
  shot?: string
  /** The test commands' latest result, or why there is none, in the person's words. */
  tests: 'passed' | 'failed' | 'none'
  testsWhy?: string
  /** How the person set it to be verified: by the test commands, QA in the app, or their tick on acceptance. */
  method: 'command' | 'qa' | 'accept'
  /** QA in a terminal: the commands crew recorded for it, as the page shows them, and how many the page had no room for. */
  runs?: PageRun[]
  runsOff?: number
}

/**
 * `resubmits`: the items whose way may change the app's data when done again;
 * `direct`: those of them crew opens by their page's address first (QA's
 * steps only when that is not the page any more), the rest it walks as QA did.
 */
export type CardMore = { summary?: string; gain?: string; refs?: string[]; criteria: CardCriterion[]; cases: CardCase[]; walks: number[]; resubmits?: number[]; direct?: number[]; runsFile?: string }

/** What QA was given this round, by id: the criteria its tasks cover and their test cases QA checks (checkScope's). */
export type CardScope = { criteria: readonly string[]; cases: readonly string[] }

/** A screenshot crew kept beside the PRD's designs: only a name crew could have written goes on the page. */
const SHOT = /^[a-z0-9][a-z0-9-]{0,80}\.(png|jpe?g)$/

const cut = (s: string, max: number): string => {
  const one = s.replace(/\s+/g, ' ').trim()
  return one.length > max ? `${one.slice(0, max - 1)}…` : one
}

/** Why the test commands gave a case no result, in the person's words. */
const NONE_SAID: Record<string, string> = {
  unreached: '測試指令沒有跑到它的測試',
  skipped: '它的測試被略過',
  unnamed: '測試沒有寫這個 test case 的編號',
  unclear: 'crew 看不出測試指令有沒有跑到它',
  missing: 'crew 的分支上沒有它的測試',
}
const CAUSE_SAID: Record<string, string> = {
  off: '你關掉了那條測試指令',
  broken: '測試指令跑不起來',
  bad: '測試指令跑不起來',
  nocmd: '沒有可以跑的測試指令',
  alloff: '測試指令都關掉了',
}

/**
 * The card's account of a feature. `read`: QA read the code this round (no
 * results in the app), its items still what the person looks at. `scope`:
 * what QA was given (undefined: every case not ticked by the person).
 */
export function cardMore(item: PrdItem, scope: CardScope | undefined, report: CheckReport | undefined, read: boolean, trail: string | undefined, round: number, runs?: { cases: Record<string, CaseRuns>; file: string }): CardMore {
  const criteria = criteriaOf(item)
  const ids = new Set(criteria.map(c => c.id))
  const results = read ? undefined : report
  const byCase = new Map((results?.cases ?? []).map(c => [c.id, c]))
  const given = scope === undefined ? undefined : new Set(scope.cases)
  const cases: CardCase[] = []
  for (const tc of item.test_cases) {
    const ac = (tc.acceptance_criteria ?? []).filter(a => ids.has(a))
    if (ac.length === 0) continue
    const method = methodOf(tc)
    const base = { id: tc.id, title: cut(typeof tc.title === 'string' && tc.title !== '' ? tc.title : tc.id, 160), criteria: ac, method }
    // The person's own tick: no test command and no QA check is its evidence.
    if (method === 'accept') {
      cases.push({ ...base, qa: 'tick', tests: 'none' })
      continue
    }
    const r = byCase.get(tc.id)
    const run = resultOf(tc)
    const none = run === undefined ? noneOf(tc) : undefined
    const testsWhy = none === undefined ? undefined : ((none.cause !== undefined ? CAUSE_SAID[none.cause] : undefined) ?? NONE_SAID[none.why])
    const out = given !== undefined && !given.has(tc.id)
    const ran = out ? undefined : runs?.cases[tc.id]
    cases.push({
      ...base,
      qa: out ? 'out' : (r?.result ?? 'none'),
      ...(out || r?.note === undefined || r.note === '' ? {} : { note: cut(r.note, 200) }),
      ...(out || r?.shot === undefined || !SHOT.test(r.shot) ? {} : { shot: r.shot }),
      tests: run?.result ?? 'none',
      ...(testsWhy === undefined ? {} : { testsWhy }),
      ...(ran === undefined ? {} : { runs: ran.runs, ...(ran.off === undefined ? {} : { runsOff: ran.off }) }),
    })
  }
  const items = report?.items ?? []
  // The cases QA's check left without a pass: the test commands' result is what speaks for them.
  const rest = (qa: readonly CardCase[]): CardCase[] => qa.filter(x => x.qa !== 'passed')
  const out: CardCriterion[] = criteria.map(c => {
    const mine = items.flatMap((it, k) => (it.criterion === c.id ? [k + 1] : []))
    const of = cases.filter(x => x.criteria.includes(c.id))
    const qa = of.filter(x => x.qa !== 'tick' && x.qa !== 'out')
    const by: CardBy =
      of.some(x => x.qa === 'failed')
        ? 'failed'
        : mine.length > 0
          ? 'you'
          : of.some(x => x.qa === 'tick')
            ? 'tick'
            : qa.length > 0 && qa.every(x => x.qa === 'passed')
              ? 'qa'
              : rest(qa).some(x => x.tests === 'failed')
                ? 'testsfail'
                : qa.length > 0 && rest(qa).every(x => x.tests === 'passed')
                  ? 'tests'
                  : 'open'
    return { id: c.id, text: cut(c.text, 300), by, ...(mine.length === 0 ? {} : { items: mine }) }
  })
  const ways = items.map(it => wayTo(trail, itemShots(it, item.id, round), item.id, round))
  const walks = ways.flatMap((w, k) => (w === undefined ? [] : [k + 1]))
  const kinds = ways.map(walkKind)
  const resubmits = kinds.flatMap((w, k) => (w === undefined ? [] : [k + 1]))
  const direct = kinds.flatMap((w, k) => (w === 'jump' ? [k + 1] : []))
  const summary = typeof item.summary === 'string' ? cut(item.summary, 600) : ''
  const gain = typeof item.crew_gain === 'string' ? cut(item.crew_gain, 300) : ''
  const refs = (Array.isArray(item.source_refs) ? (item.source_refs as unknown[]) : []).filter((r): r is string => typeof r === 'string' && /^R-[A-Za-z0-9]{1,16}$/.test(r)).slice(0, 12)
  return { ...(summary === '' ? {} : { summary }), ...(gain === '' ? {} : { gain }), ...(refs.length === 0 ? {} : { refs }), criteria: out, cases, walks, ...(resubmits.length === 0 ? {} : { resubmits }), ...(direct.length === 0 ? {} : { direct }), ...(runs === undefined ? {} : { runsFile: runs.file }) }
}

/**
 * QA's items each frame a spot of their own: two of one screenshot at one box
 * (or both with none) say nothing apart. The items so paired, from 1; none
 * when each has its own.
 */
export function sameSpots(items: CheckReport['items']): number[][] {
  const seen = new Map<string, number[]>()
  for (const [k, it] of items.entries()) {
    for (const s of [it.desktop, it.phone]) {
      if (s === undefined) continue
      const b = s.box
      const key = `${s.file}|${b === undefined ? '-' : `${b.x},${b.y},${b.width},${b.height}`}`
      const list = seen.get(key) ?? []
      if (!list.includes(k + 1)) list.push(k + 1)
      seen.set(key, list)
    }
  }
  const pairs = [...seen.values()].filter(l => l.length > 1)
  return pairs.filter((l, k) => pairs.findIndex(m => m.join() === l.join()) === k)
}

/** QA's words back when items share a spot: change the box, or put them in one item (always possible, so no endless asking). */
export const sameSpotsSaid = (pairs: number[][]): string =>
  `items 第 ${pairs.map(p => p.join('、')).join('；第 ')} 件用的是同一張截圖、同一個框：使用者看不出各件要看哪裡。每件的 box 框它自己要看的那個元素（截圖前用 browser_evaluate 量它：target 填它的 ref，function 只填 crew-box）；真的是同一個地方的，就合成一件（ask 一起寫），再用 check_report 送一次。`

/** A page or way there written as a template (`{id}`, `<id>`, `:id`) instead of the page QA opened: a name in braces or angle brackets, not a menu's 「< 返回」. */
export const TEMPLATED = /\{[^\s{}<>]+\}|<[^\s{}<>]+>|\/:[A-Za-z_]|\/\[\.{0,3}[A-Za-z_][\w-]*\]/

/** QA's `where` written as a template: its page in any of TEMPLATED's ways, its menu text in those that are no words on a screen (<返回> is one). */
export const templated = (where: { page?: string; menu?: string }): boolean =>
  TEMPLATED.test(where.page ?? '') || /\{[^\s{}<>]+\}|\/:[A-Za-z_]|\/\[\.{0,3}[A-Za-z_][\w-]*\]/.test(where.menu ?? '')

export const templatedSaid = '`where` 不要寫 {id}、<id>、:id、[id] 這種範本：page 寫你實際打開的那一頁的路徑（例如 /leads/find/3f2a…），menu 照畫面上的字寫怎麼走到那一頁，再用 check_report 送一次。'

/** The refusal of a report with no screenshot of a feature that has an approved screen. */
export const pictureSaid =
  '這個功能有核准的畫面，回報裡卻一張截圖都沒有：items 是空的時，在 cases 裡至少一個 test case 的 shot 附上這個功能畫面的截圖（browser_take_screenshot 的檔名），讓使用者看得到它現在長什麼樣子，再用 check_report 送一次。'

/**
 * The items, from 1, on a criterion whose test cases crew listed QA could
 * operate none of (each blocked): QA saw nothing there, and the person, on the
 * same machine and app, would not either.
 */
export function unseenItems(listed: readonly TestCase[], cases: CheckReport['cases'], items: CheckReport['items']): number[] {
  const out: number[] = []
  for (const [k, it] of items.entries()) {
    const of = listed.filter(c => (c.acceptance_criteria ?? []).includes(it.criterion))
    if (of.length > 0 && of.every(c => cases.some(x => x.id === c.id && x.result === 'blocked'))) out.push(k + 1)
  }
  return out
}

/** QA's words back on such items: they go, the test cases stay blocked with why. */
export const unseenSaid = (unseen: readonly number[]): string =>
  `items 第 ${unseen.join('、')} 件對應的驗收條件，test case 你都沒辦法操作（都填了 blocked）：你看不到的，使用者在同一台電腦、同一個 app 也看不到，交給他驗收沒有意義。把這幾件從 items 拿掉，cases 維持 blocked、note 寫原因（畫面上本來就沒有的用「在 app 裡看不到：」開頭，這台電腦的環境缺東西的用「環境缺：」開頭，crew 會交給大腦補好環境），再用 check_report 送一次。`

/** QA's report as checkReport read it, for reportRefused: what crew asked of the round, and what QA wrote that crew set apart. */
export type ReadReport = {
  feature: string
  scope: { cases: readonly TestCase[]; criteria: readonly { id: string }[]; screens: readonly unknown[] } | undefined
  cases: CheckReport['cases']
  items: CheckReport['items']
  where: { page?: string; menu?: string }
  said: readonly { criterion?: string; case?: string }[]
  /** Failed cases not on the round's list, results crew does not know, cases with two results, blocked ones with no word why, screenshots not found. */
  foreign: readonly string[]
  odd: readonly string[]
  twice: readonly string[]
  reasonless: readonly string[]
  missing: readonly string[]
  /** What is wrong with the boxes (boxes.ts). */
  boxed?: string
  /** QA in a terminal: the commands it named that crew did not see it run (termrun.ts matchCmds). */
  term?: { unseen: readonly string[] }
}

/** Why crew sends QA's report back: the first thing wrong, in the order QA is best told it; none when crew takes it. Pure. */
export function reportRefused(r: ReadReport): string | undefined {
  const { feature, scope, cases, items, where, said, foreign, odd, twice, reasonless, missing } = r
  const uniq = (ids: readonly string[]): string => [...new Set(ids)].join('、')
  const listedIds = scope === undefined ? undefined : new Set(scope.cases.map(x => x.id))
  // A failure on a test case not on the round's list, in cases or in failed: crew cannot tell which task it is on.
  const strays = [...foreign, ...said.filter(f => f.case !== undefined && listedIds !== undefined && !listedIds.has(f.case)).map(f => f.case ?? '')]
  if (strays.length > 0) return `${uniq(strays)} 不在這一輪的清單：是打錯的話改成正確的編號；不是 ${feature} 的 test case 就不要寫進這一份（這一份只回報 crew 列給你的），再用 check_report 送一次。`
  // A failure on a criterion not of this round (another feature's, say): no task of this feature is its fix, and checking this
  // feature again would not see it fixed. Only this feature's failures are reported here.
  const ours = scope === undefined ? undefined : new Set(scope.criteria.map(x => x.id))
  const elsewhere = ours === undefined ? [] : said.filter(f => f.criterion !== undefined && !ours.has(f.criterion)).map(f => f.criterion ?? '')
  if (elsewhere.length > 0) return `${uniq(elsewhere)} 不是 ${feature} 這一輪的驗收條件：這一份只回報 ${feature} 的驗收條件和 test case（crew 列給你的那些）。是打錯的話改成正確的編號；是別的功能的問題就不要寫進這一份，再用 check_report 送一次。`
  if (odd.length > 0) return `這些 test case 的 result 不是 passed、failed 或 blocked：${uniq(odd)}。result 只能填這三個其中一個（程式做錯的填 failed，因為環境沒辦法操作的填 blocked），crew 不會替你換成別的，再用 check_report 送一次。`
  if (twice.length > 0) return `這些 test case 回報了兩個不同的結果：${uniq(twice)}。每個 test case 只填一個結果，再用 check_report 送一次。`
  if (reasonless.length > 0) return `這些 test case 填了 blocked，但 note 是空的：${uniq(reasonless)}。blocked 一定要在 note 寫為什麼沒辦法操作（例如「要登入，沒有測試帳號」、「在 app 裡看不到：」加原因，或「環境缺：」加這台電腦缺什麼），再用 check_report 送一次。`
  // The report answers what crew asked: every test case listed, an item for each criterion up to three, and what the person looks at with each.
  const unanswered = (scope?.cases ?? []).map(x => x.id).filter(id => !cases.some(x => x.id === id))
  if (unanswered.length > 0) return `這些 test case 沒有結果：${unanswered.join('、')}。crew 列給你的每個 test case 都要填 passed、failed 或 blocked，再用 check_report 送一次。`
  // QA in a terminal: its evidence is the commands crew saw it run, not screenshots, boxes or pages.
  if (r.term !== undefined) {
    const t = termRefused((scope?.cases ?? []).filter(x => methodOf(x) === 'qa').map(x => x.id), cases, r.term.unseen)
    if (t !== undefined) return t
    const u = unseenItems(scope?.cases ?? [], cases, items)
    return u.length > 0 ? asTerminal(unseenSaid(u)) : undefined
  }
  // The test cases the person set to QA in the app: a pass is evidence only with its screenshot.
  const byQa = (scope?.cases ?? []).filter(x => methodOf(x) === 'qa')
  const shotless = byQa.filter(x => cases.some(y => y.id === x.id && y.result === 'passed' && y.shot === undefined)).map(x => x.id)
  if (shotless.length > 0) return `這些 test case 要用 QA 實際操作驗證，回報通過要附截圖：${shotless.join('、')}。在 cases 裡每一個的 shot 填 browser_take_screenshot 的檔名，再用 check_report 送一次。`
  // Items are what the person looks at themselves, none when QA verified it all; each frames a spot of its own, measured, on the page QA opened.
  // One on a criterion QA could operate none of the test cases of is one the person cannot see either, on the same machine and app.
  const unseen = unseenItems(scope?.cases ?? [], cases, items)
  if (unseen.length > 0) return unseenSaid(unseen)
  if (r.boxed !== undefined) return r.boxed
  const pairs = sameSpots(items)
  if (pairs.length > 0) return sameSpotsSaid(pairs)
  if (templated(where)) return templatedSaid
  const screen = (scope?.screens.length ?? 0) > 0
  // A feature with a screen the person approved always comes with a picture of it, items or none: a test case's screenshot, when QA framed nothing.
  if (screen && !items.some(it => it.desktop !== undefined || it.phone !== undefined) && !cases.some(x => x.shot !== undefined) && missing.length === 0)
    return pictureSaid
  const bare = items.map((it, n) => (screen ? (it.desktop === undefined || it.phone === undefined ? n + 1 : 0) : it.api === undefined ? n + 1 : 0)).filter(n => n > 0)
  if (bare.length > 0 || missing.length > 0) {
    const what = screen ? `第 ${bare.join('、')} 件少了桌機或手機截圖` : `第 ${bare.join('、')} 件少了 api（request、response、要看的欄位）`
    return `${bare.length > 0 ? what : ''}${bare.length > 0 && missing.length > 0 ? '；' : ''}${missing.length === 0 ? '' : `找不到這些截圖：${missing.join('、')}（browser_take_screenshot 的 filename 只寫檔名，英文小寫、數字和 -，結尾 .png）`}。補好之後再用 check_report 送一次。`
  }
  return undefined
}
