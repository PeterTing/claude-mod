import { describe, expect, test } from 'claude-code/testing'

import { ownPane } from './ownpane'

/**
 * crew's pane presses are crew's by the name it is loaded as (L-1): a copy
 * of crew renamed for a test (crewqg) drew its pane under that name, its
 * hooks looked for "crew", and the band's 改在這裡跑 and 知道了 and a
 * follower's 重開網頁 did nothing.
 */

const as = (name: string) => ({ plugin: { name, root: '/p' } })

describe('a press on crew’s own pane', () => {
  test('L-1 a copy of crew loaded under another name takes the presses on its own pane', () => {
    expect(ownPane(as('crewqg'), { plugin: 'crewqg', requestId: 'crew' }, 'crew')).toBe(true)
    expect(ownPane(as('crew'), { plugin: 'crew', requestId: 'crew' }, 'crew')).toBe(true)
  })

  test('L-1 another plugin’s press, or one on another drawing, is not crew’s', () => {
    expect(ownPane(as('crewqg'), { plugin: 'crew', requestId: 'crew' }, 'crew')).toBe(false)
    expect(ownPane(as('crew'), { plugin: 'crewqg', requestId: 'crew' }, 'crew')).toBe(false)
    expect(ownPane(as('crewqg'), { plugin: 'crewqg', requestId: 'tool-1' }, 'crew')).toBe(false)
    expect(ownPane(as('crewqg'), {}, 'crew')).toBe(false)
  })
})
