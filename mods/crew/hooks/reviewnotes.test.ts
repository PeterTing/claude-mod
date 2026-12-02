import { describe, expect, test } from 'claude-code/testing'

import type { CrewLive, CrewMessage } from '../types'
import { emptyLive } from './live'
import { ownThreadNote, REVIEW_NOTES_MAX, reviewNotes } from './reviewnotes'

const POINTER = /TASK-001 的討論串有寫給你、還沒讀的留言，先用 thread_read 看（item 填 TASK-001）。$/
const DETAIL = '退款流程的細節：取消後要寫退款紀錄，金額取訂單的實付金額，失敗要重試三次再通知客服'

const withThread = (messages: Array<Partial<CrewMessage>>, seen: Record<string, number> = {}, read: Record<string, number> = {}): CrewLive => ({
  ...emptyLive(),
  threads: { 'TASK-001': messages.map((m, i) => ({ t: i, n: i + 1, item: 'TASK-001', from: 'techlead', to: 'fullstack', text: DETAIL, ...m })) },
  seen,
  read,
})

describe('ownThreadNote', () => {
  test('points to the item’s thread when a message there to the role is unread and not in the work', () => {
    expect(ownThreadNote(withThread([{}]), 'fullstack', 'review 要修改：細節在 TASK-001 的討論串', 'TASK-001')).toMatch(POINTER)
  })

  test('says nothing when the work points there already, carries the message, or nothing there waits for the role', () => {
    const work = 'review 要修改：見討論串'
    // A notice that names the item and thread_read, as crew writes when a role posts there.
    const told = `Tech lead 在這些項目的討論串留言給你：TASK-001。請先用 thread_read 看完再處理。`
    expect(ownThreadNote(withThread([{}]), 'fullstack', told, 'TASK-001')).toBe(told)
    expect(ownThreadNote(withThread([{}]), 'fullstack', `${work}\n${DETAIL}`, 'TASK-001')).toBe(`${work}\n${DETAIL}`)
    // Read already (crew's own count, or the thread read up to it), crew's own routing, to another role, no item.
    expect(ownThreadNote(withThread([{}], { fullstack: 1 }), 'fullstack', work, 'TASK-001')).toBe(work)
    expect(ownThreadNote(withThread([{}], {}, { 'TASK-001': 1 }), 'fullstack', work, 'TASK-001')).toBe(work)
    expect(ownThreadNote(withThread([{ from: 'crew' }]), 'fullstack', work, 'TASK-001')).toBe(work)
    expect(ownThreadNote(withThread([{ to: 'pm' }]), 'fullstack', work, 'TASK-001')).toBe(work)
    expect(ownThreadNote(withThread([{}]), 'fullstack', work)).toBe(work)
    // Another role counts its own messages read.
    expect(ownThreadNote(withThread([{ to: 'pm' }], { pm: 1 }), 'pm', work, 'TASK-001')).toBe(work)
    expect(ownThreadNote(withThread([{ to: 'pm' }]), 'pm', work, 'TASK-001')).toMatch(/TASK-001 的討論串有寫給你/)
  })

  test('a message of a few words is pointed to even when the work holds the same words', () => {
    expect(ownThreadNote(withThread([{ text: '不用改' }]), 'fullstack', 'review 要修改：命名不用改，補錯誤處理', 'TASK-001')).toMatch(POINTER)
  })
})

describe('reviewNotes', () => {
  test('keeps notes up to the limit, masked, and refuses longer ones with how to send them', () => {
    expect(reviewNotes(`  ${'x'.repeat(REVIEW_NOTES_MAX)}  `, 'TASK-001')).toEqual({ notes: 'x'.repeat(REVIEW_NOTES_MAX) })
    expect(reviewNotes('PIN 1234', 'TASK-001')).toEqual({ notes: 'PIN [已遮罩]' })
    expect(reviewNotes(undefined, 'TASK-001')).toEqual({ notes: '' })
    const over = reviewNotes('字'.repeat(REVIEW_NOTES_MAX + 1), 'TASK-001')
    expect('refused' in over ? over.refused : '').toMatch(/notes 有 4001 字，上限 4000 字[\s\S]*item 填 TASK-001，to 填 fullstack/)
  })
})
