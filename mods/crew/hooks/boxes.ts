/**
 * QA's boxes on its screenshots, measured rather than guessed: on 2026-11-19
 * the person saw three items of one card frame the same whole main area. QA
 * has crew measure an element by calling browser_evaluate with the function
 * `crew-box` and the element's target; crew runs its own code there instead,
 * keeps what it measured, and ties it to the screenshots QA takes before its
 * next step. The box a card shows is crew's measure, in the screenshot's
 * pixels. A box QA did not have measured, one outside the picture, one over
 * half of it, or two items on one element go back to QA. Pure.
 */

import type { Shot } from './app'

/** What QA writes as browser_evaluate's function to have crew measure the element it targets. */
export const BOX_WORD = 'crew-box'

/**
 * crew's measuring, run in the page on the element QA targets: the element
 * brought into view when it is not, its box in the viewport and on the page,
 * the sizes of both, the page's path, and where the element is in the page.
 */
export const BOX_FN =
  "(el) => { el.scrollIntoView({ block: 'nearest', inline: 'nearest' }); const r = el.getBoundingClientRect(); const d = document.documentElement; const at = []; for (let n = el; n && n.nodeType === 1 && at.length < 64; n = n.parentElement) { const p = n.parentElement; at.unshift(n.tagName.toLowerCase() + (p ? ':' + (Array.prototype.indexOf.call(p.children, n) + 1) : '')) } return { crew_box: 1, bx: Math.round(r.left), by: Math.round(r.top), bw: Math.round(r.width), bh: Math.round(r.height), px: Math.round(r.left + scrollX), py: Math.round(r.top + scrollY), vw: innerWidth, vh: innerHeight, pw: Math.max(d.scrollWidth, innerWidth), ph: Math.max(d.scrollHeight, innerHeight), path: location.pathname + location.search, node: at.join('>') } }"

/** What crew measured: the element's box in the viewport (b…) and on the page (p…), the viewport's and the page's sizes, the page's path, and where the element is. */
export type Measured = { bx: number; by: number; bw: number; bh: number; px: number; py: number; vw: number; vh: number; pw: number; ph: number; path: string; node: string }

/** A screenshot's measure: the element measured before it, and whether the screenshot is of the whole page. */
export type ShotMeasure = Measured & { full: boolean }

/** QA's tools after which what crew measured still stands: they look and change nothing (a wait lets the page move, so it is not one). */
export const BOX_KEEPS: ReadonlySet<string> = new Set(['browser_take_screenshot', 'browser_snapshot', 'browser_console_messages', 'browser_network_requests'])

/** Over this share of a screenshot, a box frames no spot of its own. */
export const BOX_MOST = 0.5

/** A tool call's result as the model reads it: core's text, else the text blocks of the result itself (an answer a hook gave has no text). */
export function resultText(r: { text?: unknown; result?: unknown }): string {
  if (typeof r.text === 'string') return r.text
  const v = r.result
  if (typeof v === 'string') return v
  const content = typeof v === 'object' && v !== null && Array.isArray((v as { content?: unknown }).content) ? (v as { content: unknown[] }).content : undefined
  const blocks: unknown[] = Array.isArray(v) ? v : (content ?? [])
  return blocks
    .map(b => {
      const t = typeof b === 'object' && b !== null ? (b as { type?: unknown; text?: unknown }) : {}
      return t.type === 'text' && typeof t.text === 'string' ? t.text : ''
    })
    .filter(x => x !== '')
    .join('\n')
}

/** What crew measured, read from browser_evaluate's result as the model reads it; none when it holds no measure of crew's. */
export function measuredOf(text: string): Measured | undefined {
  if (!/"crew_box"\s*:\s*1\b/.test(text)) return undefined
  const num = (k: string): number => {
    const m = new RegExp(`"${k}"\\s*:\\s*(-?\\d+(?:\\.\\d+)?)`).exec(text)
    return m === null ? Number.NaN : Number(m[1])
  }
  const str = (k: string): string => {
    const m = new RegExp(`"${k}"\\s*:\\s*("(?:[^"\\\\]|\\\\.)*")`).exec(text)
    if (m === null) return ''
    try {
      return String(JSON.parse(m[1] ?? '""')).slice(0, 400)
    } catch {
      return ''
    }
  }
  const m = { bx: num('bx'), by: num('by'), bw: num('bw'), bh: num('bh'), px: num('px'), py: num('py'), vw: num('vw'), vh: num('vh'), pw: num('pw'), ph: num('ph'), path: str('path'), node: str('node') }
  const sizes = [m.vw, m.vh, m.pw, m.ph]
  if (![m.bx, m.by, m.bw, m.bh, m.px, m.py, ...sizes].every(Number.isFinite) || !sizes.every(v => v > 0) || m.bw < 0 || m.bh < 0) return undefined
  return m
}

const B64 = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/'

