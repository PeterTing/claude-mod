import { describe, expect, test } from 'claude-code/testing'
import type { Engine } from 'claude-code/testing'
import type { On, TurnCompleteInput } from 'claude-code'

import { applyOps, DEFAULT_PREFIXES, newTracker } from './board'
import type { Op } from './board'
import { BACKGROUND_SAID, runsLost } from './termcheck'
import { NO_APP_MEANS } from './termrun'
import { agentOf, approve, build, command, designed, done, paneText, paneUi, PLAN, reportRuns, ROOT, runCmd, runnerFeature, SPLIT, start, tested, termChecked, textOf, world, write } from './world'

/**
 * A project with no app (the person's own word): QA checks each finished
 * feature in a terminal. crew starts QA as crew:runner in QA's worktree,
 * records each Bash call of its own with what it printed, takes QA's report
 * only for commands it saw, keeps the record beside the PRD's designs, and
 * shows its own record on the person's card. The test plays the terminal
 * through its own Bash hook.
 */

const PRD_DIR = `${ROOT}/.crew/designs/docs-PRD`
const RUNS = (feature: string, round = 1) => `${PRD_DIR}/checks/${feature.toLowerCase()}-r${round}-runs.json`
const QA_DIR = `${ROOT}/.crew/work/prd-qa`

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
type Flow = { stage?: string; checks?: Record<string, { round?: number; state?: string; terminal?: true; noApp?: true; why?: string }>; accepts?: Record<string, { state?: string; round?: number }> }
type Question = { id: string; status: string; question: string; options?: string[] }
type Run = { cmd: string; code: number | null; out?: string; cut?: true; hidden?: true }

const flowOf = (w: W): Flow => (w.store.get(`state:${ROOT}`) as { flow?: Flow } | undefined)?.flow ?? {}
const questions = (w: W): Question[] => (w.store.get(`state:${ROOT}`) as { questions?: Question[] } | undefined)?.questions ?? []
const runners = (w: W) => w.spawned.filter(s => s.subagentType === 'crew:runner')

/** The 待你驗收 card of a feature on crew's web page, as last written. */
const cardOf = (w: W, feature: string) => {
  const data = JSON.parse(w.disk.get(`${PRD_DIR}/data.json`) ?? '{}') as {
    accept?: { feature: string; code?: string; qa?: { app?: boolean; terminal?: boolean; noApp?: boolean; why?: string }; runsFile?: string; cases?: { id: string; qa?: string; runs?: Run[]; runsOff?: number }[] }[]
  }
  return data.accept?.find(x => x.feature === feature)
}

/** A round's record as crew kept it. */
const kept = (w: W, feature: string, round = 1) => JSON.parse(w.disk.get(RUNS(feature, round)) ?? 'null') as { feature: string; round: number; dir: string; sha?: string; runs: (Run & { n: number })[] } | null

/** The terminal: what each command prints, by the test (a greeting by default); every call that reached it is kept. */
const terminal = (on: On, print: (cmd: string) => string = cmd => `Hello, ${cmd.split(' ').pop() ?? ''}`) => {
  const calls: { cmd: string; agent?: string }[] = []
  on('tool.call', { tool: 'Bash' }, (_$, e: any) => {
    calls.push({ cmd: String(e.command), ...(e.agentId === undefined ? {} : { agent: String(e.agentId) }) })
    return { result: { stdout: print(String(e.command)), stderr: '', interrupted: false } }
  })
  return calls
}

const bash = ($: Engine, agentId: string, cmd: string, more: Record<string, unknown> = {}) =>
  $.tool.call({ tool: 'Bash', tool_use_id: `b-${Math.random()}`, agentId, command: cmd, ...more } as never) as Promise<{ result?: unknown; isError?: boolean; text?: string }>

const report = ($: Engine, agentId: string, cases: unknown[], more: Record<string, unknown> = {}) =>
  $.tool.call({ tool: 'mcp__crew__check_report', tool_use_id: `c-${Math.random()}`, agentId, feature: runnerFeature(), cases, items: [], console: { errors: 0, sample: [] }, failed: [], ...more } as never).then(r => String((r as { result?: unknown }).result))

