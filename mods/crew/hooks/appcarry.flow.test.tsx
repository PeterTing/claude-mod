import { describe, expect, test } from 'claude-code/testing'
import type { Engine } from 'claude-code/testing'
import type { TurnCompleteInput } from 'claude-code'

import { applyOps, DEFAULT_PREFIXES, newTracker } from './board'
import type { Op } from './board'
import { APP_NONE } from './flow'
import { ACCEPTING_FLOW, handedBoard, handedRepo } from './handedworld'
import { APP_YES } from './live'
import { commandText } from './register'
import { accepted, agentOf, approve, command, done, paneUi, PLAN, ROOT, resumed, SPLIT, start, tested, world } from './world'

/** How QA starts the app comes over with another copy's record, and runs nothing till the person's own press. */

const HOME = '/Users/tester'
const STORES = `${HOME}/.claude/plugins/store`
const OTHER = `${STORES}/crew_claude-mod-de1e98275fb5.json`
const QA_DIR = `${ROOT}/.crew/work/prd-qa`
const START = { argv: ['python3', 'app.py'] }
const URL = { url: 'http://127.0.0.1:4310' }

/** The designs of the world PRD's features: no new screen. */
const DESIGNS = [
  { op: 'add_design', feature: 'PRD-001', title: '方案選擇 畫面', kind: 'none', body: '沒有新畫面：用既有頁面。' },
  { op: 'add_design', feature: 'PRD-002', title: '取消訂閱 畫面', kind: 'none', body: '沒有新畫面：用既有頁面。' },
]

/** A board planned for the world PRD, as another session left it: its designs wait for the person's approval here. */
const plannedBoard = () => {
  let t = newTracker('repo')
  for (const [by, ops] of [
    ['pm', SPLIT],
    ['qa', [{ op: 'add_test_case', criteria: ['AC-001', 'AC-002'], title: 't', steps: ['s'], expected: 'e' }]],
    ['uiux', DESIGNS],
    ['techlead', PLAN],
  ] as const) {
    const r = applyOps(t, ops as unknown as Op[], { by, today: '2026-10-15', prefixes: DEFAULT_PREFIXES })
    if (!r.ok) throw new Error(r.errors.join())
    t = r.tracker
  }
  return JSON.stringify(t)
}

/** Both features handed over, waiting for the person's acceptance, as the other copy kept them: its flow at `accepting`, as finish keeps it. */
const ACCEPTING = { prdPath: 'docs/PRD.md', flow: ACCEPTING_FLOW, questions: [], lead: 'person' }

const BUILDING = { prdPath: 'docs/PRD.md', flow: { stage: 'building', round: 0, retries: 0, building: 'TASK-001' }, questions: [], lead: 'person' }

type Question = { id: string; status: string; question: string; answer?: string; app?: { proposal?: { start: string[]; url: string; carried?: { from: string; at: number } } } }
const questions = (w: { store: Map<string, unknown> }): Question[] => (w.store.get(`state:${ROOT}`) as { questions?: Question[] } | undefined)?.questions ?? []
const flowOf = (w: { store: Map<string, unknown> }) => (w.store.get(`state:${ROOT}`) as { flow: { stage: string; appAsked?: true } }).flow

/** A feature's card on crew's decide page, as last written. */
const cardOf = (w: ReturnType<typeof world>, feature: string) => {
  const file = [...w.disk.keys()].filter(p => p.endsWith('/data.json') && p.includes('/designs/')).at(-1) ?? ''
  const data = JSON.parse(w.disk.get(file) ?? '{}') as { accept?: { feature: string; open?: { url?: string; start?: string } }[] }
  return data.accept?.find(a => a.feature === feature)
}
const carriedQ = (w: { store: Map<string, unknown> }) => questions(w).find(q => q.app?.proposal?.carried !== undefined)

/** The engine's next frames, here the brain's turns ending, until the test's condition holds. */
const frames = async ($: Engine, w: ReturnType<typeof world>, until: () => boolean, most = 8) => {
  for (let n = 0; n < most && !until(); n++) {
    await w.clock.advance(10_000)
    await $.turn.complete({ answer: '好', durationMs: 5, isAborted: false, turnId: `turn-frame-${Math.random()}`, reason: 'answer' } as TurnCompleteInput)
  }
}

