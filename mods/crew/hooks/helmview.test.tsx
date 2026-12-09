import { describe, expect, test } from 'claude-code/testing'

import { DEMO } from './demo'
import { afterWords, HelmBand, helmHead, helmMark } from './helmview'
import type { HelmView, Snapshot } from './model'
import { bandText, MinimalPane } from './views'

/**
 * What the pane says of the sessions of this copy of crew on one repo
 * (decision 4): the mark at the head, the band on top of the overview, word
 * for word as the design of 11-25 says it; and nothing at all while this
 * session is the only one.
 */

/** The words a drawn element holds, in order. */
const words = (x: unknown): string => {
  if (x === null || x === undefined || typeof x === 'boolean') return ''
  if (typeof x === 'string' || typeof x === 'number') return String(x)
  if (Array.isArray(x)) return x.map(words).join('')
  if (typeof x === 'object') {
    const o = x as { props?: { children?: unknown }; children?: unknown }
    return words(o.props?.children ?? o.children)
  }
  return ''
}

/** The buttons a drawn element holds, by key, with their labels. */
const buttons = (x: unknown, out: string[] = []): string[] => {
  if (Array.isArray(x)) {
    for (const c of x) buttons(c, out)
    return out
  }
  if (x === null || typeof x !== 'object') return out
  const o = x as { type?: unknown; key?: unknown; children?: unknown; props?: { key?: unknown; label?: unknown; children?: unknown } }
  const key = o.props?.key ?? o.key
  if (o.type === 'Button' && typeof key === 'string') out.push(typeof o.props?.label === 'string' ? `${key}=${o.props.label}` : key)
  return buttons(o.props?.children ?? o.children, out)
}

const el = { Box: 'Box', Text: 'Text', Button: 'Button' }
const band = (v: HelmView) => HelmBand({ el, v })

const LEADER = '桌面版（~/p）'
const ME = '終端機（~/p）'
const AFTER = '已自動接續：crew 接著做 PRD-001。'

describe('the head’s mark', () => {
  test('says ● 主控, ◌ 旁觀 or ⇄ 交接中, and nothing for a session alone', () => {
    expect(helmMark(undefined)).toBe('')
    expect(helmMark({ mode: 'lead', leader: ME, followers: [LEADER] })).toBe('● 主控')
    expect(helmMark({ mode: 'follow', leader: LEADER, ago: 0 })).toBe('◌ 旁觀・主控在另一個 session')
    expect(helmMark({ mode: 'lead', leader: ME, handover: { to: LEADER, list: ['全端 1 TASK-003'] } })).toBe('⇄ 交接中')
    expect(helmMark({ mode: 'follow', leader: LEADER, handover: { to: ME, list: [], taker: true } })).toBe('⇄ 交接中')
  })
})

