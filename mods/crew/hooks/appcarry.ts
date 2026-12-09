/**
 * How QA starts the app, as another copy of crew kept it for this repo,
 * brought over with its record (carry.ts) at the person's press: kept apart
 * from this copy's own settings (`start:`, `stop:`, `url:`, `accounts:`),
 * which nothing that runs a command or opens the app reads it as. The first
 * time crew needs the app, it is shown to the person once, as crew's question
 * on the app, and only their own press of ［照這樣設，開始補圖］ makes it the
 * repo's settings (answerAppSetup). The other copy's settings stay as they are.
 */

import { atom, read, update } from 'claude-code'
import type { CrewAppProposal, CrewCarry } from '../types'
import { acceptsOf, normalizeFlow } from './flow'
import { APP_YES, emptyLive } from './live'
import { redact } from './memory'
import { loadNoApp, noneOnProposal } from './noapp'
import { cut } from './prd'
import { accountsProblem, ask, commandText, files, keptArgv, loadBoard, note, onThisMachine, QUESTION_MAX, saveState, serial } from './register'
import { syslog } from './syslog'

/** crew's live state, the same as register.tsx's (the scan reads an atom only where it is made). */
const live = atom({ plugin: 'crew', key: 'live' } as const, emptyLive())

/** Another copy's settings of the app, as this copy keeps them till the person's press: `from` the copy in the pane's words, `at` when they came over. */
export type CarriedApp = { from: string; at: number; start: string[]; stop?: string[]; url: string; accounts?: string }

/** Where this copy keeps them, by the repo: a key no reader of the app's settings reads. */
export const carriedAppKey = (root: string): string => `appCarried:${root}`

/** The keys of the app's settings, as register.tsx keeps them for a repo. */
const APP_KEYS = ['start', 'stop', 'url', 'accounts'] as const

/** What setupNow names the app's two settings in what is unset (register.tsx), word for word. */
const APP_UNSET: readonly string[] = ['app 的啟動指令', 'app 網址']

const isArgv = (a: unknown): a is string[] => Array.isArray(a) && a.length > 0 && a.every(x => typeof x === 'string')
const argvOf = (v: unknown): string[] | undefined => {
  const argv = (v as { argv?: unknown } | undefined)?.argv
  return isArgv(argv) ? [...argv] : undefined
}
const filled = (v: unknown): v is string => typeof v === 'string' && v !== ''

/** A line break or another control character: app_setup's values never hold one (it squeezes them out), so one that came over holds none either. */
const CONTROL = /[\p{Cc}\u2028\u2029]/u

/**
 * The settings fit the rules app_setup takes QA's under (register.tsx): each
 * command at most 400 characters as the person reads it, written back word for
 * word by the settings, the URL at most 200 and on this computer, the test
 * accounts file at most 200 and a path in the repo that is no .env file, and no
 * line break or control character in any of them. What does not fit is not
 * brought over: QA finds how to start the app as it would with nothing carried.
 */
const fits = (c: { start: string[]; stop?: string[]; url: string; accounts?: string }): boolean => {
  const command = (argv: string[]) => argv.every(w => !CONTROL.test(w)) && commandText(argv).length <= 400 && keptArgv(argv) !== undefined
  if (!command(c.start) || (c.stop !== undefined && !command(c.stop))) return false
  if (CONTROL.test(c.url) || c.url.length > 200 || !onThisMachine(c.url)) return false
  return c.accounts === undefined || (!CONTROL.test(c.accounts) && c.accounts.length <= 200 && accountsProblem(c.accounts) === undefined)
}

/**
 * The other copy's settings of the app for this repo, from its store: a start
 * command and a URL at least. None while this copy holds any setting of the
 * app of its own, or one carried already: its own comes first, and the two are
 * never mixed.
 */
export const carriedAppOf = (data: Record<string, unknown>, root: string, mine: ReadonlySet<string>, from: string, at: number): CarriedApp | undefined => {
  if (mine.has(carriedAppKey(root)) || APP_KEYS.some(k => mine.has(`${k}:${root}`))) return undefined
  const start = argvOf(data[`start:${root}`])
  const url = (data[`url:${root}`] as { url?: unknown } | undefined)?.url
  if (start === undefined || !filled(url)) return undefined
  const stop = argvOf(data[`stop:${root}`])
  const accounts = (data[`accounts:${root}`] as { path?: unknown } | undefined)?.path
  const c = { from, at, start, ...(stop === undefined ? {} : { stop }), url, ...(filled(accounts) ? { accounts } : {}) }
  return fits(c) ? c : undefined
}

