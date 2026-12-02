import { describe, expect, test } from 'claude-code/testing'

import { brainCut, cutSaid, redoBrain } from './reload'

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