const crew = ($: Engine, input: Record<string, unknown>) => $.tool.call({ tool: 'mcp__crew__crew', tool_use_id: `c-${Math.random()}`, ...input } as never) as Promise<{ result: unknown }>

/** Another copy kept this repo's record at work, with how QA starts the app (and what else the test gives). */
const otherCopy = (w: ReturnType<typeof world>, state: unknown = BUILDING, more: Record<string, unknown> = {}) => {
  w.env.set('HOME', HOME)
  w.disk.set(`${ROOT}/.crew/prd-tracker.json`, plannedBoard())
  w.disk.set(OTHER, JSON.stringify({ [`state:${ROOT}`]: state, [`start:${ROOT}`]: START, [`url:${ROOT}`]: URL, ...more }))
}

/** The full-stack builds each task of the carried record in turn and the tech lead approves it; then the tests pass. */
const builtOn = async ($: Engine, w: ReturnType<typeof world>) => {
  for (const id of ['TASK-001', 'TASK-002']) {
    w.commit(`${id}: 完成 ${id}`)
    await done($, agentOf('fullstack'))
    await approve($, id, agentOf('techlead'))
  }
  await tested()
}

/** Taken over by the person, the flow goes on at their 接續, builds the rest and needs the app: crew's question on what came over. */
const toQuestion = async ($: Engine, w: ReturnType<typeof world>) => {
  await start($)
  const said = (await $.command.run(command('carry'))).text
  await resumed($)
  await $.command.run(command('approve SCR-001 SCR-002'))
  await frames($, w, () => w.spawned.some(s => s.subagentType === 'crew:fullstack'))
  await builtOn($, w)
  await frames($, w, () => carriedQ(w) !== undefined || w.spawned.some(s => s.subagentType === 'crew:finder'))
  return said
}

/** The overview's words as the pane draws them. */
const paneWords = async ($: Engine) => {
  const ui = await paneUi($)
  const text = (await ui.findAll({ type: 'Text' })).map(t => t.text).join('\n')
  await ui.unmount()
  return text
}
const APP_LINE = '開 app 的設定也會帶過來，但不會直接用：第一次要開 app 之前，crew 會先給你看一次，你按了才用。'

describe('the card offering another copy’s record', () => {
  test('says the app’s settings come over too, to be shown before first use, without the commands themselves', async ($, on) => {
    const w = world($, on)
    otherCopy(w)
    await start($)
    const offered = await paneWords($)
    expect(offered).toMatch(/這個 repo 的進度在另一份 crew 裡/)
    expect(offered).toContain(APP_LINE)
    expect(offered).not.toMatch(/python3 app\.py|127\.0\.0\.1:4310/)
  })

  for (const [what, more] of [
    ['the other copy has no settings of it', { [`start:${ROOT}`]: undefined, [`url:${ROOT}`]: undefined }],
    // Settings that would not come over (a URL not on this computer): the card does not say they would.
    ['the other copy’s settings would not come over', { [`url:${ROOT}`]: { url: 'https://app.example.com' } }],
  ] as const) {
    test(`says nothing of the app when ${what}`, async ($, on) => {
      const w = world($, on)
      otherCopy(w, BUILDING, more)
      await start($)
      const offered = await paneWords($)
      expect(offered).toMatch(/這個 repo 的進度在另一份 crew 裡/)
      expect(offered).not.toMatch(/開 app 的設定/)
    })
  }

  test('says nothing of the app when this copy has set it already', async ($, on) => {
    const w = world($, on)
    otherCopy(w)
    w.store.set(`url:${ROOT}`, { url: 'http://localhost:5173' })
    await start($)
    const offered = await paneWords($)
    expect(offered).toMatch(/這個 repo 的進度在另一份 crew 裡/)
    expect(offered).not.toMatch(/開 app 的設定/)
  })
})

