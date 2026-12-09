/**
 * The board's archive: the big fields of features that went live, moved out of
 * scope, or finished under an earlier PRD (task details; test case steps,
 * expected results, use cases and fixtures; design texts) moved off the board
 * into .crew/archive/, one file per move, so the board file, which Claude Code
 * reads and writes 4 MiB at most, stays small. Each archive put in place is
 * copied out of the project too (archivecopy.ts).
 *
 * Moved in the file, whole in memory: crew fills the fields back in whenever
 * it reads the board (filledNow, in register.tsx's boardState), and empties
 * the ones still as archived whenever it writes it (shrunk, in saveBoard).
 * Every reader (the roles' board tools, the gates, the pane, the web page, the
 * fingerprints test results and design decisions are kept by) sees the board
 * as it was; only the file is smaller. Each moved item names its archive
 * (`crew_archived`); a field changed since on the board wins, and the item is
 * written whole again, its mark gone.
 *
 * An archive is named by its text's fingerprint and never rewritten or
 * removed: its name is only ever put in place by a move of a file written
 * beside it and read back, so the name holds the whole file or nothing, and
 * the board loses a field only once the archive holding it is in place and
 * read back. A board whose archive is gone or unreadable reads as unreadable.
 *
 * This module loads amid register's import cycle: its top level holds only
 * constants, a Map, an atom and function declarations.
 */

import { atom, read } from 'claude-code'

import type { PrdItem, Tracker } from './board'
import { BOARD_REFUSE, boardTextOf, mib, sizeTold } from './boardsize'
import { backupArchives, copyAll } from './archivecopy'
import { mayAct } from './helmflag'
import { emptyLive } from './live'
import { liveFeatures, prdsOf } from './livefeat'
import { redact } from './memory'
import { designFeatures, droppedRequirements, fingerprint, refsOf } from './prd'
import { alignedElsewhere, BoardRefused, boardHeld, changeBoard, files, holdBoard, loadBoard, note, relativeOf, staysIn, tellBrain, toast, versionOf, writeCrew } from './register'
import { syslog } from './syslog'
import { loadWork } from './workgit'

/** crew's live state, the same as register.tsx's (the scan reads an atom only where it is made). */
const live = atom({ plugin: 'crew', key: 'live' } as const, emptyLive())

/** The folder under .crew the archives are in. */
export const ARCHIVE = 'archive'

/** A test case's fields that move. */
export type CaseBody = { steps?: string[]; expected?: string; use_cases?: string[]; fixture?: string }

/** An archive as crew writes and reads it: the fields moved, by the kind of item and its id. */
export type ArchiveFile = { crew_archive: 1; feature: string; tasks?: Record<string, { detail: string }>; test_cases?: Record<string, CaseBody>; designs?: Record<string, { body: string }> }

/** What of a feature is still to move, by the kind of item and its id. */
export type Moved = { tasks: Record<string, { detail: string }>; test_cases: Record<string, CaseBody>; designs: Record<string, { body: string }> }

type Kind = 'tasks' | 'test_cases' | 'designs'
type Body = Record<string, string | string[]>

/** The kinds of item, the list on the feature each is in, and the fields of each that move: a text, or a list of texts. */
const KINDS: readonly Kind[] = ['tasks', 'test_cases', 'designs']
const LIST: Record<Kind, string> = { tasks: 'tasks', test_cases: 'test_cases', designs: 'crew_designs' }
const FIELDS: Record<Kind, readonly (readonly [string, 'text' | 'list'])[]> = {
  tasks: [['detail', 'text']],
  test_cases: [
    ['steps', 'list'],
    ['expected', 'text'],
    ['use_cases', 'list'],
    ['fixture', 'text'],
  ],
  designs: [['body', 'text']],
}

/** A feature id crew names a file by: a plain name, so the path never leaves .crew/archive/. */
const FEATURE_ID = /^[A-Za-z0-9][A-Za-z0-9_-]{0,63}$/
/** An archive's file name, as crew makes it and as a mark on the board must be. */
const NAME = /^[A-Za-z0-9][A-Za-z0-9_-]{0,63}-[0-9a-f]{6}\.json$/

/** The mark a moved item carries: the archive its fields are in. */
const MARK = 'crew_archived'

/** The archives read or written in this load, by their full path: a name is its text's, and crew never rewrites one. */
const kept = new Map<string, ArchiveFile>()

/** Whether a pass is due (true as the module loads: once after every upgrade or reload), one is running, and the board file's version when crew last said it could not make the board writable. */
const pass = { due: true, running: false, stuckAt: '' }

const utf8 = (text: string): number => new TextEncoder().encode(text).length

const isRecord = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null && !Array.isArray(v)

/** A field's value when it is of its kind: a text, or a list of texts. */
function typed(v: unknown, kind: 'text' | 'list'): v is string | string[] {
  return kind === 'text' ? typeof v === 'string' : Array.isArray(v) && v.every(x => typeof x === 'string')
}

