import { describe, expect, test } from 'claude-code/testing'

import type { FlowState } from './flow'
import { TWIN_MS } from './live'
import { lostMerges, lostSaid, mergesAsked } from './merging'

const NOW = 1_800_000_000_000
const flow = (merging?: string[]): FlowState => ({ stage: 'building', round: 0, retries: 0, ...(merging === undefined ? {} : { merging }) })
const record = (merging: string[], more: { prdPath?: string | null; paused?: string; twin?: { at: number } } = {}) => ({ prdPath: 'docs/PRD.md', ...more, flow: flow(merging) })
const idle = { busy: 0, later: [] }

describe('the merges an earlier load of crew asked for and lost', () => {
  test('each one the flow waits on that this load never asked is asked again, in the flow’s order', () => {
    mergesAsked.clear()
    expect(lostMerges(record(['TASK-002:bbb', 'TASK-001:aaa']), NOW, idle, [])).toEqual([
      { task: 'TASK-002', sha: 'bbb' },
      { task: 'TASK-001', sha: 'aaa' },
    ])
  })

  test('none this load asked for, runs or keeps for a builder’s run, nor one the prep stopped', () => {
    mergesAsked.clear()
    mergesAsked.add('TASK-001:aaa')
    const got = lostMerges(record(['TASK-001:aaa', 'TASK-002:bbb', 'TASK-003:ccc', 'TASK-004:ddd']), NOW, { busy: 1, later: [{ task: 'TASK-002', sha: 'bbb' }] }, [{ task: 'TASK-003', sha: 'ccc' }])
    expect(got).toEqual([{ task: 'TASK-004', sha: 'ddd' }])
  })

  test('one this load asked that did not merge goes again on the person’s or the brain’s word, once no merge of this load is under way', () => {
    mergesAsked.clear()
    mergesAsked.add('TASK-001:aaa')
    expect(lostMerges(record(['TASK-001:aaa']), NOW, idle, [])).toEqual([])
    expect(lostMerges(record(['TASK-001:aaa']), NOW, { busy: 1, later: [] }, [], 'person')).toEqual([])
    expect(lostMerges(record(['TASK-001:aaa']), NOW, idle, [], 'person')).toEqual([{ task: 'TASK-001', sha: 'aaa' }])
    expect(lostMerges(record(['TASK-001:aaa']), NOW, idle, [], 'brain')).toEqual([{ task: 'TASK-001', sha: 'aaa' }])
  })

  test('not while the flow is held for the person or another session ran crew here of late: on the person’s own word alone, it is', () => {
    mergesAsked.clear()
    const lost = ['TASK-001:aaa']
    expect(lostMerges(record(lost, { paused: 'offer' }), NOW, idle, [])).toEqual([])
    expect(lostMerges(record(lost, { twin: { at: NOW - TWIN_MS } }), NOW, idle, [])).toEqual([])
    expect(lostMerges(record(lost, { twin: { at: NOW - TWIN_MS - 1 } }), NOW, idle, [])).toHaveLength(1)
    expect(lostMerges(record(lost, { paused: 'person', twin: { at: NOW } }), NOW, idle, [], 'person')).toHaveLength(1)
    // The brain's word does not take a merge another session may be at.
    expect(lostMerges(record(lost, { twin: { at: NOW } }), NOW, idle, [], 'brain')).toEqual([])
  })

  test('nothing with no PRD under way, and nothing read from a record that is not a task’s commit', () => {
    mergesAsked.clear()
    expect(lostMerges(record(['TASK-001:aaa'], { prdPath: null }), NOW, idle, [], 'person')).toEqual([])
    expect(lostMerges(record([':aaa', 'TASK-001:', 'TASK-001']), NOW, idle, [], 'person')).toEqual([])
    expect(lostMerges({ prdPath: 'docs/PRD.md', flow: flow() }, NOW, idle, [])).toEqual([])
  })

  test('what crew says of them names each task, and nothing when there are none', () => {
    mergesAsked.clear()
    expect(lostSaid([])).toBe('')
    expect(lostSaid([{ task: 'TASK-215', sha: 'a' }, { task: 'TASK-219', sha: 'b' }])).toMatch(/^crew 重新合回 TASK-215、TASK-219：/)
  })
})
