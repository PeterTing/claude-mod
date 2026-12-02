import { describe, expect, test } from 'claude-code/testing'

import { BOX_FN, boxesSaid, boxOn, measuredOf, pngSize, resultText, type Measured } from './boxes'

/** browser_evaluate's result as the model reads it, for a measure. */
const said = (m: Record<string, unknown>): string => `### Evaluation result\n\`\`\`json\n${JSON.stringify({ crew_box: 1, ...m }, null, 2)}\n\`\`\`\n### Ran Playwright code\nawait page.evaluate(...)`

const M: Measured = { bx: 300, by: 120, bw: 400, bh: 60, px: 300, py: 920, vw: 1440, vh: 900, pw: 1440, ph: 3000, path: '/leads/find/3f2a', node: 'html>body:2>main:1>table:3>tr:2' }

/** A PNG's first bytes as base64: its signature and IHDR with the width and height given. */
const png = (w: number, h: number): string => {
  const b = new Uint8Array(33)
  b.set([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0, 0, 0, 13, 0x49, 0x48, 0x44, 0x52])
  const v = new DataView(b.buffer)
  v.setUint32(16, w)
  v.setUint32(20, h)
  let s = ''
  for (const x of b) s += String.fromCharCode(x)
  return btoa(s)
}

describe('QA’s boxes, as crew measures them', () => {
  test('crew’s measuring is one function the browser can run on the element', () => {
    expect(BOX_FN.startsWith('(el) => {')).toBe(true)
    expect(BOX_FN.endsWith('}')).toBe(true)
    // The hooks' sandbox runs no code from strings: the brackets balance, and the result names each field measuredOf reads.
    const depth = [...BOX_FN.replace(/'[^']*'/g, "''")].reduce((d, c) => (d < 0 ? d : d + ('({['.includes(c) ? 1 : ')}]'.includes(c) ? -1 : 0)), 0)
    expect(depth).toBe(0)
    for (const k of ['crew_box: 1', 'bx:', 'by:', 'bw:', 'bh:', 'px:', 'py:', 'vw:', 'vh:', 'pw:', 'ph:', 'path:', 'node:']) expect(BOX_FN).toContain(k)
  })

  test('are read from browser_evaluate’s result, and nothing else is a measure', () => {
    expect(measuredOf(said(M))).toEqual(M)
    expect(measuredOf(said({ ...M, path: 'a "quoted" "bx": 9' }))?.bx).toBe(300)
    expect(measuredOf('{"x": 1, "y": 2, "width": 3, "height": 4}')).toBeUndefined()
    expect(measuredOf(said({ ...M, vw: 0 }))).toBeUndefined()
    expect(measuredOf(said({ bx: 1 }))).toBeUndefined()
  })

  test('are read from the text the model reads: core’s, or the result’s own text blocks', () => {
    expect(resultText({ text: 'a', result: [{ type: 'text', text: 'b' }] })).toBe('a')
    expect(resultText({ result: [{ type: 'text', text: 'b' }, { type: 'image', data: 'x' }, { type: 'text', text: 'c' }] })).toBe('b\nc')
    expect(resultText({ result: { content: [{ type: 'text', text: 'd' }] } })).toBe('d')
    expect(resultText({ result: 'e' })).toBe('e')
    expect(resultText({ result: { stdout: 'f' } })).toBe('')
  })

  test('a PNG says its size in its header; any other file says none', () => {
    expect(pngSize(png(1440, 900))).toEqual({ w: 1440, h: 900 })
    expect(pngSize(btoa('GIF89a............................'))).toBeUndefined()
    expect(pngSize('')).toBeUndefined()
  })

  test('are in the screenshot’s pixels: the viewport’s box for a view, the page’s for a whole page, scaled to the picture, cut to it', () => {
    expect(boxOn({ ...M, full: false }, { w: 1440, h: 900 })).toEqual({ box: { x: 300, y: 120, width: 400, height: 60 }, share: (400 * 60) / (1440 * 900) })
    expect(boxOn({ ...M, full: true }, { w: 1440, h: 3000 })?.box).toEqual({ x: 300, y: 920, width: 400, height: 60 })
    expect(boxOn({ ...M, full: false }, { w: 2880, h: 1800 })?.box).toEqual({ x: 600, y: 240, width: 800, height: 120 })
    expect(boxOn({ ...M, full: false }, undefined)?.box).toEqual({ x: 300, y: 120, width: 400, height: 60 })
    expect(boxOn({ ...M, by: 880, full: false }, undefined)?.box).toEqual({ x: 300, y: 880, width: 400, height: 20 })
    // Out of the picture: QA scrolled or acted after the measure.
    expect(boxOn({ ...M, by: 1200, full: false }, undefined)).toBeUndefined()
  })

  test('go back when not measured, out of the picture, over half of it, or two items on one element', () => {
    const spot = (item: number, share: number, node = `n${item}`) => ({ item, label: `第 ${item} 件的桌機截圖`, kind: 'desktop' as const, path: '/leads', node, share })
    expect(boxesSaid([spot(1, 0.1), spot(2, 0.2)], [], [])).toBeUndefined()
    expect(boxesSaid([], ['第 1 件的桌機截圖'], [])).toMatch(/^第 1 件的桌機截圖的 box 不是 crew 量的：截圖前用 browser_evaluate 量那個元素（target 填/)
    expect(boxesSaid([], [], ['第 2 件的手機截圖'])).toMatch(/^第 2 件的手機截圖：量的元素不在截圖裡/)
    expect(boxesSaid([spot(1, 0.74)], [], [])).toMatch(/^第 1 件的桌機截圖框了畫面的 74%：box 框這件自己要看的那個元素/)
    expect(boxesSaid([spot(1, 0.1, 'main'), spot(2, 0.1, 'main'), spot(3, 0.1, 'main')], [], [])).toMatch(/^第 1、2 件；第 1、3 件；第 2、3 件框的是同一個元素/)
    // One item's desktop and phone pictures of one element are its own.
    expect(boxesSaid([spot(1, 0.1, 'main'), { ...spot(1, 0.1, 'main'), kind: 'phone' }], [], [])).toBeUndefined()
  })
})