/** A value as nothing: what crew writes in place of a moved one, and what a field missing reads as. */
function emptyOf(v: unknown): boolean {
  return v === undefined || v === null || v === '' || (Array.isArray(v) && v.length === 0)
}

/** The same value, to the letter. */
function same(a: unknown, b: unknown): boolean {
  return JSON.stringify(a) === JSON.stringify(b)
}

/** The fields of an item that would move, in their order: none when nothing of it is of size, or one of them is of another type (the item stays as it is). */
function bodyOf(entry: unknown, kind: Kind): Body | undefined {
  if (!isRecord(entry) || typeof entry.id !== 'string') return undefined
  const body: Body = {}
  for (const [field, of] of FIELDS[kind]) {
    const v = entry[field]
    if (v === undefined || v === null) continue
    if (!typed(v, of)) return undefined
    if (!emptyOf(v)) body[field] = Array.isArray(v) ? [...v] : v
  }
  return Object.keys(body).length === 0 ? undefined : body
}

/** The items of a kind on a feature, as the board holds them. */
function listOf(item: PrdItem, kind: Kind): unknown[] {
  const v = (item as Record<string, unknown>)[LIST[kind]]
  return Array.isArray(v) ? v : []
}

/** The archived fields of one item, as the archive has them. */
function archivedOf(file: ArchiveFile | undefined, kind: Kind, id: string): Body | undefined {
  const all = file?.[kind] as Record<string, Body> | undefined
  return all !== undefined && Object.hasOwn(all, id) ? all[id] : undefined
}

/** An archive's text: an indent of 1 and a newline at the end, its parts in one order, so the same content is the same text and the same name. */
function textOf(file: ArchiveFile): string {
  const out: Record<string, unknown> = { crew_archive: 1, feature: file.feature }
  for (const kind of KINDS) {
    const all = file[kind] as Record<string, Body> | undefined
    if (all === undefined || Object.keys(all).length === 0) continue
    const ordered: Record<string, Body> = {}
    for (const [id, body] of Object.entries(all)) {
      const o: Body = {}
      for (const [field] of FIELDS[kind]) if (body[field] !== undefined) o[field] = body[field] as string | string[]
      ordered[id] = o
    }
    out[kind] = ordered
  }
  return `${JSON.stringify(out, null, 1)}\n`
}

/** An archive's text as crew writes it. */
export function archiveTextOf(file: ArchiveFile): string {
  return textOf(file)
}

/** An archive read from its text, each field checked: none when anything in it is not what crew writes. */
export function archiveFileOf(text: string): ArchiveFile | undefined {
  let v: unknown
  try {
    v = JSON.parse(text)
  } catch {
    return undefined
  }
  if (!isRecord(v) || v.crew_archive !== 1 || typeof v.feature !== 'string' || !FEATURE_ID.test(v.feature)) return undefined
  const file: ArchiveFile = { crew_archive: 1, feature: v.feature }
  for (const kind of KINDS) {
    const all = v[kind]
    if (all === undefined) continue
    if (!isRecord(all)) return undefined
    const out: Record<string, Body> = {}
    for (const [id, raw] of Object.entries(all)) {
      if (!isRecord(raw)) return undefined
      const body: Body = {}
      for (const [field, value] of Object.entries(raw)) {
        const of = FIELDS[kind].find(([f]) => f === field)?.[1]
        if (of === undefined || !typed(value, of)) return undefined
        body[field] = value
      }
      if (Object.keys(body).length === 0) return undefined
      out[id] = body
    }
    ;(file as Record<string, unknown>)[kind] = out
  }
  return file
}

/** An archive's name: the feature's id and its text's fingerprint. None for an id that is not a plain name. */
export function nameOf(feature: string, text: string): string | undefined {
  return FEATURE_ID.test(feature) ? `${feature}-${fingerprint(text)}.json` : undefined
}

/**
 * Whether a feature is out of scope: the PM moved it out (drop_feature), or
 * moved out every PRD requirement it answers (drop_requirement; a drop the PM
 * took back by linking the requirement again no longer counts). Either may be
 * undone (the board edited by hand, a requirement linked again): the fields
 * are filled back whenever the board is read, so nothing is lost then.
 */
export function outOfScope(board: Tracker, item: PrdItem): boolean {
  if (item.crew_dropped !== undefined) return true
  const refs = refsOf(item)
  if (refs.length === 0) return false
  const dropped = droppedRequirements(board)
  return refs.every(r => dropped.has(r))
}

/** Whether nothing is left to move. */
function noneIn(moved: Moved): boolean {
  return KINDS.every(kind => Object.keys(moved[kind]).length === 0)
}

/**
 * What of a feature is still to move: each item with a field of size, of the
 * right type, with an id no other item of its kind on the feature has, and no
 * mark naming an archive that holds it as it is now. `kept`, the archives by
 * their file names.
 */
