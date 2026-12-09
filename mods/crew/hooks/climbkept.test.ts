import { describe, expect, test } from 'claude-code/testing'

import { CLIMBS_KEPT, climbKey, tableCell, withClimb } from './climbkept'

describe('the routing table’s own cell for a piece of work: where its climb past the table is measured from', () => {
  test('the full-stack’s ordinary task Sonnet 5.5, its hard one Fable 5.2; a hard review Fable 5.2', () => {
    expect(tableCell('fullstack', 'S', {}, undefined, undefined, 'claude')).toMatchObject({ engine: 'claude', label: 'Sonnet 5.5', effort: 'high' })
    expect(tableCell('fullstack', 'L', {}, undefined, undefined, 'claude')).toMatchObject({ engine: 'claude', label: 'Fable 5.2', effort: 'high' })
    expect(tableCell('review', 'L', {}, undefined, undefined, 'claude')).toMatchObject({ engine: 'claude', label: 'Fable 5.2', effort: 'high' })
  })

  test('a role set to 先用 Cursor is on Claude’s table here: Cursor’s turn is the work’s first try, never its climb', () => {
    expect(tableCell('fullstack', 'L', {}, undefined, 'cursor', 'claude')).toEqual(tableCell('fullstack', 'L', {}, undefined, undefined, 'claude'))
  })

  test('a role on Codex whose climb runs on Claude (the Codex module off): Claude’s cell, with nothing of what was set for Codex', () => {
    expect(tableCell('fullstack', 'S', {}, undefined, 'codex', 'claude')).toMatchObject({ engine: 'claude', label: 'Sonnet 5.5', effort: 'high' })
    expect(tableCell('fullstack', 'S', {}, { engine: 'codex', model: 'gpt-6.1-sol', effort: 'max' }, undefined, 'claude')).toMatchObject({ engine: 'claude', label: 'Sonnet 5.5', effort: 'high' })
  })

  test('a model the brain set holds the cell: 照舊 keeps the work where the brain put the role', () => {
    expect(tableCell('fullstack', 'S', {}, { model: 'opus', effort: 'xhigh' }, undefined, 'claude')).toMatchObject({ engine: 'claude', label: 'Opus 5.5', effort: 'xhigh' })
  })

  test('the person’s floor holds it too', () => {
    expect(tableCell('fullstack', 'S', { claude: { model: 'opus', effort: 'high' } }, undefined, undefined, 'claude')).toMatchObject({ engine: 'claude', label: 'Opus 5.5' })
  })
})

describe('the answers kept on climbs', () => {
  test('a piece of work is the PRD’s task and the role’s job on it: building it and reviewing it are asked about apart, and so is the same task number of another PRD', () => {
    expect(climbKey('docs/PRD.md', 'fullstack', 'TASK-001', false)).toBe('docs/PRD.md#fullstack:TASK-001:build')
    expect(climbKey('docs/PRD.md', 'techlead', 'TASK-001', true)).toBe('docs/PRD.md#techlead:TASK-001:review')
    expect(climbKey('docs/other.md', 'fullstack', 'TASK-001', false)).not.toBe(climbKey('docs/PRD.md', 'fullstack', 'TASK-001', false))
  })

  test('an answer given again replaces the one before, and counts as the newest', () => {
    const was = withClimb(withClimb({}, 'a', 'keep'), 'b', 'up')
    expect(Object.entries(withClimb(was, 'a', 'up'))).toEqual([
      ['b', 'up'],
      ['a', 'up'],
    ])
    // What it was given is left as it was.
    expect(was).toEqual({ a: 'keep', b: 'up' })
  })

  test(`only the newest ${CLIMBS_KEPT} are kept: the oldest goes, and that work is asked about once more`, () => {
    let kept: Record<string, 'up' | 'keep'> = {}
    for (let i = 0; i <= CLIMBS_KEPT; i += 1) kept = withClimb(kept, climbKey('docs/PRD.md', 'fullstack', `TASK-${String(i).padStart(3, '0')}`, false), 'keep')
    expect(Object.keys(kept)).toHaveLength(CLIMBS_KEPT)
    expect(kept[climbKey('docs/PRD.md', 'fullstack', 'TASK-000', false)]).toBeUndefined()
    expect(kept[climbKey('docs/PRD.md', 'fullstack', `TASK-${CLIMBS_KEPT}`, false)]).toBe('keep')
  })
})
