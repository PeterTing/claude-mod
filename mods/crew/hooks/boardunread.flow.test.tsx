import { describe, expect, test } from 'claude-code/testing'
import type { Engine } from 'claude-code/testing'

import { emptyLive, snapshotOf } from './live'
import { bandText, statusWords } from './views'
import { command, done, paneUi, ROOT, SPLIT, start, textOf, world, write } from './world'

/**
 * A board crew cannot read (a merge conflict, a file of its archive gone) is
 * not a board with no PRD: the page's head, its board tab, the pane and crew
 * status each say the board cannot be read and why, as the overview does, and
 * none offers to start a PRD. With the board read, their words are as before.
 */

type W = ReturnType<typeof world>

const BOARD = `${ROOT}/.crew/prd-tracker.json`
const WHY = /\.crew\/prd-tracker\.json 讀不懂/
/** What a project with no PRD is told: never said of a board crew cannot read. */
const NO_PRD = /還沒有開始任何 PRD|看板是空的|還沒開始|還沒有 PRD。在網頁上開始第一份/

const status = async ($: Engine): Promise<string> => (await $.command.run(command('status'))).text ?? ''

/** A PRD under way with its board split, the web page up. */
const split = async ($: Engine, w: W) => {
  await start($)
  for (let n = 0; n < 10 && w.web.started === 0; n++) await w.clock.advance(1_000)
  expect(w.web.started).toBeGreaterThan(0)
  await $.command.run(command('start docs/PRD.md'))
  await write($, 'a-pm-1', SPLIT)
  await done($, 'a-pm-1')
}

/** The frames crew sent one page, as JSON, oldest first. */
const framesOf = (w: W, client: string): { head: { chip?: string; text?: string }; body: unknown }[] =>
  w.web.posts
    .filter(p => p.url.endsWith('/_crew/frame'))
    .map(p => JSON.parse(p.body) as { client: string; frame: { head: { chip?: string; text?: string }; body: unknown } })
    .filter(p => p.client === client)
    .map(p => p.frame)

describe('a board crew cannot read', () => {
  test('the page’s head, its board tab, the pane and crew status say so with the reason, and offer no PRD to start', { timeoutMs: 60_000 }, async ($, on) => {
    const w = world($, on, { web: true })
    await split($, w)
    // Read: none of them says the board cannot be read.
    expect(await status($)).not.toMatch(/看板讀不到/)
    // The person's merge left the board unreadable.
    w.disk.set(BOARD, '{ "prd_items": [\n<<<<<<< HEAD\n')
    // crew status: the reason after the word, as the overview gives it.
    const said = await status($)
    expect(said).toMatch(/⚠ 看板讀不到：\.crew\/prd-tracker\.json 讀不懂/)
    expect(said).not.toMatch(NO_PRD)
    // The pane: its head's chip and lines say it, and none offers to start a PRD.
    const ui = await paneUi($)
    const pane = await textOf(ui)
    await ui.unmount()
    expect(pane).toMatch(/［看板讀不到］/)
    expect(pane).toMatch(WHY)
    expect(pane).not.toMatch(NO_PRD)
    // The page: its head and its board tab.
    const client = 'c-local-0001'
    w.web.say({ t: 'hello', client, tab: 'board', via: 'local' })
    for (let n = 0; n < 10 && framesOf(w, client).length === 0; n++) await w.clock.advance(1_000)
    const frame = framesOf(w, client).at(-1)
    if (frame === undefined) throw new Error('no frame')
    expect(frame.head.chip).toBe('看板讀不到')
    expect(frame.head.text).toMatch(WHY)
    expect(frame.head.text).not.toMatch(NO_PRD)
    const body = JSON.stringify(frame.body)
    expect(body).toMatch(/⚠ 看板讀不到：/)
    expect(body).toMatch(WHY)
    expect(body).not.toMatch(NO_PRD)
  })

  test('the words for a project with no PRD, and for a board crew reads, are as before', () => {
    const none = snapshotOf({ board: null, live: emptyLive(), now: 0 })
    expect(statusWords(none)).toEqual({ text: '這個專案還沒有開始任何 PRD。在網頁上選一份 PRD 開始，或直接跟 Claude 說要用 crew 做哪一份 PRD。' })
    expect(bandText(none, 'crew', true)).toBe(bandText(none, 'crew'))
    // A board too large to write is read: crew status names it as before, with no reason after it.
    const held = { ...none, prd: { id: 'shop', title: 'docs/PRD.md', progress: 0 }, boardProblem: { text: '看板檔太大了', write: true as const } }
    expect(bandText(held, 'crew', true)).toBe(bandText(held, 'crew'))
    expect(statusWords(held).chip).not.toBe('看板讀不到')
  })
})
