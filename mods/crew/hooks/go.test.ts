import { describe, expect, test } from 'claude-code/testing'

import { goOf, goWord } from './go'
import { TABS } from './views'

describe('the words a press on the pane takes crew’s web page by', () => {
  test('name every tab the pane draws, and 待你決定: a press on any of them moves the page there', () => {
    for (const [id, label] of TABS) {
      expect(goOf(id)?.tab).toBe(id)
      expect(goOf(id)?.say).toBe(label)
    }
    expect(goOf('decide')?.tab).toBe('decide')
    // The tab the pane's row has besides those the page had first: once missing, its press did nothing.
    expect(goOf('brain')).toMatchObject({ tab: 'brain', say: '大腦處理' })
  })

  test('are only crew’s own: a name every object has is no tab', () => {
    for (const word of ['constructor', 'toString', 'hasOwnProperty', '__proto__', 'valueOf']) expect(goOf(word)).toBeUndefined()
    expect(goWord(['constructor'], 'overview')).toBe('overview')
  })
})
