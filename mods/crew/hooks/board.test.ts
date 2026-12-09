import { describe, expect, test } from 'claude-code/testing'

import { applyOps, approvedNow, askedOf, boardIndex, casesRead, casesWithin, criteriaOf, featureHolding, notFoundSaid, designsOf, g6Split, gateG1, gateG2, gateG3, gateG4, gateG5, gateG6, isTracker, liveCasesOf, liveTasksOf, madeByCrew, newTracker, parseOps, prefixesFrom, renderBoard, tasksOf, tipOf, trackerProblem, withEmptyLists } from './board'
import type { Op, Tracker } from './board'
import { fingerprint } from './prd'

const CTX = { by: 'pm', today: '2026-10-15', prefixes: { feature: 'PRD-', testCase: 'TC-' } } as const

const run = (tracker: Tracker, ops: readonly Op[], by: string = 'pm') => applyOps(tracker, ops, { ...CTX, by })

const withTwoFeatures = (): Tracker => {
  const r = run(newTracker('shop'), [
    { op: 'add_feature', title: '方案選擇', summary: '使用者選月繳方案' },
    { op: 'add_feature', title: '取消訂閱', summary: '取消後用到期末' },
    { op: 'add_criterion', feature: 'PRD-001', text: '可以選月繳方案' },
    { op: 'add_criterion', feature: 'PRD-002', text: '取消後仍可使用到期末' },
    { op: 'add_criterion', feature: 'PRD-002', text: '到期當天取消立即生效' },
  ])
  if (!r.ok) throw new Error(r.errors.join('; '))
  return r.tracker
}

describe('newTracker', () => {
  test('has every field the strict schema requires', () => {
    const t = newTracker('shop')
    for (const key of ['schema_version', 'project', 'mode', 'source_of_truth', 'acceptance_policy', 'summary', 'prd_items']) {
      expect(t).toHaveProperty(key)
    }
    expect(t.mode).toBe('local-only')
    expect(t.source_of_truth).toBe('repo-json')
    expect((t.acceptance_policy as { verified_requires: string[] }).verified_requires).toContain('automated_tests_passed')
    for (const key of ['total_prds', 'verified_prds', 'partial_prds', 'blocked_prds', 'not_covered_prds', 'total_test_cases']) {
      expect(t.summary).toHaveProperty(key)
    }
  })
})

describe('isTracker', () => {
  test('takes a board crew writes, new or worked on', () => {
    expect(isTracker(newTracker('shop'))).toBe(true)
    const worked = withTwoFeatures()
    const r = run(worked, [{ op: 'add_test_case', criteria: ['AC-001'], title: 't', steps: ['s'], expected: 'e' }], 'qa')
    if (!r.ok) throw new Error(r.errors.join('; '))
    expect(isTracker(r.tracker)).toBe(true)
    expect(isTracker(JSON.parse(JSON.stringify({ ...r.tracker, decisions: undefined })))).toBe(true)
  })

  test('takes no other file named prd-tracker.json: one without features, or with features crew cannot read', () => {
    // Another tool's tracker: criteria, modules and decisions of its own, and no prd_items.
    expect(isTracker({ project: 'p', acceptance_criteria: [{ id: 'AC-1', text: 't' }], modules: [], decisions: [{ date: '2026-08-01', topic: 't' }] })).toBe(false)
    for (const v of [null, [], 'board', 3]) expect(isTracker(v)).toBe(false)
    const base = newTracker('shop')
    const item = withTwoFeatures().prd_items[0]
    expect(isTracker({ ...base, prd_items: {} })).toBe(false)
    expect(isTracker({ ...base, decisions: {} })).toBe(false)
    expect(isTracker({ ...base, decisions: [null] })).toBe(false)
    expect(isTracker({ ...base, prd_items: [null] })).toBe(false)
    expect(isTracker({ ...base, prd_items: [{ ...item, id: 1 }] })).toBe(false)
    expect(isTracker({ ...base, prd_items: [{ ...item, title: undefined }] })).toBe(false)
    expect(isTracker({ ...base, prd_items: [{ ...item, acceptance_criteria: 'AC-001' }] })).toBe(false)
    expect(isTracker({ ...base, prd_items: [{ ...item, acceptance_criteria: [{ id: 'AC-001' }] }] })).toBe(false)
    expect(isTracker({ ...base, prd_items: [{ ...item, test_cases: undefined }] })).toBe(false)
    expect(isTracker({ ...base, prd_items: [{ ...item, test_cases: [{ title: 'no id' }] }] })).toBe(false)
    expect(isTracker({ ...base, prd_items: [{ ...item, test_cases: [{ id: 'TC-001', acceptance_criteria: 'AC-001' }] }] })).toBe(false)
  })
})

describe('trackerProblem', () => {
  test('tells another tool’s file from a board with a part crew cannot read, and names that part', () => {
    expect(trackerProblem(newTracker('shop'))).toBeUndefined()
    expect(trackerProblem({ project: 'p', modules: [] })).toEqual({ isOther: true, why: '沒有 prd_items 清單' })
    expect(trackerProblem([])).toEqual({ isOther: true, why: '沒有 prd_items 清單' })
    const board = withTwoFeatures()
    const [first, second] = board.prd_items
    if (first === undefined || second === undefined) throw new Error('two features')
    const { test_cases: _, ...noCases } = second
    expect(trackerProblem({ ...board, prd_items: [first, noCases] })).toEqual({ isOther: false, why: 'PRD-002 的 test_cases 不是清單' })
    expect(trackerProblem({ ...board, prd_items: [first, { ...second, acceptance_criteria: [3] }] })).toEqual({ isOther: false, why: 'PRD-002 的 acceptance_criteria 有讀不懂的項目' })
    expect(trackerProblem({ ...board, prd_items: [first, { ...second, test_cases: [{}] }] })).toEqual({ isOther: false, why: 'PRD-002 的 test_cases 有讀不懂的項目' })
    expect(trackerProblem({ ...board, prd_items: [first, { ...second, title: 2 }] })).toEqual({ isOther: false, why: 'PRD-002 沒有 title' })
    expect(trackerProblem({ ...board, prd_items: [first, { ...second, id: 2 }] })).toEqual({ isOther: false, why: 'prd_items 第 2 項沒有 id' })
    expect(trackerProblem({ ...board, prd_items: [first, 'x'] })).toEqual({ isOther: false, why: 'prd_items 第 2 項不是物件' })
    expect(trackerProblem({ ...board, decisions: 'x' })).toEqual({ isOther: false, why: 'decisions 不是清單' })
    expect(trackerProblem({ ...board, decisions: [{ id: 'DEC-001' }, null] })).toEqual({ isOther: false, why: 'decisions 有空的項目' })
    // A decision written as a line of text has no fields to read, and is no problem.
    expect(trackerProblem({ ...board, decisions: ['先只做月繳', { id: 'DEC-001' }] })).toBeUndefined()
    // A long id is cut, so the reason stays one line.
    expect(trackerProblem({ ...board, prd_items: [{ ...first, id: 'P'.repeat(80), title: 1 }] })?.why).toBe(`${'P'.repeat(40)}… 沒有 title`)
  })
})

describe('withEmptyLists', () => {
  test('reads a feature missing its criteria or test case list as having none', () => {
    const board = withTwoFeatures()
    const [first, second] = board.prd_items
    if (first === undefined || second === undefined) throw new Error('two features')
    const { test_cases: _, ...noCases } = second
    const { acceptance_criteria: __, ...noCriteria } = first
    const read = withEmptyLists({ ...board, prd_items: [noCriteria, noCases] }) as Tracker
    expect(read.prd_items.map(i => [i.acceptance_criteria, i.test_cases.length])).toEqual([[[], 0], [second.acceptance_criteria, 0]])
    expect(trackerProblem(read)).toBeUndefined()
  })

  test('leaves a list of the wrong type, a whole board and another tool’s file as they are', () => {
    const board = withTwoFeatures()
    expect(withEmptyLists(board)).toBe(board)
    const wrong = { ...board, prd_items: board.prd_items.map(i => ({ ...i, test_cases: 'TC-001' })) }
    expect(withEmptyLists(wrong)).toEqual(wrong)
    expect(trackerProblem(withEmptyLists(wrong))?.why).toBe('PRD-001 的 test_cases 不是清單')
    const other = { project: 'p', modules: [] }
    expect(withEmptyLists(other)).toBe(other)
    expect(withEmptyLists({ ...board, prd_items: [null] })).toEqual({ ...board, prd_items: [null] })
  })
})

describe('prefixesFrom', () => {
  test('reads the id prefixes a project schema requires', () => {
    const schema = {
      $defs: {
        prd_item: { properties: { id: { type: 'string', pattern: '^PRD-' } } },
        test_case: { properties: { id: { type: 'string', pattern: '^SMK-' } } },
      },
    }
    expect(prefixesFrom(schema)).toEqual({ feature: 'PRD-', testCase: 'SMK-' })
  })

  test('falls back to PRD- and TC- without a schema or a pattern', () => {
    expect(prefixesFrom(undefined)).toEqual({ feature: 'PRD-', testCase: 'TC-' })
    expect(prefixesFrom({ $defs: { test_case: { properties: { id: { pattern: '.*' } } } } })).toEqual({ feature: 'PRD-', testCase: 'TC-' })
  })
})

