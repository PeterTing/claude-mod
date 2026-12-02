import { describe, expect, test } from 'claude-code/testing'

import { applyOps, newTracker } from './board'
import type { Op, Tracker } from './board'
import { BASE, branchCard, branchFor, featureBranchOf, featureOf, mainlineOf, planSplit, testedBranchesOf } from './feature'

const ctx = (by: string) => ({ by, today: '2026-11-26', prefixes: { feature: 'PRD-', testCase: 'TC-' } })

/** Two features (PRD-001 with TASK-001, TASK-002; PRD-002 with TASK-003) and a shared task under PRD-001 (TASK-004). */
const board = (): Tracker => {
  const a = applyOps(
    newTracker('x'),
    [
      { op: 'add_feature', title: '方案', summary: '' },
      { op: 'add_criterion', feature: 'PRD-001', text: '可以選月繳' },
      { op: 'add_feature', title: '搜尋', summary: '' },
      { op: 'add_criterion', feature: 'PRD-002', text: '可以搜尋' },
    ],
    ctx('pm'),
  )
  if (!a.ok) throw new Error(a.errors.join())
  const b = applyOps(
    a.tracker,
    [
      { op: 'add_task', feature: 'PRD-001', criteria: ['AC-001'], title: '方案頁', detail: '', size: 'S' },
      { op: 'add_task', feature: 'PRD-001', criteria: ['AC-001'], title: '方案 API', detail: '', size: 'M' },
      { op: 'add_task', feature: 'PRD-002', criteria: ['AC-002'], title: '搜尋頁', detail: '', size: 'S' },
      { op: 'add_task', feature: 'PRD-001', criteria: ['AC-001'], title: '登入', detail: '', size: 'S', station: 'base' },
    ] as Op[],
    ctx('techlead'),
  )
  if (!b.ok) throw new Error(b.errors.join())
  return b.tracker
}

const sha = (n: number): string => n.toString(16).padStart(40, 'a')

describe('each feature on its own branch', () => {
  test('a feature’s branch sits beside the PRD’s, never under it; the shared tasks have their own', () => {
    expect(featureBranchOf('crew/prd', 'PRD-001')).toBe('crew/prd-prd-001')
    expect(featureBranchOf('crew/billing-plan', 'F 7')).toBe('crew/billing-plan-f-7')
    expect(featureBranchOf('crew/prd', BASE)).toBe('crew/prd-base')
    expect(featureBranchOf('crew/prd', '功能')).toBe('crew/prd-feature')
    for (const b of [featureBranchOf('crew/prd', 'PRD-001'), featureBranchOf('crew/prd', BASE)]) expect(b).toMatch(/^crew\/[a-z0-9-]+$/)
  })

  test('a task goes on its feature, a shared one on the base, one not on the board nowhere', () => {
    const b = board()
    expect(featureOf(b, 'TASK-001')).toBe('PRD-001')
    expect(featureOf(b, 'TASK-003')).toBe('PRD-002')
    expect(featureOf(b, 'TASK-004')).toBe(BASE)
    expect(featureOf(b, 'TASK-999')).toBeUndefined()
  })

  test('a feature works on its own branch, or on the PRD’s when it has none or stays the old way', () => {
    const work = { branch: 'crew/prd', features: { 'PRD-001': { branch: 'crew/prd-prd-001' }, 'PRD-002': { branch: 'crew/prd-prd-002', legacy: '衝突' } } }
    expect(branchFor(work, 'PRD-001')).toBe('crew/prd-prd-001')
    expect(branchFor(work, 'PRD-002')).toBe('crew/prd')
    expect(branchFor(work, 'PRD-003')).toBe('crew/prd')
    expect(branchFor(work, undefined)).toBe('crew/prd')
    expect(branchFor({ branch: 'crew/prd' }, 'PRD-001')).toBe('crew/prd')
  })

  test('a feature with no branch of its own yet is on the shared tasks’ branch, unless it waits on the PRD’s', () => {
    const work = { branch: 'crew/prd', features: { [BASE]: { branch: 'crew/prd-base' }, 'PRD-001': { branch: 'crew/prd-prd-001' } } }
    expect(branchFor(work, 'PRD-002')).toBe('crew/prd-base')
    expect(branchFor({ ...work, split: { pending: ['PRD-002'] } }, 'PRD-002')).toBe('crew/prd')
    expect(branchFor({ branch: 'crew/prd', features: {} }, 'PRD-002')).toBe('crew/prd')
  })

  test('the PRD’s run covers each branch a feature is on, and the PRD’s own while one stays there', () => {
    const b = board()
    expect(testedBranchesOf(b, { branch: 'crew/prd' })).toEqual([])
    expect(testedBranchesOf(b, { branch: 'crew/prd', features: {} })).toEqual([])
    expect(testedBranchesOf(b, { branch: 'crew/prd', features: { 'PRD-001': { branch: 'crew/prd-prd-001' } } })).toEqual(['crew/prd-prd-001'])
    // PRD-002 has none of its own: on the shared tasks', which is tested for it.
    expect(testedBranchesOf(b, { branch: 'crew/prd', features: { [BASE]: { branch: 'crew/prd-base' }, 'PRD-001': { branch: 'crew/prd-prd-001' } } })).toEqual(['crew/prd-prd-001', 'crew/prd-base'])
    expect(testedBranchesOf(b, { branch: 'crew/prd', features: { 'PRD-001': { branch: 'crew/prd-prd-001' }, 'PRD-002': { branch: 'crew/prd-prd-002', legacy: '衝突' } } })).toEqual(['crew/prd-prd-001', 'crew/prd'])
  })
})