/** What this copy kept, read back: none for anything not of that shape. */
export const carriedAppIn = (v: unknown): CarriedApp | undefined => {
  if (typeof v !== 'object' || v === null || Array.isArray(v)) return undefined
  const c = v as Record<string, unknown>
  if (!filled(c.from) || typeof c.at !== 'number' || !isArgv(c.start) || !filled(c.url)) return undefined
  if (c.stop !== undefined && !isArgv(c.stop)) return undefined
  if (c.accounts !== undefined && !filled(c.accounts)) return undefined
  const back = { from: c.from, at: c.at, start: [...c.start], ...(c.stop === undefined ? {} : { stop: [...(c.stop as string[])] }), url: c.url, ...(c.accounts === undefined ? {} : { accounts: c.accounts as string }) }
  return fits(back) ? back : undefined
}

/** Them as crew's question on the app holds a proposal: the settings tab fills its fields from it, and the person's press stores it. */
export const carriedProposalOf = (c: CarriedApp): CrewAppProposal => {
  const where = `另一份 crew（${c.from}）存的設定`
  return {
    start: c.start,
    ...(c.stop === undefined ? {} : { stop: c.stop }),
    url: c.url,
    ...(c.accounts === undefined ? {} : { accounts: c.accounts }),
    found: { start: where, ...(c.stop === undefined ? {} : { stop: where }), url: where, ...(c.accounts === undefined ? {} : { accounts: where }) },
    carried: { from: c.from, at: c.at },
  }
}

/**
 * crew's question on what came over: `waiting` the features waiting for
 * pictures; `accepting`, when set, the features waiting for the person's
 * acceptance as they took the record over, whose card's ［開 app］ needs it.
 * The commands, the URL and what each press does are always there whole: when
 * the question would be longer than crew keeps one, the list of features is
 * cut short instead.
 */
export const carriedQuestion = (p: CrewAppProposal, waiting: string, accepting = ''): string => {
  const at = accepting !== ''
  const list = redact(at ? accepting : waiting)
  const whole = carriedText(p, at, list)
  const over = [...whole].length - QUESTION_MAX
  return over <= 0 ? whole : carriedText(p, at, cut(list, Math.max(0, [...list].length - over - 1)))
}

/** The first line of crew's question on what came over with features waiting for the person's acceptance. */
const AT_ACCEPT = '**要開 app 給你驗收：用另一份 crew 帶過來的設定可以嗎？**'

/** The question's words, `list` the features waiting (for pictures, or `at` for the person's acceptance). */
const carriedText = (p: CrewAppProposal, at: boolean, list: string): string => {
  return [
    at ? AT_ACCEPT : '**QA 要開 app 截圖了：用另一份 crew 帶過來的設定可以嗎？**',
    '',
    at
      ? `有功能在等你驗收：${list}。卡片上的［開 app］要用 app 的啟動指令和網址，crew 才能幫你把 app 開起來。`
      : `做完的功能要附截圖才交給你驗收，QA 要先把 app 開起來。${list === '' ? '' : `現在等著截圖的：${list}。`}`,
    '',
    `你接過來的進度原本在另一份 crew（${p.carried?.from ?? '另一份'}）。那一份存了怎麼開這個 app，crew 一起帶過來了，但還沒用過：這些指令會在你的電腦上執行，所以第一次用之前先給你看。`,
    '',
    '**另一份 crew 存的設定**',
    `- **啟動指令**：\`${redact(commandText(p.start))}\``,
    ...(p.stop === undefined ? [] : [`- **關掉 app 的指令**：\`${redact(commandText(p.stop))}\``]),
    `- **app 網址**：\`${redact(p.url)}\``,
    p.accounts === undefined ? '- **測試帳號檔**：沒有設' : `- **測試帳號檔**：\`${redact(p.accounts)}\``,
    '',
    '**按下去會怎樣**',
    at
      ? `- 按［${APP_YES}］：crew 存成這個 repo 的設定，等你驗收的卡片上就會有［開 app］；還沒有截圖的功能，QA 會開 app、實際操作、補上截圖。`
      : `- 按［${APP_YES}］：crew 存成這個 repo 的設定，接著 QA 一個一個功能開 app、實際操作、截圖，才交給你驗收。`,
    '- crew 只會在 QA 專用的工作目錄執行這些指令（不經過 shell），做完用關掉 app 的指令或結束它自己開的程式，不會動到你自己開著的程式。',
    `- 按［改設定］：到「設定」分頁，這些值已經填好，每一欄按儲存才會用；啟動指令和網址${p.stop === undefined ? '' : '，還有關掉 app 的指令，'}都存好之後 QA 才開始。`,
    '- 另一份 crew 的設定不會改。',
    ...noneOnProposal(),
  ].join('\n')
}

