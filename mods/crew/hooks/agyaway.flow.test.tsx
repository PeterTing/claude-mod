import type { Engine } from 'claude-code/testing'
import { describe, expect, test } from 'claude-code/testing'

import { signedInAgy } from './agyworld'
import { command, paneUi, start, world } from './world'

/**
 * The brain's tune of a role that takes Antigravity's turn now: what it takes
 * away, and the press that brings it back. The full-stack on the table's order
 * (Cursor → Antigravity → Claude) goes back to that order with 先用 ［Cursor］;
 * ［Antigravity］ would set it on Antigravity first, past Cursor, for good. A
 * role the person set to 先用 Antigravity goes back with ［Antigravity］.
 */

const crew = ($: Engine, input: Record<string, unknown>) => $.tool.call({ tool: 'mcp__crew__crew', tool_use_id: `cw-${Math.random()}`, ...input } as never) as Promise<{ result: unknown }>

/** A press in the models tab's engine rows. */
const press = async ($: Engine, key: string) => {
  const ui = await paneUi($)
  await ui.press({ key: 'tab-models' })
  await ui.press({ key })
  await ui.unmount()
}

/** crew running a PRD, its Cursor and Antigravity checked. */
const checked = async ($: Engine) => {
  await start($)
  await $.command.run(command('start docs/PRD.md'))
  await press($, 'cursor-check')
  await press($, 'agy-check')
}

describe('the brain’s tune of a role on Antigravity now', () => {
  test('the full-stack on the table’s order, Cursor not signed in: back to that order with 先用 ［Cursor］, not ［Antigravity］', async ($, on) => {
    const w = world($, on)
    signedInAgy(w, {})
    w.cursorCli.loggedIn = false
    await checked($)
    const r = String((await crew($, { action: 'tune', role: 'fullstack', engine: 'claude', text: '先都用 Claude' })).result)
    expect(r).toMatch(/核准後這個角色的工作不再照分派表先用 Cursor、再用 Antigravity，都在 Claude 上；要回到分派表的順序，到「模型」分頁按「先用」的［Cursor］。/)
    expect(r).not.toMatch(/［Antigravity］/)
  })

  test('a full-stack the person set to 先用 Antigravity: back with 先用 ［Antigravity］', async ($, on) => {
    const w = world($, on)
    signedInAgy(w)
    await checked($)
    const r = String((await crew($, { action: 'tune', role: 'fullstack', engine: 'claude', text: '先都用 Claude' })).result)
    expect(r).toMatch(/核准後這個角色的工作不再先用 Antigravity，都在 Claude 上；要回去，到「模型」分頁按「先用」的［Antigravity］。/)
  })
})
