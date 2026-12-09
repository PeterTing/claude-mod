import { describe, expect, test } from 'claude-code/testing'
import type { Engine } from 'claude-code/testing'

import { agentOf, APP_CMD, APP_URL, build, command, designed, done, PLAN, reportShots, ROOT, SPLIT, start, world, write } from './world'

/** QA in the app: it reads the screenshots the person attached, and its own screenshots are kept before its report is. */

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

/** Built and the app set: the engine's frames until QA's first check in the app is under way; its agent. */
const checking = async ($: Engine, w: ReturnType<typeof world>, lead = false): Promise<string> => {
  await start($)
  // The brain leads the PRD it starts.
  if (lead) await $.command.run(command('lead on'))
  await planned($)
  await build($)
  await $.command.run(command(`start-command ${APP_CMD}`))
  await $.command.run(command(`app-url ${APP_URL}`))
  let finder = ''
  for (let n = 0; n < 20 && agentOf('checker') === 'a-checker-0'; n++) {
    await w.clock.advance(10_000)
    await $.turn.complete({ answer: '好', durationMs: 5, isAborted: false, turnId: `turn-k-${n}`, reason: 'answer' } as never)
    if (agentOf('finder') !== 'a-finder-0' && agentOf('finder') !== finder) {
      finder = agentOf('finder')
      await done($, finder)
    }
  }
  return agentOf('checker')
}

const UPLOAD = `${ROOT}/.crew/uploads/0123456789abcdef.png`

describe('QA in the app reads what the person attached', () => {
  test('a screenshot the person attached goes through to Read; any other file of crew’s or the repo’s stays refused', { timeoutMs: 60_000 }, async ($, on) => {
    const w = world($, on)
    // The Read tool itself, beneath crew's hooks.
    const read: string[] = []
    on('tool.call', { tool: 'Read' }, (_$, e: any) => {
      read.push(String(e.file_path))
      return { result: 'png' }
    })
    const qa = await checking($, w)
    expect(qa).not.toBe('a-checker-0')
    w.disk.set(UPLOAD, 'png')
    const call = (file_path: string) => $.tool.call({ tool: 'Read', tool_use_id: `r-${Math.random()}`, agentId: qa, file_path } as never) as Promise<{ result?: unknown; deny?: string }>
    // The permission check lets it through as the call does.
    const checked = (await $.tool.check({ tool: 'Read', input: { file_path: UPLOAD }, agentId: qa } as never)) as { decision?: string; reason?: string }
    expect(checked).toMatchObject({ decision: 'allow', reason: 'crew 的 QA 看使用者附的圖' })
    const r = await call(UPLOAD)
    expect(r.deny).toBeUndefined()
    expect(read).toEqual([UPLOAD])
    // Not one of the person's attachments: refused, and the words say what QA may read.
    for (const other of [`${ROOT}/.crew/uploads/notes.txt`, `${ROOT}/.crew/uploads/0123456789abcdef.png.txt`, `${ROOT}/.crew/state.json`, `${ROOT}/src/app.ts`, `${ROOT}/.crew/uploads/../state.json`]) {
      expect((await call(other)).deny).toMatch(/QA 實際操作時只能讀測試帳號檔和使用者附的圖/)
    }
    expect(read).toEqual([UPLOAD])
  })
})

const BOARD = `${ROOT}/.crew/prd-tracker.json`
const CHECKS = `${ROOT}/.crew/designs/docs-PRD/checks`
const VERIFY = `verify:${ROOT}:docs/PRD.md`

type Item = { id: string; test_cases?: { id: string; crew_method?: string }[] }

/**
 * QA's report on its feature, every one of its test cases set to QA in the
 * app (so a pass is evidence with its screenshot), each case with a
 * screenshot QA took: what crew said back.
 */