/** The engine's next frames, here the brain's turns ending, until `until` holds. */
const frames = async ($: Engine, w: W, until: () => boolean, most = 8) => {
  for (let n = 0; n < most && !until(); n++) {
    await w.clock.advance(10_000)
    await $.turn.complete({ answer: '好', durationMs: 5, isAborted: false, turnId: `turn-frame-${Math.random()}`, reason: 'answer' } as TurnCompleteInput)
  }
}

/** The project said to have no app by the person, built and through its tests. */
const builtNoApp = async ($: Engine, qa?: string) => {
  await start($)
  await planned($)
  if (qa !== undefined) await $.command.run(command(`verify ${qa} qa`))
  await $.command.run(command('no-app'))
  await build($)
}

describe('QA in a terminal, for a project with no app', () => {
  test('with no app, a finished feature is checked in the terminal by crew:runner in QA’s worktree, and its card shows each case’s command and output', async ($, on) => {
    const w = world($, on, { web: true })
    const calls = terminal(on)
    await builtNoApp($)
    await termChecked($)
    // QA in a terminal, in its own worktree, for each feature: never QA in an app, nor QA looking for one.
    expect(runners(w).map(r => r.cwd)).toEqual([QA_DIR, QA_DIR])
    expect(w.spawned.filter(s => s.subagentType === 'crew:checker' || s.subagentType === 'crew:finder')).toEqual([])
    expect(w.app.starts).toEqual([])
    expect(runners(w)[0]?.prompt).toMatch(/^請在終端機照 test case 執行指令，驗證 PRD-001 方案選擇。[\s\S]*crew 分支合併後的版本在 \/repo\/\.crew\/work\/prd-qa（commit abc000\d）：你的終端機就在這個工作目錄，每個指令都在這裡執行。[\s\S]*回報用 check_report，feature 填 PRD-001；不用填 shot 和 where。$/)
    expect(calls.map(c => c.agent)).toEqual(['a-runner-6', 'a-runner-7'])
    expect(flowOf(w).checks?.['PRD-001']).toMatchObject({ round: 1, state: 'passed', terminal: true })
    // The record: crew's own, beside the PRD's designs, this user's alone (its folders 0700, itself 0600).
    expect(kept(w, 'PRD-001')).toMatchObject({ feature: 'PRD-001', round: 1, dir: '.crew/work/prd-qa', runs: [{ n: 1, cmd: runCmd('TC-001'), code: 0, out: 'Hello, TC-001' }] })
    expect(w.git.commands).toContainEqual(['/bin/chmod', '700', PRD_DIR, `${PRD_DIR}/checks`])
    expect(w.git.commands).toContainEqual(['/bin/chmod', '600', RUNS('PRD-001')])
    // The card: QA in a terminal, each case with crew's record of its command and what it printed.
    await frames($, w, () => cardOf(w, 'PRD-001') !== undefined, 4)
    expect(cardOf(w, 'PRD-001')?.qa).toMatchObject({ terminal: true })
    expect(cardOf(w, 'PRD-001')?.cases?.find(c => c.id === 'TC-001')).toMatchObject({ qa: 'passed', runs: [{ cmd: runCmd('TC-001'), code: 0, out: 'Hello, TC-001' }] })
    expect(cardOf(w, 'PRD-001')?.runsFile).toBe('.crew/designs/docs-PRD/checks/prd-001-r1-runs.json')
    // What a command printed goes into the record and the page alone: never the board, the report or crew's store.
    expect(w.disk.get(`${ROOT}/.crew/prd-tracker.json`)).not.toMatch(/Hello, TC-001/)
    expect(w.disk.get(`${PRD_DIR}/acceptance.json`)).toMatch(/"terminal": ?true/)
    expect(w.disk.get(`${PRD_DIR}/acceptance.json`)).not.toMatch(/Hello, TC-001/)
    expect(JSON.stringify([...w.store.entries()])).not.toMatch(/Hello, TC-001/)
  })

  test('a pass with no command, or with a command QA never ran, is sent back', async ($, on) => {
    const w = world($, on)
    terminal(on)
    await builtNoApp($, 'TC-001')
    const said: string[] = []
    await termChecked($, async agentId => {
      if (runnerFeature() === 'PRD-001') {
        await bash($, agentId, runCmd('TC-001'))
        // Set to QA by the person: passed with no command is no evidence.
        said.push(await report($, agentId, [{ id: 'TC-001', result: 'passed' }]))
        // A command crew never saw QA run in this round: not taken, whatever QA writes of it.
        said.push(await report($, agentId, [{ id: 'TC-001', result: 'passed', cmds: ['node bin/never.js'] }]))
      }
      said.push(String((await reportRuns($, agentId)).result))
    })
    expect(said[0]).toMatch(/^這些 test case 要用 QA 實際操作驗證，在終端機驗證時回報通過要附你執行的指令：TC-001。在 cases 裡每一個的 cmds 填你用 Bash 執行的指令（照原樣），再用 check_report 送一次。$/)
    expect(said[1]).toMatch(/^這些 test case 附的指令，crew 沒有看到你在這一輪用 Bash 執行過：TC-001 的「node bin\/never\.js」。cmds 要照你執行時的原樣填（同一個字都不能差）/)
    expect(said[2]).toMatch(/^收到 PRD-001 第 1 輪的結果/)
    expect(flowOf(w).checks?.['PRD-001']).toMatchObject({ round: 1, state: 'passed', terminal: true })
    // The record names the last run of the command QA named: the earlier run of it and the report sent back leave nothing on the case.
    const report1 = (JSON.parse(w.disk.get(`${PRD_DIR}/acceptance.json`) ?? '{}') as { features?: Record<string, { cases: { id: string; runs?: number[] }[] }[]> }).features?.['PRD-001']
    expect(report1?.at(-1)?.cases).toEqual([{ id: 'TC-001', result: 'passed', runs: [2] }])
  })

  test('a command put in the background is refused and not recorded', async ($, on) => {
    const w = world($, on)
    const calls = terminal(on)
    await builtNoApp($)
    const said: unknown[] = []
    await termChecked($, async agentId => {
      if (runnerFeature() === 'PRD-001') {
        said.push(await bash($, agentId, 'node bin/greet.js later', { run_in_background: true }))
        said.push(await report($, agentId, [{ id: 'TC-001', result: 'passed', cmds: ['node bin/greet.js later'] }]))
      }
      await reportRuns($, agentId)
    })
    expect(JSON.stringify(said[0])).toContain(BACKGROUND_SAID)
    // It never ran: the terminal never saw it, and the record has no trace of it.
    expect(calls.map(c => c.cmd)).not.toContain('node bin/greet.js later')
    expect(said[1]).toMatch(/crew 沒有看到你在這一輪用 Bash 執行過：TC-001 的「node bin\/greet\.js later」/)
    expect(kept(w, 'PRD-001')?.runs.map(r => r.cmd)).toEqual([runCmd('TC-001')])
  })

  test('a failure goes to the full-stack in the terminal’s words; QA checks again after the fix', async ($, on) => {
    const w = world($, on)
    terminal(on)
    await builtNoApp($)
    let first = true
    await termChecked($, async agentId => {
      if (first && runnerFeature() === 'PRD-001') {
        first = false
        await bash($, agentId, runCmd('TC-001'))
        await report($, agentId, [{ id: 'TC-001', result: 'failed', cmds: [runCmd('TC-001')] }], { failed: [{ case: 'TC-001', what: '沒有印出問候' }] })
        return
      }
      await reportRuns($, agentId)
    })
    expect(flowOf(w).checks?.['PRD-001']).toMatchObject({ round: 1, state: 'failed', terminal: true })
    const fix = w.sent.find(m => m.to === 'a-fullstack-5' && /這些地方沒有過/.test(m.text))?.text ?? ''
    expect(fix).toMatch(/^QA 在 crew 分支版本的工作目錄，用終端機照 test case 執行指令驗證了 PRD-001 方案選擇（第 1 輪），這些地方沒有過：\n- TC-001：沒有印出問候\n/)
    expect(fix).toMatch(/QA 執行的指令、輸出和紀錄在 \.crew\/designs 底下這份 PRD 的 checks 資料夾和 acceptance\.json/)
    expect(fix).not.toMatch(/瀏覽器|app 開起來|截圖|在 app 裡/)
    // The fix: committed, reviewed and merged; QA checks it again in the terminal, a round on.
    w.commit('TASK-001: 修好問候')
    await done($, agentOf('fullstack'))
    await approve($, 'TASK-001')
    await tested()
    await termChecked($)
    expect(runners(w).at(-1)?.prompt).toMatch(/^請在終端機照 test case 執行指令，驗證 PRD-001 方案選擇（第 2 輪：上一輪的問題修好了，再驗一次）。/)
    expect(flowOf(w).checks?.['PRD-001']).toMatchObject({ round: 2, state: 'passed', terminal: true })
    expect(kept(w, 'PRD-001', 2)?.runs.map(r => r.cmd)).toEqual([runCmd('TC-001')])
  })

  test('a feature handed over before with no app is left alone until it has new commits', async ($, on) => {
    const w = world($, on, { web: true })
    terminal(on)
    // The board planned, its designs waiting; PRD-001 went to the person under the earlier crew, with no QA look (skipped, no app).
    let t = newTracker('repo')
    for (const [by, ops] of [
      ['pm', SPLIT],
      ['qa', [{ op: 'add_test_case', criteria: ['AC-001', 'AC-002'], title: 't', steps: ['s'], expected: 'e' }]],
      ['uiux', [
        { op: 'add_design', feature: 'PRD-001', title: '方案選擇 畫面', kind: 'none', body: '沒有新畫面：用既有頁面。' },
        { op: 'add_design', feature: 'PRD-002', title: '取消訂閱 畫面', kind: 'none', body: '沒有新畫面：用既有頁面。' },
      ]],
      ['techlead', PLAN],
    ] as const) {
      const r = applyOps(t, ops as unknown as Op[], { by, today: '2026-10-15', prefixes: DEFAULT_PREFIXES })
      if (!r.ok) throw new Error(r.errors.join())
      t = r.tracker
    }
    w.disk.set(`${ROOT}/.crew/prd-tracker.json`, JSON.stringify(t))
    const why = '這個專案沒有 app（你回答的），QA 沒有在 app 裡操作；證據看測試指令的結果'
    w.store.set(`state:${ROOT}`, {
      prdPath: 'docs/PRD.md',
      flow: { stage: 'building', round: 0, retries: 0, building: 'TASK-001', checks: { 'PRD-001': { round: 1, tips: 'TASK-001:abc0001', state: 'skipped', unseen: true, noApp: true, why } }, accepts: { 'PRD-001': { state: 'waiting', round: 1, seq: 1 } } },
      questions: [],
      lead: 'person',
    })
    w.store.set(`appnone:${ROOT}`, { at: 1, by: 'command' })
    await start($)
    await $.command.run(command('resume'))
    await $.command.run(command('approve SCR-001 SCR-002'))
    await frames($, w, () => w.spawned.some(s => s.subagentType === 'crew:fullstack'))
    for (const id of ['TASK-001', 'TASK-002']) {
      w.commit(`${id}: 完成 ${id}`)
      await done($, agentOf('fullstack'))
      await approve($, id, agentOf('techlead'))
    }
    await tested()
    await termChecked($)
    // Only PRD-002 is checked in the terminal: PRD-001 has no commit since it went over, and stays as it went.
    expect(runners(w).map(r => /驗證 (\S+)/.exec(r.prompt)?.[1])).toEqual(['PRD-002'])
    expect(flowOf(w).checks?.['PRD-001']).toMatchObject({ round: 1, state: 'skipped', noApp: true })
    expect(flowOf(w).checks?.['PRD-002']).toMatchObject({ round: 1, state: 'passed', terminal: true })
    await frames($, w, () => cardOf(w, 'PRD-001') !== undefined, 4)
    expect(cardOf(w, 'PRD-001')?.qa).toMatchObject({ noApp: true, why })
    expect(cardOf(w, 'PRD-001')?.qa?.terminal).toBeUndefined()
    // The person sends it back on the page: a fix, its new commit merged, and QA checks it in the terminal, a round on.
    const card = cardOf(w, 'PRD-001')
    w.web.say({ t: 'hello', client: 'c-local-0001', tab: 'decide', via: 'local' })
    w.web.say({ t: 'decide', client: 'c-local-0001', id: 'd-1', text: `crew 驗收：要改 PRD-001\n原話：問候要加上名字\n代碼 ${card?.code ?? ''}`, via: 'local' })
    for (let n = 0; n < 30 && !w.web.answers().some(x => x.id === 'd-1'); n++) await w.clock.advance(1_000)
    expect(w.web.answers().find(x => x.id === 'd-1')?.ok).toBe(true)
    await frames($, w, () => w.sent.some(m => /問候要加上名字/.test(m.text)))
    await write($, agentOf('techlead'), [{ op: 'add_task', feature: 'PRD-001', criteria: ['AC-001'], title: '問候加上名字', detail: '', size: 'S' }])
    await done($, agentOf('techlead'))
    await frames($, w, () => w.sent.some(m => /請實作 TASK-003/.test(m.text)))
    w.commit('TASK-003: 問候加上名字')
    await done($, agentOf('fullstack'))
    await approve($, 'TASK-003', agentOf('techlead'))
    await tested()
    await termChecked($)
    expect(runners(w).map(r => /驗證 (\S+)/.exec(r.prompt)?.[1])).toEqual(['PRD-002', 'PRD-001'])
    expect(runners(w).at(-1)?.prompt).toMatch(/^請在終端機照 test case 執行指令，驗證 PRD-001 方案選擇（第 2 輪：照使用者驗收時說的改好了，再驗一次）。/)
    expect(flowOf(w).checks?.['PRD-001']).toMatchObject({ round: 2, state: 'passed', terminal: true })
  })

  test('blocked cases set to QA ask the person once in the terminal’s words, and QA is not run again meanwhile', async ($, on) => {
    const w = world($, on)
    terminal(on)
    await builtNoApp($, 'TC-001')
    await termChecked($, async agentId => {
      await bash($, agentId, 'node bin/greet.js --help')
      await report($, agentId, [{ id: 'TC-001', result: 'blocked', note: '在終端機做不到：要看畫面' }])
    })
    const asked = questions(w).filter(q => q.status === 'open' && /test case/.test(q.question))
    expect(asked.length).toBeGreaterThan(0)
    for (const q of asked) {
      expect(q.question).toMatch(/^\*\*QA 沒辦法在終端機執行指令驗證 PRD-00\d [^*]+ 的 1 個 test case\*\*/)
      expect(q.question).toMatch(/要 QA 在終端機照步驟執行指令，才算有證據/)
      expect(q.question).not.toMatch(/在 app 裡/)
      expect(q.options).toEqual(['已經處理好，請 QA 再試一次', '這些改成我驗收時自己確認'])
    }
    // Waiting on the person: QA is not started again on its own however long it waits.
    const ran = runners(w).length
    await frames($, w, () => false, 6)
    expect(runners(w)).toHaveLength(ran)
    expect(questions(w).filter(q => q.status === 'open' && /test case/.test(q.question))).toHaveLength(asked.length)
  })

  test('an output holding a secret is masked in the runs file and on the card', async ($, on) => {
    const w = world($, on, { web: true })
    terminal(on, cmd => `Hello, ${cmd.split(' ').pop() ?? ''}\npassword=hunter2xyz`)
    await builtNoApp($)
    await termChecked($)
    const file = w.disk.get(RUNS('PRD-001')) ?? ''
    expect(file).toMatch(/Hello, TC-001/)
    expect(file).not.toMatch(/hunter2xyz/)
    await frames($, w, () => cardOf(w, 'PRD-001') !== undefined, 4)
    const out = cardOf(w, 'PRD-001')?.cases?.find(c => c.id === 'TC-001')?.runs?.[0]?.out ?? ''
    expect(out).toMatch(/^Hello, TC-001\npassword=/)
    expect(out).not.toMatch(/hunter2xyz/)
    expect(w.disk.get(`${PRD_DIR}/data.json`)).not.toMatch(/hunter2xyz/)
  })

  test('D7-3 an output printing a value of the test accounts file split by colour codes is hidden in the runs file and on the card', async ($, on) => {
    const w = world($, on, { web: true })
    w.disk.set(`${ROOT}/seed/users.json`, '{"email":"qa.tester@example.com","password":"Zx9pq7Lm2Kw"}')
    w.store.set(`accounts:${ROOT}`, { path: 'seed/users.json' })
    // A coloured log, in PRD-001's round alone: the password printed with part of it coloured. PRD-002's prints colours and none of it.
    terminal(on, () => (runnerFeature() === 'PRD-001' ? 'seeded: Zx9p\u001b[1;33mq7Lm\u001b[0m2Kw' : '\u001b[32mHello\u001b[0m'))
    await builtNoApp($)
    await termChecked($)
    expect(flowOf(w).checks?.['PRD-001']).toMatchObject({ round: 1, state: 'passed', terminal: true })
    // As for an output holding the value whole: the command kept as hidden, neither its text nor what it printed.
    expect(kept(w, 'PRD-001')?.runs).toEqual([expect.objectContaining({ n: 1, cmd: '', out: '', code: 0, hidden: true })])
    expect(w.disk.get(RUNS('PRD-001'))).not.toMatch(/Zx9p|q7Lm|2Kw/)
    await frames($, w, () => cardOf(w, 'PRD-001') !== undefined, 4)
    expect(cardOf(w, 'PRD-001')?.cases?.find(c => c.id === 'TC-001')?.runs).toEqual([expect.objectContaining({ cmd: '', hidden: true })])
    expect(w.disk.get(`${PRD_DIR}/data.json`)).not.toMatch(/Zx9p|q7Lm/)
    // The other feature's command printed none: kept as before, its colours off.
    expect(kept(w, 'PRD-002')?.runs).toEqual([expect.objectContaining({ cmd: runCmd('TC-001'), out: 'Hello', code: 0 })])
    expect(kept(w, 'PRD-002')?.runs[0]?.hidden).toBeUndefined()
  })

  test('D7-1 a round whose record crew cannot write (a full disk): QA is told crew could not keep it, nothing thrown, and no report is taken', async ($, on) => {
    const w = world($, on)
    terminal(on)
    await builtNoApp($)
    // Writing PRD-001's record throws, as on a full disk.
    w.broken.writes = RUNS('PRD-001')
    const said: string[] = []
    await termChecked($, async agentId => {
      const r = String((await reportRuns($, agentId)).result)
      if (runnerFeature() === 'PRD-001') said.push(r)
    })
    expect(said[0]).toBe(runsLost('.crew/designs/docs-PRD/checks/prd-001-r1-runs.json'))
    expect(kept(w, 'PRD-001')).toBeNull()
    const report1 = (JSON.parse(w.disk.get(`${PRD_DIR}/acceptance.json`) ?? '{}') as { features?: Record<string, unknown[]> }).features?.['PRD-001']
    expect(report1 ?? []).toEqual([])
    expect(flowOf(w).checks?.['PRD-001']?.state).not.toBe('passed')
  })

  test('D7-1 a round whose record crew cannot write: the person is asked which folder and what to see to, not told QA failed, and QA is not run again meanwhile', async ($, on) => {
    const w = world($, on)
    terminal(on)
    await builtNoApp($)
    w.broken.writes = RUNS('PRD-001')
    await termChecked($)
    expect(flowOf(w).checks?.['PRD-001']).toMatchObject({ round: 1, state: 'error', terminal: true, unkept: true })
    const asked = questions(w).filter(q => q.status === 'open' && /PRD-001/.test(q.question))
    expect(asked).toHaveLength(1)
    const q = asked[0]?.question ?? ''
    expect(q).toMatch(/^\*\*crew 存不了 QA 的指令紀錄：PRD-001 方案選擇\*\*\n/)
    expect(q).toMatch(/\n\nQA 在終端機執行指令驗證完了，但 crew 沒辦法把這一輪的指令紀錄存進 \.crew\/designs\/docs-PRD\/checks：寫不進去（[^（）\n]*ENOSPC: no space left on device[^（）\n]*）。這是 crew 這邊存檔的問題，不是 QA 的問題/)
    expect(q).toContain('這是 crew 這邊存檔的問題，不是 QA 的問題')
    expect(q).toContain('讓 crew 寫得進上面那個資料夾：磁碟滿了就清出空間')
    expect(q).toContain('PRD-001 等 QA 的指令紀錄存好，才會交給你驗收。')
    expect(q).not.toMatch(/你不用處理任何事|截圖|在 app 裡/)
    // Waiting on the person: QA is not started again on its own however long it waits.
    const ran = runners(w).length
    await frames($, w, () => false, 6)
    expect(runners(w)).toHaveLength(ran)
    // Room made: on the person's answer QA checks it again in the terminal, and the record is kept.
    w.broken.writes = ''
    await $.command.run(command(`answer ${asked[0]?.id ?? ''} 清出空間了`))
    await termChecked($)
    expect(flowOf(w).checks?.['PRD-001']).toMatchObject({ state: 'passed', terminal: true })
    expect(kept(w, 'PRD-001', flowOf(w).checks?.['PRD-001']?.round)?.runs.map(r => r.cmd)).toEqual([runCmd('TC-001')])
  })

  test('a change to the person’s checkout during QA’s run is told', async ($, on) => {
    const w = world($, on)
    terminal(on)
    await builtNoApp($)
    await termChecked($, async agentId => {
      // Something changed the person's own checkout while QA ran: a file of theirs now modified.
      if (runnerFeature() === 'PRD-001') w.git.checkout = ' M src/app.js\n'
      await reportRuns($, agentId)
    })
    expect(w.toasts.filter(t => /^crew：QA 在終端機驗證 PRD-001 這一輪期間，.*。如果不是你自己改的，請檢查：QA 應該只在 crew 的 QA 工作目錄裡執行指令。$/.test(t))).toHaveLength(1)
    expect(w.toasts.some(t => /QA 在終端機驗證 PRD-002 這一輪期間/.test(t))).toBe(false)
  })

  test('the question before the first build and the settings tab say QA checks in the terminal under your permission settings', async ($, on) => {
    const w = world($, on)
    terminal(on)
    w.store.delete(`tests:${ROOT}`)
    await start($)
    await planned($)
    const q = questions(w).find(x => x.status === 'open' && /要開始實作了，還沒設定/.test(x.question))
    expect(q?.question).toContain(NO_APP_MEANS)
    expect(q?.question).toMatch(/跟全端一樣照你的 Claude Code 權限設定/)
    expect(q?.question).not.toMatch(/直接交給你驗收/)
    await $.command.run(command(`answer ${q?.id ?? ''} 這個專案沒有 app`))
    const ui = await paneUi($)
    await ui.press({ key: 'tab-settings' })
    const settings = await textOf(ui)
    await ui.unmount()
    expect(settings).toContain(`這個專案沒有 app（你在 ${q?.id ?? ''} 回答的）：${NO_APP_MEANS}`)
    expect(settings).not.toMatch(/直接交給你驗收/)
    // While QA checks in the terminal, the pane and the log say so: no app opened, no browser.
    await build($, undefined, agentOf('fullstack'))
    let overview = ''
    let log = ''
    await termChecked($, async agentId => {
      if (overview === '') {
        overview = await paneText($, 'overview')
        log = await paneText($, 'log')
      }
      await reportRuns($, agentId)
    })
    expect(runners(w).length).toBeGreaterThan(0)
    expect(overview).toMatch(/● QA 正在終端機執行指令驗證 PRD-001/)
    expect(overview).not.toMatch(/開 app|瀏覽器|QA 正在 app 裡/)
    expect(log).toMatch(/QA 在終端機驗證[\s\S]*在 QA 的工作目錄（crew 分支 abc000\d）用終端機照 test case 執行指令驗證 PRD-001（第 1 輪）/)
    expect(log).not.toMatch(/QA 開 app/)
  })
})