describe('applyOps', () => {
  test('adds features with every required prd_item field, numbered in order', () => {
    const t = withTwoFeatures()
    expect(t.prd_items.map(i => i.id)).toEqual(['PRD-001', 'PRD-002'])
    const item = t.prd_items[0]
    for (const key of ['id', 'title', 'status', 'priority', 'summary', 'acceptance_criteria', 'test_cases', 'tasks', 'gaps']) {
      expect(item).toHaveProperty(key)
    }
    expect(item?.status).toBe('planned')
    expect(item?.priority).toBe('P1')
  })

  test('keeps criteria as strings with a stable id, numbered across features', () => {
    const t = withTwoFeatures()
    expect(t.prd_items[1]?.acceptance_criteria).toEqual(['[AC-002] 取消後仍可使用到期末', '[AC-003] 到期當天取消立即生效'])
    expect(criteriaOf(t.prd_items[1]!).map(c => c.id)).toEqual(['AC-002', 'AC-003'])
  })

  test('adds a test case with every required field, linked to its criteria', () => {
    const r = run(withTwoFeatures(), [
      { op: 'add_test_case', criteria: ['AC-002', 'AC-003'], title: '取消後到期前仍可登入', steps: ['取消訂閱', '登入'], expected: '仍可使用' },
    ], 'qa')
    expect(r.ok).toBe(true)
    if (!r.ok) return
    const tc = r.tracker.prd_items[1]?.test_cases[0]
    for (const key of ['id', 'status', 'use_cases', 'types', 'role', 'fixture', 'steps', 'expected', 'automated_status', 'manual_status', 'evidence']) {
      expect(tc).toHaveProperty(key)
    }
    expect(tc?.id).toBe('TC-001')
    expect(tc?.acceptance_criteria).toEqual(['AC-002', 'AC-003'])
    expect(tc?.automated_status).toBe('not_run')
    expect(tc?.manual_status).toBe('pending')
    expect(r.results[0]).toEqual({ op: 'add_test_case', id: 'TC-001' })
  })

  test('uses the project’s test case prefix', () => {
    const r = applyOps(withTwoFeatures(), [{ op: 'add_test_case', criteria: ['AC-001'], title: 't', steps: ['s'], expected: 'e' }], {
      ...CTX,
      by: 'qa',
      prefixes: { feature: 'PRD-', testCase: 'SMK-' },
    })
    expect(r.ok && r.tracker.prd_items[0]?.test_cases[0]?.id).toBe('SMK-001')
  })

  test('changes nothing when one op is invalid, and says which', () => {
    const before = withTwoFeatures()
    const r = run(before, [
      { op: 'add_criterion', feature: 'PRD-001', text: '可以改成年繳' },
      { op: 'add_criterion', feature: 'PRD-009', text: '不存在的功能' },
      { op: 'add_criterion', feature: 'PRD-001', text: '  ' },
    ])
    expect(r.ok).toBe(false)
    if (r.ok) return
    expect(r.errors.join('\n')).toMatch(/PRD-009/)
    expect(r.errors.join('\n')).toMatch(/空白/)
    expect(before.prd_items[0]?.acceptance_criteria).toEqual(['[AC-001] 可以選月繳方案'])

    const qa = run(before, [
      { op: 'add_test_case', criteria: ['AC-001'], title: 't', steps: ['s'], expected: 'e' },
      { op: 'add_test_case', criteria: ['AC-404'], title: 't', steps: ['s'], expected: 'e' },
      { op: 'add_test_case', criteria: [], title: 't', steps: ['s'], expected: 'e' },
      { op: 'add_test_case', criteria: ['AC-001'], title: 't', steps: [], expected: 'e' },
    ], 'qa')
    expect(qa.ok).toBe(false)
    if (qa.ok) return
    expect(qa.errors.join('\n')).toMatch(/AC-404/)
    expect(qa.errors.join('\n')).toMatch(/沒有指定/)
    expect(qa.errors.join('\n')).toMatch(/步驟或預期結果/)
    expect(before.prd_items[0]?.test_cases).toEqual([])
  })

  test('drops a criterion out of scope and records the decision', () => {
    const r = run(withTwoFeatures(), [{ op: 'drop_criterion', id: 'AC-003', reason: '到期當天取消移到 v1.1' }])
    expect(r.ok).toBe(true)
    if (!r.ok) return
    expect(r.tracker.prd_items[1]?.acceptance_criteria).toEqual(['[AC-002] 取消後仍可使用到期末'])
    const dec = (r.tracker.decisions as { id: string; criteria?: string; decision: string; date: string }[]).at(-1)
    expect(dec).toMatchObject({ id: 'DEC-001', criteria: 'AC-003', date: '2026-10-15' })
    expect(dec?.decision).toMatch(/AC-003/)
    expect(dec?.decision).toMatch(/v1\.1/)
  })

  test('drops a feature out of scope without deleting it', () => {
    const r = run(withTwoFeatures(), [{ op: 'drop_feature', id: 'PRD-001', reason: '年繳移到 v1.1' }])
    expect(r.ok).toBe(true)
    if (!r.ok) return
    expect(r.tracker.prd_items[0]?.crew_dropped).toBe('年繳移到 v1.1')
    expect(gateG1(r.tracker).total).toBe(1)
  })

  test('recomputes the summary counts and keeps fields it does not own', () => {
    const t = { ...newTracker('shop'), summary: { current_focus: '訂閱', total_prds: 0 } } as Tracker
    const r = run(t, [{ op: 'add_feature', title: 'a', summary: 's' }])
    expect(r.ok && r.tracker.summary).toMatchObject({ current_focus: '訂閱', total_prds: 1, total_test_cases: 0, partial_prds: 0 })
  })

  test('only lets each role make its own kind of change', () => {
    const qa = run(withTwoFeatures(), [{ op: 'add_feature', title: 'x', summary: 'y' }], 'qa')
    expect(qa.ok).toBe(false)
    if (!qa.ok) expect(qa.errors[0]).toMatch(/QA/)
    const pm = run(withTwoFeatures(), [{ op: 'add_test_case', criteria: ['AC-001'], title: 't', steps: ['s'], expected: 'e' }], 'pm')
    expect(pm.ok).toBe(false)
  })
})

describe('applyOps errors', () => {
  test('says what is missing for each kind of op', () => {
    const t = withTwoFeatures()
    const cases: [Op, RegExp][] = [
      [{ op: 'add_feature', title: ' ', summary: '' }, /標題是空白/],
      [{ op: 'drop_criterion', id: 'AC-404', reason: 'x' }, /找不到驗收條件 AC-404/],
      [{ op: 'drop_feature', id: 'PRD-404', reason: 'x' }, /找不到功能 PRD-404/],
      [{ op: 'link_requirements', feature: 'PRD-404', requirements: ['R-abc123'] }, /找不到功能 PRD-404/],
      [{ op: 'link_requirements', feature: 'PRD-001', requirements: [] }, /沒有指定 PRD 需求編號/],
      [{ op: 'link_requirements', feature: 'PRD-001', requirements: ['登入'] }, /不是 PRD 需求編號/],
      [{ op: 'drop_requirement', id: ' ', reason: 'x' }, /沒有指定 PRD 需求編號/],
      [{ op: 'drop_requirement', id: 'PRD-001', reason: 'x' }, /不是 PRD 需求編號/],
    ]
    for (const [op, message] of cases) {
      const r = run(t, [op])
      expect(r.ok).toBe(false)
      if (!r.ok) expect(r.errors[0]).toMatch(message)
    }
  })

  test('takes no source of a new feature that is not a PRD requirement’s id, as link_requirements takes none, and changes nothing', () => {
    const t = withTwoFeatures()
    for (const sources of [['需求 3'], ['R-1'], ['R-abc123', 'R-ABC12G'], ['']]) {
      const r = run(t, [{ op: 'add_criterion', feature: 'PRD-001', text: '同一批的另一筆' }, { op: 'add_feature', title: '匯出', summary: '', sources }])
      expect(r.ok).toBe(false)
      if (!r.ok) expect(r.errors).toEqual([`add_feature：${sources.find(s => !/^R-[0-9a-f]{6}$/.test(s))} 不是 PRD 需求編號（R-…）`])
    }
    // The board is as it was: the batch's other op did not go in either.
    expect(t.prd_items.map(i => i.title)).toEqual(['方案選擇', '取消訂閱'])
    expect(criteriaOf(t.prd_items[0]!).map(c => c.text)).toEqual(['可以選月繳方案'])
    // Ids of the right form go in as before, whether or not a PRD holds them; so does a feature with no source.
    const ok = run(t, [{ op: 'add_feature', title: '匯出', summary: '', sources: ['R-abc123', 'R-def456', 'R-abc123'] }, { op: 'add_feature', title: '匯入', summary: '' }])
    expect(ok.ok).toBe(true)
    if (ok.ok) expect(ok.tracker.prd_items.slice(2).map(i => i.source_refs)).toEqual([['R-abc123', 'R-def456'], []])
  })

  test('lets only the PM link or drop PRD requirements', () => {
    for (const op of [
      { op: 'link_requirements', feature: 'PRD-001', requirements: ['R-abc123'] },
      { op: 'drop_requirement', id: 'R-abc123', reason: 'x' },
    ] as Op[]) {
      const r = run(withTwoFeatures(), [op], 'qa')
      expect(r.ok).toBe(false)
      if (!r.ok) expect(r.errors[0]).toMatch(new RegExp(`QA 不能做 ${op.op}`))
    }
  })

  test('linking a requirement the PM dropped takes the drop back', () => {
    const r = run(withTwoFeatures(), [
      { op: 'drop_requirement', id: 'R-abc123', reason: '下一版' },
      { op: 'link_requirements', feature: 'PRD-001', requirements: ['R-abc123'] },
    ])
    expect(r.ok && (r.tracker.decisions?.at(-1) as { status: string }).status).toBe('superseded')
  })

  test('refuses every op from a role it does not know', () => {
    const r = run(withTwoFeatures(), [{ op: 'add_feature', title: 'x', summary: 'y' }], 'designer')
    expect(r.ok).toBe(false)
    if (!r.ok) expect(r.errors[0]).toMatch(/designer 不能做 add_feature/)
  })

  test('numbers decisions after the highest one in use', () => {
    const t = { ...withTwoFeatures(), decisions: [{ id: 'DEC-007', decision: '舊的' }, { note: 'no id' }] } as Tracker
    const r = run(t, [{ op: 'drop_criterion', id: 'AC-001', reason: '移到下一版' }])
    expect(r.ok && (r.tracker.decisions?.at(-1) as { id: string }).id).toBe('DEC-008')
  })

  test('numbers decisions after ids taken elsewhere, such as decisions kept only in memory', () => {
    const r = applyOps(withTwoFeatures(), [{ op: 'drop_criterion', id: 'AC-001', reason: '移到下一版' }], { ...CTX, taken: ['DEC-011', 'MEM-020'] })
    expect(r.ok && (r.tracker.decisions?.at(-1) as { id: string }).id).toBe('DEC-012')
  })

  test('starts a decisions list on a board that has none', () => {
    const { decisions: _, ...rest } = withTwoFeatures()
    const r = run(rest as Tracker, [{ op: 'drop_feature', id: 'PRD-002', reason: '下一版' }])
    expect(r.ok && r.tracker.decisions).toHaveLength(1)
  })
})