const reportByQa = async ($: Engine, w: ReturnType<typeof world>, qa: string): Promise<{ said: string; feature: string }> => {
  const feature = /請在 app 裡實際操作 (\S+)/.exec(w.spawned.filter(x => x.subagentType === 'crew:checker').at(-1)?.prompt ?? '')?.[1] ?? ''
  const board = JSON.parse(w.disk.get(BOARD) ?? '{}') as { prd_items: Item[] }
  const item = board.prd_items.find(i => i.id === feature)
  for (const tc of item?.test_cases ?? []) tc.crew_method = 'qa'
  w.disk.set(BOARD, JSON.stringify(board, null, 2))
  const cases = (item?.test_cases ?? []).map((tc, n) => {
    const shot = `${feature.toLowerCase()}-tc-${n + 1}.png`
    w.disk.set(`${ROOT}/.crew/qa-shots/${shot}`, 'png')
    return { id: tc.id, result: 'passed', shot }
  })
  expect(cases.length).toBeGreaterThan(0)
  return { said: String((await reportShots($, qa, { cases })).result), feature }
}

const keptRounds = (w: ReturnType<typeof world>, feature: string): unknown[] => {
  const file = [...w.disk.keys()].find(p => p.endsWith('/acceptance.json'))
  return file === undefined ? [] : ((JSON.parse(w.disk.get(file) ?? '{}') as { features?: Record<string, unknown[]> }).features?.[feature] ?? [])
}
const qaEvidence = (w: ReturnType<typeof world>): unknown[] => Object.values((w.store.get(VERIFY) as { evidence?: Record<string, { method?: string }> } | undefined)?.evidence ?? {}).filter(e => e.method === 'qa')

describe('QA’s screenshots, kept before its report is', () => {
  test('every one copied: the report and the evidence of each test case are kept, each screenshot where the card shows it', { timeoutMs: 60_000 }, async ($, on) => {
    const w = world($, on)
    const qa = await checking($, w)
    const { said, feature } = await reportByQa($, w, qa)
    expect(said).toMatch(/^收到 /)
    expect(keptRounds(w, feature)).toHaveLength(1)
    expect(qaEvidence(w).length).toBeGreaterThan(0)
    expect([...w.disk.keys()].filter(p => p.startsWith(`${CHECKS}/`)).length).toBeGreaterThan(0)
  })

  test('a copy that fails: nothing of the report is kept, the brain hears, and QA is told it is crew’s to fix, not to send again', { timeoutMs: 60_000 }, async ($, on) => {
    const w = world($, on)
    const qa = await checking($, w)
    w.app.cpFails = true
    const { said, feature } = await reportByQa($, w, qa)
    expect(said).toContain('這是 crew 這邊存檔的問題，不用改回報')
    expect(said).not.toMatch(/再用 check_report 送一次|^收到 /)
    expect(keptRounds(w, feature)).toHaveLength(0)
    expect(qaEvidence(w)).toHaveLength(0)
    expect(w.logs.some(l => l.startsWith(`crew: could not keep QA's screenshots of ${feature}:`) && l.includes('No space left on device'))).toBe(true)
  })

  test('a checks folder that is a link: nothing is copied there and nothing of the report is kept', { timeoutMs: 60_000 }, async ($, on) => {
    const w = world($, on)
    const qa = await checking($, w)
    w.links.set(CHECKS, '/elsewhere/checks')
    const { said, feature } = await reportByQa($, w, qa)
    expect(said).toContain('這是 crew 這邊存檔的問題，不用改回報')
    expect(w.app.calls.some(c => c[0] === '/bin/cp')).toBe(false)
    expect(keptRounds(w, feature)).toHaveLength(0)
    expect(qaEvidence(w)).toHaveLength(0)
    expect(w.logs.some(l => l.startsWith(`crew: could not keep QA's screenshots of ${feature}:`) && l.includes('link'))).toBe(true)
  })
})

type Question = { id: string; question: string; status: string; item?: string; brain?: unknown }
const questions = (w: ReturnType<typeof world>): Question[] => (w.store.get(`state:${ROOT}`) as { questions?: Question[] } | undefined)?.questions ?? []
const checkers = (w: ReturnType<typeof world>): number => w.spawned.filter(s => s.subagentType === 'crew:checker').length

/** QA's run over: the engine's frames until crew has let go of the check and the flow has heard of it. */
const settled = async ($: Engine, w: ReturnType<typeof world>) => {
  for (let n = 0; n < 6; n++) {
    await w.clock.advance(10_000)
    await $.turn.complete({ answer: '好', durationMs: 5, isAborted: false, turnId: `turn-s-${n}`, reason: 'answer' } as never)
  }
}