export function archivableOf(item: PrdItem, kept_: ReadonlyMap<string, ArchiveFile>): Moved {
  const moved: Moved = { tasks: {}, test_cases: {}, designs: {} }
  for (const kind of KINDS) {
    const list = listOf(item, kind)
    const ids = list.map(e => (isRecord(e) && typeof e.id === 'string' ? e.id : undefined))
    for (const entry of list) {
      const body = bodyOf(entry, kind)
      if (body === undefined || !isRecord(entry)) continue
      const id = entry.id as string
      // Two items of one id: which one an archive's fields are would be a guess.
      if (ids.filter(i => i === id).length > 1) continue
      const mark = entry[MARK]
      if (typeof mark === 'string' && same(archivedOf(kept_.get(mark), kind, id), body)) continue
      ;(moved[kind] as Record<string, Body>)[id] = body
    }
  }
  return moved
}

/** The board with each moved item of a feature marked with its archive. */
export function withMarks(board: Tracker, feature: string, name: string, moved: Moved): Tracker {
  return {
    ...board,
    prd_items: board.prd_items.map(item => {
      if (item.id !== feature) return item
      const out: Record<string, unknown> = { ...item }
      for (const kind of KINDS) {
        const all = moved[kind] as Record<string, Body>
        if (Object.keys(all).length === 0 || !Array.isArray(out[LIST[kind]])) continue
        out[LIST[kind]] = (out[LIST[kind]] as unknown[]).map(e => (isRecord(e) && typeof e.id === 'string' && Object.hasOwn(all, e.id) ? { ...e, [MARK]: name } : e))
      }
      return out as PrdItem
    }),
  }
}

/** Goes over every marked item of the board: `each` gives the item as it is to be, or the same item to leave it. The board itself when no item changed. */
function eachMarked(board: Tracker, each: (entry: Record<string, unknown>, kind: Kind, name: string) => Record<string, unknown>): Tracker {
  let changed = false
  const items = board.prd_items.map(item => {
    let itemChanged = false
    const out: Record<string, unknown> = { ...item }
    for (const kind of KINDS) {
      const list = (item as Record<string, unknown>)[LIST[kind]]
      if (!Array.isArray(list)) continue
      let listChanged = false
      const next = list.map(e => {
        if (!isRecord(e) || typeof e[MARK] !== 'string' || typeof e.id !== 'string') return e
        const to = each(e, kind, e[MARK] as string)
        if (to !== e) listChanged = true
        return to
      })
      if (listChanged) {
        out[LIST[kind]] = next
        itemChanged = true
      }
    }
    if (!itemChanged) return item
    changed = true
    return out as PrdItem
  })
  return changed ? { ...board, prd_items: items } : board
}

/** The board with each marked item's empty fields filled back from its archive: a field changed on the board since keeps the board's value. `kept`, the archives by their file names. */
export function filledWith(board: Tracker, kept_: ReadonlyMap<string, ArchiveFile>): Tracker {
  return eachMarked(board, (entry, kind, name) => {
    const body = archivedOf(kept_.get(name), kind, entry.id as string)
    if (body === undefined) return entry
    let out: Record<string, unknown> | undefined
    for (const [field, value] of Object.entries(body)) {
      if (!emptyOf(entry[field])) continue
      out ??= { ...entry }
      out[field] = Array.isArray(value) ? [...value] : value
    }
    return out ?? entry
  })
}

/**
 * The board as its file is to be: each marked item whose fields are all as its
 * archive has them gets them empty, its mark kept; one with a field changed
 * since is written whole, its mark gone (the next move takes it up again). An
 * item whose archive crew has not read is written as it is.
 */
export function shrunkWith(board: Tracker, kept_: ReadonlyMap<string, ArchiveFile>): Tracker {
  if (kept_.size === 0) return board
  return eachMarked(board, (entry, kind, name) => {
    const file = kept_.get(name)
    if (file === undefined) return entry
    const body = archivedOf(file, kind, entry.id as string)
    if (body !== undefined && Object.entries(body).every(([field, value]) => same(entry[field], value))) {
      const out: Record<string, unknown> = { ...entry }
      for (const [field, value] of Object.entries(body)) out[field] = Array.isArray(value) ? [] : ''
      return out
    }
    const { [MARK]: _mark, ...whole } = entry
    return whole
  })
}

/** The folder of this repo's archives. */
function folder(): string {
  return `${files.crew}/${ARCHIVE}`
}

/** The archives of this repo read or written in this load, by their file names. */
function keptHere(): Map<string, ArchiveFile> {
  const dir = `${folder()}/`
  const out = new Map<string, ArchiveFile>()
  for (const [path, file] of kept) if (path.startsWith(dir)) out.set(path.slice(dir.length), file)
  return out
}

/** The board as read, its moved fields filled back in from the archives read in this load. */
export function filledNow(board: Tracker): Tracker {
  return filledWith(board, keptHere())
}

/** The board as its file is to be, the fields still as archived emptied: the board itself while no archive was read in this load. */
export function shrunk(board: Tracker): Tracker {
  const here = keptHere()
  return here.size === 0 ? board : shrunkWith(board, here)
}

/** A file's text, or none: not there, a link or out of the repo, or not read. */
async function readText($: any, path: string): Promise<string | undefined> {
  try {
    if (!(await $.fs.exists(path)) || !(await staysIn($, path))) return undefined
    return await $.fs.read(path)
  } catch {
    return undefined
  }
}