describe('the band on top of the overview', () => {
  test('2 a leader names the sessions that follow it, with no control', () => {
    const b = band({ mode: 'lead', leader: ME, followers: [LEADER, '終端機（worktree x）'] })
    expect(words(b)).toBe('這個 session 主控 crew。另有 2 個 session 旁觀：桌面版（~/p）、終端機（worktree x）。')
    expect(buttons(b)).toEqual([])
  })

  test('3 a follower says who leads and how long ago it acted, in blue, with 改在這裡跑 (改回這裡跑 once it handed the lead over)', () => {
    const b = band({ mode: 'follow', leader: LEADER, ago: 12_000 })
    expect(words(b)).toBe('crew 由另一個 session 主控：桌面版（~/p）・最後動作 12 秒前。這裡的進度跟它一樣；你在這裡按的按鈕、跟大腦說要 crew 做的事，都會交給它做。')
    expect(buttons(b)).toEqual(['helm-here=改在這裡跑'])
    expect(JSON.stringify(b)).toContain('"color":"suggestion"')
    expect(words(band({ mode: 'follow', leader: LEADER, ago: 180_000 }))).toContain('最後動作 3 分鐘前。')
    expect(buttons(band({ mode: 'follow', leader: LEADER, ago: 0, handed: true }))).toEqual(['helm-here=改回這裡跑'])
  })

  test('4 改在這裡跑 asks first: the roles the leader waits for, what moves, the app it closes', () => {
    const busy = band({ mode: 'follow', leader: LEADER, ago: 0, confirm: { busy: ['全端 1 TASK-003', '跑測試'], app: true } })
    const said = words(busy)
    expect(said).toContain('改由這個 session 跑 crew？')
    expect(said).toContain('主控的 session（桌面版（~/p））還有 2 個角色在做：全端 1 TASK-003、跑測試。')
    expect(said).toContain('它們會在那邊做完才交接，這段時間新的工作先不開始。')
    expect(said).toContain('交接後，角色、網頁和給大腦的通知都改在這個 session。')
    expect(said).toContain('你開著驗收用的 app，交接時會關掉；交接後在面板按［開 app 並打開這一頁］再開。')
    expect(buttons(busy)).toEqual(['helm-go=等它們做完再交接', 'helm-stop=取消'])
    const idle = band({ mode: 'follow', leader: LEADER, ago: 0, confirm: { busy: [] } })
    expect(words(idle)).toContain('主控那邊沒有角色在做，會馬上交接。')
    expect(words(idle)).toContain('交接後，角色、網頁和給大腦的通知都改在這個 session。')
    expect(words(idle)).not.toContain('驗收用的 app')
    expect(buttons(idle)).toEqual(['helm-go=改在這裡跑', 'helm-stop=取消'])
  })

  test('5 a handover under way says what it waits for, on both sides, with 取消交接', () => {
    const lead = band({ mode: 'lead', leader: ME, handover: { to: LEADER, list: ['全端 1 TASK-003', '跑測試'] } })
    expect(words(lead)).toBe('交接中：等 全端 1 TASK-003、跑測試 做完，就改由 桌面版（~/p） 主控。新的工作先不開始。')
    expect(buttons(lead)).toEqual(['helm-cancel=取消交接'])
    const taker = band({ mode: 'follow', leader: LEADER, ago: 0, handover: { to: ME, list: ['全端 1 TASK-003', '跑測試'], taker: true } })
    expect(words(taker)).toBe('交接中：等主控那邊 2 件做完（全端 1 TASK-003、跑測試），就由這個 session 接手。')
    expect(buttons(taker)).toEqual(['helm-cancel=取消交接'])
  })

  test('6 a handover done: the new leader says so, with what became of the flow, and 知道了', () => {
    const b = band({ mode: 'lead', leader: ME, became: { why: 'handover', from: LEADER, after: { kind: 'resumed', reply: 'crew 接著做 PRD-001。' } } })
    expect(words(b)).toBe(`已改由這個 session 主控 crew。${AFTER}`)
    expect(buttons(b)).toEqual(['helm-ok=知道了'])
  })

  test('7 a lead taken over a silent session says so, with what became of the flow, and 知道了', () => {
    const b = band({ mode: 'lead', leader: ME, became: { why: 'takeover', from: LEADER, after: { kind: 'paused' } } })
    expect(words(b)).toBe('原本主控 crew 的 session（桌面版（~/p））2 分鐘沒有回應，可能關掉了或當掉了。改由這個 session 跑 crew。流程原本暫停中，照樣暫停：要繼續請在面板按［接續］。')
    expect(buttons(b)).toEqual(['helm-ok=知道了'])
  })

  test('L-2 a lead taken as the old leader’s session ended says it ended, not that it was silent for two minutes', () => {
    const b = band({ mode: 'lead', leader: ME, became: { why: 'left', from: LEADER, after: { kind: 'resumed', reply: 'crew 接著做 PRD-001。' } } })
    expect(words(b)).toBe(`原本主控 crew 的 session（桌面版（~/p））已經結束，改由這個 session 跑 crew。${AFTER}`)
    expect(buttons(b)).toEqual(['helm-ok=知道了'])
  })

  test('8 a session taken over while it was quiet says since when, with 改在這裡跑', () => {
    const b = band({ mode: 'follow', leader: LEADER, ago: 0, lost: '14:05' })
    expect(words(b)).toBe('這個 session 有一段時間沒有回應，14:05 起 crew 改由 桌面版（~/p） 主控。這裡改成旁觀：你按的按鈕會交給它做。')
    expect(buttons(b)).toEqual(['helm-here=改在這裡跑'])
  })

  test('13 a record that cannot be read says why and when crew tries again, with no control', () => {
    const b = band({ mode: 'follow', leader: '', ago: 0, trouble: 'EIO: i/o error' })
    expect(words(b)).toBe('crew 讀不到「誰主控這個專案」的紀錄（EIO: i/o error），這個 session 先不跑流程，10 秒後再試。')
    expect(buttons(b)).toEqual([])
  })

  test('the five ways a lead taken leaves the flow ({接手後})', () => {
    expect(afterWords({ kind: 'paused' })).toBe('流程原本暫停中，照樣暫停：要繼續請在面板按［接續］。')
    expect(afterWords({ kind: 'wait', n: 1, list: ['全端 1 TASK-003'] })).toBe('它那邊還有 1 個角色可能還在做（全端 1 TASK-003），等它們停下 crew 才接續；那個 session 已經關掉的話，請在面板按［接續］。')
    expect(afterWords({ kind: 'wait', n: 2, list: [], stale: true })).toBe('它那邊還有 2 個角色可能還在做，這裡也沒有它最新的進度，所以不會自己接續：等它們停下 crew 會告訴你；那個 session 已經關掉的話，請看過總覽再在面板按［接續］。')
    expect(afterWords({ kind: 'stale' })).toBe('這裡沒有它最新的進度，先不接續：請看過總覽再在面板按［接續］。')
    expect(afterWords({ kind: 'resumed', reply: 'crew 接著做 PRD-001。' })).toBe(AFTER)
  })

  test('H-1 a lead taken with no work half done says there is none to go on with, not that it went on; a 接續 that went on says so as before', () => {
    const none = afterWords({ kind: 'resumed', reply: '沒有進行中的 PRD 可以接續。' })
    expect(none).toBe('現在沒有做到一半的工作，不用接續。有等你決定或等你驗收的事的話，照舊在面板總覽和 crew 網頁。')
    expect(none).not.toContain('已自動接續')
    expect(afterWords({ kind: 'resumed', reply: 'crew 接著做 PRD-001。' })).toBe('已自動接續：crew 接著做 PRD-001。')
  })
})