/**
 * Screenshots crew could not keep are crew's own problem (a full disk, a
 * folder it may not write, a link out of the project): no run of QA's mends
 * it. QA is not run again for it; the person is asked with the folder and the
 * cause, the brain first when it leads, and QA runs again on the answer.
 */
describe('QA’s run ended with its screenshots not kept', () => {
  test('a copy that fails: QA is not run again on its own, the person is asked with the folder and the cause, and QA runs again on their answer', { timeoutMs: 60_000 }, async ($, on) => {
    const w = world($, on)
    const qa = await checking($, w)
    w.app.cpFails = true
    const { said, feature } = await reportByQa($, w, qa)
    // What QA is told is as before: crew's own problem, the run to end.
    expect(said).toContain('這是 crew 這邊存檔的問題，不用改回報')
    const before = checkers(w)
    await done($, qa, '截圖存不進去，結束這一輪')
    await settled($, w)
    // No run of QA's on crew's own: the folder is as it was, and the run would end the same.
    expect(checkers(w)).toBe(before)
    expect(w.toasts.some(t => /自動再請 QA/.test(t))).toBe(false)
    const asked = questions(w).filter(q => q.item === feature && q.status === 'open')
    expect(asked).toHaveLength(1)
    const question = asked[0]?.question ?? ''
    expect(question).toContain('.crew/designs/docs-PRD/checks')
    expect(question).toContain('No space left on device')
    expect(question).toMatch(/crew 這邊存檔的問題，不是 QA 的問題/)
    expect(question).toMatch(/QA 這一輪的回報 crew 沒有收/)
    expect(question).toMatch(/處理好之後回覆這一題，crew 才會請 QA 重做一次/)
    expect(question).not.toMatch(/你不用處理任何事|QA 回報的問題|QA 沒辦法在 app 裡實際操作/)
    expect(keptRounds(w, feature)).toHaveLength(0)
    // The disk has room again, and the person says so: QA runs again, once, and this time its report is kept.
    w.app.cpFails = false
    expect((await $.command.run(command(`answer ${asked[0]?.id ?? ''} 磁碟清好了`))).text).toMatch(/crew 會再請 QA 在 app 裡操作一次/)
    await settled($, w)
    expect(checkers(w)).toBe(before + 1)
    const again = await reportByQa($, w, agentOf('checker'))
    expect(again.feature).toBe(feature)
    expect(again.said).toMatch(/^收到 /)
    expect(keptRounds(w, feature)).toHaveLength(1)
  })

  test('a checks folder that is a link: the question says it leads out of the project, and QA is not run again till it is answered', { timeoutMs: 60_000 }, async ($, on) => {
    const w = world($, on)
    const qa = await checking($, w)
    w.links.set(CHECKS, '/elsewhere/checks')
    const { feature } = await reportByQa($, w, qa)
    const before = checkers(w)
    await done($, qa)
    await settled($, w)
    expect(checkers(w)).toBe(before)
    const asked = questions(w).filter(q => q.item === feature && q.status === 'open')
    expect(asked).toHaveLength(1)
    expect(asked[0]?.question).toContain('.crew/designs/docs-PRD/checks')
    expect(asked[0]?.question).toMatch(/是連結，或指到專案外/)
    expect(asked[0]?.question).not.toMatch(/你不用處理任何事|QA 回報的問題/)
  })

  test('with the brain leading, the question is the brain’s first, as crew’s own system problem', { timeoutMs: 60_000 }, async ($, on) => {
    const w = world($, on)
    const qa = await checking($, w, true)
    w.app.cpFails = true
    const { feature } = await reportByQa($, w, qa)
    const before = checkers(w)
    await done($, qa)
    await settled($, w)
    expect(checkers(w)).toBe(before)
    const asked = questions(w).filter(q => q.item === feature && q.status === 'open')
    expect(asked).toHaveLength(1)
    expect(asked[0]?.question).toContain('.crew/designs/docs-PRD/checks')
    // Held for the brain, off the person's list, till it answers or hands it on.
    expect(asked[0]?.brain).toBeDefined()
  })
})
