import { describe, expect, test } from 'claude-code/testing'
import type { Engine } from 'claude-code/testing'

import { MERGE_STAND } from './flow'
import { approve, command, designed, done, ROOT, SPLIT, start, tested, world, write } from './world'

/**
 * A merge crew's test runs took back, its builder finding nothing to change:
 * the person lets the commit stand, the builder's round ends with no commit,
 * and crew merges it again as the person said. While crew does, the flow is
 * not stopped: nobody is told it is.
 */

/** Two tasks apart, so TASK-001's merge is in before TASK-002's runs the tests again. */
const APART = [
  { op: 'add_task', feature: 'PRD-001', criteria: ['AC-001'], title: '方案頁', detail: '', size: 'S', touches: ['src/plan.ts'] },
  { op: 'add_task', feature: 'PRD-002', criteria: ['AC-002'], title: '取消流程', detail: '', size: 'S', touches: ['src/cancel.ts'] },
]

const planned = async ($: Engine) => {
  await $.command.run(command('start docs/PRD.md'))
  await write($, 'a-pm-1', SPLIT)
  await done($, 'a-pm-1')
  await write($, 'a-qa-2', [{ op: 'add_test_case', criteria: ['AC-001', 'AC-002'], title: 't', steps: ['s'], expected: 'e' }])
  await done($, 'a-qa-2')
  await designed($)
  await write($, 'a-techlead-4', APART)
  await done($, 'a-techlead-4')
}

const settle = async () => {
  for (let i = 0; i < 5; i += 1) await tested()
}

type Kept = { questions: { id: string; status: string; item?: string; question: string }[] }

describe('a merge taken back that the person lets stand', () => {
  test('the builder’s round with no commit then is no stop: crew merges again, and says nothing of the flow stopped', async ($, on) => {
    const w = world($, on)
    w.store.set(`settings:${ROOT}`, { agents: 4 })
    await start($)
    await planned($)
    w.commit('TASK-001: 方案頁', 'crew/prd-task-001')
    await done($, 'a-fullstack-5')
    await approve($, 'TASK-001')
    await settle()
    w.commit('TASK-002: 取消流程', 'crew/prd-task-002')
    await done($, 'a-fullstack-6')
    w.tests.stdout = '✗ TC-001 fails'
    w.tests.exitCode = 1
    await approve($, 'TASK-002')
    await settle()
    expect(w.sent.filter(s => s.to === 'a-fullstack-6').at(-1)?.text).toMatch(/原本通過的測試失敗了（TC-001/)
    await done($, 'a-fullstack-6', '查過了：TC-001 是 TASK-001 的測試資料造成的，不是 TASK-002，不用改')
    await settle()
    const q = (w.store.get(`state:${ROOT}`) as Kept).questions.find(x => x.status === 'open' && x.item === 'TASK-002')
    expect(q).toBeDefined()
    await $.command.run(command(`answer ${q?.id ?? ''} ${MERGE_STAND}`))
    await settle()
    const from = w.toasts.length
    await done($, 'a-fullstack-6', '照使用者的決定，沒有改')
    await settle()
    await settle()
    const said = w.toasts.slice(from)
    expect(said.some(t => /照你的回答[\s\S]*再合回一次/.test(t))).toBe(true)
    expect(said.filter(t => t.includes('流程停住了'))).toEqual([])
    expect((w.git.branches.get('crew/prd') ?? []).filter(c => c.subject === 'crew: 合回 TASK-002')).toHaveLength(1)
  })
})