describe('prefixesFrom, other spellings', () => {
  test('reads draft-07 definitions too', () => {
    expect(prefixesFrom({ definitions: { prd_item: { properties: { id: { pattern: '^FEAT-' } } } } })).toEqual({ feature: 'FEAT-', testCase: 'TC-' })
  })
})

describe('gates', () => {
  test('G1 counts features that have criteria, leaving out dropped ones', () => {
    const r = run(withTwoFeatures(), [{ op: 'add_feature', title: '帳單', summary: '發票' }])
    expect(r.ok).toBe(true)
    if (!r.ok) return
    const g = gateG1(r.tracker)
    expect(g).toMatchObject({ covered: 2, total: 3 })
    expect(g.gaps).toEqual([{ id: 'PRD-003', title: '帳單' }])
  })

  test('G4 lists criteria with no test case', () => {
    const r = run(withTwoFeatures(), [{ op: 'add_test_case', criteria: ['AC-002'], title: 't', steps: ['s'], expected: 'e' }], 'qa')
    expect(r.ok).toBe(true)
    if (!r.ok) return
    const g = gateG4(r.tracker)
    expect(g).toMatchObject({ covered: 1, total: 3 })
    expect(g.gaps.map(gap => gap.id)).toEqual(['AC-001', 'AC-003'])
    expect(g.gaps[0]).toMatchObject({ title: '可以選月繳方案', feature: 'PRD-001' })
  })

  test('reads criteria written as plain strings or as id and text objects', () => {
    const t = {
      ...newTracker('legacy'),
      prd_items: [
        {
          id: 'PRD-DISCORD',
          title: 'Discord',
          status: 'partial',
          priority: 'P0',
          summary: '',
          acceptance_criteria: [{ id: 'AC-DISCORD-001', text: '可以綁定' }, '沒有編號的條件'],
          test_cases: [{ id: 'TC-1', status: 'verified', acceptance_criteria: ['AC-DISCORD-001'] }],
          tasks: [],
          gaps: [],
        },
      ],
    } as unknown as Tracker
    const ids = criteriaOf(t.prd_items[0]!).map(c => c.id)
    expect(ids).toEqual(['AC-DISCORD-001', 'PRD-DISCORD#2'])
    expect(gateG4(t)).toMatchObject({ covered: 1, total: 2 })
  })
})

describe('ids after a drop', () => {
  test('a new criterion never takes the id of one that was dropped', () => {
    const covered = run(withTwoFeatures(), [{ op: 'add_test_case', criteria: ['AC-003'], title: 't', steps: ['s'], expected: 'e' }], 'qa')
    if (!covered.ok) throw new Error('setup')
    const dropped = run(covered.tracker, [{ op: 'drop_criterion', id: 'AC-003', reason: '下一版' }])
    if (!dropped.ok) throw new Error('drop')
    const added = run(dropped.tracker, [{ op: 'add_criterion', feature: 'PRD-001', text: '新的條件' }])
    expect(added.ok && added.results[0]?.id).toBe('AC-004')
    // The old test case still points at AC-003; the new criterion is a gap.
    expect(added.ok && gateG4(added.tracker).gaps.map(g => g.id)).toContain('AC-004')
  })

  test('a criterion dropped before any test case covered it keeps its id too', () => {
    const dropped = run(withTwoFeatures(), [{ op: 'drop_criterion', id: 'AC-003', reason: '下一版' }])
    if (!dropped.ok) throw new Error('drop')
    const added = run(dropped.tracker, [{ op: 'add_criterion', feature: 'PRD-001', text: '新的' }])
    expect(added.ok && added.results[0]?.id).toBe('AC-004')
  })

  test('a criterion only a test case still points at keeps its id', () => {
    const t = withTwoFeatures()
    const covered = run(t, [{ op: 'add_test_case', criteria: ['AC-003'], title: 't', steps: ['s'], expected: 'e' }], 'qa')
    if (!covered.ok) throw new Error('setup')
    const removed = covered.tracker
    const item = removed.prd_items[1]
    if (item === undefined) throw new Error('setup')
    item.acceptance_criteria = item.acceptance_criteria.slice(0, 1)
    const added = run(removed, [{ op: 'add_criterion', feature: 'PRD-001', text: '新的' }])
    expect(added.ok && added.results[0]?.id).toBe('AC-004')
  })

  test('G4 leaves out the criteria of a dropped feature', () => {
    const r = run(withTwoFeatures(), [{ op: 'drop_feature', id: 'PRD-002', reason: '下一版' }])
    expect(r.ok && gateG4(r.tracker).gaps.map(g => g.id)).toEqual(['AC-001'])
  })
})

describe('test case details', () => {
  test('refuses a test case with no steps or a blank expected result', () => {
    const r = run(withTwoFeatures(), [{ op: 'add_test_case', criteria: ['AC-001'], title: 't', steps: [], expected: 'e' }], 'qa')
    expect(r.ok).toBe(false)
    const blank = run(withTwoFeatures(), [{ op: 'add_test_case', criteria: ['AC-001'], title: 't', steps: ['s'], expected: '  ' }], 'qa')
    expect(!blank.ok && blank.errors[0]).toMatch(/步驟或預期結果是空白的/)
  })

  test('keeps the types, role and fixture a test case is given', () => {
    const r = run(withTwoFeatures(), [{ op: 'add_test_case', criteria: ['AC-001'], title: 't', steps: ['s'], expected: 'e', types: ['e2e'], role: '管理員', fixture: '已登入' }], 'qa')
    expect(r.ok && r.tracker.prd_items[0]?.test_cases[0]).toMatchObject({ types: ['e2e'], role: '管理員', fixture: '已登入' })
  })

  test('parseOps says what is wrong with each kind of op', () => {
    const r = parseOps([
      'x',
      { op: 'add_feature', title: 't', priority: 'P9' },
      { op: 'drop_feature', id: 'PRD-001' },
      { op: 'add_test_case', criteria: 'AC-001' },
      { op: 'add_test_case', criteria: ['AC-001'], steps: 's' },
      { op: 'add_test_case', criteria: ['AC-001'], steps: ['s'] },
    ])
    expect(!r.ok && r.error.split('\n')).toEqual([
      '第 1 筆 不是物件',
      '第 2 筆 add_feature 的 priority 要是 P0、P1 或 P2',
      '第 3 筆 drop_feature 缺少 reason',
      '第 4 筆 add_test_case 的 criteria 要是驗收條件編號的陣列',
      '第 5 筆 add_test_case 的 steps 要是字串陣列',
      '第 6 筆 add_test_case 缺少 title 或 expected',
    ])
  })
})

describe('renderBoard, edges', () => {
  test('says when the board is empty or the feature is unknown', () => {
    expect(renderBoard(newTracker('x'))).toBe('看板是空的。')
    expect(renderBoard(withTwoFeatures(), { feature: 'PRD-404' })).toBe('找不到功能 PRD-404。')
  })

  test('marks dropped features and features with no criteria', () => {
    const r = run(withTwoFeatures(), [
      { op: 'drop_feature', id: 'PRD-001', reason: '下一版' },
      { op: 'add_feature', title: '帳單', summary: '' },
    ])
    expect(r.ok).toBe(true)
    if (!r.ok) return
    const text = renderBoard(r.tracker)
    expect(text).toMatch(/PRD-001 方案選擇 — 移出範圍：下一版/)
    expect(text).toMatch(/PRD-003 帳單 \[planned\] ← 還沒有對應的 PRD 需求\n  （還沒有驗收條件）/)
  })
})

describe('renderBoard', () => {
  test('lists features, criteria and test cases compactly with their ids', () => {
    const r = run(withTwoFeatures(), [{ op: 'add_test_case', criteria: ['AC-002'], title: '取消後仍可登入', steps: ['s'], expected: 'e' }], 'qa')
    expect(r.ok).toBe(true)
    if (!r.ok) return
    const text = renderBoard(r.tracker)
    expect(text).toMatch(/PRD-002 取消訂閱/)
    expect(text).toMatch(/AC-002 取消後仍可使用到期末 ← TC-001/)
    expect(text).toMatch(/AC-003 到期當天取消立即生效 ← 沒有 test case/)
  })

  test('shows the PRD requirements each feature answers, and the ones moved out of scope', () => {
    const r = run(withTwoFeatures(), [
      { op: 'link_requirements', feature: 'PRD-001', requirements: ['R-abc123', 'R-def456'] },
      { op: 'drop_requirement', id: 'R-0a0b0c', reason: '下一版' },
    ])
    expect(r.ok).toBe(true)
    if (!r.ok) return
    const text = renderBoard(r.tracker)
    expect(text).toMatch(/PRD-001 .*\[[^\]]+\] ← R-abc123、R-def456/)
    expect(text).toMatch(/PRD-002 .*← 還沒有對應的 PRD 需求/)
    expect(text).toMatch(/移出範圍的 PRD 需求：R-0a0b0c（下一版）/)
  })

  test('narrows to one feature', () => {
    const text = renderBoard(withTwoFeatures(), { feature: 'PRD-001' })
    expect(text).toMatch(/PRD-001/)
    expect(text).not.toMatch(/PRD-002/)
  })

  test('says in a feature’s own read only how to read its test cases, which it names by id', () => {
    const r = run(withTwoFeatures(), [{ op: 'add_test_case', criteria: ['AC-002'], title: '取消後仍可登入', steps: ['取消'], expected: '可以登入' }], 'qa')
    expect(r.ok).toBe(true)
    if (!r.ok) return
    const HOW = '\n  test case 的標題、步驟和預期結果：board_read 的 feature 填 test case 編號（可以用逗號一次填好幾個）'
    expect(renderBoard(r.tracker, { feature: 'PRD-002' })).toMatch(/  AC-002 [^\n]* ← TC-001/)
    expect(renderBoard(r.tracker, { feature: 'PRD-002' })).toContain(HOW)
    expect(renderBoard(r.tracker, { feature: 'PRD-002' })).not.toMatch(/可以登入|取消後仍可登入/)
    expect(renderBoard(r.tracker)).not.toContain(HOW)
    expect(renderBoard(r.tracker, { feature: 'PRD-001' })).not.toContain(HOW)
  })
})