/** What is unset, less the app's two settings: the question before the first build leaves them to the one on what came over. */
export const withoutAppUnset = (unset: readonly string[]): string[] => unset.filter(n => !APP_UNSET.includes(n))

/**
 * Another copy's record as the pane offers it, saying whether how QA starts
 * the app would come over with it: settings that fit the rules, while this
 * copy holds none of its own (keepCarriedApp brings them over on the same terms).
 */
export async function appOffer($: any, offer: CrewCarry | undefined, data: Record<string, unknown>): Promise<CrewCarry | undefined> {
  if (offer === undefined) return undefined
  const mine = new Set<string>(await $.store.keys())
  return carriedAppOf(data, files.root, mine, offer.from, 0) === undefined ? offer : { ...offer, app: true }
}

/** What the person hears of them as the record comes over. */
export const carriedLine = (c: CarriedApp): string =>
  `✓ 開 app 的設定也帶過來了（啟動指令 ${redact(commandText(c.start))}、網址 ${redact(c.url)}）：還沒用過。第一次要開 app 之前，crew 會在「待你決定」給你看一次，你按了才用`

/**
 * What comes next, as the answer to the person's press says it: on crew's
 * question on what came over with features waiting for their acceptance, the
 * cards' ［開 app］; on any other, QA's check of each feature in the app.
 */
export const appNextWords = (question: string, p: { carried?: unknown }): string =>
  p.carried !== undefined && question.startsWith(AT_ACCEPT)
    ? '等你驗收的卡片上現在可以按［開 app］，crew 會照這些設定把 app 開起來給你看。要改的話在「設定」分頁。'
    : 'QA 接著一個一個功能開 app、實際操作並截圖，才交給你驗收；要改的話在「設定」分頁。'

/**
 * crew's question on the app as the pane's 待你決定 row names it, what it is
 * and what the person is asked: QA found nothing, the settings that came over
 * for the cards' ［開 app］ (asked with features waiting for the person's
 * acceptance, whose pictures are there already), or a start command for QA's
 * pictures.
 */
export function appRowWords(question: string, app: { proposal?: { carried?: unknown } }): [string, string] {
  if (app.proposal === undefined) return ['QA 找不到怎麼開 app', '設定，或回答沒有 app']
  if (app.proposal.carried !== undefined && question.startsWith(AT_ACCEPT)) return ['要開 app 給你驗收', '確認帶過來的設定']
  return ['QA 想開 app 截圖', '確認啟動指令']
}

/** crew's question on what came over while it waits for the person: its id, for the settings tab to say the values there wait for their word. */
export function carriedWaiting(q: { id: string; status: string; app?: { proposal?: { carried?: unknown } } } | undefined): { carriedAsk?: string } {
  return q?.status === 'open' && q.app?.proposal?.carried !== undefined ? { carriedAsk: q.id } : {}
}

/** The first words of the answer to the person's press: whose settings were taken. */
export const appTakenWords = (p: { carried?: unknown } | undefined): string => (p?.carried !== undefined ? '已照另一份 crew 帶過來的設定設好 app' : '已照 QA 的建議設定 app')

/** This copy holds a setting of the app of its own for the repo, any of the four. */
async function ownApp($: any): Promise<boolean> {
  for (const k of APP_KEYS) if ((await $.store.get(`${k}:${files.root}`)) !== undefined) return true
  return false
}

/** What came over and is still to be shown, while this copy holds no setting of the app of its own. */
async function pendingCarried($: any): Promise<CarriedApp | undefined> {
  const c = carriedAppIn(await $.store.get(carriedAppKey(files.root)))
  if (c === undefined || (await ownApp($))) return undefined
  return c
}

/**
 * The other copy's settings of the app kept apart in this copy's store, as
 * its record comes over: read back before they count as carried, and taken
 * out again when they read back otherwise (the other copy still holds them).
 */
export async function keepCarriedApp($: any, data: Record<string, unknown>, from: string): Promise<string[]> {
  const mine = new Set<string>(await $.store.keys())
  const c = carriedAppOf(data, files.root, mine, from, await $.clock.now())
  if (c === undefined) return []
  const key = carriedAppKey(files.root)
  const failed = ['✗ 開 app 的設定沒有帶過來：crew 存不進去，請到「設定」分頁設定']
  try {
    await $.store.set(key, c)
    if (JSON.stringify(carriedAppIn(await $.store.get(key))) !== JSON.stringify(c)) {
      await $.store.delete(key)
      return failed
    }
  } catch (err) {
    syslog($, `crew: the app's settings from another copy were not kept: ${redact(String(err))}`)
    return failed
  }
  await note($, { kind: 'carry_app', from, keys: [...APP_KEYS.filter(k => data[`${k}:${files.root}`] !== undefined)] })
  return [carriedLine(c)]
}