/** The width and height a PNG says in its header, from its bytes as base64; none for another kind of file. */
export function pngSize(base64: string): { w: number; h: number } | undefined {
  const head = base64.slice(0, 32)
  const bytes: number[] = []
  for (let k = 0; k + 3 < head.length; k += 4) {
    const v = [0, 1, 2, 3].map(j => B64.indexOf(head[k + j] ?? ''))
    if (v.some(x => x < 0)) return undefined
    const [a = 0, b = 0, c = 0, d = 0] = v
    bytes.push((a << 2) | (b >> 4), ((b & 15) << 4) | (c >> 2), ((c & 3) << 6) | d)
  }
  const sig = [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]
  if (bytes.length < 24 || !sig.every((x, k) => bytes[k] === x)) return undefined
  const at = (k: number): number => (((bytes[k] ?? 0) << 24) >>> 0) + ((bytes[k + 1] ?? 0) << 16) + ((bytes[k + 2] ?? 0) << 8) + (bytes[k + 3] ?? 0)
  const w = at(16)
  const h = at(20)
  return w > 0 && h > 0 ? { w, h } : undefined
}

/**
 * The measured element's box on its screenshot, in the picture's pixels (the
 * picture's own size when crew could read it, else the viewport's or the
 * page's), cut to the picture; with the share of the picture it takes. None
 * when the element is not in the picture.
 */
export function boxOn(m: ShotMeasure, img: { w: number; h: number } | undefined): { box: NonNullable<Shot['box']>; share: number } | undefined {
  const fw = m.full ? m.pw : m.vw
  const fh = m.full ? m.ph : m.vh
  const x0 = m.full ? m.px : m.bx
  const y0 = m.full ? m.py : m.by
  const w = img?.w ?? fw
  const h = img?.h ?? fh
  const sx = w / fw
  const sy = h / fh
  const clamp = (v: number, most: number): number => Math.max(0, Math.min(most, Math.round(v)))
  const x = clamp(x0 * sx, w)
  const y = clamp(y0 * sy, h)
  const right = clamp((x0 + m.bw) * sx, w)
  const bottom = clamp((y0 + m.bh) * sy, h)
  if (right - x < 2 || bottom - y < 2) return undefined
  return { box: { x, y, width: right - x, height: bottom - y }, share: ((right - x) * (bottom - y)) / (w * h) }
}

/** A box an item's screenshot shows, as crew measured it: the item (from 1), which screenshot, the page and the element, and the share of the picture. */
export type Spot = { item: number; label: string; kind: 'desktop' | 'phone'; path: string; node: string; share: number }

/** What QA gets back when a box is not crew's measure, falls outside its picture, frames too much, or frames another item's element; none when every box is fine. */
export function boxesSaid(spots: readonly Spot[], unmeasured: readonly string[], outside: readonly string[]): string | undefined {
  const said: string[] = []
  if (unmeasured.length > 0)
    said.push(
      `${unmeasured.join('、')}的 box 不是 crew 量的：截圖前用 browser_evaluate 量那個元素（target 填 browser_snapshot 裡它的 ref，element 寫它是什麼，function 只填 ${BOX_WORD}），量完不要再點、捲動、等待或改寬度，馬上用 browser_take_screenshot 截整個畫面（不要填 target）；box 照抄 ${BOX_WORD} 回的 bx、by、bw、bh。crew 會用它量到的框`,
    )
  if (outside.length > 0) said.push(`${outside.join('、')}：量的元素不在截圖裡，或它是隱藏的（寬或高是 0）。量完不要再捲動或操作，馬上截圖；隱藏的元素先讓它顯示出來再量`)
  const big = spots.filter(s => s.share > BOX_MOST)
  if (big.length > 0)
    said.push(
      `${big.map(s => `${s.label}框了畫面的 ${Math.round(s.share * 100)}%`).join('、')}：box 框這件自己要看的那個元素（一列、一個按鈕、一個標題、一張卡片），不要框整個主畫面、側欄或表格外框；這件真的是整個畫面的，就不要填 box`,
    )
  const same: string[] = []
  for (const [k, a] of spots.entries())
    for (const b of spots.slice(k + 1))
      if (a.item !== b.item && a.kind === b.kind && a.path === b.path && a.node !== '' && a.node === b.node) {
        const pair = `第 ${a.item}、${b.item} 件`
        if (!same.includes(pair)) same.push(pair)
      }
  if (same.length > 0) said.push(`${same.join('；')}框的是同一個元素：使用者看不出各件要看哪裡。各框這件自己要看的那個元素；真的是同一個地方的，就合成一件（ask 一起寫）`)
  return said.length === 0 ? undefined : `${said.join('。')}。改好之後再用 check_report 送一次。`
}

/** QA's crew-box call with no element to measure. */
export const BOX_NO_TARGET = `function 填 ${BOX_WORD} 時，target 要填 browser_snapshot 裡那個元素的 ref（element 寫它是什麼）：crew 量的是那個元素。`