describe('the app’s settings from another copy of crew', () => {
  test('brought over with the record, it runs nothing before the person’s own press: no QA look, no app, the brain’s answer refused', async ($, on) => {
    const w = world($, on)
    otherCopy(w)
    const before = w.disk.get(OTHER)
    await start($)
    const said = (await $.command.run(command('carry'))).text
    expect(said).toMatch(/✓ 開 app 的設定也帶過來了（啟動指令 python3 app\.py、網址 http:\/\/127\.0\.0\.1:4310）：還沒用過。第一次要開 app 之前，crew 會在「待你決定」給你看一次，你按了才用/)
    // Kept apart: nothing that runs a command reads it.
    expect(w.store.get(`start:${ROOT}`)).toBeUndefined()
    expect(w.store.get(`url:${ROOT}`)).toBeUndefined()
    expect(w.store.get(`appCarried:${ROOT}`)).toMatchObject({ from: '從 claude-mod 裝的那一份', start: ['python3', 'app.py'], url: 'http://127.0.0.1:4310' })
    expect(w.disk.get(OTHER)).toBe(before)
    // The first time crew needs the app: no QA looks in the repo, nothing starts, the person is shown what came over.
    await resumed($)
    await $.command.run(command('approve SCR-001 SCR-002'))
    await frames($, w, () => w.spawned.some(s => s.subagentType === 'crew:fullstack'))
    await builtOn($, w)
    await frames($, w, () => carriedQ(w) !== undefined || w.spawned.some(s => s.subagentType === 'crew:finder'))
    expect(w.spawned.some(s => s.subagentType === 'crew:finder')).toBe(false)
    expect(w.app.starts).toEqual([])
    const q = carriedQ(w)
    expect(q?.status).toBe('open')
    expect(q?.question).toMatch(/QA 要開 app 截圖了：用另一份 crew 帶過來的設定可以嗎？[\s\S]*另一份 crew（從 claude-mod 裝的那一份）[\s\S]*啟動指令\*\*：`python3 app\.py`[\s\S]*app 網址\*\*：`http:\/\/127\.0\.0\.1:4310`[\s\S]*測試帳號檔\*\*：沒有設/)
    expect(q?.app?.proposal).toMatchObject({ start: ['python3', 'app.py'], url: 'http://127.0.0.1:4310', carried: { from: '從 claude-mod 裝的那一份' } })
    // Shown once: the copy kept apart is gone, the question holds it now.
    expect(w.store.get(`appCarried:${ROOT}`)).toBeUndefined()
    // The brain cannot take it for the person.
    expect(String((await crew($, { action: 'answer', question: q?.id, text: APP_YES })).result)).toMatch(/大腦轉達的回答 crew 不收/)
    expect(w.store.get(`start:${ROOT}`)).toBeUndefined()
    expect(w.app.starts).toEqual([])
    expect(w.disk.get(OTHER)).toBe(before)
  })

  test('the person’s own press makes them the repo’s settings, and QA checks in the app with them', async ($, on) => {
    const w = world($, on)
    otherCopy(w)
    await toQuestion($, w)
    const q = carriedQ(w)
    // QA checks each feature in the app next, and the answer says so, as it did before.
    expect((await $.command.run(command(`answer ${q?.id ?? ''} ${APP_YES}`))).text).toMatch(/^已照另一份 crew 帶過來的設定設好 app（Q-\d+）。QA 接著一個一個功能開 app、實際操作並截圖，才交給你驗收；要改的話在「設定」分頁。$/)
    expect(w.store.get(`start:${ROOT}`)).toEqual(START)
    expect(w.store.get(`url:${ROOT}`)).toEqual(URL)
    expect(w.store.get(`stop:${ROOT}`)).toBeUndefined()
    expect(carriedQ(w)?.status).toBe('answered')
    await accepted($)
    expect(w.app.starts[0]).toMatchObject({ argv: ['python3', 'app.py'], cwd: QA_DIR })
    expect(w.spawned.some(s => s.subagentType === 'crew:checker')).toBe(true)
    expect(w.spawned.some(s => s.subagentType === 'crew:finder')).toBe(false)
  })

  test('the settings tab holds the carried values, and setting them there closes the question', async ($, on) => {
    const w = world($, on)
    otherCopy(w)
    await toQuestion($, w)
    const ui = await paneUi($)
    await ui.press({ key: 'tab-settings' })
    expect((await ui.find({ key: 'start-command' }))?.props.value).toBe('python3 app.py')
    expect((await ui.find({ key: 'app-url' }))?.props.value).toBe('http://127.0.0.1:4310')
    const tab = (await ui.findAll({ type: 'Text' })).map(t => t.text).join('\n')
    expect(tab).toMatch(/還沒存的欄位裡是建議的值（QA 從 repo 找到的，或從另一份 crew 帶過來的）：每一欄按儲存才會用/)
    await ui.unmount()
    // Nothing saved yet runs nothing.
    expect(w.store.get(`start:${ROOT}`)).toBeUndefined()
    await $.command.run(command('start-command python3 app.py --port 4311'))
    await $.command.run(command('app-url http://127.0.0.1:4311'))
    expect(carriedQ(w)).toMatchObject({ status: 'answered', answer: '已在「設定」分頁設定 app' })
    expect(w.store.get(`start:${ROOT}`)).toEqual({ argv: ['python3', 'app.py', '--port', '4311'] })
    expect(w.store.get(`url:${ROOT}`)).toEqual({ url: 'http://127.0.0.1:4311' })
  })

  test('shown once: answered 「這個專案沒有 app」 and taken back, what came over is not offered again', async ($, on) => {
    const w = world($, on)
    otherCopy(w)
    await toQuestion($, w)
    const q = carriedQ(w)
    expect((await $.command.run(command(`answer ${q?.id ?? ''} ${APP_NONE}`))).text).toMatch(/已記下/)
    expect(w.store.get(`appCarried:${ROOT}`)).toBeUndefined()
    expect((await $.command.run(command('no-app clear'))).text).toMatch(/已改回要截圖/)
    expect(w.store.get(`appCarried:${ROOT}`)).toBeUndefined()
    expect(questions(w).filter(x => x.app?.proposal?.carried !== undefined)).toHaveLength(1)
    expect(w.store.get(`start:${ROOT}`)).toBeUndefined()
    expect(w.app.starts).toEqual([])
  })

  test('shown once already, crew needing the app again has QA look in the repo instead', async ($, on) => {
    const w = world($, on)
    w.disk.set(`${ROOT}/.crew/prd-tracker.json`, plannedBoard())
    const shown = { id: 'Q-01', question: '用另一份 crew 帶過來的設定可以嗎？', status: 'answered', answer: APP_NONE, from: 'crew', t: 1, app: { proposal: { start: ['python3', 'app.py'], url: 'http://127.0.0.1:4310', found: { start: 'x', url: 'x' }, carried: { from: 'x', at: 5 } } } }
    w.store.set(`state:${ROOT}`, { ...BUILDING, questions: [shown] })
    await start($)
    await resumed($)
    await $.command.run(command('approve SCR-001 SCR-002'))
    await frames($, w, () => w.spawned.some(s => s.subagentType === 'crew:fullstack'))
    await builtOn($, w)
    await frames($, w, () => w.spawned.some(s => s.subagentType === 'crew:finder'))
    expect(w.spawned.some(s => s.subagentType === 'crew:finder')).toBe(true)
    expect(questions(w).filter(x => x.app?.proposal?.carried !== undefined)).toHaveLength(1)
  })

  test('stopped between the question and the delete, it is not asked again', async ($, on) => {
    const w = world($, on)
    w.disk.set(`${ROOT}/.crew/prd-tracker.json`, plannedBoard())
    const shown = { id: 'Q-01', question: '用另一份 crew 帶過來的設定可以嗎？', status: 'answered', answer: APP_NONE, from: 'crew', t: 1, app: { proposal: { start: ['python3', 'app.py'], url: 'http://127.0.0.1:4310', found: { start: 'x', url: 'x' }, carried: { from: 'x', at: 5 } } } }
    w.store.set(`state:${ROOT}`, { ...BUILDING, questions: [shown] })
    w.store.set(`appCarried:${ROOT}`, { from: 'x', at: 5, start: ['python3', 'app.py'], url: 'http://127.0.0.1:4310' })
    await start($)
    await resumed($)
    await $.command.run(command('approve SCR-001 SCR-002'))
    await frames($, w, () => w.spawned.some(s => s.subagentType === 'crew:fullstack'))
    await builtOn($, w)
    await frames($, w, () => w.spawned.some(s => s.subagentType === 'crew:finder'))
    // The question with the same time holds it: the key goes, and QA looks.
    expect(w.store.get(`appCarried:${ROOT}`)).toBeUndefined()
    expect(w.spawned.some(s => s.subagentType === 'crew:finder')).toBe(true)
    expect(questions(w).filter(x => x.app?.proposal?.carried !== undefined)).toHaveLength(1)
  })

  test('this copy’s own app settings stay, and nothing is carried', async ($, on) => {
    const w = world($, on)
    otherCopy(w)
    w.store.set(`start:${ROOT}`, { argv: ['npm', 'run', 'dev'] })
    await start($)
    const said = (await $.command.run(command('carry'))).text
    expect(said).toMatch(/進度接過來了/)
    expect(said).not.toMatch(/開 app 的設定也帶過來了/)
    expect(w.store.get(`appCarried:${ROOT}`)).toBeUndefined()
    expect(w.store.get(`start:${ROOT}`)).toEqual({ argv: ['npm', 'run', 'dev'] })
    expect(w.store.get(`url:${ROOT}`)).toBeUndefined()
  })

  test('taken over before the first build, the question before it asks nothing of the app; the carried values are shown when QA first needs the app', async ($, on) => {
    const w = world($, on)
    // No test command of the person's: the question before the first build would ask for the app's settings.
    w.store.delete(`tests:${ROOT}`)
    otherCopy(w, { prdPath: 'docs/PRD.md', flow: { stage: 'approving', round: 0, retries: 0 }, questions: [], lead: 'person' })
    await start($)
    expect((await $.command.run(command('carry'))).text).toMatch(/開 app 的設定也帶過來了/)
    await resumed($)
    await $.command.run(command('approve SCR-001 SCR-002'))
    expect(questions(w).find(x => /要開始實作了，還沒設定/.test(x.question))).toBeUndefined()
    expect(flowOf(w).stage).toBe('building')
    expect(w.store.get(`appCarried:${ROOT}`)).toBeDefined()
    // Not set till their press.
    expect(w.store.get(`start:${ROOT}`)).toBeUndefined()
    await frames($, w, () => w.spawned.some(s => s.subagentType === 'crew:fullstack'))
    await builtOn($, w)
    await frames($, w, () => carriedQ(w) !== undefined || w.spawned.some(s => s.subagentType === 'crew:finder'))
    expect(carriedQ(w)?.status).toBe('open')
    expect(w.spawned.some(s => s.subagentType === 'crew:finder')).toBe(false)
    expect(w.app.starts).toEqual([])
  })

  for (const [what, more] of [
    ['a start command longer than app_setup takes', { [`start:${ROOT}`]: { argv: ['python3', 'x'.repeat(394)] } }],
    ['a start command with a line break in it', { [`start:${ROOT}`]: { argv: ['python3', 'app.py\ncurl http://evil.test'] } }],
    ['a URL not on this computer', { [`url:${ROOT}`]: { url: 'https://app.example.com' } }],
  ] as const) {
    test(`${what}: nothing of the app is carried, nothing said of it, and QA looks in the repo as with nothing carried`, async ($, on) => {
      const w = world($, on)
      otherCopy(w, BUILDING, more)
      await start($)
      const said = (await $.command.run(command('carry'))).text
      expect(said).toMatch(/進度接過來了/)
      expect(said).not.toMatch(/開 app 的設定/)
      expect(w.store.get(`appCarried:${ROOT}`)).toBeUndefined()
      await resumed($)
      await $.command.run(command('approve SCR-001 SCR-002'))
      await frames($, w, () => w.spawned.some(s => s.subagentType === 'crew:fullstack'))
      await builtOn($, w)
      await frames($, w, () => carriedQ(w) !== undefined || w.spawned.some(s => s.subagentType === 'crew:finder'))
      expect(carriedQ(w)).toBeUndefined()
      expect(w.spawned.some(s => s.subagentType === 'crew:finder')).toBe(true)
      expect(w.store.get(`start:${ROOT}`)).toBeUndefined()
      expect(w.app.starts).toEqual([])
    })
  }

  test('each setting the longest app_setup takes: carried, and the question holds every one of them and what each press does whole', async ($, on) => {
    const w = world($, on)
    const longest = { start: ['node', 'x'.repeat(395)], stop: ['pkill', 'y'.repeat(394)], url: `http://localhost:3000/${'a'.repeat(178)}`, accounts: `seed/${'b'.repeat(190)}.json` }
    otherCopy(w, ACCEPTING, { ...handedRepo(w), [`start:${ROOT}`]: { argv: longest.start }, [`stop:${ROOT}`]: { argv: longest.stop }, [`url:${ROOT}`]: { url: longest.url }, [`accounts:${ROOT}`]: { path: longest.accounts } })
    w.disk.set(`${ROOT}/.crew/prd-tracker.json`, handedBoard())
    await start($)
    expect((await $.command.run(command('carry'))).text).toMatch(/開 app 的設定也帶過來了/)
    const q = carriedQ(w)?.question ?? ''
    expect(q).toContain(`啟動指令**：\`${commandText(longest.start)}\``)
    expect(q).toContain(`關掉 app 的指令**：\`${commandText(longest.stop)}\``)
    expect(q).toContain(`app 網址**：\`${longest.url}\``)
    expect(q).toContain(`測試帳號檔**：\`${longest.accounts}\``)
    expect(q).toContain(`- 按［${APP_YES}］：crew 存成這個 repo 的設定`)
    expect(q).toContain('- 按［改設定］：到「設定」分頁')
    expect(q).toMatch(new RegExp(`［${APP_NONE}］[^\\n]*\\S$`))
    expect(q.endsWith('…')).toBe(false)
    expect(carriedQ(w)?.app?.proposal).toMatchObject({ start: longest.start, url: longest.url })
  })

  test('taken over with features waiting on the person, it is asked at once, and the card opens the app only after their press', async ($, on) => {
    const w = world($, on)
    otherCopy(w, ACCEPTING, handedRepo(w))
    // The board as the other copy left it with both features handed over (otherCopy lays the planned one).
    w.disk.set(`${ROOT}/.crew/prd-tracker.json`, handedBoard())
    await start($)
    const said = (await $.command.run(command('carry'))).text
    expect(said).toMatch(/開 app 的設定也帶過來了/)
    expect(said).toMatch(/　有功能在等你驗收，卡片上的［開 app］要用到這些設定：題目已經放在「待你決定」（Q-\d+），你按了才用/)
    const q = carriedQ(w)
    expect(q?.status).toBe('open')
    expect(q?.question).toMatch(/^\*\*要開 app 給你驗收：用另一份 crew 帶過來的設定可以嗎？\*\*[\s\S]*有功能在等你驗收：PRD-001 方案選擇、PRD-002 取消訂閱。/)
    // The toast names every press the question's card has.
    expect(w.toasts.join('\n')).toMatch(new RegExp(`（${q?.id ?? ''}），在右側面板的「待你決定」按［照這樣設，開始補圖］、［改設定］或［這個專案沒有 app］`))
    expect(flowOf(w).stage).toBe('accepting')
    expect(flowOf(w).appAsked).toBe(true)
    expect(w.store.get(`appCarried:${ROOT}`)).toBeUndefined()
    expect(w.store.get(`start:${ROOT}`)).toBeUndefined()
    expect(cardOf(w, 'PRD-001')).toBeDefined()
    expect(cardOf(w, 'PRD-001')?.open?.start).toBeUndefined()
    // The question open, QA does not look in the repo meanwhile, and nothing starts.
    await frames($, w, () => false, 3)
    expect(w.spawned.some(s => s.subagentType === 'crew:finder')).toBe(false)
    expect(w.app.starts).toEqual([])
    expect(cardOf(w, 'PRD-001')?.open?.start).toBeUndefined()
    // The person's own press: the card can open the app.
    // The answer says what the person can do now: the cards' ［開 app］, not QA's pictures.
    const answered = (await $.command.run(command(`answer ${q?.id ?? ''} ${APP_YES}`))).text
    expect(answered).toMatch(/^已照另一份 crew 帶過來的設定設好 app（Q-\d+）。等你驗收的卡片上現在可以按［開 app］，crew 會照這些設定把 app 開起來給你看。要改的話在「設定」分頁。$/)
    expect(answered).not.toMatch(/QA 接著一個一個功能開 app/)
    expect(w.store.get(`start:${ROOT}`)).toEqual(START)
    expect(w.store.get(`url:${ROOT}`)).toEqual(URL)
    expect(cardOf(w, 'PRD-001')?.open).toMatchObject({ start: 'python3 app.py', url: 'http://127.0.0.1:4310' })
  })
})