describe('the line above the prompt and the pane while the page is up', () => {
  const snap: Snapshot = { ...DEMO.normal, twin: '另一個 Claude Code session' }
  const minimal = (s: Snapshot) => MinimalPane({ el: el as never, snap: s, web: { state: 'up', local: 'http://127.0.0.1:1/', open: 'http://127.0.0.1:1/#k=k' }, waits: [], restart: () => {}, go: () => {}, copy: () => {} })

  test('a session alone says not a word more', () => {
    expect(bandText(snap, 'crew')).not.toMatch(/主控|旁觀|交接/)
    expect(words(minimal(snap))).not.toMatch(/主控|旁觀|交接/)
    expect(buttons(minimal(snap)).filter(b => b.startsWith('helm-'))).toEqual([])
  })

  test('a leader’s line starts with its mark; a follower’s says nothing of another session, as the band says who leads', () => {
    const lead = { ...snap, helm: { mode: 'lead' as const, leader: ME, followers: [LEADER] } }
    expect(bandText(lead, 'crew')).toBe(`● 主控 │ ${bandText(snap, 'crew')}`)
    const follow = { ...snap, helm: { mode: 'follow' as const, leader: LEADER, ago: 5_000 } }
    expect(bandText(follow, 'crew')).toMatch(/^◌ 旁觀・主控在另一個 session │ crew │ /)
    expect(bandText(snap, 'crew')).toContain('⚠ 另一個 session 也開著 crew')
    expect(bandText(follow, 'crew')).not.toContain('⚠ 另一個 session 也開著 crew')
    // Another copy of crew is still said: the leader of this copy does not lead that one.
    expect(bandText({ ...follow, twin: 'crew（marketplace）' }, 'crew')).toContain('⚠ 另一份 crew 也在做這個 repo')
  })

  test('the pane’s few lines: the mark at the head, the band under it, no ⚠ of another session in a follower', () => {
    const follow = { ...snap, helm: { mode: 'follow' as const, leader: LEADER, ago: 5_000 } }
    const said = words(minimal(follow))
    expect(said.startsWith('◌ 旁觀・主控在另一個 session ')).toBe(true)
    expect(said).toContain('crew 由另一個 session 主控：桌面版（~/p）・最後動作 5 秒前。')
    expect(said).not.toContain('另一個 session 也開著 crew')
    expect(buttons(minimal(follow))).toContain('helm-here=改在這裡跑')
    expect(buttons(minimal(follow)).some(b => b.startsWith('go-twin'))).toBe(false)
    expect(buttons(minimal(snap)).some(b => b.startsWith('go-twin'))).toBe(true)
  })
})

describe('the web page’s head (step 6)', () => {
  test('12 the leader’s page says who leads and how many follow, or the handover under way, before where the work stands', () => {
    expect(helmHead({ mode: 'lead', leader: ME, followers: [LEADER] })).toBe('主控：終端機（~/p）・另有 1 個 session 旁觀・')
    expect(helmHead({ mode: 'lead', leader: ME, followers: [LEADER, '終端機（worktree x）'] })).toBe('主控：終端機（~/p）・另有 2 個 session 旁觀・')
    expect(helmHead({ mode: 'lead', leader: ME, followers: [LEADER], handover: { to: LEADER, list: ['QA', '跑測試'] } })).toBe('⇄ 交接中：等 2 件做完，改由 桌面版（~/p） 主控・')
    expect(helmHead({ mode: 'lead', leader: ME, followers: [LEADER], handover: { to: LEADER, list: [] } })).toBe('⇄ 交接中：改由 桌面版（~/p） 主控・')
  })

  test('12 nothing on a session alone, a leader that only took the lead, or a follower (it serves no page)', () => {
    expect(helmHead(undefined)).toBe('')
    expect(helmHead({ mode: 'lead', leader: ME, followers: [] })).toBe('')
    expect(helmHead({ mode: 'lead', leader: ME, became: { why: 'takeover', from: LEADER, after: { kind: 'stale' } } })).toBe('')
    expect(helmHead({ mode: 'follow', leader: LEADER, ago: 0 })).toBe('')
    expect(helmHead({ mode: 'follow', leader: LEADER, ago: 0, handover: { to: ME, list: ['QA'], taker: true } })).toBe('')
  })
})