describe('renderBoard focus', () => {
  const LONG = `1. 先確認付款閘道收得到退款通知，收不到就照現有的補丁方式補上，再把通知存進退款紀錄表
2. 退款頁加上狀態欄，顯示退款進度、失敗原因和客服聯絡方式`
  const two = (): Tracker => {
    const tl = run(withTwoFeatures(), [
      { op: 'add_task', feature: 'PRD-002', criteria: ['AC-002'], title: '取消流程', detail: LONG, size: 'M', layer: 'be', touches: ['src/refund.py', 'src/notify.py'] },
      { op: 'add_task', feature: 'PRD-002', criteria: ['AC-003'], title: '到期停用', detail: '排程每天跑一次', size: 'S' },
    ] as Op[], 'techlead')
    if (!tl.ok) throw new Error(tl.errors.join())
    const ui = run(tl.tracker, [{ op: 'add_design', feature: 'PRD-002', title: '取消頁', kind: 'none', body: 'b' }], 'uiux')
    if (!ui.ok) throw new Error(ui.errors.join())
    // TASK-001 has a commit the tech lead asked to change, with notes.
    return { ...ui.tracker, prd_items: ui.tracker.prd_items.map(i => ({ ...i, tasks: tasksOf(i).map(x => (x.id === 'TASK-001' ? ({ ...x, crew_commits: ['abc1234def'], crew_review: { sha: 'abc1234def', verdict: 'changes', notes: '退款紀錄表少了索引' } } as typeof x) : x)) })) }
  }
  const FULL = `  任務 TASK-001 取消流程（M）← AC-002：${LONG} · commit abc1234 · review 要修改：退款紀錄表少了索引 [後端 · 改 src/refund.py、src/notify.py]`
  const SHORT = '  任務 TASK-001 取消流程（M）← AC-002：1. 先確認付款閘道收得到退款通知，收不到就照現有的補丁方式補上，再把通知存進退款紀錄表 2. 退款頁加上狀態欄，顯示退… · commit abc1234 · review 要修改 [後端 · 改 2 個路徑]'
  const NOTE = (focus: string): string => `  （跟 ${focus} 無關的任務只列簡短版：說明只留前 60 字、要改的路徑只寫數量、不列 review 意見。要看全文，board_read 的 feature 填那個任務的編號，或填 PRD-002 讀整個功能）`

  test('gives every task whole in a feature read by its own id', () => {
    const out = renderBoard(two(), { feature: 'PRD-002' })
    expect(out).toContain(FULL)
    expect(out).not.toMatch(/無關的任務只列簡短版/)
  })

  test('gives the task asked for and those serving the criterion asked for whole, the others short', () => {
    const byTask = renderBoard(two(), { feature: 'PRD-002', focus: 'TASK-002' })
    expect(byTask).toContain(SHORT)
    expect(byTask).toContain('  任務 TASK-002 到期停用（S）← AC-003：排程每天跑一次 [還沒分層]')
    expect(byTask).toContain(NOTE('TASK-002'))
    const byCriterion = renderBoard(two(), { feature: 'PRD-002', focus: 'AC-002' })
    expect(byCriterion).toContain(FULL)
    expect(byCriterion).toContain(NOTE('AC-002'))
    // The one asked for is whole even when nothing else is about it.
    expect(renderBoard(two(), { feature: 'PRD-002', focus: 'TASK-001' })).toContain(FULL)
  })

  test('gives every task short in a read by a design’s id, and the design whole', () => {
    const out = renderBoard(two(), { feature: 'PRD-002', focus: 'SCR-001' })
    expect(out).toContain(SHORT)
    expect(out).toContain(NOTE('SCR-001'))
    expect(out).toMatch(/  設計 SCR-001 取消頁（沒有畫面）[^\n]*\n    b/)
  })

  test('runs a short detail’s lines together, so a first line that only leads in is not all it says', () => {
    const t = two()
    const lead = { ...t, prd_items: t.prd_items.map(i => ({ ...i, tasks: tasksOf(i).map(x => (x.id === 'TASK-002' ? { ...x, detail: '照設計稿 SCR-001。\n\n  1. 排程每天跑一次  ' } : x)) })) }
    expect(renderBoard(lead, { feature: 'PRD-002', focus: 'TASK-001' })).toContain('  任務 TASK-002 到期停用（S）← AC-003：照設計稿 SCR-001。 1. 排程每天跑一次 [還沒分層]')
    // A detail of blank lines alone, as only a board edited by hand holds, says nothing.
    const blank = { ...t, prd_items: t.prd_items.map(i => ({ ...i, tasks: tasksOf(i).map(x => (x.id === 'TASK-002' ? { ...x, detail: '\n \n' } : x)) })) }
    expect(renderBoard(blank, { feature: 'PRD-002', focus: 'TASK-001' })).toContain('  任務 TASK-002 到期停用（S）← AC-003 [還沒分層]')
  })

  test('keeps a one-line detail of at most 60 characters as it is, and the whole board as it is', () => {
    const t = two()
    expect(renderBoard(t, { feature: 'PRD-002', focus: 'TASK-001' })).toContain('  任務 TASK-002 到期停用（S）← AC-003：排程每天跑一次 [還沒分層]')
    expect(renderBoard(t, { focus: 'TASK-002' })).toBe(renderBoard(t))
    // One line past 60 characters keeps the first 60.
    const wide = { ...t, prd_items: t.prd_items.map(i => ({ ...i, tasks: tasksOf(i).map(x => (x.id === 'TASK-002' ? { ...x, detail: '排'.repeat(61) } : x)) })) }
    expect(renderBoard(wide, { feature: 'PRD-002', focus: 'TASK-001' })).toContain(`  任務 TASK-002 到期停用（S）← AC-003：${'排'.repeat(60)}… [還沒分層]`)
    const sixty = { ...t, prd_items: t.prd_items.map(i => ({ ...i, tasks: tasksOf(i).map(x => (x.id === 'TASK-002' ? { ...x, detail: '排'.repeat(60) } : x)) })) }
    expect(renderBoard(sixty, { feature: 'PRD-002', focus: 'TASK-001' })).toContain(`  任務 TASK-002 到期停用（S）← AC-003：${'排'.repeat(60)} [還沒分層]`)
  })
})

