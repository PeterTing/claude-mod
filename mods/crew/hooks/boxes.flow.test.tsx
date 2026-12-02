import { describe, expect, test } from 'claude-code/testing'
import type { Engine } from 'claude-code/testing'

import { BOX_FN } from './boxes'
import { agentOf, APP_CMD, APP_URL, build, command, designed, done, PLAN, reportShots, ROOT, SPLIT, start, world, write } from './world'

/** QA's boxes on the pictures the person looks at: measured by crew on the element QA names, never QA's own guess. */

const SCREENS = [
  { op: 'add_design', feature: 'PRD-001', title: '方案選擇頁', kind: 'screen', body: '版面：三張方案卡片。', html: '<p>mockup</p>' },
  { op: 'add_design', feature: 'PRD-002', title: '取消頁', kind: 'screen', body: '版面：取消按鈕。', html: '<p>mockup</p>' },
]

const planned = async ($: Engine) => {
  await $.command.run(command('start docs/PRD.md'))
  await write($, 'a-pm-1', SPLIT)
  await done($, 'a-pm-1')
  await write($, 'a-qa-2', [{ op: 'add_test_case', criteria: ['AC-001', 'AC-002'], title: 't', steps: ['s'], expected: 'e' }])
  await done($, 'a-qa-2')
  await write($, 'a-uiux-3', SCREENS)
  await designed($)
  await write($, 'a-techlead-4', PLAN)
  await done($, 'a-techlead-4')
}

/** Where each element QA names is, as the page would say: a row, a button, the whole main area. */
const PLACES: Record<string, { bx: number; by: number; bw: number; bh: number; node: string }> = {
  e1: { bx: 300, by: 120, bw: 400, bh: 60, node: 'html>body:2>main:1>table:3>tr:2' },
  e2: { bx: 1200, by: 40, bw: 120, bh: 36, node: 'html>body:2>main:1>header:1>button:2' },
  e9: { bx: 240, by: 0, bw: 1200, bh: 900, node: 'html>body:2>main:1' },
}

const said = (m: Record<string, unknown>): string => `### Evaluation result\n\`\`\`json\n${JSON.stringify(m, null, 2)}\n\`\`\`\n### Ran Playwright code\nawait page.evaluate(...)`