/** How what crew says of archives it cannot read begins: the board itself was read. */
const MISSING = '封存檔讀不到'

/** What crew says when the archives a board names cannot all be read: the files, three at most, and how many items are in them. */
export const missingSaid = (missing: readonly string[], items: number): string =>
  `${MISSING}（${missing.slice(0, 3).join('、')}${missing.length > 3 ? `等 ${missing.length} 個檔` : ''}）：看板上有 ${items} 個項目的步驟、任務細節或設計稿放在這些檔裡。請把這些檔放回 .crew/archive/（看板有進 git 的專案用 git 還原，沒有進 git 的從備份拿回來），再重新開啟 Claude Code`

/**
 * The board's problem in whole words when it is its archives' (missingSaid): the board was read, and its archives are
 * not found or not read, not the board unreadable. None for any other problem. `name`, the board's file as the repo names it.
 */
export const archiveSaid = (name: string, why: string): string | undefined => (why.startsWith(MISSING) ? `${name} 的${why}。crew 沒有改動看板。` : undefined)

/**
 * Whether the archives a board as read names can all be read, each holding
 * the items marked as in it: read now, those not read in this load, and kept
 * once read. A board one of whose archives is gone, unreadable or without an
 * item marked as in it is a board crew cannot read: it says which.
 */
export async function archiveProblem($: any, v: unknown): Promise<{ isOther: false; why: string } | undefined> {
  if (!isRecord(v) || !Array.isArray(v.prd_items)) return undefined
  // Each file the board names, in the order first named, and the items marked as in it.
  const named = new Map<string, { kind: Kind; id: string }[]>()
  for (const item of v.prd_items) {
    if (!isRecord(item)) continue
    for (const kind of KINDS) {
      const list = item[LIST[kind]]
      if (!Array.isArray(list)) continue
      for (const e of list) {
        if (!isRecord(e) || !Object.hasOwn(e, MARK)) continue
        const name = typeof e[MARK] === 'string' ? (e[MARK] as string) : String(JSON.stringify(e[MARK]))
        const at = named.get(name) ?? []
        at.push({ kind, id: typeof e.id === 'string' ? e.id : '' })
        named.set(name, at)
      }
    }
  }
  if (named.size === 0) return undefined
  const missing: string[] = []
  let items = 0
  for (const [name, marked] of named) {
    const path = `${folder()}/${name}`
    let file = NAME.test(name) ? kept.get(path) : undefined
    let why = ''
    if (!NAME.test(name)) why = '讀不懂'
    else if (file === undefined) {
      try {
        if (!(await $.fs.exists(path))) why = '找不到'
        else {
          const text = await readText($, path)
          file = text === undefined ? undefined : archiveFileOf(text)
          if (file === undefined) why = '讀不懂'
          // Kept only once read whole: one put back from git is read the next time crew starts.
          else kept.set(path, file)
        }
      } catch {
        why = '讀不懂'
      }
    }
    if (why === '') {
      const lacking = marked.find(m => m.id === '' || archivedOf(file, m.kind, m.id) === undefined)
      if (lacking !== undefined) why = `裡沒有 ${lacking.id === '' ? '編號' : lacking.id}`
    }
    if (why === '') continue
    // The name as the board has it, cut short: it is told, not followed.
    missing.push(`.crew/${ARCHIVE}/${name.slice(0, 80)} ${why}`)
    items += marked.length
  }
  return missing.length === 0 ? undefined : { isOther: false, why: missingSaid(missing, items) }
}

/** A board file's size as the move's words give it: MiB from one MiB (mib), KB under it, so a small board's change shows. */
function sizeSaid(bytes: number): string {
  return bytes >= 1024 * 1024 ? `${mib(bytes)} MiB` : `${Math.round(bytes / 1024)} KB`
}

/** The board file's size before and after a move; in bytes when the rounded sizes read the same. */
function fromTo(before: number, after: number): string {
  const a = sizeSaid(before)
  const b = sizeSaid(after)
  return a === b ? `${before} 位元組變成 ${after} 位元組` : `${a} 變成 ${b}`
}

/** How many features a move took, by why each was taken: live, moved out of scope, or finished under an earlier PRD with no record of going live. */
export type Moves = { live: number; dropped: number; old: number }

/** A count alone is that many live features. */
function movesOf(n: number | Moves): Moves {
  return typeof n === 'number' ? { live: n, dropped: 0, old: 0 } : n
}

/** The opening of what crew says of features whose fields it put in .crew/archive/ (`verb`: moved there, or written there), each kind counted. */
function movedHead(n: number | Moves, verb: string): string {
  const m = movesOf(n)
  const total = m.live + m.dropped + m.old
  if (m.dropped === 0 && m.old === 0) return `crew 把 ${total} 個已上線功能的設計稿、test case 步驟和任務細節${verb} .crew/archive/`
  const kinds = [m.live > 0 ? `已上線的 ${m.live} 個` : '', m.dropped > 0 ? `移出範圍的 ${m.dropped} 個` : '', m.old > 0 ? `之前的 PRD 已經做完、但沒有上線紀錄的 ${m.old} 個` : ''].filter(k => k !== '')
  return `crew 把 ${total} 個功能（${kinds.join('、')}）的設計稿、test case 步驟和任務細節${verb} .crew/archive/`
}

