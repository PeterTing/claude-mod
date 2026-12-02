/**
 * Screenshots the person attaches on crew's web page to an answer (待你決定),
 * a 要改 (待你驗收) or a 退回 (設計稿), asked for 2026-11-26: the page sends
 * each to crew's local server, which checks it and keeps it in .crew/uploads
 * under a name made of its own bytes (web/server.py, upload), and puts their
 * names on a line of the decision (附圖：…). crew adds where they are to the
 * person's words after those are cut to their length, so the role the words
 * go to opens them; the decide page shows them again beside the words.
 */

import type { PageMessage } from './review'

/** A kept screenshot's name, as the server gives it. */
export const IMAGE_NAME = /^[0-9a-f]{16}\.(?:png|jpg|webp)$/

/** The most screenshots one reply carries. */
export const IMAGES_MAX = 8

/** Where the server keeps them: crew's own folder, out of git. */
export const uploadsOf = (crew: string): string => `${crew}/uploads`

/** The names on the decision's 附圖 line, each once, the most a reply carries. */
export const imagesOf = (line: string): string[] => [...new Set(line.trim().split(/\s+/).filter(n => IMAGE_NAME.test(n)))].slice(0, IMAGES_MAX)

/** The line crew adds to the person's words: how many, and where each is (the decide page finds them by it again). */
export const imagesSaid = (dir: string, names: readonly string[]): string =>
  names.length === 0 ? '' : `\n（使用者附了 ${names.length} 張圖，用你看圖片的工具打開來看：${names.map(n => `${dir}/${n}`).join('、')}）`

/** Each line crew added to the person's words for their screenshots. */
const IMAGES_LINE = /\n?（使用者附了 (\d+) 張圖，用你看圖片的工具打開來看：[^）]*）/g

/**
 * The person's words where there is no room for the pictures (crew's pane, a memory cut to its length): each line crew
 * added says how many, in short, and where they are to be seen.
 */
export const imagesShort = (text: string, where = '在 crew 網頁看'): string => text.replace(IMAGES_LINE, `（附了 $1 張圖，${where}）`)

/** The person's own words alone, without the lines crew added: what an option is matched on, and what a length limit counts. */
export const imagesOff = (text: string): string => text.replace(IMAGES_LINE, '')

/**
 * The person's words cut to `max`, counting their own words alone: each line crew added for their screenshots is kept
 * whole, after them, so the role the words go to still finds every picture. `end`: the last `max` are kept (words added
 * after earlier ones), not the first.
 */
export const saidCut = (text: string, max: number, end = false): string => {
  const own = imagesOff(text)
  const kept = own.length <= max ? own : end ? own.slice(-max) : own.slice(0, max)
  return kept + (text.match(IMAGES_LINE) ?? []).map(l => (l.startsWith('\n') ? l : `\n${l}`)).join('')
}

/** A Read of one screenshot the person attached, kept in crew's folder under the name the server gave it, and nothing else. */
export const uploadRead = (crew: string, path: unknown): boolean => {
  const dir = `${uploadsOf(crew)}/`
  return typeof path === 'string' && path.startsWith(dir) && IMAGE_NAME.test(path.slice(dir.length))
}

/** A decision with its screenshots added to the words they go with: an answer, a 要改, a 退回; any other is as it was. */
export function withImages<T extends PageMessage>(m: T, dir: string): T {
  const names = 'images' in m && m.images !== undefined ? m.images : []
  if (names.length === 0) return m
  const said = imagesSaid(dir, names)
  if (m.kind === 'answer') return { ...m, answer: m.answer + said }
  if (m.kind === 'accept' && m.verdict === 'changes') return { ...m, said: m.said + said }
  if (m.kind === 'design' && m.verdict === 'rejected') return { ...m, reason: m.reason + said }
  return m
}
