/**
 * A project with no app to start: a command-line tool, a library, a job, a
 * plugin. crew hands a finished feature to the person only with pictures QA
 * took in the running app, and with no app set it waits for one; such a
 * project has none to set, so its features would never reach the person
 * (seen 2026-12-07 on a command-line repo: every test passed, the flow stood
 * at 100 % with one question that took no answer but the app's settings).
 *
 * The way out is the person's own word, 「這個專案沒有 app」 (APP_NONE): pressed
 * or typed by them on crew's questions on the app, or typed as a command.
 * crew keeps it for this repo on this machine, outside the flow; while no
 * app is set QA checks each feature done and through its tests in a
 * terminal, running commands by its test cases in its own worktree, and the
 * card shows the commands and their output as crew recorded them (flow.ts
 * checkNext, termcheck.ts).
 *
 * It is a boundary: the word skips QA's look for the app and its pictures,
 * and has QA run commands instead, so the brain, a role, another plugin or
 * the repo cannot say it for the person. A relayed answer is not taken, and
 * says where the person presses.
 *
 * The word goes when the person saves how to start the app (they have one
 * now), or takes it back on the settings tab; a setting cleared later does
 * not bring it back.
 */

import { atom, read, update } from 'claude-code'

import { APP_NONE } from './flow'
import { APP_YES, emptyLive } from './live'
import { answerQuestion, APP_STAGES, files, note, refreshReview, remember, roomChanged, saveState } from './register'
import { NO_APP_MEANS } from './termrun'

const live = atom({ plugin: 'crew', key: 'live' } as const, emptyLive())

/** The person's word, as crew keeps it: when, and where they said it (a question's id, or the command). */
export type NoApp = { at: number; by: string }

/** Said with the command, not on a question. */
const BY_COMMAND = 'command'

/** Kept for this repo on this machine, as the app's settings are: a repo cannot say it of itself. */
const noAppKey = (): string => `appnone:${files.root}`

export async function loadNoApp($: any): Promise<NoApp | undefined> {
  const v = (await $.store.get(noAppKey())) as { at?: unknown; by?: unknown } | undefined
  return typeof v === 'object' && v !== null && typeof v.at === 'number' && typeof v.by === 'string' ? { at: v.at, by: v.by } : undefined
}

/** The answer is the person's word that the project has no app: those words alone, as the press gives them. */
export const saysNoApp = (answer: string): boolean => answer.trim() === APP_NONE

/** Where the person said it, as the settings tab says it back. */
export const saidWhere = (by: string): string => (by === BY_COMMAND ? '你用 /crew no-app 說的' : `你在 ${by} 回答的`)

/** What it means for the features, in the person's words: said where it is taken, and on the settings tab (termrun.ts, for flow.ts and the pane). */
export { NO_APP_MEANS } from './termrun'

/** The part of crew's question on the app that says the way for a project with none. */
const NONE_PART: readonly string[] = [
  `**${APP_NONE} 的話**`,
  `像命令列工具、函式庫、排程這類沒有畫面可以開的專案，按［${APP_NONE}］：${NO_APP_MEANS}；測試指令的結果照樣是證據。之後有 app 了，到「設定」分頁填啟動指令和網址，就會恢復截圖。`,
]

/**
 * crew's question when QA found no way to start the app: the settings to
 * fill, and the way for a project that has no app. `lead`: what waits;
 * `why`: QA's or crew's words on why nothing was found, as the card shows them.
 */
export const noneFoundQuestion = (lead: string, why: string): string =>
  [
    `**請在「設定」分頁設定怎麼開 app；${APP_NONE} 的話按［${APP_NONE}］**`,
    '',
    lead,
    '',
    `QA 從 repo 裡找不到怎麼開 app${why}`,
    '',
    '**要設定的**',
    '- 啟動指令：在 repo 根目錄執行、會把 app 開起來的指令（例如 npm run dev）',
    '- app 網址：開好之後瀏覽器要開的網址（例如 http://localhost:3000）',
    '- 關掉 app 的指令：啟動指令會自己結束、把 app 放在背景跑時才要（例如 docker compose down）',
    '- 測試帳號檔：要登入才能操作時，放測試帳號的種子或 fixture 檔',
    '',
    ...NONE_PART,
  ].join('\n')

/** The same way out on the card of what QA found, should QA have found what is no app. */
export const noneOnProposal = (): string[] => ['', ...NONE_PART]

