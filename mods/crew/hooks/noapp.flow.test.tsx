import { describe, expect, test } from 'claude-code/testing'
import type { Engine } from 'claude-code/testing'
import type { On, TurnCompleteInput } from 'claude-code'

import { agentOf, build, checked, command, designed, done, paneUi, PLAN, qaDone, ROOT, runCmd, SPLIT, start, termChecked, textOf, world, write } from './world'
import { NO_APP_MEANS } from './termrun'

/**
 * A project with no app to start (a command-line tool, a library): the person
 * says so themselves, on crew's question or by the command, and each finished
 * feature reaches them with no picture: QA checks it in a terminal instead
 * (crew:runner, in QA's worktree), never in an app. Only their own word
 * counts: the brain's relay of the same words is refused.
 */

const NONE = '這個專案沒有 app'
const KEY = `appnone:${ROOT}`
/** What the person hears the word means, as a pattern: QA checks in a terminal, never the old straight handover. */
const MEANS = NO_APP_MEANS.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')

/** The terminal QA's commands play out here: each prints a greeting, as a small command-line tool would. */
const terminal = (on: On) =>
  on('tool.call', { tool: 'Bash' }, (_$, e: any) => ({ result: { stdout: `Hello, ${String(e.command).split(' ').pop()}`, stderr: '', interrupted: false } }))

const planned = async ($: Engine) => {
  await $.command.run(command('start docs/PRD.md'))
  await write($, 'a-pm-1', SPLIT)
  await done($, 'a-pm-1')
  await write($, 'a-qa-2', [{ op: 'add_test_case', criteria: ['AC-001', 'AC-002'], title: 't', steps: ['s'], expected: 'e' }])
  await done($, 'a-qa-2')
  await designed($)
  await write($, 'a-techlead-4', PLAN)
  await done($, 'a-techlead-4')
}

type W = ReturnType<typeof world>
type Question = { id: string; status: string; question: string; answer?: string; options?: string[]; app?: { proposal?: { start: string[]; url: string } } }
type Flow = {
  stage?: string
  appAsked?: true
  checks?: Record<string, { round?: number; state?: string; unseen?: true; noApp?: true; terminal?: true; why?: string }>
  accepts?: Record<string, { state?: string; round?: number }>
}

const questions = (w: W): Question[] => (w.store.get(`state:${ROOT}`) as { questions?: Question[] } | undefined)?.questions ?? []
const flowOf = (w: W): Flow => (w.store.get(`state:${ROOT}`) as { flow?: Flow } | undefined)?.flow ?? {}
const appQuestion = (w: W): Question | undefined => questions(w).find(x => x.app !== undefined)
const finders = (w: W): number => w.spawned.filter(s => s.subagentType === 'crew:finder').length
const checkers = (w: W): number => w.spawned.filter(s => s.subagentType === 'crew:checker').length
/** QA runs crew started in a terminal, each in QA's own worktree. */
const runners = (w: W) => w.spawned.filter(s => s.subagentType === 'crew:runner')

/** The board's test cases, as crew wrote them. */
const casesOf = (w: W): { id: string; crew_method?: string }[] => {
  const file = [...w.disk.keys()].find(p => p.endsWith('/prd-tracker.json') || p.endsWith('tracker.json'))
  const board = JSON.parse((file === undefined ? undefined : w.disk.get(file)) ?? '{"prd_items":[]}') as { prd_items: { test_cases?: { id: string; crew_method?: string }[] }[] }
  return board.prd_items.flatMap(i => i.test_cases ?? [])
}

/** The 待你驗收 card of a feature on crew's decide page, as last written. */
const cardOf = (w: W, feature: string) => {
  const file = [...w.disk.keys()].filter(p => p.endsWith('/data.json') && p.includes('/designs/')).at(-1) ?? ''
  const data = JSON.parse(w.disk.get(file) ?? '{}') as {
    accept?: {
      feature: string
      state?: string
      qa?: { app?: boolean; why?: string; unseen?: boolean; noApp?: boolean; unset?: boolean; terminal?: boolean }
      runsFile?: string
      cases?: { id: string; qa?: string; method?: string; runs?: { cmd: string; code: number | null; out?: string }[] }[]
    }[]
  }
  return data.accept?.find(x => x.feature === feature)
}