/** A move as the log tab lists it: how many of each kind. */
export function movedLine(m: Moves): string {
  return `${movedHead(m, '搬到了')}。`
}

/**
 * What crew says once it moved the big fields of features (`n`, how many of each kind; a count alone, live ones). `held`,
 * the board's writes were refused for its size till now; `unsure`, the finished features of the PRD under way crew could
 * not confirm are live, which it left; `following`, this conversation follows a PRD (a flow to go on with), else the write
 * refused was one asked of crew (a start, a decision), to be made again.
 */
export const archivedSaid = (n: number | Moves, before: number, after: number, held: boolean, unsure: number, following = true): string =>
  `${movedHead(n, '搬到了')}（每個功能一個檔），看板檔從 ${fromTo(before, after)}。` +
  (unsure > 0 ? `另外有 ${unsure} 個功能沒有上線紀錄，crew 也確認不了它們的程式已經在遠端主幹上（例如用 squash 合併之後，同幾行又被改過），這次沒有搬。` : '') +
  'crew 讀看板時會自動把它們讀回來，角色、面板和網頁看到的內容都不變。這些檔跟看板是一組的：看板有進 git 的專案，請把 .crew/archive/ 和看板一起 commit。看板沒有進 git 的專案，備份或搬移專案時要把 .crew/archive/ 一起帶走。crew 不會刪這些檔。' +
  (held ? (following ? '流程先前因為看板太大停住了：到面板的「設定」分頁按［接續］就會接著做。' : AGAIN) : '')

/** What a conversation that follows no PRD says of the write crew could not make: there is no flow to go on with, and the write is made again. */
const AGAIN = '剛才因為看板太大沒有寫進去的修改（例如開始一份 PRD），現在可以再做一次。'

/** What only the person can do once crew cannot make the board smaller itself; `following`, as in archivedSaid. */
const yoursOf = (following: boolean): string =>
  `crew 沒辦法自己再把看板變小，要由使用者決定怎麼處理（例如先讓做好的功能上線，或把 PRD 拆小）${following ? '；看板變小之後在面板的「設定」分頁按［接續］。' : '。看板變小之後，再做一次剛才沒寫進去的修改（例如開始一份 PRD）。'}`

/** The opening of what crew says while the board stays refused: a flow there is stays where it is. */
const refusedHead = (now: number, following: boolean): string => `看板檔還是 ${mib(now)} MiB，crew 寫不進去${following ? '，流程停著' : ''}。`

/** What crew says when the board stays refused for its size after a move: nothing to move, or (`moved`) what was moved still leaves it too large. `now`, the board file's size; `following`, as in archivedSaid. */
export const stuckSaid = (now: number, unsure: number, moved?: { n: number | Moves; after: number }, following = true): string => {
  const yours = yoursOf(following)
  if (moved === undefined) {
    const why = unsure > 0 ? `有 ${unsure} 個功能沒有上線紀錄，crew 也確認不了它們的程式已經在遠端主幹上（例如用 squash 合併之後，同幾行又被改過），其他功能還沒上線` : '還沒有 crew 確認已上線、移出範圍或之前的 PRD 已經做完，而且還有大欄位留在看板上的功能'
    return `${refusedHead(now, following)}crew 剛才試著把已上線功能的設計稿、test case 步驟和任務細節搬到 .crew/archive/，但沒有可以搬的：${why}。${yours}`
  }
  return (
    `${movedHead(moved.n, '寫進了')}，但看板拿掉它們之後還是 ${mib(moved.after)} MiB，超過 3.9 MiB，所以看板沒有改（現在 ${mib(now)} MiB）${following ? '，流程停著' : ''}。` +
    (unsure > 0 ? `另外有 ${unsure} 個功能沒有上線紀錄，crew 也確認不了它們的程式已經在遠端主幹上，沒有搬。` : '') +
    yours
  )
}

/**
 * What crew says when the board stays refused for its size and is aligned to another PRD (`theirs`: a teammate's, another
 * branch's) than the one this conversation follows (`ours`): crew moves nothing on a board that is not this PRD's. Let go
 * of its PRD (［重設流程］), the conversation follows none, and a start refused then has crew move the board's own.
 */
export const elsewhereSaid = (now: number, theirs: string, ours: string): string =>
  `${refusedHead(now, false)}看板現在對準另一份 PRD（${theirs}），不是這個對話在跟的 ${ours}，所以 crew 不會在這份看板上搬已上線功能的設計稿、test case 步驟和任務細節。` +
  '要接著用這份看板，請先在面板的「設定」分頁按［重設流程］，再開始 PRD：開始時看板如果還是太大，crew 會在下一次例行檢查（5 分鐘內）把看板上已上線功能的這些內容搬到 .crew/archive/，搬完再開始一次就可以。' +
  '其他情況要由使用者決定怎麼把看板變小（例如先讓做好的功能上線，或把 PRD 拆小）。'