/**
 * What came over, as crew's question on the app holds it, the first time
 * crew needs the app: none once this copy has a setting of its own, or once
 * the person was shown it (a question with the same `at`, kept before crew
 * stopped short of taking the key out: taken out now).
 */
export async function carriedProposal($: any): Promise<CrewAppProposal | undefined> {
  const raw = await $.store.get(carriedAppKey(files.root))
  if (raw === undefined) return undefined
  const c = carriedAppIn(raw)
  if (c === undefined) {
    syslog($, 'crew: the app settings kept from another copy are not of their shape, left as they are')
    return undefined
  }
  if (await ownApp($)) return undefined
  const l = await read($, live)
  if (l.questions.some(q => q.app?.proposal?.carried?.at === c.at)) {
    await $.store.delete(carriedAppKey(files.root))
    return undefined
  }
  return carriedProposalOf(c)
}

/**
 * crew's question on what came over, asked once: the key goes once the
 * question is kept, so it is never asked of again. The question's id, or none
 * when it was not kept.
 */
export async function askCarriedApp($: any, feature: string, p: CrewAppProposal, waiting: string, accepting = ''): Promise<string | undefined> {
  const id = await ask($, 'crew', carriedQuestion(p, waiting, accepting), feature, undefined, undefined, undefined, false, { proposal: p })
  const kept = (await read($, live)).questions.some(q => q.id === id && q.app?.proposal?.carried?.at === p.carried?.at)
  if (!kept) return undefined
  await $.store.delete(carriedAppKey(files.root))
  await note($, { kind: 'carry_app', asked: id })
  return id
}

/**
 * What the flow is told is unset: with the settings that came over still to
 * be shown, not the app's two, so the question before the first build leaves
 * them to crew's question on what came over, asked once QA needs the app.
 */
export async function carriedUnset($: any, setup: { unset: string[]; app: boolean; noApp: boolean }): Promise<{ unset: string[]; app: boolean; noApp: boolean }> {
  if (!setup.unset.some(n => APP_UNSET.includes(n))) return setup
  try {
    return (await pendingCarried($)) === undefined ? setup : { ...setup, unset: withoutAppUnset(setup.unset) }
  } catch {
    return setup
  }
}

/** The flow held from QA's look for how to start the app, or let go of it again, as forgetAppAsked does (register.tsx). */
async function flowAsked($: any, on: boolean) {
  await serial('flow', async () => {
    await update($, live, s => (on ? { ...s, flow: { ...s.flow, appAsked: true as const } } : s.flow.appAsked === true ? { ...s, flow: (({ appAsked: _, ...f }) => f)(s.flow) } : s))
    await saveState($)
  })
}

/**
 * The record taken over with features waiting for the person's acceptance:
 * their card's ［開 app］ needs the app's settings, so what came over is asked
 * of now. The flow is held from QA's look meanwhile (appAsked). The lines the
 * person hears, none when nothing was asked.
 */
export async function carriedAtAccept($: any): Promise<string[]> {
  const p = await carriedProposal($)
  if (p === undefined) return []
  const l = await read($, live)
  const board = await loadBoard($)
  if (board === null) return []
  const acc = acceptsOf(normalizeFlow(l.flow), board)
  const waiting = Object.entries(acc)
    .filter(([, a]) => a.state === 'waiting')
    .map(([id]) => id)
  if (waiting.length === 0) return []
  // QA's own proposal the other copy left open, or the person's word that there is no app: theirs to answer as it is.
  if (l.questions.some(q => q.status === 'open' && q.app !== undefined) || (await loadNoApp($)) !== undefined) return []
  await flowAsked($, true)
  const titles = new Map(board.prd_items.map(i => [i.id, typeof i.title === 'string' ? i.title : i.id]))
  const accepting = waiting
    .slice(0, 8)
    .map(id => `${id} ${cut(titles.get(id) ?? '', 30)}`.trim())
    .join('、')
  const first = waiting[0] ?? ''
  const id = await askCarriedApp($, first, p, '', accepting)
  if (id === undefined) {
    await flowAsked($, false)
    return []
  }
  return [`　有功能在等你驗收，卡片上的［開 app］要用到這些設定：題目已經放在「待你決定」（${id}），你按了才用`]
}