describe('boardIndex', () => {
  const planned = (): Tracker => {
    const qa = run(withTwoFeatures(), [
      { op: 'add_test_case', criteria: ['AC-002'], title: '取消後仍可登入', steps: ['s'], expected: 'e' },
      { op: 'add_test_case', criteria: ['AC-003'], title: '到期當天', steps: ['s'], expected: 'e' },
    ], 'qa')
    if (!qa.ok) throw new Error(qa.errors.join())
    const tl = run(qa.tracker, [{ op: 'add_task', feature: 'PRD-002', criteria: ['AC-002'], title: '取消流程', detail: '改取消頁', size: 'S' }], 'techlead')
    if (!tl.ok) throw new Error(tl.errors.join())
    return tl.tracker
  }
  const result = (t: Tracker, id: string, value: 'passed' | 'failed'): Tracker => ({
    ...t,
    prd_items: t.prd_items.map(i => ({ ...i, test_cases: i.test_cases.map(c => (c.id === id ? ({ ...c, crew_result: { result: value, sha: 'abc1234', run: 'r1' } } as typeof c) : c)) })),
  })
  /** PRD-002 with what each count must leave out or count once: a dropped task, a dropped design, a decided one, a test case on two of its criteria. */
  const worked = (): Tracker => {
    const qa = run(withTwoFeatures(), [
      { op: 'add_test_case', criteria: ['AC-002', 'AC-003'], title: '取消到期', steps: ['s'], expected: 'e' },
      { op: 'add_test_case', criteria: ['AC-002'], title: '取消', steps: ['s'], expected: 'e' },
    ], 'qa')
    if (!qa.ok) throw new Error(qa.errors.join())
    const tl = run(qa.tracker, [
      { op: 'add_task', feature: 'PRD-002', criteria: ['AC-002'], title: '取消流程', detail: '', size: 'S', layer: 'ui' },
      { op: 'add_task', feature: 'PRD-002', criteria: ['AC-003'], title: '到期', detail: '', size: 'S' },
      { op: 'add_task', feature: 'PRD-002', criteria: ['AC-003'], title: '不做了', detail: '', size: 'S' },
      { op: 'drop_task', id: 'TASK-003', reason: '併進 TASK-002' },
    ] as Op[], 'techlead')
    if (!tl.ok) throw new Error(tl.errors.join())
    const ux = run(tl.tracker, [
      { op: 'add_design', feature: 'PRD-002', title: '取消頁', kind: 'none', body: '確認對話框' },
      { op: 'add_design', feature: 'PRD-002', title: '到期頁', kind: 'none', body: '到期說明' },
      { op: 'add_design', feature: 'PRD-002', title: '舊版', kind: 'none', body: '不用了' },
      { op: 'drop_design', id: 'SCR-003', reason: '不做' },
    ] as Op[], 'uiux')
    if (!ux.ok) throw new Error(ux.errors.join())
    return {
      ...ux.tracker,
      prd_items: ux.tracker.prd_items.map(i => ({
        ...i,
        tasks: tasksOf(i).map(x => (x.id === 'TASK-001' ? { ...x, crew_commits: ['abc1234'], crew_review: { sha: 'abc1234', verdict: 'approve' } } : x)),
        crew_designs: designsOf(i).map(d => (d.id === 'SCR-001' ? { ...d, crew_decision: { verdict: 'approved' } } : d)),
      })),
    } as Tracker
  }

  test('says what the whole would cost and how to read a feature, one line a feature and nothing of its criteria', () => {
    const text = boardIndex(planned(), 12_345)
    const lines = text.split('\n')
    expect(lines[0]).toBe('看板整份約 12K token，太大，這裡只列功能（2 個功能，這份 PRD 的 2 個）：這份 PRD 的一個功能一行，之前那份 PRD 的列在最後。要看驗收條件、test case、任務和設計稿，用 board_read 帶 feature 一次讀一個功能：填功能編號，或其中驗收條件、任務、設計稿的編號；test case 的步驟和預期結果，feature 填 test case 編號（可以用逗號一次填好幾個）。只讀這次工作要用的。')
    expect(lines).toHaveLength(3)
    expect(lines[1]).toBe('PRD-001 方案選擇 [planned] ← 還沒有對應的 PRD 需求 · 驗收條件 1 · test case 0 · 任務 0、還沒有任務的驗收條件 1')
    expect(lines[2]).toBe('PRD-002 取消訂閱 [planned] ← 還沒有對應的 PRD 需求 · 驗收條件 2 · test case 2（通過 0） · 任務 1（review 通過 0、還沒分層 1）、還沒有任務的驗收條件 1')
    expect(text).not.toMatch(/取消後仍可使用到期末|改取消頁|TC-001/)
  })

  test('counts each test case once, and leaves out dropped tasks and designs and the designs decided', () => {
    expect(boardIndex(worked(), 11_000).split('\n')[2]).toBe('PRD-002 取消訂閱 [planned] ← 還沒有對應的 PRD 需求 · 驗收條件 2 · test case 2（通過 0） · 任務 2（review 通過 1、還沒分層 1） · 設計 2（等你核准 1）')
  })

  test('counts passed and failed test cases, and leaves tasks out before any is planned', () => {
    const qa = run(withTwoFeatures(), [
      { op: 'add_test_case', criteria: ['AC-002'], title: '取消後仍可登入', steps: ['s'], expected: 'e' },
      { op: 'add_test_case', criteria: ['AC-003'], title: '到期當天', steps: ['s'], expected: 'e' },
    ], 'qa')
    expect(qa.ok).toBe(true)
    if (!qa.ok) return
    const text = boardIndex(result(result(qa.tracker, 'TC-001', 'passed'), 'TC-002', 'failed'), 20_000)
    expect(text).toMatch(/PRD-002 取消訂閱 \[planned\] ← 還沒有對應的 PRD 需求 · 驗收條件 2 · test case 2（通過 1、沒過 1）$/m)
    // The head says how to read tasks; no feature's line has any before the tech lead plans.
    expect(text.split('\n').slice(1).join('\n')).not.toMatch(/任務/)
  })

  test('marks dropped features with their reasons cut short, designs waiting for the person, the PRD requirements it answers and the ones moved out with their reasons whole', () => {
    const long = '這一版先不做，等使用者回報需要再排進下一份 PRD，也要先確認法務和客服的流程，另外還要等新的設計稿完成。'
    const r = run(planned(), [
      { op: 'drop_feature', id: 'PRD-001', reason: long },
      { op: 'link_requirements', feature: 'PRD-002', requirements: ['R-abc123'] },
      { op: 'drop_requirement', id: 'R-0a0b0c', reason: '不做' },
      { op: 'drop_requirement', id: 'R-0d0e0f', reason: long },
    ])
    expect(r.ok).toBe(true)
    if (!r.ok) return
    const d = run(r.tracker, [{ op: 'add_design', feature: 'PRD-002', title: '取消頁', kind: 'none', body: '只有確認對話框' }], 'uiux')
    expect(d.ok).toBe(true)
    if (!d.ok) return
    const short = `${[...long].slice(0, 40).join('')}…`
    const lines = boardIndex(d.tracker, 30_000).split('\n')
    expect(lines[0]).toMatch(/（1 個功能，這份 PRD 的 1 個）/)
    expect(lines[1]).toBe(`PRD-001 方案選擇 — 移出範圍：${short}`)
    expect(lines[2]).toMatch(/^PRD-002 取消訂閱 \[[^\]]+\] ← R-abc123 · .* · 設計 1（等你核准 1）$/)
    // No read of one feature says why a requirement is out: the list keeps it whole.
    expect(lines[3]).toBe(`移出範圍的 PRD 需求：R-0a0b0c（不做）、R-0d0e0f（${long}）`)
  })

  test('names an earlier PRD’s features together at the end, without their counts or designs', () => {
    const d = run(planned(), [{ op: 'add_design', feature: 'PRD-001', title: '方案頁', kind: 'none', body: '沿用舊版' }], 'uiux')
    expect(d.ok).toBe(true)
    if (!d.ok) return
    const older = { ...d.tracker, crew_prd: { path: 'docs/PRD.md', requirements: [], earlier: [{ path: 'docs/OLD.md', ids: [], features: ['PRD-001'] }] } } as Tracker
    const lines = boardIndex(older, 11_000).split('\n')
    expect(lines[0]).toMatch(/（2 個功能，這份 PRD 的 1 個）/)
    expect(lines).toHaveLength(3)
    expect(lines[1]).toMatch(/^PRD-002 取消訂閱 \[planned\] ← /)
    expect(lines[2]).toBe('之前那份 PRD 的功能 1 個（要看再帶 feature 讀）：PRD-001 方案選擇')
  })
})

const planned2 = (): Tracker => {
  const qa = run(withTwoFeatures(), [{ op: 'add_test_case', criteria: ['AC-002'], title: '取消', steps: ['s'], expected: 'e' }], 'qa')
  if (!qa.ok) throw new Error(qa.errors.join())
  const tl = run(qa.tracker, [{ op: 'add_task', feature: 'PRD-002', criteria: ['AC-002'], title: '取消流程', detail: '', size: 'S' }], 'techlead')
  if (!tl.ok) throw new Error(tl.errors.join())
  return tl.tracker
}

describe('featureHolding', () => {
  test('finds the feature of a feature, criterion, task or design id, and none for a test case’s or an id not on the board', () => {
    const t = (() => {
      const r = run(planned2(), [{ op: 'add_design', feature: 'PRD-002', title: '取消頁', kind: 'none', body: 'b' }], 'uiux')
      if (!r.ok) throw new Error(r.errors.join())
      return r.tracker
    })()
    expect(['PRD-002', 'PRD-001', 'AC-001', 'AC-003', 'TASK-001', 'SCR-001'].map(id => featureHolding(t, id))).toEqual(['PRD-002', 'PRD-001', 'PRD-001', 'PRD-002', 'PRD-002', 'PRD-002'])
    // A test case's id reads the test case itself.
    expect(featureHolding(t, 'TC-001')).toBeUndefined()
    expect(featureHolding(t, 'AC-999')).toBeUndefined()
  })
})

describe('askedOf', () => {
  test('is the one id given without what is around it, else what was given', () => {
    expect(askedOf(' AC-001， ')).toBe('AC-001')
    expect(askedOf('TC-001,TC-001')).toBe('TC-001')
    expect(askedOf(' TC-001, TC-002 ')).toBe('TC-001, TC-002')
    expect(askedOf(' , ')).toBe(',')
  })
})

describe('casesRead', () => {
  const cased = (): Tracker => {
    const qa = run(withTwoFeatures(), [
      { op: 'add_test_case', criteria: ['AC-002', 'AC-003'], title: '取消到期', steps: ['取消', '等到期末'], expected: '到期前可用、到期後停用', fixture: '月繳會員' },
      { op: 'add_test_case', criteria: ['AC-001'], title: '選月繳', steps: ['s'], expected: 'e' },
    ] as Op[], 'qa')
    if (!qa.ok) throw new Error(qa.errors.join())
    // A board edited by hand can leave a test case with no steps or expected result.
    return { ...qa.tracker, prd_items: qa.tracker.prd_items.map(i => ({ ...i, test_cases: i.test_cases.map(c => (c.id === 'TC-002' ? { ...c, steps: [], expected: '' } : c)) })) }
  }

  const said = (t: Tracker, asked: string): string | undefined => casesRead(t, asked)?.map(c => c.text).join('\n')

  test('says each test case in full, given by commas or spaces, with the features and criteria it is for', () => {
    expect(casesRead(cased(), 'TC-001, TC-002 TC-001')?.map(c => c.id)).toEqual(['TC-001', 'TC-002'])
    expect(said(cased(), 'TC-001, TC-002 TC-001')).toBe(
      'TC-001 取消到期（PRD-002 的 test case，覆蓋 AC-002、AC-003）\n  測試資料：月繳會員\n  步驟：\n    1. 取消\n    2. 等到期末\n  預期結果：到期前可用、到期後停用\n' +
        'TC-002 選月繳（PRD-001 的 test case，覆蓋 AC-001）\n  步驟：（沒有寫）\n  預期結果：（沒有寫）',
    )
  })

  test('marks how a test case went, as the board does', () => {
    const t = cased()
    const passed = { ...t, prd_items: t.prd_items.map(i => ({ ...i, test_cases: i.test_cases.map(c => (c.id === 'TC-001' ? ({ ...c, crew_result: { result: 'passed', sha: 'abc1234', run: 'r1' } } as typeof c) : c)) })) }
    expect(said(passed, 'TC-001')).toMatch(/^TC-001 取消到期 ✓（PRD-002 的 test case/)
  })

  test('names the features in the order of the criteria a test case covers, leaving out one moved out of scope', () => {
    const qa = run(withTwoFeatures(), [{ op: 'add_test_case', criteria: ['AC-002', 'AC-001'], title: '取消再選', steps: ['s'], expected: 'e' }], 'qa')
    if (!qa.ok) throw new Error(qa.errors.join())
    expect(said(qa.tracker, 'TC-001')).toMatch(/^TC-001 取消再選（PRD-002、PRD-001 的 test case，覆蓋 AC-002、AC-001）/)
    const out = run(qa.tracker, [{ op: 'drop_feature', id: 'PRD-002', reason: '不做' }])
    if (!out.ok) throw new Error(out.errors.join())
    expect(said(out.tracker, 'TC-001')).toMatch(/^TC-001 取消再選（PRD-001 的 test case，覆蓋/)
  })

  test('says a test case whose features are all out of scope is the one keeping it, out of scope too', () => {
    const qa = run(withTwoFeatures(), [{ op: 'add_test_case', criteria: ['AC-002'], title: '取消', steps: ['s'], expected: 'e' }], 'qa')
    if (!qa.ok) throw new Error(qa.errors.join())
    const out = run(qa.tracker, [{ op: 'drop_feature', id: 'PRD-002', reason: '不做' }])
    if (!out.ok) throw new Error(out.errors.join())
    expect(said(out.tracker, 'TC-001')).toMatch(/^TC-001 取消（PRD-002 的 test case，PRD-002 已移出範圍，覆蓋 AC-002）/)
  })

  test('takes a test case to the feature of a criterion it still covers, not the one keeping it', () => {
    const qa = run(withTwoFeatures(), [{ op: 'add_test_case', criteria: ['AC-001', 'AC-002'], title: '選了再取消', steps: ['s'], expected: 'e' }], 'qa')
    if (!qa.ok) throw new Error(qa.errors.join())
    expect(said(qa.tracker, 'TC-001')).toMatch(/（PRD-001、PRD-002 的 test case/)
    const pm = run(qa.tracker, [{ op: 'drop_criterion', id: 'AC-001', reason: '不做' }])
    if (!pm.ok) throw new Error(pm.errors.join())
    // Kept under PRD-001, which no longer has any criterion it covers.
    expect(pm.tracker.prd_items.find(i => i.id === 'PRD-001')?.test_cases.map(c => c.id)).toEqual(['TC-001'])
    expect(said(pm.tracker, 'TC-001')).toMatch(/（PRD-002 的 test case/)
  })

  test('is none unless every id is a test case’s', () => {
    expect(casesRead(cased(), 'TC-001、AC-001')).toBeUndefined()
    expect(casesRead(cased(), 'PRD-001')).toBeUndefined()
    expect(casesRead(cased(), ' , ')).toBeUndefined()
  })
})