describe('splitting a PRD’s branch into its features’', () => {
  test('reads the branch’s commits, oldest first, with their parents', () => {
    const log = [`${sha(1)}\t${sha(0)}\tTASK-001: 方案頁`, `${sha(2)}\t${sha(1)} ${sha(9)}\tcrew: 合回 TASK-003`, '', 'not a commit'].join('\n')
    expect(mainlineOf(log)).toEqual([
      { sha: sha(1), parents: [sha(0)], subject: 'TASK-001: 方案頁' },
      { sha: sha(2), parents: [sha(1), sha(9)], subject: 'crew: 合回 TASK-003' },
    ])
  })

  test('crew’s merges back and the full-stack’s own commits go to their tasks’ features, in order; shared ones to the base', () => {
    const plan = planSplit(
      [
        { sha: sha(1), parents: [sha(0), sha(11)], subject: 'crew: 合回 TASK-004' },
        { sha: sha(2), parents: [sha(1)], subject: 'TASK-001: 方案頁' },
        { sha: sha(3), parents: [sha(2), sha(13)], subject: 'crew: 合回 TASK-003' },
        { sha: sha(4), parents: [sha(3)], subject: '[TASK-002] 方案 API' },
      ],
      board(),
    )
    expect(plan).toEqual({
      moves: {
        [BASE]: [{ sha: sha(1), merge: true }],
        'PRD-001': [
          { sha: sha(2), merge: false },
          { sha: sha(4), merge: false },
        ],
        'PRD-002': [{ sha: sha(3), merge: true }],
      },
      legacy: {},
    })
  })

  test('a commit for tasks of two features keeps both on the old way, all their commits with them; the others move', () => {
    const plan = planSplit(
      [
        { sha: sha(1), parents: [sha(0)], subject: 'TASK-001: 方案頁' },
        { sha: sha(2), parents: [sha(1)], subject: 'TASK-002, TASK-003：方案 API 和搜尋' },
        { sha: sha(3), parents: [sha(2)], subject: 'TASK-004: 登入' },
      ],
      board(),
    )
    expect(plan.moves).toEqual({ [BASE]: [{ sha: sha(3), merge: false }] })
    expect(Object.keys(plan.legacy).sort()).toEqual(['PRD-001', 'PRD-002'])
    expect(plan.legacy['PRD-001']).toContain(sha(2).slice(0, 7))
    expect(plan.whole).toBeUndefined()
  })

  test('a commit for no task, or for a task not on the board, keeps the whole PRD on the old way', () => {
    const none = planSplit(
      [
        { sha: sha(1), parents: [sha(0)], subject: 'TASK-001: 方案頁' },
        { sha: sha(2), parents: [sha(1)], subject: 'fix typo' },
      ],
      board(),
    )
    expect(none.moves).toEqual({})
    expect(none.whole).toContain('fix typo')
    const gone = planSplit([{ sha: sha(1), parents: [sha(0), sha(5)], subject: 'crew: 合回 TASK-999' }], board())
    expect(gone.whole).toContain('TASK-999')
    // A merge that is not crew's merge back is no task's either, though its subject names one.
    const theirs = planSplit([{ sha: sha(1), parents: [sha(0), sha(5)], subject: 'TASK-001: merge main' }], board())
    expect(theirs.whole).toBeDefined()
  })

  test('a commit for a shared task and a feature’s keeps the whole PRD on the old way: no feature’s branch could hold the shared work', () => {
    const plan = planSplit(
      [
        { sha: sha(1), parents: [sha(0)], subject: 'TASK-003: 搜尋頁' },
        { sha: sha(2), parents: [sha(1)], subject: 'TASK-001, TASK-004：方案頁和登入' },
      ],
      board(),
    )
    expect(plan.moves).toEqual({})
    expect(plan.whole).toMatch(/共用基礎（station base）和 PRD-001/)
  })

  test('a branch with nothing on it moves nothing', () => {
    expect(planSplit([], board())).toEqual({ moves: {}, legacy: {} })
  })
})

describe('where a feature’s card says it is', () => {
  test('on a branch of its own, or on the PRD’s with why; a PRD on its branch alone says nothing', () => {
    const work = {
      branch: 'crew/prd',
      features: { 'PRD-001': { branch: 'crew/prd-prd-001', clash: '衝突' }, 'PRD-002': { branch: 'crew/prd-prd-002', legacy: '一個 commit 同時做了兩個功能' } },
      split: { pending: ['PRD-003'] },
    }
    expect(branchCard(work, 'PRD-001')).toEqual({ name: 'crew/prd-prd-001', own: true, clash: '衝突' })
    expect(branchCard(work, 'PRD-002')).toEqual({ name: 'crew/prd', own: false, why: '一個 commit 同時做了兩個功能' })
    expect(branchCard(work, 'PRD-003')).toMatchObject({ name: 'crew/prd', own: false, why: expect.stringContaining('還沒把它搬到自己的分支') })
    // The shared work that could not be taken into the PRD's branch says so on the cards of those on it.
    expect(branchCard({ ...work, split: { pending: ['PRD-003'], clash: '有衝突' } }, 'PRD-002')).toMatchObject({ own: false, clash: '有衝突' })
    // One with no branch of its own (all of its tasks shared ones) is on theirs.
    expect(branchCard({ branch: 'crew/prd', features: { [BASE]: { branch: 'crew/prd-base' } } }, 'PRD-001')).toEqual({ name: 'crew/prd-base', own: true })
    expect(branchCard({ branch: 'crew/prd', split: { whole: '有不屬於任務的 commit' } }, 'PRD-001')).toEqual({ name: 'crew/prd', own: false, why: '有不屬於任務的 commit' })
    expect(branchCard({ branch: 'crew/prd' }, 'PRD-001')).toBeUndefined()
    expect(branchCard(undefined, 'PRD-001')).toBeUndefined()
  })
})