/** The engine's next frames, here the brain's turns ending, until `until` holds. */
const frames = async ($: Engine, w: W, until: () => boolean, most = 8) => {
  for (let n = 0; n < most && !until(); n++) {
    await w.clock.advance(10_000)
    await $.turn.complete({ answer: '好', durationMs: 5, isAborted: false, turnId: `turn-frame-${Math.random()}`, reason: 'answer' } as TurnCompleteInput)
  }
}

/** Lets crew go on, a second of the clock at a time, until `cond` (or the most it waits). */
const until = async (w: W, cond: () => boolean, most = 30) => {
  for (let n = 0; n < most && !cond(); n++) await w.clock.advance(1_000)
}

/** Everything crew told the person and the brain so far. */
const told = (w: W): string => [...w.toasts, ...w.shown, ...w.sent.map(m => m.text), ...w.submitted.map(m => m.text)].join('\n')

const crew = ($: Engine, input: Record<string, unknown>) => $.tool.call({ tool: 'mcp__crew__crew', tool_use_id: `c-${Math.random()}`, ...input } as never) as Promise<{ result: unknown }>

/** The settings tab of the pane, as the person reads it. */
const settingsText = async ($: Engine) => {
  const ui = await paneUi($)
  await ui.press({ key: 'tab-settings' })
  const text = await textOf(ui)
  await ui.unmount()
  return text
}