describe('casesWithin', () => {
  const cases = [
    { id: 'TC-001', text: 'a'.repeat(40) },
    { id: 'TC-002', text: 'b'.repeat(40) },
    { id: 'TC-003', text: 'c'.repeat(40) },
  ]
  const cost = (text: string): number => [...text].length

  test('gives them all when they fit', () => {
    expect(casesWithin(cases, 1_000, cost)).toBe(`${'a'.repeat(40)}\n${'b'.repeat(40)}\n${'c'.repeat(40)}`)
    expect(casesWithin(cases, 122, cost)).toBe(`${'a'.repeat(40)}\n${'b'.repeat(40)}\n${'c'.repeat(40)}`)
  })

  test('stops before the one that would pass the budget with the note naming the rest, the note counted', () => {
    // Two texts fit in 120, but not with the note naming the third after them.
    const out = casesWithin(cases, 120, cost)
    expect(out).toBe(`${'a'.repeat(40)}\n\n還有 2 個 test case 這次沒有列（一次讀太多）：TC-002、TC-003。要看再用 board_read 讀，feature 填這些編號。`)
    expect(cost(out)).toBeLessThanOrEqual(120)
    const four = [...cases, { id: 'TC-004', text: 'd'.repeat(40) }]
    expect(casesWithin(four, 161, cost)).toMatch(/^a{40}\nb{40}\n\n還有 2 個 test case 這次沒有列（一次讀太多）：TC-003、TC-004。/)
    expect(cost(casesWithin(four, 161, cost))).toBeLessThanOrEqual(161)
  })

  test('gives the first even when it alone passes the budget', () => {
    expect(casesWithin(cases, 10, cost)).toMatch(/^a{40}\n\n還有 2 個 test case 這次沒有列/)
    expect(casesWithin([], 10, cost)).toBe('')
  })
})

describe('notFoundSaid', () => {
  const cased = (): Tracker => {
    const qa = run(withTwoFeatures(), [{ op: 'add_test_case', criteria: ['AC-001'], title: '選月繳', steps: ['s'], expected: 'e' }], 'qa')
    if (!qa.ok) throw new Error(qa.errors.join())
    return qa.tracker
  }
  const NOT = '看板上沒有這個功能、驗收條件、test case、任務或設計稿（移出範圍的驗收條件不在看板上）。'

  test('says one id is on no feature', () => {
    expect(notFoundSaid(cased(), 'AC-999')).toBe(`找不到 AC-999：${NOT}`)
  })

  test('names, of several ids, those not on the board and those that are not test cases', () => {
    expect(notFoundSaid(cased(), 'TC-001, TC-099')).toBe('找不到 TC-099：看板上沒有這個編號的功能、驗收條件、test case、任務或設計稿（移出範圍的驗收條件不在看板上）。')
    expect(notFoundSaid(cased(), 'TC-098 TC-099')).toMatch(/^找不到 TC-098、TC-099：看板上沒有這些編號的/)
    expect(notFoundSaid(cased(), 'AC-001、PRD-002')).toBe('AC-001、PRD-002 不是 test case：一次填好幾個編號只能都是 test case，功能、驗收條件、任務、設計稿一次讀一個。')
    expect(notFoundSaid(cased(), 'TC-001, AC-001, XX-1')).toBe('找不到 XX-1：看板上沒有這個編號的功能、驗收條件、test case、任務或設計稿（移出範圍的驗收條件不在看板上）。AC-001 不是 test case：一次填好幾個編號只能都是 test case，功能、驗收條件、任務、設計稿一次讀一個。')
  })
})

describe('parseOps', () => {
  test('accepts well-formed ops of every kind', () => {
    const r = parseOps([
      { op: 'add_feature', title: 'a', summary: 's', priority: 'P0' },
      { op: 'add_feature', title: 'b' },
      { op: 'add_criterion', feature: 'PRD-001', text: 't' },
      { op: 'drop_criterion', id: 'AC-001', reason: 'r' },
      { op: 'drop_feature', id: 'PRD-001', reason: 'r' },
      { op: 'add_test_case', criteria: ['AC-001'], title: 't', steps: ['s'], expected: 'e', types: ['manual'], role: 'u', fixture: 'f' },
      { op: 'link_requirements', feature: 'PRD-001', requirements: ['R-abc123'] },
      { op: 'drop_requirement', id: 'R-abc123', reason: 'r' },
      { op: 'add_feature', title: 'c', sources: ['R-abc123'] },
    ])
    expect(r.ok).toBe(true)
    if (r.ok) {
      expect(r.ops).toHaveLength(9)
      expect(r.ops[8]).toEqual({ op: 'add_feature', title: 'c', summary: '', sources: ['R-abc123'] })
      expect(r.ops[1]).toEqual({ op: 'add_feature', title: 'b', summary: '' })
    }
  })

  test('says which op is missing what', () => {
    const r = parseOps([
      { op: 'add_criterion', feature: 'PRD-001' },
      { op: 'add_test_case', criteria: 'AC-001', title: 't', steps: ['s'], expected: 'e' },
      { op: 'teleport' },
      'not an op',
      { op: 'drop_feature', id: 'PRD-001' },
      { op: 'add_feature', title: 'x', priority: 'P9' },
      { op: 'link_requirements', requirements: ['R-abc123'] },
      { op: 'link_requirements', feature: 'PRD-001', requirements: 'R-abc123' },
      { op: 'drop_requirement', id: 'R-abc123' },
      { op: 'add_feature', title: 'y', sources: 'R-abc123' },
    ])
    expect(r.ok).toBe(false)
    if (r.ok) return
    expect(r.error).toMatch(/第 1 筆 add_criterion 缺少 text/)
    expect(r.error).toMatch(/第 2 筆 add_test_case 的 criteria/)
    expect(r.error).toMatch(/第 3 筆.*teleport/)
    expect(r.error).toMatch(/第 4 筆/)
    expect(r.error).toMatch(/第 5 筆 drop_feature 缺少 reason/)
    expect(r.error).toMatch(/第 6 筆 add_feature 的 priority/)
    expect(r.error).toMatch(/第 7 筆 link_requirements 缺少 feature/)
    expect(r.error).toMatch(/第 8 筆 link_requirements 的 requirements/)
    expect(r.error).toMatch(/第 9 筆 drop_requirement 缺少 reason/)
    expect(r.error).toMatch(/第 10 筆 add_feature 的 sources/)
  })

  test('needs a list', () => {
    expect(parseOps({ op: 'add_feature' }).ok).toBe(false)
    expect(parseOps([]).ok).toBe(false)
  })
})