/** The presses of crew's question on the app, as the toast names them, every one its card has (views.tsx AppPresses): with a proposal, take it or change it in the settings; without, the settings; or no app. */
export const appPresses = (proposal: boolean): string => (proposal ? `［${APP_YES}］、［改設定］或［${APP_NONE}］` : `［去設定］或［${APP_NONE}］`)

/** What the brain is told of crew's question on the app: the person has two ways, and both are theirs alone to press. */
export const appAskedBrain = (id: string, where: string, proposal: boolean): string =>
  `crew 要使用者決定怎麼開 app 給 QA 截圖（${id}）。使用者有兩條路，都只有他自己能按：${proposal ? `在${where}的「待你決定」按［${APP_YES}］，或到「設定」分頁設定` : `到「設定」分頁設定（${where}的「待你決定」按［去設定］）`}；這個專案根本沒有 app 可以開（命令列工具、函式庫、排程這類）的話，在${where}的「待你決定」按［${APP_NONE}］，${NO_APP_MEANS}。大腦轉達的回答 crew 不收。請用白話告訴使用者這件事和去哪裡按，不要替他回答。`

/** A relayed answer to crew's question on the app is not taken: what the brain hears, by what it relayed. */
export const relayRefused = (id: string, answer: string): string =>
  answer.trim() === APP_NONE
    ? `${id}：「${APP_NONE}」${NO_APP_RELAYED}，要使用者自己在「待你決定」按［${APP_NONE}］才算，大腦轉達的回答 crew 不收。請告訴使用者去哪裡按，不要替他回答。`
    : `${id} 會讓 crew 在使用者的電腦上執行指令：要使用者自己在「待你決定」按［${APP_YES}］，或到「設定」分頁設定，大腦轉達的回答 crew 不收。請告訴使用者去哪裡按，不要替他回答。這個專案沒有 app 可以開的話，也要他自己按［${APP_NONE}］。`

/** What the word does, as the brain hears when it relays it: the person's own press alone counts. */
const NO_APP_RELAYED = '會讓做完的功能不經 QA 在 app 裡操作、不附截圖，改由 QA 在終端機執行指令驗證後交給使用者驗收'

/** The way for a project with no app, added to what the person hears when their answer settled nothing. */
export const NONE_HINT = `這個專案沒有 app 可以開的話，按［${APP_NONE}］。`

/** What the person hears once their word is taken. */
const takenSaid = (id: string): string =>
  `已記下（${id}）：${APP_NONE}。${NO_APP_MEANS}（任務都做完、測試指令跑過的功能，QA 驗完就會出現在「待你驗收」）。之後有 app 了，到「設定」分頁填啟動指令和網址就會恢復截圖；要改回等截圖，在「設定」分頁按［改回要截圖］。`

/** The word kept, and the questions on starting the app closed with it: `id` is answered with the person's words, the others are moot. */
async function keep($: any, by: string, id?: string, answer?: string) {
  const at: number = await $.clock.now()
  await $.store.set(noAppKey(), { at, by })
  await note($, { kind: 'no_app', on: true, by })
  const open = (await read($, live)).questions.filter(q => q.app !== undefined && q.status === 'open')
  if (open.length === 0) return
  const moot = id === undefined ? `你說了「${APP_NONE}」` : `你在 ${id} 回答了「${APP_NONE}」`
  await update($, live, l => ({ ...l, questions: l.questions.map(q => (q.app !== undefined && q.status === 'open' ? { ...q, status: 'answered' as const, answer: q.id === id ? (answer ?? APP_NONE) : moot } : q)) }))
}

/**
 * The person's own press or words on crew's question on starting the app (the
 * caller has seen it is theirs): kept, every question on the app closed, and
 * the flow goes on at once, handing over what is done and through its tests.
 */
export async function saidNoApp($: any, q: { id: string; question: string; item?: string }, answer: string): Promise<string> {
  await keep($, q.id, q.id, answer)
  await remember($, { type: 'DEC', text: `使用者決定：${APP_NONE}（回答 ${q.id}）；${NO_APP_MEANS}，QA 不在 app 裡操作`, refs: q.item === undefined ? [] : [q.item], source: `person ${q.id}` })
  await saveState($)
  await refreshReview($, 'questions')
  await roomChanged($, false, APP_STAGES)
  return takenSaid(q.id)
}

/**
 * The answer to crew's question before the first build, as it starts the
 * build: the person's own 「這個專案沒有 app」, word for word, is kept before
 * the flow hears the answer, so the build starts knowing it. Any other answer,
 * and the same words relayed, start the build as before with nothing kept.
 */