/** A list of names as told: three at most, and how many in all past that. */
function fewOf(names: readonly string[], what: string): string {
  return `${names.slice(0, 3).join('、')}${names.length > 3 ? `等 ${names.length} ${what}` : ''}`
}

/**
 * What crew says when the board stays refused for its size, there were live
 * features with big fields to move, and none was moved: `failed`, an archive
 * could not be written into .crew/archive/; `differs`, the archives there
 * already with other text; `busy`, the live features being fixed or handed to
 * the person. `now`, the board file's size.
 */
export const unmovedSaid = (now: number, unsure: number, b: { failed: boolean; differs: readonly string[]; busy: readonly string[] }, following = true): string =>
  `${refusedHead(now, following)}crew 剛才試著把已上線功能的設計稿、test case 步驟和任務細節搬到 .crew/archive/，但一個都沒有搬成。` +
  (b.failed ? '封存檔寫不進 .crew/archive/ 這個資料夾（例如沒有寫入的權限，或磁碟滿了）。請確認 crew 可以在 .crew/archive/ 裡新增檔案，crew 之後會再試。' : '') +
  (b.differs.length > 0
    ? `.crew/archive/ 裡已經有同名的檔（${fewOf(b.differs, '個檔')}），內容跟 crew 要寫的不同，可能被手動改過。crew 不會蓋掉它們，所以這些功能沒有搬。這些檔如果是 crew 先前寫的，請把它們還原成原本的內容（用 git 或備份）。如果不是，請把它們移到 .crew/archive/ 以外的地方。處理好之後 crew 會再試著搬。`
    : '') +
  (b.busy.length > 0 ? `已上線的功能（${fewOf(b.busy, '個功能')}）正在修改或等使用者驗收，crew 先不搬它們。` : '') +
  (unsure > 0 ? `另外有 ${unsure} 個功能沒有上線紀錄，crew 也確認不了它們的程式已經在遠端主幹上，沒有搬。` : '') +
  // The flow stays where it is while the board is refused: a fix under way does not end, nor does crew move what it holds, till the board is smaller.
  (b.busy.length > 0 ? `${following ? '修改要等看板變小才能接著做。' : ''}${yoursOf(following)}` : '')

/** A pass is due: a feature went live, or a write of the board was refused for its size. */
export function archiveSoon(): void {
  pass.due = true
}

/** On the heartbeat: the archives copied out of the project once a load, and a pass, when one is due and none runs. */
export function archiveTick($: any): void {
  void copyAll($).catch((err: unknown) => syslog($, `crew: could not copy the archives out of the project: ${redact(String(err))}`, { to: 'debug' }))
  if (!pass.due || pass.running) return
  void archivePass($).catch((err: unknown) => syslog($, `crew: could not move what went live off the board: ${redact(String(err))}`, { to: 'debug' }))
}

/** The board file's size in bytes, or 0. */
async function sizeOf($: any, path: string): Promise<number> {
  try {
    return ((await $.fs.stat(path)) as { size: number }).size
  } catch {
    return 0
  }
}

/** Tells the person, through the brain when it leads. */
async function tell($: any, text: string): Promise<void> {
  syslog($, `crew: ${text}`, { to: 'debug' })
  if ((await read($, live)).lead === 'brain') tellBrain(`${text}請告訴使用者。`)
  else toast($, `crew：${text}`)
}

/** How an archive's put in place went: in place (`placed`, as crew's text), there already with other text (`differs`), or not done (`failed`, worth another try). */
type Put = 'placed' | 'differs' | 'failed'

/**
 * Puts an archive in place under its name: there already with this text, it
 * is used as it is; with other text, it is left alone. Else written beside
 * (.crew/log/archive/, which git ignores and crew never reads), read back,
 * moved in one step onto its name, and read back there. The name is never
 * written itself: it holds the whole file or nothing, whoever reads it.
 */
async function putArchive($: any, name: string, text: string): Promise<Put> {
  const path = `${folder()}/${name}`
  if (!(await staysIn($, path))) return 'differs'
  if (await $.fs.exists(path)) return (await readText($, path)) === text ? 'placed' : 'differs'
  const tmp = `${files.crew}/log/${ARCHIVE}/${name}.${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 10).padEnd(8, '0')}.tmp`
  let moved = false
  try {
    if (!(await writeCrew($, tmp, text))) return 'failed'
    const back = await readText($, tmp)
    if (back !== text || archiveFileOf(back) === undefined) throw new Error('the archive read back is not what was written')
    try {
      await $.fs.rename(tmp, path)
      moved = true
    } catch (err) {
      // Another conversation put the same archive in place at this moment: done all the same.
      if ((await readText($, path)) !== text) throw err
    }
  } catch (err) {
    syslog($, `crew: could not put ${name} in .crew/${ARCHIVE}: ${redact(String(err))}`, { to: 'debug' })
    return 'failed'
  } finally {
    if (!moved) {
      try {
        await $.process.run(['/bin/rm', '-f', '--', tmp], { timeoutMs: 10_000 })
      } catch {
        // Left in .crew/log/: a stray file git ignores and crew never reads.
      }
    }
  }
  const now = await readText($, path)
  if (now !== text || archiveFileOf(now) === undefined) {
    syslog($, `crew: ${name} in .crew/${ARCHIVE} does not read back as written`, { to: 'debug' })
    return 'failed'
  }
  return 'placed'
}