describe('tasks the tech lead breaks the criteria into', () => {
  test('keep only the commit shas a board holds as text', () => {
    const item = { ...withTwoFeatures().prd_items[0], tasks: [{ id: 'TASK-001', title: 'a', crew_commits: 'abc1234' }, { id: 'TASK-002', title: 'b', crew_commits: ['abc1234', 5, null] }, { id: 'TASK-003', title: 'c' }] } as unknown as Tracker['prd_items'][number]
    expect(tasksOf(item).map(t => t.crew_commits)).toEqual([undefined, ['abc1234'], undefined])
  })

  const task = (criteria: string[], title = '方案頁', extra: Record<string, unknown> = {}): Op => ({ op: 'add_task', feature: 'PRD-001', criteria, title, detail: '做方案選擇頁', size: 'M', ...extra }) as Op

  test('land under the feature, numbered, with the criteria they serve', () => {
    const r = run(withTwoFeatures(), [task(['AC-001']), { op: 'add_task', feature: 'PRD-002', criteria: ['AC-002', 'AC-003'], title: '取消流程', detail: '', size: 'L' }], 'techlead')
    expect(r.ok).toBe(true)
    if (!r.ok) return
    expect(tasksOf(r.tracker.prd_items[0]!)).toEqual([{ id: 'TASK-001', title: '方案頁', status: 'planned', acceptance_criteria: ['AC-001'], detail: '做方案選擇頁', size: 'M' }])
    expect(tasksOf(r.tracker.prd_items[1]!).map(t => t.id)).toEqual(['TASK-002'])
  })

  test('say what is wrong with a task', () => {
    const cases: [Op, RegExp][] = [
      [{ ...task(['AC-001']), feature: 'PRD-404' } as Op, /找不到功能 PRD-404/],
      [task([]), /沒有指定.*驗收條件/],
      [task(['AC-002']), /AC-002（在 PRD-002） 不是 PRD-001 的驗收條件/],
      [task(['AC-001'], ' '), /標題是空白的/],
      [task(['AC-001'], 't', { size: 'XXL' }), /size 要是 S、M、L 或 XL/],
      [{ op: 'drop_task', id: 'TASK-404', reason: 'x' }, /找不到任務 TASK-404/],
    ]
    for (const [op, message] of cases) {
      const r = run(withTwoFeatures(), [op], 'techlead')
      expect(r.ok).toBe(false)
      if (!r.ok) expect(r.errors[0]).toMatch(message)
    }
  })

  test('are the tech lead’s alone to add and drop, and the tech lead adds nothing else', () => {
    for (const by of ['pm', 'qa']) {
      const r = run(withTwoFeatures(), [task(['AC-001'])], by)
      expect(r.ok).toBe(false)
    }
    const r = run(withTwoFeatures(), [{ op: 'add_feature', title: 'x', summary: '' }], 'techlead')
    expect(r.ok).toBe(false)
    if (!r.ok) expect(r.errors[0]).toMatch(/Tech lead 不能做 add_feature/)
  })

  test('can be dropped with a reason, which is recorded, and a dropped task keeps its number', () => {
    const r = run(withTwoFeatures(), [task(['AC-001']), { op: 'drop_task', id: 'TASK-001', reason: '併到 TASK-002' }, task(['AC-001'], '方案頁 v2')], 'techlead')
    expect(r.ok).toBe(true)
    if (!r.ok) return
    const tasks = tasksOf(r.tracker.prd_items[0]!)
    expect(tasks.map(t => [t.id, t.crew_dropped])).toEqual([
      ['TASK-001', '併到 TASK-002'],
      ['TASK-002', undefined],
    ])
    expect((r.tracker.decisions?.at(-1) as { decision: string }).decision).toMatch(/TASK-001 移出：併到 TASK-002/)
  })

  test('are refused on a feature out of scope, and shown on the board as dropped once dropped', () => {
    const out = run(withTwoFeatures(), [{ op: 'drop_feature', id: 'PRD-001', reason: '下一版' }])
    expect(out.ok).toBe(true)
    if (!out.ok) return
    const r = run(out.tracker, [task(['AC-001'])], 'techlead')
    expect(r.ok).toBe(false)
    if (!r.ok) expect(r.errors[0]).toMatch(/PRD-001 已經移出範圍/)
    const d = run(withTwoFeatures(), [task(['AC-001']), { op: 'drop_task', id: 'TASK-001', reason: '不做' }], 'techlead')
    expect(d.ok).toBe(true)
    if (!d.ok) return
    const text = renderBoard(d.tracker)
    expect(text).toMatch(/任務 TASK-001 方案頁 — 移出：不做/)
    expect(text).toMatch(/AC-001 可以選月繳方案 ← 沒有 test case · 還沒有任務/)
    // Before any task exists the board shows no task lines.
    expect(renderBoard(withTwoFeatures())).not.toMatch(/任務/)
  })

  test('G3 holds every criterion in scope to a task', () => {
    const r = run(withTwoFeatures(), [task(['AC-001']), { op: 'add_task', feature: 'PRD-002', criteria: ['AC-002'], title: '取消', detail: '', size: 'S' }, { op: 'add_task', feature: 'PRD-002', criteria: ['AC-003'], title: '到期', detail: '', size: 'S' }, { op: 'drop_task', id: 'TASK-003', reason: '不做' }], 'techlead')
    expect(r.ok).toBe(true)
    if (!r.ok) return
    const g3 = gateG3(r.tracker)
    expect([g3.covered, g3.total]).toEqual([2, 3])
    expect(g3.gaps.map(g => g.id)).toEqual(['AC-003'])
    // A feature out of scope asks for no tasks.
    const out = run(r.tracker, [{ op: 'drop_feature', id: 'PRD-002', reason: '下一版' }])
    expect(out.ok && gateG3(out.tracker)).toEqual({ covered: 1, total: 1, gaps: [] })
  })

  test('show on the board under the criteria they serve', () => {
    const r = run(withTwoFeatures(), [task(['AC-001'])], 'techlead')
    expect(r.ok).toBe(true)
    if (!r.ok) return
    const text = renderBoard(r.tracker)
    expect(text).toMatch(/AC-001 可以選月繳方案 ← 沒有 test case · 任務 TASK-001/)
    expect(text).toMatch(/  任務 TASK-001 方案頁（M）← AC-001：做方案選擇頁/)
    expect(text).toMatch(/AC-002 .* · 還沒有任務/)
  })

  test('parse from what the model wrote', () => {
    const ok = parseOps([
      { op: 'add_task', feature: 'PRD-001', criteria: ['AC-001'], title: 't', detail: 'd', size: 'S' },
      { op: 'add_task', feature: 'PRD-001', criteria: ['AC-001'], title: 't' },
      { op: 'drop_task', id: 'TASK-001', reason: 'r' },
    ])
    expect(ok.ok).toBe(true)
    if (ok.ok) expect(ok.ops[1]).toEqual({ op: 'add_task', feature: 'PRD-001', criteria: ['AC-001'], title: 't', detail: '' })
    const bad = parseOps([{ op: 'add_task', criteria: ['AC-001'], title: 't' }, { op: 'add_task', feature: 'PRD-001', criteria: 'AC-001', title: 't' }, { op: 'drop_task', id: 'TASK-001' }])
    expect(bad.ok).toBe(false)
    if (bad.ok) return
    expect(bad.error).toMatch(/第 1 筆 add_task 缺少 feature/)
    expect(bad.error).toMatch(/第 2 筆 add_task 的 criteria/)
    expect(bad.error).toMatch(/第 3 筆 drop_task 缺少 reason/)
  })
})

describe('the review of a task', () => {
  const planned = (): Tracker => {
    const r = run(withTwoFeatures(), [
      { op: 'add_task', feature: 'PRD-001', criteria: ['AC-001'], title: '方案頁', detail: '', size: 'S' },
      { op: 'add_task', feature: 'PRD-002', criteria: ['AC-002', 'AC-003'], title: '取消流程', detail: '', size: 'M' },
    ] as Op[], 'techlead')
    if (!r.ok) throw new Error(r.errors.join())
    return r.tracker
  }
  const mark = (t: Tracker, id: string, fields: Record<string, unknown>): Tracker => ({
    ...t,
    prd_items: t.prd_items.map(i => ({ ...i, tasks: i.tasks.map(x => ((x as { id?: string }).id === id ? { ...(x as object), ...fields } : x)) })),
  })

  test('lists the tasks in the plan by their numbers, TASK-2 before TASK-10', () => {
    const b = planned()
    const renumbered = { ...b, prd_items: b.prd_items.map((i, n) => ({ ...i, tasks: i.tasks.map(x => ({ ...(x as object), id: n === 0 ? 'TASK-10' : 'TASK-2' })) })) } as Tracker
    expect(liveTasksOf(renumbered).map(x => x.id)).toEqual(['TASK-2', 'TASK-10'])
    expect(liveTasksOf(b).map(x => x.id)).toEqual(['TASK-001', 'TASK-002'])
  })

  test('counts toward G5 only once the tech lead approved the task’s newest commit', () => {
    const b = planned()
    expect(gateG5(b)).toMatchObject({ covered: 0, total: 2 })
    const committed = mark(b, 'TASK-001', { crew_commits: ['bbbbbbb2', 'aaaaaaa1'] })
    const first = liveTasksOf(committed)[0]!
    expect(tipOf(first)).toBe('bbbbbbb2')
    // An approval of an older commit is out of date; changes asked for are not an approval.
    expect(approvedNow(liveTasksOf(mark(committed, 'TASK-001', { crew_review: { sha: 'aaaaaaa1', verdict: 'approve' } }))[0]!)).toBe(false)
    expect(approvedNow(liveTasksOf(mark(committed, 'TASK-001', { crew_review: { sha: 'bbbbbbb2', verdict: 'changes', notes: 'x' } }))[0]!)).toBe(false)
    const approved = mark(committed, 'TASK-001', { crew_review: { sha: 'bbbbbbb2', verdict: 'approve' } })
    expect(approvedNow(liveTasksOf(approved)[0]!)).toBe(true)
    expect(gateG5(approved)).toEqual({ covered: 1, total: 2, gaps: [{ id: 'TASK-002', title: '取消流程', feature: 'PRD-002' }] })
    // A garbled mark is no approval.
    expect(approvedNow(liveTasksOf(mark(committed, 'TASK-001', { crew_review: 'approve' }))[0]!)).toBe(false)
  })

  test('shows on the board for the roles: committed, reviewed, or out of date', () => {
    const b = mark(mark(planned(), 'TASK-001', { crew_commits: ['bbbbbbb2'], crew_review: { sha: 'bbbbbbb2', verdict: 'approve' } }), 'TASK-002', {
      crew_commits: ['ccccccc3', 'ddddddd4'],
      crew_review: { sha: 'ddddddd4', verdict: 'approve' },
    })
    const text = renderBoard(b)
    expect(text).toMatch(/任務 TASK-001 方案頁（S）← AC-001 · commit bbbbbbb · review 通過/)
    expect(text).toMatch(/任務 TASK-002 取消流程（M）← AC-002、AC-003 · commit ccccccc · review 過期（新的 commit 還沒 review）/)
  })
})

describe('G6 on a board edited by hand', () => {
  test('names a test case by its id when its title is not text', () => {
    const r = run(withTwoFeatures(), [{ op: 'add_test_case', criteria: ['AC-001'], title: '月繳', steps: ['s'], expected: 'e' }] as Op[], 'qa')
    if (!r.ok) throw new Error(r.errors.join())
    const odd = { ...r.tracker, prd_items: r.tracker.prd_items.map(i => ({ ...i, test_cases: i.test_cases.map(c => ({ ...c, title: { text: 'x' } }) as unknown as typeof c) })) }
    expect(gateG6(odd).gaps.map(g => g.title)).toEqual(['TC-001'])
  })
})