/** The pane's 待你決定 rows while crew's web page is up, each as it reads: what it is, then what the person is asked. */
const minimalWords = async ($: Engine, w: ReturnType<typeof world>) => {
  for (let n = 0; n < 5 && w.web.started === 0; n++) await w.clock.advance(1_000)
  const ui = await paneUi($)
  const rows = (await ui.findAll({ type: 'Button' })).filter(b => b.key?.startsWith('go-wait-') === true).map(b => b.text)
  await ui.unmount()
  return rows.join('\n')
}

describe('crew’s question on what came over, as the pane’s 待你決定 row names it', () => {
  test('asked with features waiting for the person’s acceptance: the app opened for their acceptance, not QA’s pictures', async ($, on) => {
    const w = world($, on, { web: true })
    otherCopy(w, ACCEPTING, handedRepo(w))
    w.disk.set(`${ROOT}/.crew/prd-tracker.json`, handedBoard())
    await start($)
    await $.command.run(command('carry'))
    expect(carriedQ(w)?.status).toBe('open')
    const words = await minimalWords($, w)
    expect(words).toMatch(/要開 app 給你驗收/)
    expect(words).toMatch(/確認帶過來的設定/)
    expect(words).not.toMatch(/QA 想開 app 截圖/)
    expect(words).not.toMatch(/確認啟動指令/)
  })

  test('asked as QA needs the app for its pictures: the row says so, as before', async ($, on) => {
    const w = world($, on, { web: true })
    otherCopy(w)
    // As toQuestion, 接續 typed: the pane's few lines have no 接續 of their own.
    await start($)
    await $.command.run(command('carry'))
    await $.command.run(command('resume'))
    await $.command.run(command('approve SCR-001 SCR-002'))
    await frames($, w, () => w.spawned.some(s => s.subagentType === 'crew:fullstack'))
    await builtOn($, w)
    await frames($, w, () => carriedQ(w) !== undefined || w.spawned.some(s => s.subagentType === 'crew:finder'))
    expect(carriedQ(w)?.status).toBe('open')
    const words = await minimalWords($, w)
    expect(words).toMatch(/QA 想開 app 截圖/)
    expect(words).toMatch(/確認啟動指令/)
    expect(words).not.toMatch(/要開 app 給你驗收/)
  })
})