/**
 * One pass of moving: the features that went live and stand so (a record at
 * merged, or every task's commit on the mainline), those out of scope
 * (outOfScope), and an earlier PRD's whose every task has a commit though
 * crew cannot confirm they are live (liveFeatures' unsure: done, and no
 * longer worked on under the PRD under way), not handed to the person or
 * being fixed, with something of size left on the board, have it put in an
 * archive each, and then, the archives in place and read back, the board
 * written with those fields empty. Each archive put in place is copied out of
 * the project. Told once; while the board is refused for its size and this
 * did not make it writable, that is told once for the file as it stands.
 */
export async function archivePass($: any): Promise<void> {
  if (pass.running || !pass.due) return
  // Only the session that leads crew on this repo moves the board (decision 4); one that leads later still owes it.
  if (!(await mayAct($))) return
  pass.due = false
  pass.running = true
  try {
    await movePass($)
  } catch (err) {
    pass.due = true
    syslog($, `crew: could not move what went live off the board: ${redact(String(err))}`, { to: 'debug' })
  } finally {
    pass.running = false
  }
}

async function movePass($: any): Promise<void> {
  const board = await loadBoard($)
  // Not read (none yet, or one crew cannot read): the next heartbeat tries again.
  if (board === null) {
    pass.due = true
    return
  }
  const root = files.root
  const held = boardHeld()
  const before = await sizeOf($, files.board)
  const l = await read($, live)
  const prd = l.prdPath === null ? null : relativeOf(l.prdPath)
  // The board aligned to another PRD than the one followed (a teammate's, another branch's): crew's other writes of the
  // board on its own (syncCommits, keepWriting) leave it as it is, and do not say this copy writes it; so does this. The
  // next heartbeat tries again: once this conversation follows the PRD the board is aligned to, it moves. Refused for its
  // size meanwhile, the refusal's word that crew would look is answered, once for the file as it stands.
  if (prd !== null && alignedElsewhere(board, prd)) {
    pass.due = true
    if (held === undefined || files.root !== root) return
    const at = `${await versionOf($, files.board)}\nelsewhere`
    if (at === pass.stuckAt) return
    pass.stuckAt = at
    const theirs = (board as { crew_prd?: { path?: unknown } }).crew_prd?.path
    await tell($, elsewhereSaid(await sizeOf($, files.board), typeof theirs === 'string' ? relativeOf(theirs) : '', prd))
    return
  }
  // Following no PRD: crew writes nothing on its own (the board may be anyone's), unless a write of this conversation (a
  // start, a decision) was refused for the board's size, whose refusal said crew would move what went live of the board's
  // own PRD; then it does, the writer's word taken only as any write takes it (holdBoard: not from another copy's fresh one).
  if (prd === null && held === undefined) {
    pass.due = true
    return
  }
  const following = prd !== null
  const here = keptHere()
  const candidates = new Set(board.prd_items.filter(i => !noneIn(archivableOf(i, here))).map(i => i.id))
  let unsure = 0
  let movable: string[] = []
  // Why each feature to move is moved: it went live, it is out of scope, or an earlier PRD's finished one.
  const why = new Map<string, keyof Moves>()
  // Why live features were there to move and none was: an archive not written, one there with other text, or being fixed or handed to the person.
  const blocked = { failed: false, differs: [] as string[], busy: [] as string[] }
  if (candidates.size > 0) {
    // Outside the board's queue: git may be slow, and others' writes of the board go on meanwhile.
    const found = await liveFeatures($, board, prdsOf(board, l.prdPath), candidates)
    // The board's own PRD's features (every feature in scope on a board that keeps no PRD): an unsure one of them may still be
    // worked on, so it stays; an earlier PRD's was finished under it.
    const current = new Set(designFeatures(board).map(i => i.id))
    const unsureIds = new Set(found.unsure)
    for (const item of board.prd_items) {
      if (!candidates.has(item.id)) continue
      const how = found.live.get(item.id)
      // Live, on its way live again (a new version shipping): left till it stands.
      if (how !== undefined) {
        if (how.steady) why.set(item.id, 'live')
        continue
      }
      if (outOfScope(board, item)) why.set(item.id, 'dropped')
      else if (unsureIds.has(item.id) && !current.has(item.id)) why.set(item.id, 'old')
    }
    // A feature of the PRD under way with a branch of its own (not one on the old way) and no record of going live has not
    // gone live yet, the same as ship.ts's waitsOf reads it: only the others are ones crew could not confirm. Following no
    // PRD, none is under way. Those moved are not counted: only the board's own PRD's are left.
    const work = prd === null ? undefined : await loadWork($, prd)
    unsure = found.unsure.filter(id => {
      if (why.has(id)) return false
      const f = work?.features?.[id]
      return f === undefined || f.legacy !== undefined
    }).length
    const accepts = l.flow.accepts ?? {}
    const toMove = [...why.keys()]
    movable = toMove.filter(id => accepts[id]?.state !== 'waiting' && accepts[id]?.state !== 'fixing')
    blocked.busy = toMove.filter(id => !movable.includes(id))
  }
  let moved: { n: Moves; board: Tracker } | undefined
  let tooBig = false
  // The archives put in place and read back in this pass: copied out of the project once the board's turn is over.
  const placed: { name: string; text: string }[] = []
  if (movable.length > 0) {
    try {
      await changeBoard($, async now => {
        if (now === null || files.root !== root) return { value: undefined }
        // Looked at again in the board's turn: another conversation may have aligned it to its PRD meanwhile.
        if (prd !== null && alignedElsewhere(now, prd)) {
          pass.due = true
          return { value: undefined }
        }
        // Another copy of crew writes the board: nothing is moved, and the next heartbeat tries again.
        if ((await holdBoard($)) !== undefined) {
          pass.due = true
          return { value: undefined }
        }
        let next = now
        const n: Moves = { live: 0, dropped: 0, old: 0 }
        for (const id of movable) {
          const item = next.prd_items.find(i => i.id === id)
          if (item === undefined) continue
          const kind = why.get(id) ?? 'live'
          // Taken back into scope meanwhile (a requirement linked again): it is worked on again, so it stays.
          if (kind === 'dropped' && !outOfScope(next, item)) continue
          const what = archivableOf(item, keptHere())
          if (noneIn(what)) continue
          const file: ArchiveFile = { crew_archive: 1, feature: id, ...Object.fromEntries(KINDS.filter(k => Object.keys(what[k]).length > 0).map(k => [k, what[k]])) }
          const text = textOf(file)
          const name = nameOf(id, text)
          if (name === undefined || utf8(text) > BOARD_REFUSE || !(await staysIn($, `${folder()}/${name}`))) {
            syslog($, `crew: ${id}'s fields are not moved off the board: its id or its size is not one an archive takes`, { to: 'debug' })
            continue
          }
          const put = await putArchive($, name, text)
          if (put === 'differs') {
            syslog($, `crew: .crew/${ARCHIVE}/${name} is there with other text: left as it is, and ${id} not moved`, { to: 'debug' })
            blocked.differs.push(`.crew/${ARCHIVE}/${name}`)
          }
          // Worth another try: the next heartbeat.
          if (put === 'failed') {
            pass.due = true
            blocked.failed = true
          }
          if (put !== 'placed') continue
          kept.set(`${folder()}/${name}`, archiveFileOf(text) as ArchiveFile)
          placed.push({ name, text })
          next = withMarks(next, id, name, what)
          n[kind] += 1
        }
        if (n.live + n.dropped + n.old === 0) return { value: undefined }
        moved = { n, board: next }
        return { board: next, value: undefined }
      })
    } catch (err) {
      if (!(err instanceof BoardRefused) || !sizeTold(err)) {
        // Another copy writing, a board crew cannot read, a reload: for now. The next heartbeat tries again.
        pass.due = true
        syslog($, `crew: the board was not written with what went live moved off it: ${redact(String(err))}`, { to: 'debug' })
        return
      }
      tooBig = true
    } finally {
      // Copied whether or not the board could be written: the archives are in place in .crew/archive/ either way.
      await backupArchives($, placed)
    }
  }
  const done = moved as { n: Moves; board: Tracker } | undefined
  if (done !== undefined && !tooBig) {
    await note($, { kind: 'archive', ...done.n, text: movedLine(done.n) })
    await tell($, archivedSaid(done.n, before, await sizeOf($, files.board), held !== undefined, unsure, following))
    return
  }
  if (tooBig) {
    // The refusal of this write set the pass due: what made it is this pass's own, and it is not run again each heartbeat.
    pass.due = false
  }
  if (held === undefined || files.root !== root) return
  // Live features there to move and none moved: said for why, not as if none were live.
  const unmoved = done === undefined && (blocked.failed || blocked.differs.length > 0 || blocked.busy.length > 0)
  // Said once for the file as it stands, and why: a refused board does not change, and one changed since, or held for another reason, is told anew.
  const at = await versionOf($, files.board)
  const key = unmoved ? `${at}\n${blocked.failed}\n${blocked.differs.join(',')}\n${blocked.busy.join(',')}` : at
  if (key === pass.stuckAt) return
  pass.stuckAt = key
  const now = await sizeOf($, files.board)
  await tell($, done !== undefined ? stuckSaid(now, unsure, { n: done.n, after: boardTextOf(shrunk(done.board)).bytes }, following) : unmoved ? unmovedSaid(now, unsure, blocked, following) : stuckSaid(now, unsure, undefined, following))
}