describe('the test results of a test case', () => {
  const tested = (): Tracker => {
    const r = run(withTwoFeatures(), [
      { op: 'add_test_case', criteria: ['AC-001'], title: '月繳', steps: ['s'], expected: 'e' },
      { op: 'add_test_case', criteria: ['AC-002'], title: '取消', steps: ['s'], expected: 'e' },
      { op: 'add_test_case', criteria: ['AC-003'], title: '期末', steps: ['s'], expected: 'e' },
    ] as Op[], 'qa')
    if (!r.ok) throw new Error(r.errors.join())
    return r.tracker
  }
  const result = (t: Tracker, id: string, value: unknown): Tracker => ({
    ...t,
    prd_items: t.prd_items.map(i => ({ ...i, test_cases: i.test_cases.map(c => (c.id === id ? ({ ...c, crew_result: value } as typeof c) : c)) })),
  })

  test('counts toward G6 only once crew’s latest run passed it on the newest commit', () => {
    let b = tested()
    expect(gateG6(b)).toMatchObject({ covered: 0, total: 3 })
    b = result(b, 'TC-001', { result: 'passed', sha: 'aaaaaaa1', run: '20261020-120000' })
    b = result(b, 'TC-002', { result: 'passed', sha: 'aaaaaaa1', run: '20261020-120000', stale: true })
    b = result(b, 'TC-003', { result: 'failed', sha: 'aaaaaaa1', run: '20261020-120000' })
    const g6 = gateG6(b)
    expect(g6.covered).toBe(1)
    expect(g6.gaps.map(g => g.id)).toEqual(['TC-002', 'TC-003'])
    // A garbled mark is no result.
    expect(gateG6(result(tested(), 'TC-001', 'passed')).covered).toBe(0)
  })

  test('counts the test cases of features in scope that cover a criterion still there', () => {
    const r = run(tested(), [{ op: 'drop_feature', id: 'PRD-001', reason: '不做' }, { op: 'drop_criterion', id: 'AC-003', reason: '不做' }] as Op[], 'pm')
    if (!r.ok) throw new Error(r.errors.join())
    expect(liveCasesOf(r.tracker).map(c => c.id)).toEqual(['TC-002'])
  })

  test('tells G6’s gaps apart: failed in the run, no result in the run, and a result from an older commit', () => {
    let b = result(tested(), 'TC-001', { result: 'failed', sha: 'aaaaaaa1', run: 'r' })
    b = result(b, 'TC-002', { result: 'passed', sha: 'aaaaaaa1', run: 'r', stale: true })
    const g = g6Split(b)
    expect(g.failed.map(c => c.id)).toEqual(['TC-001'])
    expect(g.stale.map(c => c.id)).toEqual(['TC-002'])
    expect(g.missing.map(c => c.id)).toEqual(['TC-003'])
    // A failure from an older commit is out of date, not a failure now; a passed one is no gap.
    const old = result(result(tested(), 'TC-001', { result: 'failed', sha: 'a', run: 'r', stale: true }), 'TC-002', { result: 'passed', sha: 'a', run: 'r' })
    expect(g6Split(old)).toMatchObject({ failed: [], stale: [{ id: 'TC-001' }], missing: [{ id: 'TC-003' }] })
  })

  test('shows on the board for the roles', () => {
    const b = result(result(tested(), 'TC-001', { result: 'passed', sha: 'aaaaaaa1', run: 'r' }), 'TC-002', { result: 'failed', sha: 'aaaaaaa1', run: 'r' })
    const text = renderBoard(b)
    expect(text).toMatch(/AC-001 可以選月繳方案 ← TC-001 ✓/)
    expect(text).toMatch(/AC-002 .* ← TC-002 ✗/)
  })
})

describe('designs the UI/UX designer makes', () => {
  const design = (feature: string, title: string, kind = 'screen', body = '版面：方案卡片三張，選中時高亮。狀態：載入中、空、錯誤。'): Op => ({ op: 'add_design', feature, title, kind, body, ...(kind === 'screen' ? { html: '<p>mockup</p>' } : {}) }) as Op
  const decide = (t: Tracker, id: string, decision: unknown): Tracker => ({
    ...t,
    prd_items: t.prd_items.map(i => ({ ...i, crew_designs: ((i.crew_designs as unknown[] | undefined) ?? []).map(d => ((d as { id?: string }).id === id ? { ...(d as object), crew_decision: decision } : d)) })),
  })

  test('land under the feature, numbered SCR-, as a screen or as no screen with why', () => {
    const r = run(withTwoFeatures(), [design('PRD-001', '方案選擇頁'), design('PRD-002', '取消訂閱', 'none', '只在後台處理，沒有新畫面。')], 'uiux')
    expect(r.ok).toBe(true)
    if (!r.ok) return
    expect(designsOf(r.tracker.prd_items[0]!)).toEqual([{ id: 'SCR-001', title: '方案選擇頁', kind: 'screen', body: '版面：方案卡片三張，選中時高亮。狀態：載入中、空、錯誤。', crew_mockup: { version: 1, mark: fingerprint('<p>mockup</p>'), bytes: 13 } }])
    expect(designsOf(r.tracker.prd_items[1]!).map(d => [d.id, d.kind])).toEqual([['SCR-002', 'none']])
  })

  test('say what is wrong with a design, and are the UI/UX designer’s alone', () => {
    const bad = run(withTwoFeatures(), [design('PRD-009', 'x'), design('PRD-001', ' '), design('PRD-001', 'x', 'page'), design('PRD-001', 'x', 'screen', '')], 'uiux')
    expect(bad.ok).toBe(false)
    if (bad.ok) return
    expect(bad.errors).toEqual([
      'add_design：找不到功能 PRD-009',
      'add_design：PRD-001 的設計稿標題是空白的',
      'add_design：kind 要是 screen（有畫面）或 none（沒有畫面）',
      'add_design：PRD-001 的設計稿內容是空白的',
    ])
    expect(run(withTwoFeatures(), [design('PRD-001', 'x', 'screen', 'y'.repeat(6001))], 'uiux')).toMatchObject({ ok: false, errors: ['add_design：設計稿內容最多 6000 字'] })
    expect(run(withTwoFeatures(), [design('PRD-001', 'x')], 'pm')).toMatchObject({ ok: false })
    expect(run(withTwoFeatures(), [{ op: 'add_feature', title: 'x', summary: '' }], 'uiux')).toMatchObject({ ok: false })
  })

  test('count toward G2 once the person approved a design for every feature in scope', () => {
    const r = run(withTwoFeatures(), [design('PRD-001', '方案選擇頁'), design('PRD-002', '取消訂閱', 'none', '沒有畫面')], 'uiux')
    if (!r.ok) throw new Error(r.errors.join())
    expect(gateG2(r.tracker)).toMatchObject({ covered: 0, total: 2 })
    let b = decide(r.tracker, 'SCR-001', { verdict: 'approved' })
    expect(gateG2(b)).toEqual({ covered: 1, total: 2, gaps: [{ id: 'PRD-002', title: '取消訂閱' }] })
    // A rejected design does not count; a garbled mark is no decision.
    b = decide(b, 'SCR-002', { verdict: 'rejected', reason: '要有確認頁' })
    expect(gateG2(b).covered).toBe(1)
    expect(gateG2(decide(r.tracker, 'SCR-001', 'approved')).covered).toBe(0)
    // A dropped feature needs none.
    const less = run(decide(r.tracker, 'SCR-001', { verdict: 'approved' }), [{ op: 'drop_feature', id: 'PRD-002', reason: '不做' }] as Op[], 'pm')
    if (!less.ok) throw new Error(less.errors.join())
    expect(gateG2(less.tracker)).toMatchObject({ covered: 1, total: 1 })
  })

  test('can be dropped by the UI/UX designer, and show on the board with where they stand', () => {
    const r = run(withTwoFeatures(), [design('PRD-001', '方案選擇頁'), design('PRD-001', '舊版'), { op: 'drop_design', id: 'SCR-002', reason: '合併到 SCR-001' }] as Op[], 'uiux')
    expect(r.ok).toBe(true)
    if (!r.ok) return
    const b = decide(r.tracker, 'SCR-001', { verdict: 'approved' })
    const text = renderBoard(b)
    expect(text).toMatch(/  設計 SCR-001 方案選擇頁（畫面）· 你核准了/)
    expect(text).toMatch(/  設計 SCR-002 舊版 — 移出：合併到 SCR-001/)
    expect(text).not.toMatch(/方案卡片三張/)
    // One feature's view carries the design itself.
    expect(renderBoard(b, { feature: 'PRD-001' })).toMatch(/方案卡片三張/)
    expect(renderBoard(decide(r.tracker, 'SCR-001', { verdict: 'rejected', reason: '太擠' }))).toMatch(/SCR-001 方案選擇頁（畫面）· 你退回了：太擠/)
    expect(renderBoard(r.tracker)).toMatch(/SCR-001 方案選擇頁（畫面）· 等你核准/)
  })

  test('parse from what the model wrote', () => {
    const ok = parseOps([{ op: 'add_design', feature: 'PRD-001', title: 't', kind: 'screen', body: 'b', html: '<p>m</p>' }, { op: 'drop_design', id: 'SCR-001', reason: 'r' }])
    expect(ok.ok).toBe(true)
    const bad = parseOps([{ op: 'add_design', feature: 'PRD-001', title: 't' }])
    expect(bad).toMatchObject({ ok: false, error: expect.stringMatching(/第 1 筆 add_design 缺少 kind、body/) })
  })
})

describe('madeByCrew', () => {
  test('tells a root board crew started a PRD on, merge conflict and all, from the repo’s own tracker', () => {
    expect(madeByCrew('{"crew_prd":{"path":"docs/PRD.md"}}')).toBe(true)
    expect(madeByCrew('<<<<<<< HEAD\n{"crew_prd": {"path":"docs/PRD.md"}}\n=======\n')).toBe(true)
    expect(madeByCrew('{"prd_items":[]}')).toBe(false)
    expect(madeByCrew('{"crew_prd":null}')).toBe(false)
    expect(madeByCrew('{"crew_prd":"docs/PRD.md"}')).toBe(false)
    expect(madeByCrew('[{"crew_prd":{}}]')).toBe(false)
    expect(madeByCrew('{"notes":"see crew_prd"}')).toBe(false)
    expect(madeByCrew('<<<<<<< HEAD\n{"notes":"crew_prd"}\n')).toBe(false)
  })
})
