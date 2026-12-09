import { describe, expect, test } from 'claude-code/testing'

import { AGY_RELOAD_CUT, brainCut, CURSOR_RELOAD_CUT, cutLeft, cutSaid, isReloadCut, redoBrain, RELOAD_CUT, reloadCutFor } from './reload'

/** What crew says of a Codex run its own load cut: to the person, and to the brain in words it can act on. */

describe('what crew says of a Codex run its load cut', () => {
  test('says a run started again after a reload the same whoever leads the flow', () => {
    const said = cutSaid('QA', 'reload')
    expect(said).not.toMatch(/大腦/)
    expect(said).toMatch(/重新開始/)
    expect(said).not.toMatch(/接續/)
  })

  test('tells the brain to call resume only in a flow it leads that nobody held', () => {
    const said = cutSaid('PM', false)
    expect(brainCut(said, { lead: 'brain' })).toMatch(/用 crew 工具的 resume（action: resume）重新開始/)
    for (const l of [{ lead: 'brain', paused: 'person' }, { lead: 'brain', paused: 'offer' }, { lead: 'brain', flow: { stage: 'approving' } }, {}]) {
      expect(brainCut(said, l)).toMatch(/請使用者在面板的「設定」分頁按［接續］重新開始/)
      expect(brainCut(said, l)).not.toMatch(/resume/)
    }
  })

  test('tells the brain the cut work that could not start again waits for the person, and the work that did, as it is', () => {
    const failed = 'PM 剛才在 Codex 上的那一輪沒有自己重新開始：看板不在。要接著做就按［接續］。'
    expect(redoBrain(false, failed, false)).toBe('crew 重新載入後：PM 剛才在 Codex 上的那一輪沒有自己重新開始：看板不在。要接著做就請使用者在面板的「設定」分頁按［接續］。')
    expect(redoBrain(true, 'PM 剛才在 Codex 上的那一輪重新開始。', true)).toBe('crew 換上新版本：PM 剛才在 Codex 上的那一輪重新開始。')
  })
})

describe('a run on Cursor its load cut', () => {
  test('ends for a reload in Cursor’s words; any other engine’s, in Codex’s', () => {
    expect(reloadCutFor('cursor')).toBe(CURSOR_RELOAD_CUT)
    expect(CURSOR_RELOAD_CUT).toMatch(/^Cursor /)
    expect(reloadCutFor('codex')).toBe(RELOAD_CUT)
    expect(reloadCutFor(undefined)).toBe(RELOAD_CUT)
    expect(CURSOR_RELOAD_CUT).not.toBe(RELOAD_CUT)
  })

  test('either engine’s reason is a reload’s cut; a failure of the run’s own is not', () => {
    expect(isReloadCut(CURSOR_RELOAD_CUT)).toBe(true)
    expect(isReloadCut(RELOAD_CUT)).toBe(true)
    expect(isReloadCut('error')).toBe(false)
    expect(isReloadCut(undefined)).toBe(false)
    expect(isReloadCut(`${CURSOR_RELOAD_CUT}了`)).toBe(false)
  })

  test('a lane left waiting for 接續 by a cut of the flow’s Cursor run is one an earlier load’s cut left, as a Codex run’s is', () => {
    const cut = (engine: unknown, reason: string, run?: string) => ({ state: 'blocked', engine, doing: `這一輪沒有完成（${reason}）`, ...(run === undefined ? {} : { run }) })
    expect(cutLeft(cut('cursor', CURSOR_RELOAD_CUT))).toBe(true)
    expect(cutLeft(cut('codex', RELOAD_CUT))).toBe(true)
    // One on Antigravity, as well.
    expect(cutLeft(cut('agy', AGY_RELOAD_CUT))).toBe(true)
    expect(cutLeft(cut('agy', AGY_RELOAD_CUT, 'person'))).toBe(false)
    // A lane on Claude (no engine kept), the person's own run, a lane at work, or one stopped for another reason: none is.
    expect(cutLeft(cut(undefined, CURSOR_RELOAD_CUT))).toBe(false)
    expect(cutLeft(cut('claude', CURSOR_RELOAD_CUT))).toBe(false)
    expect(cutLeft(cut('cursor', CURSOR_RELOAD_CUT, 'person'))).toBe(false)
    expect(cutLeft({ ...cut('cursor', CURSOR_RELOAD_CUT), state: 'working' })).toBe(false)
    expect(cutLeft(cut('cursor', 'error'))).toBe(false)
  })

  test('is said of Cursor, with its work going on on Claude, by the routing table; never of Codex', () => {
    for (const again of ['news', 'reload', false] as const) {
      const said = cutSaid('全端', again, 'Cursor')
      expect(said).toMatch(/跑在 Cursor 上的這一輪跟著結束/)
      expect(said).toMatch(/這不是 Cursor 或模型的問題/)
      expect(said).toMatch(/照分派表改在 Claude 上做/)
      expect(said).not.toMatch(/Codex|不需要換引擎/)
    }
    // Left for the person, it says where to press.
    expect(cutSaid('全端', false, 'Cursor')).toMatch(/在面板的「設定」分頁按［接續］重新開始。$/)
    expect(cutSaid('全端', 'reload', 'Cursor')).not.toMatch(/接續/)
    // A Codex run keeps its own words: the role stays on Codex.
    expect(cutSaid('PM', 'reload')).toMatch(/這不是 Codex 或模型的問題，跑在 Claude 上的角色不受影響，不需要換引擎/)
  })
})