export async function startedNoApp($: any, id: string, answer: string, by: 'person' | 'brain', typed: boolean): Promise<boolean> {
  if (by !== 'person' || !typed || answer.trim() !== APP_NONE) return false
  await keep($, id)
  return true
}

/** What the person, or the brain that relayed it, hears of that answer besides the build starting. */
export const startedSaid = (id: string, answer: string, kept: boolean): string | undefined =>
  kept
    ? `已記下 ${id} 的回答，開始實作：${APP_NONE}。${NO_APP_MEANS}。之後有 app 了，到「設定」分頁填啟動指令和網址就會恢復截圖。`
    : answer.trim() === APP_NONE
      ? `已記下 ${id} 的回答，開始實作。但「${APP_NONE}」要使用者自己按或自己打才算，大腦轉達的 crew 沒有記成沒有 app：做完的功能照舊等 app 設定好、QA 截好圖才交給他驗收，到時 crew 會請 QA 從 repo 找怎麼開 app，他可以在那一題自己按［${APP_NONE}］。`
      : undefined

/** The word taken back, or gone as the app's settings are saved: true when there was one. */
async function drop($: any, why: 'person' | 'app'): Promise<boolean> {
  if ((await loadNoApp($)) === undefined) return false
  await $.store.delete(noAppKey())
  await note($, { kind: 'no_app', on: false, why })
  return true
}

/**
 * The person saved how to start the app (its start command, or its URL): they
 * have an app now, so their word that there is none goes, and stays gone
 * should they clear the setting later. What to add to what they hear.
 */
export async function appSaved($: any): Promise<string> {
  return (await drop($, 'app')) ? `你之前說「${APP_NONE}」，現在有設定了：crew 改回等 QA 在 app 裡實際操作、截圖才交給你驗收。` : ''
}

/**
 * `/crew no-app`: says it, takes it back (`clear`, the settings tab's
 * ［改回要截圖］), or with `status` tells how it stands. The person's own
 * alone: typed by them, or pressed in the pane.
 */
export async function noAppVerb($: any, rest: readonly string[], by: 'person' | 'brain', typed: boolean, appSet: boolean): Promise<string> {
  const word = rest.join(' ').trim()
  const now = await loadNoApp($)
  if (word === 'status') return now === undefined ? `沒有記「${APP_NONE}」：做完的功能等 QA 在 app 裡截好圖才交給你驗收。` : `${APP_NONE}（${saidWhere(now.by)}）：${NO_APP_MEANS}。${appSet ? '不過 app 已經設定好，現在照有 app 的方式做。' : ''}`
  if (by !== 'person' || !typed) return `「${APP_NONE}」${NO_APP_RELAYED}：要使用者自己在「待你決定」那一題按［${APP_NONE}］，或在「設定」分頁按［改回要截圖］取消，大腦轉達的 crew 不收。`
  if (word === 'clear' || word === 'off') {
    if (!(await drop($, 'person'))) return `本來就沒有記「${APP_NONE}」。`
    await update($, live, l => ({ ...l }))
    await roomChanged($, false, APP_STAGES)
    return `已改回要截圖：之後做完的功能會等 app 設定好、QA 在 app 裡實際操作並截圖，才交給你驗收（crew 會請 QA 從 repo 找怎麼開 app，再問你）。已經交給你驗收的功能不受影響。`
  }
  if (word !== '') return '用法：/crew no-app（這個專案沒有 app）、/crew no-app clear（改回要截圖）、/crew no-app status。'
  if (appSet) return `沒有記：app 的啟動指令和網址已經設定好了，crew 照有 app 的方式做。真的沒有 app 的話，先在「設定」分頁清掉啟動指令和網址。`
  // crew's question before the first build still waits, and all it asks for is the app's settings: their word here is its
  // answer, as the press on it is, and the build starts.
  const l = await read($, live)
  const asked = l.flow.setupOpen === true ? l.questions.find(q => q.status === 'open' && q.from === 'crew' && q.id === l.flow.askId) : undefined
  if (asked !== undefined) return answerQuestion($, asked, APP_NONE, 'person', true)
  await keep($, BY_COMMAND)
  await remember($, { type: 'DEC', text: `使用者決定：${APP_NONE}（/crew no-app）；${NO_APP_MEANS}，QA 不在 app 裡操作`, refs: [], source: 'person no-app' })
  await saveState($)
  await refreshReview($, 'questions')
  await roomChanged($, false, APP_STAGES)
  return takenSaid('/crew no-app')
}