describe('QA’s boxes, measured by crew', () => {
  test('are crew’s measure of the element QA names; one QA guessed, one too big, or two items on one element go back', { timeoutMs: 60_000 }, async ($, on) => {
    const w = world($, on)
    // The browser, beneath crew's hooks: what the page says of the element, and the screenshot it saves.
    const ran: string[] = []
    on('tool.call', { tool: 'mcp__crewbrowser__browser_evaluate' }, (_$, e: any) => {
      ran.push(String(e.function))
      const p = PLACES[String(e.target)]
      if (p === undefined) return { result: [{ type: 'text', text: '### Error\nRef not found' }] }
      return { result: [{ type: 'text', text: said({ crew_box: 1, ...p, px: p.bx, py: p.by, vw: 1440, vh: 900, pw: 1440, ph: 900, path: '/plans' }) }] }
    })
    on('tool.call', { tool: 'mcp__crewbrowser__browser_take_screenshot' }, (_$, e: any) => {
      w.disk.set(String(e.filename), 'png')
      return { result: [{ type: 'text', text: `Took the viewport screenshot and saved it as ${String(e.filename)}` }] }
    })
    on('tool.call', { tool: 'mcp__crewbrowser__browser_click' }, () => ({ result: [{ type: 'text', text: 'clicked' }] }))
    on('tool.call', { tool: 'mcp__crewbrowser__browser_resize' }, () => ({ result: [{ type: 'text', text: 'resized' }] }))
    await start($)
    await planned($)
    await build($)
    await $.command.run(command(`start-command ${APP_CMD}`))
    await $.command.run(command(`app-url ${APP_URL}`))
    // QA starts at the engine's next frame once the app is set: the run crew started to find how to start it ends with nothing found.
    let finder = ''
    for (let n = 0; n < 20 && agentOf('checker') === 'a-checker-0'; n++) {
      await w.clock.advance(10_000)
      await $.turn.complete({ answer: '好', durationMs: 5, isAborted: false, turnId: `turn-b-${n}`, reason: 'answer' } as never)
      if (agentOf('finder') !== 'a-finder-0' && agentOf('finder') !== finder) {
        finder = agentOf('finder')
        await done($, finder)
      }
    }
    const qa = agentOf('checker')
    expect(qa).not.toBe('a-checker-0')
    const feature = /請在 app 裡實際操作 (\S+)/.exec(w.spawned.filter(x => x.subagentType === 'crew:checker').at(-1)?.prompt ?? '')?.[1] ?? ''
    const f = feature.toLowerCase()
    const tool = (name: string, input: Record<string, unknown>) => $.tool.call({ tool: `mcp__crewbrowser__${name}`, tool_use_id: `t-${Math.random()}`, agentId: qa, ...input } as never) as Promise<{ result?: unknown; deny?: string }>
    const measure = (target: string) => tool('browser_evaluate', { function: 'crew-box', target, element: target })
    const shoot = (name: string) => tool('browser_take_screenshot', { type: 'png', filename: name })
    const guess = { x: 10, y: 20, width: 100, height: 40 }
    const item = (n: number, desktop: string, phone = `${f}-${n}-phone.png`) => ({ criterion: 'AC-001', ask: `看第 ${n} 件`, saw: '照驗收條件做到了', desktop: { file: desktop, box: guess }, phone: { file: phone, box: guess } })
    const report = async (items: object[]) => String((await reportShots($, qa, { items })).result)

    // QA's own numbers, with nothing measured: back to QA, with how to have crew measure.
    await shoot(`${f}-0-desktop.png`)
    await shoot(`${f}-0-phone.png`)
    expect(await report([item(1, `${f}-0-desktop.png`, `${f}-0-phone.png`)])).toMatch(/^第 1 件的桌機截圖、第 1 件的手機截圖的 box 不是 crew 量的：截圖前用 browser_evaluate 量那個元素/)
    // A measure with no element: refused.
    expect((await tool('browser_evaluate', { function: 'crew-box' })).deny).toMatch(/target 要填 browser_snapshot 裡那個元素的 ref/)

    // crew runs its own code on the element, in place of the word QA wrote.
    await measure('e1')
    expect(ran.at(-1)).toBe(BOX_FN)
    await shoot(`${f}-1-desktop.png`)
    await measure('e2')
    await shoot(`${f}-2-desktop.png`)
    await measure('e9')
    await shoot(`${f}-3-desktop.png`)
    // A click after the measure moves the page: the next screenshot has no measure.
    await measure('e1')
    await tool('browser_click', { target: 'e5', element: '下一頁' })
    await shoot(`${f}-4-desktop.png`)
    await measure('e1')
    await shoot(`${f}-5-desktop.png`)
    // At phone width, each element measured again.
    await tool('browser_resize', { width: 390, height: 844 })
    await measure('e1')
    await shoot(`${f}-1-phone.png`)
    await measure('e2')
    await shoot(`${f}-2-phone.png`)
    // QA's own JavaScript is QA's: crew does not take it for a measure.
    await tool('browser_evaluate', { function: '() => document.title' })
    expect(ran.at(-1)).toBe('() => document.title')

    expect(await report([item(1, `${f}-1-desktop.png`), item(2, `${f}-3-desktop.png`)])).toMatch(/第 2 件的桌機截圖框了畫面的 83%：box 框這件自己要看的那個元素/)
    expect(await report([item(1, `${f}-1-desktop.png`), item(2, `${f}-4-desktop.png`)])).toMatch(/^第 2 件的桌機截圖的 box 不是 crew 量的/)
    expect(await report([item(1, `${f}-1-desktop.png`), item(2, `${f}-5-desktop.png`)])).toMatch(/^第 1、2 件框的是同一個元素/)

    // Each item on its own element: taken, each box as crew measured it, whatever QA wrote.
    expect(await report([item(1, `${f}-1-desktop.png`), item(2, `${f}-2-desktop.png`)])).toMatch(/^收到 /)
    const file = [...w.disk.keys()].find(p => p.endsWith('acceptance.json')) ?? ''
    const kept = JSON.parse(w.disk.get(file) ?? '{}') as { features: Record<string, { items: { desktop?: { box?: object }; phone?: { box?: object } }[] }[]> }
    const items = kept.features[feature]?.at(-1)?.items ?? []
    expect(items.map(i => i.phone?.box)).toEqual(items.map(i => i.desktop?.box))
    expect(items.map(i => i.desktop?.box)).toEqual([
      { x: 300, y: 120, width: 400, height: 60 },
      { x: 1200, y: 40, width: 120, height: 36 },
    ])
  })
})