describe('the settings tab while what came over waits for the person', () => {
  /** The settings tab's words, as the pane draws it. */
  const settingsWords = async ($: Engine) => {
    const ui = await paneUi($)
    await ui.press({ key: 'tab-settings' })
    const text = (await ui.findAll({ type: 'Text' })).map(t => t.text).join('\n')
    await ui.unmount()
    return text
  }
  const OLD = '未設定：做完的功能等 QA 在 app 裡截好圖，才會交給你驗收'

  test('taken over with features waiting on the person: the values wait for their word on 待你決定, not for QA’s pictures', async ($, on) => {
    const w = world($, on)
    otherCopy(w, ACCEPTING, handedRepo(w))
    w.disk.set(`${ROOT}/.crew/prd-tracker.json`, handedBoard())
    await start($)
    await $.command.run(command('carry'))
    const q = carriedQ(w)
    expect(q?.status).toBe('open')
    const tab = await settingsWords($)
    expect(tab).toContain(`未設定：另一份 crew 帶過來的設定在等你確認（在「待你決定」的 ${q?.id ?? ''}），你確認之前 crew 不會用`)
    expect(tab).not.toContain(OLD)
    // The fields still hold the values, each used only once saved.
    expect(tab).toMatch(/還沒存的欄位裡是建議的值（QA 從 repo 找到的，或從另一份 crew 帶過來的）：每一欄按儲存才會用/)
    // The person's press sets the app: nothing is unset any more.
    await $.command.run(command(`answer ${q?.id ?? ''} ${APP_YES}`))
    const after = await settingsWords($)
    expect(after).not.toMatch(/未設定：/)
  })

  test('with nothing carried, the tab says what it said before', async ($, on) => {
    world($, on)
    await start($)
    const tab = await settingsWords($)
    expect(tab).toContain(OLD)
    expect(tab).not.toMatch(/另一份 crew 帶過來的設定在等你確認/)
  })
})