describe('a project with no app', () => {
  test('when QA finds no way to start the app the question offers 「這個專案沒有 app」; the brain’s relay is refused, and the person’s own press on the web page has QA check every finished feature in a terminal and hand it over', async ($, on) => {
    const w = world($, on, { web: true })
    terminal(on)
    await start($)
    await planned($)
    await build($)
    await frames($, w, () => agentOf('finder') !== 'a-finder-0')
    await qaDone($, agentOf('finder'), 'repo 裡沒有啟動 app 的指令')
    const q = appQuestion(w)
    expect(q?.status).toBe('open')
    // The settings to fill, as before, and the way for a project that has none.
    expect(q?.question).toMatch(/請在「設定」分頁設定怎麼開 app[\s\S]*repo 裡沒有啟動 app 的指令[\s\S]*關掉 app 的指令/)
    expect(q?.question).toMatch(new RegExp(`這個專案沒有 app 的話按［這個專案沒有 app］[\\s\\S]*\\*\\*這個專案沒有 app 的話\\*\\*\\n像命令列工具、函式庫、排程這類沒有畫面可以開的專案，按［這個專案沒有 app］：${MEANS}；測試指令的結果照樣是證據`))
    expect(q?.question).not.toMatch(/直接交給你驗收/)
    // The person is told where both presses are.
    expect(w.toasts.join('\n')).toMatch(/有一件事等你決定（Q-\d+），在 crew 網頁的「待你決定」按［去設定］或［這個專案沒有 app］/)
    // The brain relays the same words: not taken. Nothing is kept, the question stays, nothing is handed over.
    expect(String((await crew($, { action: 'answer', question: q?.id, text: NONE })).result)).toMatch(/要使用者自己在「待你決定」按［這個專案沒有 app］才算，大腦轉達的回答 crew 不收/)
    expect(w.store.get(KEY)).toBeUndefined()
    expect(appQuestion(w)?.status).toBe('open')
    expect(Object.keys(flowOf(w).accepts ?? {})).toEqual([])
    // So is the command, when it is not the person's own typing: another plugin's run of it.
    expect((await $.command.run({ ...command('no-app'), origin: { kind: 'plugin' } } as never)).text).toMatch(/大腦轉達的 crew 不收/)
    expect(w.store.get(KEY)).toBeUndefined()
    // The card on crew's web page has the press.
    await until(w, () => w.web.started > 0, 5)
    const client = 'c-local-0001'
    w.web.say({ t: 'hello', client, tab: 'decide', via: 'local' })
    w.web.say({ t: 'press', client, key: 'decide', kind: 'nav', id: 'n-1', via: 'local' })
    await until(w, () => w.web.posts.some(p => p.url.endsWith('/_crew/frame') && p.body.includes(`app-none-${q?.id ?? '?'}`)), 10)
    expect(w.web.posts.some(p => p.url.endsWith('/_crew/frame') && p.body.includes(`app-none-${q?.id ?? '?'}`))).toBe(true)
    // The person's own press: kept, the question answered, and each feature done and through its tests is checked by QA in a
    // terminal, then handed over.
    w.web.say({ t: 'press', client, key: `app-none-${q?.id ?? '?'}`, kind: 'press', id: 'p-1', via: 'local' })
    await until(w, () => w.store.get(KEY) !== undefined)
    expect(w.store.get(KEY)).toMatchObject({ by: q?.id })
    expect(appQuestion(w)).toMatchObject({ status: 'answered', answer: NONE })
    // Nothing is handed over before QA's look in the terminal.
    expect(Object.keys(flowOf(w).accepts ?? {})).toEqual([])
    await termChecked($)
    expect(Object.keys(flowOf(w).accepts ?? {}).sort()).toEqual(['PRD-001', 'PRD-002'])
    for (const id of ['PRD-001', 'PRD-002']) {
      expect(flowOf(w).checks?.[id]).toMatchObject({ round: 1, state: 'passed', terminal: true })
      expect(flowOf(w).checks?.[id]?.noApp).toBeUndefined()
    }
    expect(runners(w)).toHaveLength(2)
    expect(runners(w).every(r => r.cwd === `${ROOT}/.crew/work/prd-qa`)).toBe(true)
    // QA is not asked to look for the app again, and no QA is sent into an app.
    await frames($, w, () => false, 4)
    expect(finders(w)).toBe(1)
    expect(checkers(w)).toBe(0)
    expect(w.app.starts).toEqual([])
    expect(questions(w).filter(x => x.app !== undefined)).toHaveLength(1)
  })

  test('on the card of what QA found the press is there too, should QA have found what is no app: the person’s own press counts, and nothing QA proposed is set', async ($, on) => {
    const w = world($, on)
    terminal(on)
    await start($)
    await planned($)
    await build($)
    await frames($, w, () => agentOf('finder') !== 'a-finder-0')
    await $.tool.call({ tool: 'mcp__crew__app_setup', tool_use_id: 's-1', agentId: agentOf('finder'), start: 'npm run dev', url: 'http://localhost:3000', where_start: 'package.json 的 scripts.dev', where_url: 'README.md 的「本機開發」', accounts_none: '這個 app 不用登入' } as never)
    await qaDone($, agentOf('finder'))
    const q = appQuestion(w)
    expect(q?.app?.proposal).toMatchObject({ start: ['npm', 'run', 'dev'] })
    expect(q?.question).toMatch(/讓 QA 開 app 截圖[\s\S]*\*\*這個專案沒有 app 的話\*\*\n像命令列工具、函式庫、排程這類沒有畫面可以開的專案，按［這個專案沒有 app］/)
    // Every press the card has, named on the toast.
    expect(w.toasts.join('\n')).toMatch(/按［照這樣設，開始補圖］、［改設定］或［這個專案沒有 app］/)
    // Words that settle nothing leave it open, as before, and say the way.
    expect((await $.command.run(command(`answer ${q?.id ?? ''} 沒有畫面`))).text).toMatch(/還開著：app 設定好才算回答[\s\S]*這個專案沒有 app 可以開的話，按［這個專案沒有 app］/)
    expect(w.store.get(KEY)).toBeUndefined()
    expect((await $.command.run(command(`answer ${q?.id ?? ''} ${NONE}`))).text).toMatch(new RegExp(`已記下（Q-\\d+）：這個專案沒有 app。${MEANS}（任務都做完、測試指令跑過的功能，QA 驗完就會出現在「待你驗收」）`))
    expect(w.store.get(KEY)).toMatchObject({ by: q?.id })
    expect(w.store.get(`start:${ROOT}`)).toBeUndefined()
    expect(w.store.get(`url:${ROOT}`)).toBeUndefined()
    expect(appQuestion(w)).toMatchObject({ status: 'answered', answer: NONE })
    await termChecked($)
    expect(Object.keys(flowOf(w).accepts ?? {}).sort()).toEqual(['PRD-001', 'PRD-002'])
    expect(runners(w)).toHaveLength(2)
    expect(w.app.starts).toEqual([])
  })

  test('said while QA is still looking for the app: what QA finds is not asked about, and the features are checked in a terminal and handed over', async ($, on) => {
    const w = world($, on)
    terminal(on)
    await start($)
    await planned($)
    await build($)
    await frames($, w, () => agentOf('finder') !== 'a-finder-0')
    expect(appQuestion(w)).toBeUndefined()
    await $.command.run(command('no-app'))
    await qaDone($, agentOf('finder'), 'repo 裡沒有啟動 app 的指令')
    await termChecked($)
    expect(appQuestion(w)).toBeUndefined()
    expect(Object.keys(flowOf(w).accepts ?? {}).sort()).toEqual(['PRD-001', 'PRD-002'])
    expect(finders(w)).toBe(1)
    expect(runners(w)).toHaveLength(2)
    expect(checkers(w)).toBe(0)
  })

  test('once the person said it by the command, features finished later are checked in a terminal and handed over with no question and no look for the app', async ($, on) => {
    const w = world($, on)
    terminal(on)
    await start($)
    await planned($)
    expect((await $.command.run(command('no-app status'))).text).toMatch(/沒有記「這個專案沒有 app」/)
    expect((await $.command.run(command('no-app'))).text).toMatch(new RegExp(`已記下（/crew no-app）：這個專案沒有 app。${MEANS}`))
    expect(w.store.get(KEY)).toMatchObject({ by: 'command' })
    expect((await $.command.run(command('no-app status'))).text).toMatch(new RegExp(`這個專案沒有 app（你用 /crew no-app 說的）：${MEANS}`))
    await build($)
    await termChecked($)
    expect(Object.keys(flowOf(w).accepts ?? {}).sort()).toEqual(['PRD-001', 'PRD-002'])
    expect(flowOf(w).checks?.['PRD-001']).toMatchObject({ state: 'passed', terminal: true })
    expect(flowOf(w).appAsked).toBeUndefined()
    expect(finders(w)).toBe(0)
    expect(checkers(w)).toBe(0)
    expect(runners(w)).toHaveLength(2)
    expect(appQuestion(w)).toBeUndefined()
    // The status the person and the brain read says QA checked it in a terminal, never that the app is not set.
    expect(told(w)).toMatch(/QA 在終端機執行指令驗證 PRD-001 [^\n]*（第 1 輪）：通過/)
    expect(told(w)).not.toMatch(/沒有設定 app 的啟動指令或網址/)
    // The settings tab says it back, with the press that takes it back.
    const settings = await settingsText($)
    expect(settings).toMatch(new RegExp(`這個專案沒有 app（你用 /crew no-app 說的）：${MEANS}`))
    expect(settings).not.toMatch(/直接交給你驗收/)
  })

  test('said by the command before the plan is through, with no test command of the person’s: the question on the app’s settings is not asked, and the build starts', async ($, on) => {
    const w = world($, on)
    terminal(on)
    w.store.delete(`tests:${ROOT}`)
    await start($)
    expect((await $.command.run(command('no-app'))).text).toMatch(new RegExp(`已記下（/crew no-app）：這個專案沒有 app。${MEANS}`))
    await planned($)
    // They said it already: crew asks for no app settings, and builds.
    expect(questions(w).find(x => /要開始實作了，還沒設定/.test(x.question))).toBeUndefined()
    expect(flowOf(w).stage).toBe('building')
    await build($, undefined, agentOf('fullstack'))
    await termChecked($)
    expect(Object.keys(flowOf(w).accepts ?? {}).sort()).toEqual(['PRD-001', 'PRD-002'])
    expect(flowOf(w).checks?.['PRD-001']).toMatchObject({ state: 'passed', terminal: true })
    expect(finders(w)).toBe(0)
    expect(runners(w)).toHaveLength(2)
    expect(appQuestion(w)).toBeUndefined()
  })

  test('said by the command while the question before the first build waits: the word is its answer, and the build starts', async ($, on) => {
    const w = world($, on)
    terminal(on)
    w.store.delete(`tests:${ROOT}`)
    await start($)
    await planned($)
    const q = questions(w).find(x => x.status === 'open' && /要開始實作了，還沒設定/.test(x.question))
    expect(q).toBeDefined()
    // Their own word by the command: the question is answered with it, and crew builds.
    expect((await $.command.run(command('no-app'))).text).toMatch(new RegExp(`已記下 Q-\\d+ 的回答，開始實作：這個專案沒有 app。${MEANS}`))
    expect(questions(w).find(x => x.id === q?.id)).toMatchObject({ status: 'answered', answer: NONE })
    expect(w.store.get(KEY)).toMatchObject({ by: q?.id })
    expect(flowOf(w).stage).toBe('building')
    await build($, undefined, agentOf('fullstack'))
    await termChecked($)
    expect(Object.keys(flowOf(w).accepts ?? {}).sort()).toEqual(['PRD-001', 'PRD-002'])
    expect(runners(w)).toHaveLength(2)
    expect(finders(w)).toBe(0)
    expect(appQuestion(w)).toBeUndefined()
  })

  test('answered 「這個專案沒有 app」 by the person on the question before the first build, the build starts and the features go to them once QA checked them in a terminal', async ($, on) => {
    const w = world($, on)
    terminal(on)
    w.store.delete(`tests:${ROOT}`)
    await start($)
    await planned($)
    const q = questions(w).find(x => x.status === 'open' && /要開始實作了，還沒設定/.test(x.question))
    expect(q?.question).toMatch(new RegExp(`回「先不設定，直接開工」[\\s\\S]*回「這個專案沒有 app」：像命令列工具、函式庫、排程這類沒有畫面可以開的專案選這個。${MEANS}，測試指令的結果照樣是證據`))
    expect(q?.question).not.toMatch(/直接交給你驗收/)
    expect(q?.options).toEqual(['先不設定，直接開工', NONE])
    expect((await $.command.run(command(`answer ${q?.id ?? ''} ${NONE}`))).text).toMatch(new RegExp(`已記下 Q-\\d+ 的回答，開始實作：這個專案沒有 app。${MEANS}`))
    expect(w.store.get(KEY)).toMatchObject({ by: q?.id })
    expect(flowOf(w).stage).toBe('building')
    await build($, undefined, agentOf('fullstack'))
    await termChecked($)
    expect(Object.keys(flowOf(w).accepts ?? {}).sort()).toEqual(['PRD-001', 'PRD-002'])
    expect(flowOf(w).checks?.['PRD-002']).toMatchObject({ state: 'passed', terminal: true })
    expect(runners(w)).toHaveLength(2)
    expect(finders(w)).toBe(0)
    expect(appQuestion(w)).toBeUndefined()
  })

  test('the same words relayed by the brain on that question, or any other answer, start the build as before: nothing is kept, and QA looks for the app once a feature is done', async ($, on) => {
    const w = world($, on)
    w.store.delete(`tests:${ROOT}`)
    await start($)
    await planned($)
    const q = questions(w).find(x => x.status === 'open' && /要開始實作了，還沒設定/.test(x.question))
    expect(String((await crew($, { action: 'answer', question: q?.id, text: NONE })).result)).toMatch(/開始實作。但「這個專案沒有 app」要使用者自己按或自己打才算，大腦轉達的 crew 沒有記成沒有 app/)
    expect(w.store.get(KEY)).toBeUndefined()
    expect(flowOf(w).stage).toBe('building')
    await build($, undefined, agentOf('fullstack'))
    await frames($, w, () => agentOf('finder') !== 'a-finder-0')
    expect(finders(w)).toBe(1)
    expect(Object.keys(flowOf(w).accepts ?? {})).toEqual([])
    expect(flowOf(w).checks).toBeUndefined()
  })

  test('a brain that leads cannot say it for the person: its relay of either press is refused, with where the person presses', async ($, on) => {
    const w = world($, on)
    await start($)
    await planned($)
    await $.command.run(command('lead on'))
    await build($)
    await frames($, w, () => agentOf('finder') !== 'a-finder-0')
    await qaDone($, agentOf('finder'), 'repo 裡沒有啟動 app 的指令')
    const q = appQuestion(w)
    expect(q?.status).toBe('open')
    expect(String((await crew($, { action: 'answer', question: q?.id, text: NONE })).result)).toMatch(/不經 QA 在 app 裡操作、不附截圖，改由 QA 在終端機執行指令驗證後交給使用者驗收，要使用者自己在「待你決定」按［這個專案沒有 app］才算，大腦轉達的回答 crew 不收/)
    expect(String((await crew($, { action: 'answer', question: q?.id, text: '照這樣設，開始補圖' })).result)).toMatch(/要使用者自己在「待你決定」按［照這樣設，開始補圖］[\s\S]*大腦轉達的回答 crew 不收[\s\S]*也要他自己按［這個專案沒有 app］/)
    expect(w.store.get(KEY)).toBeUndefined()
    expect(appQuestion(w)?.status).toBe('open')
    expect(Object.keys(flowOf(w).accepts ?? {})).toEqual([])
  })

  test('a test case set to QA in the app stays QA’s: QA runs it in a terminal and passes it only with a command crew saw; and once the person saves how to start an app the word goes and QA checks in the app what they have not passed', async ($, on) => {
    const w = world($, on, { web: true })
    terminal(on)
    await start($)
    await planned($)
    await $.command.run(command('verify TC-001 qa'))
    expect(casesOf(w).find(c => c.id === 'TC-001')?.crew_method).toBe('qa')
    await $.command.run(command('no-app'))
    await build($)
    await termChecked($)
    expect(Object.keys(flowOf(w).accepts ?? {}).sort()).toEqual(['PRD-001', 'PRD-002'])
    // TC-001 is PRD-001's (the board keeps a test case under the feature it was added to).
    const owner = 'PRD-001'
    // Nobody can operate it in an app, and it is not made the person's: QA in a terminal was told it is its to run, with a command.
    expect(casesOf(w).find(c => c.id === 'TC-001')?.crew_method).toBe('qa')
    expect(runners(w).at(-1)?.prompt).toMatch(/其中 TC-001 由你在終端機執行指令來驗證（使用者設定的，沒有自動測試）[\s\S]*沒有指令不算通過/)
    expect(flowOf(w).checks?.[owner]).toMatchObject({ round: 1, state: 'passed', terminal: true })
    expect(checkers(w)).toBe(0)
    // Told QA saw it in a terminal, never that QA did not operate it.
    expect(told(w)).toMatch(/QA 也看過/)
    expect(told(w)).toMatch(/QA 在終端機執行指令驗證/)
    expect(told(w)).not.toMatch(/QA 沒有在 app 裡操作/)
    // Its card says QA checked it in a terminal, with crew's own record of the command and its output; never how to set an app up.
    await frames($, w, () => cardOf(w, owner) !== undefined, 4)
    // `app`: QA ran a round and its report is on the card; `terminal` says where, so the page never says it opened an app.
    expect(cardOf(w, owner)?.qa).toMatchObject({ app: true, terminal: true })
    expect(cardOf(w, owner)?.qa?.unseen).toBeUndefined()
    expect(cardOf(w, owner)?.qa?.noApp).toBe(true)
    expect(cardOf(w, owner)?.qa?.unset).toBeUndefined()
    expect(cardOf(w, owner)?.cases?.find(c => c.id === 'TC-001')).toMatchObject({ qa: 'passed', method: 'qa', runs: [{ cmd: runCmd('TC-001'), code: 0, out: 'Hello, TC-001' }] })
    expect(cardOf(w, owner)?.runsFile).toBe(`.crew/designs/docs-PRD/checks/${owner.toLowerCase()}-r1-runs.json`)
    // They have an app after all: saving how to start it takes the word back.
    expect((await $.command.run(command('start-command npm run dev'))).text).toMatch(/你之前說「這個專案沒有 app」，現在有設定了：crew 改回等 QA 在 app 裡實際操作、截圖才交給你驗收/)
    expect(w.store.get(KEY)).toBeUndefined()
    await $.command.run(command('app-url http://localhost:3000'))
    // The settings live on crew's web page here, not the pane: the word's state as the person reads it back.
    expect((await $.command.run(command('no-app status'))).text).toMatch(/^沒有記「這個專案沒有 app」/)
    // What they have not passed is checked in the app, with pictures: TC-001, set to QA, now passes only with its screenshot.
    w.disk.set(`${ROOT}/.crew/qa-shots/tc-001.png`, 'png')
    await checked($, { cases: [{ id: 'TC-001', result: 'passed', shot: 'tc-001.png' }] })
    expect(checkers(w)).toBeGreaterThan(0)
    expect(w.app.starts[0]).toMatchObject({ argv: ['npm', 'run', 'dev'] })
    expect(flowOf(w).checks?.[owner]).toMatchObject({ round: 2, state: 'passed' })
    expect(flowOf(w).checks?.[owner]?.noApp).toBeUndefined()
    expect(flowOf(w).checks?.[owner]?.terminal).toBeUndefined()
    // Clearing the settings later (`off` is the word that clears them) does not bring the word back.
    expect((await $.command.run(command('start-command off'))).text).toMatch(/^已清除 app 的啟動指令/)
    expect((await $.command.run(command('app-url off'))).text).toMatch(/^已清除 app 網址/)
    expect(w.store.get(`start:${ROOT}`)).toBeUndefined()
    expect(w.store.get(`url:${ROOT}`)).toBeUndefined()
    expect(w.store.get(KEY)).toBeUndefined()
    // The settings live on crew's web page here, not the pane: the word's state as the person reads it back.
    expect((await $.command.run(command('no-app status'))).text).toMatch(/^沒有記「這個專案沒有 app」/)
  })

  test('a feature QA checked in the app, the project never said to have none: its card has no word of no app', async ($, on) => {
    const w = world($, on, { web: true })
    await start($)
    await planned($)
    await build($)
    await checked($)
    await frames($, w, () => cardOf(w, 'PRD-001') !== undefined, 4)
    expect(cardOf(w, 'PRD-001')?.qa).toMatchObject({ app: true })
    expect(cardOf(w, 'PRD-001')?.qa?.noApp).toBeUndefined()
  })

  test('［改回要截圖］ on the settings tab takes the word back: features finished after it wait for the app again', async ($, on) => {
    const w = world($, on)
    await start($)
    await planned($)
    await $.command.run(command('no-app'))
    const ui = await paneUi($)
    await ui.press({ key: 'tab-settings' })
    expect(await textOf(ui)).toMatch(/這個專案沒有 app（你用 \/crew no-app 說的）/)
    await ui.press({ key: 'app-none-clear' })
    expect(w.store.get(KEY)).toBeUndefined()
    expect(await textOf(ui)).not.toMatch(/這個專案沒有 app（你用/)
    await ui.unmount()
    expect(w.toasts.join('\n')).toMatch(/已改回要截圖：之後做完的功能會等 app 設定好、QA 在 app 裡實際操作並截圖，才交給你驗收/)
    await build($)
    await frames($, w, () => agentOf('finder') !== 'a-finder-0')
    expect(finders(w)).toBe(1)
    expect(Object.keys(flowOf(w).accepts ?? {})).toEqual([])
    expect(flowOf(w).checks).toBeUndefined()
  })
})
