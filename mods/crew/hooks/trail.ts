/**
 * QA's way through the app, kept so crew can walk it again for the person.
 *
 * Each browser action QA's check made and the browser answered is kept as a
 * plain step: Playwright MCP's own code for it, split by a strict grammar into
 * locators and an action (never run as code), its screenshots as marks, and
 * the page each step left the browser on. A value QA typed that is one of the
 * test accounts file's is kept as its digest alone: crew finds the value again
 * in the file, in memory, when it walks the way.
 */

/** A value typed or chosen: as typed, or a test account's value, as its digest (`user`: an account's name, not its password). */
export type Val = string | { cred: string; user?: true }

/** A name or text a locator matches: a string, or a regular expression's source and flags. */
export type Name = string | { re: string; flags: string }

/** One link of a locator chain, as Playwright's own code spelled it. */
export type Loc =
  | { by: 'role'; role: string; opts?: Record<string, Name | number | boolean> }
  | { by: 'text' | 'label' | 'placeholder' | 'title' | 'alt'; text: Name; exact?: boolean }
  | { by: 'testid'; id: Name }
  | { by: 'css'; sel: string; hasText?: Name }
  | { by: 'first' | 'last' | 'frame' }
  | { by: 'nth'; n: number }
  | { by: 'filter'; hasText?: Name; hasNotText?: Name }

/** What is done to the element a chain finds. */
export type Act = 'click' | 'dblclick' | 'check' | 'uncheck' | 'hover' | 'fill' | 'clear' | 'press' | 'type' | 'select' | 'wait' | 'focus' | 'blur'

export type Step =
  | { do: 'goto'; url: string }
  | { do: 'back' | 'forward' | 'reload' | 'close' }
  | { do: 'viewport'; width: number; height: number }
  | { do: 'key'; key: string }
  | { do: 'keys'; value: Val }
  | { do: 'act'; loc: Loc[]; act: Act; value?: Val; values?: Val[]; opts?: Record<string, string | number | boolean | string[]> }
  | { do: 'shot'; file: string }
  | { do: 'dialog'; accept: boolean; value?: Val }
  | { do: 'odd'; tool: string }

/**
 * A step and the page the browser was on after it (its address and title),
 * when the browser said. `gone`: the page then said what it shows is not
 * there (an empty list, say): a walk opening it by its address takes that
 * for the page, not for one gone.
 */
export type Entry = { step: Step; url?: string; title?: string; gone?: true }

/** One check's way: its feature and round, the app's address then, its steps in order, and the QA agent that took it. */
export type Trail = { v: 1; feature: string; round: number; at: number; origin: string; steps: Entry[]; by?: string }

/** The most steps a trail keeps: a check far longer than this is cut, and a walk to a mark past it is not offered. */
export const TRAIL_MAX = 600

// ---------------------------------------------------------------------------
// Reading Playwright's code: a tiny, strict parser of `await page.….…(…);`

type Obj = { [k: string]: Arg | undefined; re?: undefined }
type Arg = string | number | boolean | null | { re: string; flags: string } | Arg[] | Obj
type Link = { name: string; args?: Arg[] }

class Bad extends Error {}

/** The statements of a code block, each `await page` and its links; a statement crew cannot read is null. */
export function statementsOf(code: string): (Link[] | null)[] {
  const out: (Link[] | null)[] = []
  let i = 0
  const n = code.length
  const ws = () => {
    for (;;) {
      while (i < n && /\s/.test(code[i] ?? '')) i++
      if (code.startsWith('//', i)) {
        while (i < n && code[i] !== '\n') i++
        continue
      }
      if (code.startsWith('/*', i)) {
        const end = code.indexOf('*/', i + 2)
        i = end < 0 ? n : end + 2
        continue
      }
      return
    }
  }
  const ident = (): string => {
    const m = /^[A-Za-z_$][A-Za-z0-9_$]*/.exec(code.slice(i, i + 64))
    if (m === null) throw new Bad()
    i += m[0].length
    return m[0]
  }
  const str = (): string => {
    const q = code[i]
    if (q !== "'" && q !== '"' && q !== '`') throw new Bad()
    i++
    let s = ''
    while (i < n) {
      const c = code[i] ?? ''
      if (c === q) {
        i++
        return s
      }
      if (q === '`' && c === '$' && code[i + 1] === '{') throw new Bad()
      if (c === '\n' && q !== '`') throw new Bad()
      if (c === '\\') {
        const d = code[i + 1] ?? ''
        i += 2
        if (d === 'n') s += '\n'
        else if (d === 't') s += '\t'
        else if (d === 'r') s += '\r'
        else if (d === 'b') s += '\b'
        else if (d === 'f') s += '\f'
        else if (d === 'v') s += '\v'
        else if (d === '0' && !/[0-9]/.test(code[i] ?? '')) s += '\0'
        else if (d === 'x') {
          const h = code.slice(i, i + 2)
          if (!/^[0-9a-fA-F]{2}$/.test(h)) throw new Bad()
          s += String.fromCharCode(parseInt(h, 16))
          i += 2
        } else if (d === 'u') {
          if (code[i] === '{') {
            const end = code.indexOf('}', i)
            const h = end < 0 ? '' : code.slice(i + 1, end)
            if (!/^[0-9a-fA-F]{1,6}$/.test(h) || parseInt(h, 16) > 0x10ffff) throw new Bad()
            s += String.fromCodePoint(parseInt(h, 16))
            i = end + 1
          } else {
            const h = code.slice(i, i + 4)
            if (!/^[0-9a-fA-F]{4}$/.test(h)) throw new Bad()
            s += String.fromCharCode(parseInt(h, 16))
            i += 4
          }
        } else if (d === '\n') {
          // A line continued.
        } else if (d === '') throw new Bad()
        else s += d
        continue
      }
      s += c
      i++
    }
    throw new Bad()
  }
  const regex = (): { re: string; flags: string } => {
    i++
    let re = ''
    let cls = false
    while (i < n) {
      const c = code[i] ?? ''
      if (c === '\n') throw new Bad()
      if (c === '\\') {
        re += c + (code[i + 1] ?? '')
        i += 2
        continue
      }
      if (c === '[') cls = true
      else if (c === ']') cls = false
      else if (c === '/' && !cls) {
        i++
        const m = /^[dgimsuvy]*/.exec(code.slice(i, i + 8))
        const flags = m?.[0] ?? ''
        i += flags.length
        return { re, flags }
      }
      re += c
      i++
    }
    throw new Bad()
  }
  const value = (depth: number): Arg => {
    if (depth > 6) throw new Bad()
    ws()
    const c = code[i] ?? ''
    if (c === "'" || c === '"' || c === '`') return str()
    if (c === '/') return regex()
    if (c === '[') {
      i++
      const list: Arg[] = []
      for (;;) {
        ws()
        if (code[i] === ']') {
          i++
          return list
        }
        list.push(value(depth + 1))
        ws()
        if (code[i] === ',') i++
        else if (code[i] !== ']') throw new Bad()
      }
    }
    if (c === '{') {
      i++
      const obj: Obj = {}
      for (;;) {
        ws()
        if (code[i] === '}') {
          i++
          return obj
        }
        const key = code[i] === "'" || code[i] === '"' ? str() : ident()
        ws()
        if (code[i] !== ':') throw new Bad()
        i++
        obj[key] = value(depth + 1)
        ws()
        if (code[i] === ',') i++
        else if (code[i] !== '}') throw new Bad()
      }
    }
    const num = /^-?(?:\d+\.?\d*|\.\d+)(?:e[+-]?\d+)?/i.exec(code.slice(i, i + 32))
    if (num !== null) {
      i += num[0].length
      return Number(num[0])
    }
    const word = ident()
    if (word === 'true') return true
    if (word === 'false') return false
    if (word === 'null' || word === 'undefined') return null
    throw new Bad()
  }
  const args = (): Arg[] => {
    i++
    const list: Arg[] = []
    for (;;) {
      ws()
      if (code[i] === ')') {
        i++
        return list
      }
      list.push(value(0))
      ws()
      if (code[i] === ',') i++
      else if (code[i] !== ')') throw new Bad()
    }
  }
  /** Past a statement crew could not read: to its `;` at the end of a line, or the end. */
  const skip = () => {
    const m = /;[ \t]*(?:\n|$)/.exec(code.slice(i))
    i = m === null ? n : i + m.index + m[0].length
  }
  for (;;) {
    ws()
    if (i >= n) return out
    const start = i
    try {
      if (ident() !== 'await') throw new Bad()
      ws()
      if (ident() !== 'page') throw new Bad()
      const links: Link[] = []
      for (;;) {
        ws()
        if (code[i] === ';') {
          i++
          break
        }
        if (i >= n) break
        if (code[i] !== '.') throw new Bad()
        i++
        ws()
        const name = ident()
        ws()
        links.push(code[i] === '(' ? { name, args: args() } : { name })
      }
      if (links.length === 0) throw new Bad()
      out.push(links)
    } catch (err) {
      if (!(err instanceof Bad)) throw err
      i = start
      skip()
      out.push(null)
    }
  }
}

const isName = (a: Arg | undefined): a is Name => typeof a === 'string' || (typeof a === 'object' && a !== null && !Array.isArray(a) && typeof (a as { re?: unknown }).re === 'string' && typeof (a as { flags?: unknown }).flags === 'string' && Object.keys(a).length === 2)
const isObj = (a: Arg | undefined): a is Obj => typeof a === 'object' && a !== null && !Array.isArray(a) && !isName(a)
const ROLE_OPTS = new Set(['name', 'exact', 'level', 'checked', 'pressed', 'selected', 'expanded', 'disabled', 'includeHidden'])
const ACT_OPTS = new Set(['button', 'modifiers', 'clickCount', 'force', 'state', 'position', 'delay', 'trial'])

/** One link of a chain as a locator, or none when it is not one crew reads. */
function locOf(l: Link): Loc | undefined {
  const a = l.args ?? []
  const one = a[0]
  const opts = isObj(a[1]) ? a[1] : undefined
  if (a.length > 2 || (a.length === 2 && opts === undefined)) return undefined
  switch (l.name) {
    case 'getByRole': {
      if (typeof one !== 'string') return undefined
      const kept: Record<string, Name | number | boolean> = {}
      for (const [k, v] of Object.entries(opts ?? {})) {
        if (!ROLE_OPTS.has(k)) return undefined
        if (typeof v === 'number' || typeof v === 'boolean' || isName(v)) kept[k] = v
        else return undefined
      }
      return Object.keys(kept).length === 0 ? { by: 'role', role: one } : { by: 'role', role: one, opts: kept }
    }
    case 'getByText':
    case 'getByLabel':
    case 'getByPlaceholder':
    case 'getByTitle':
    case 'getByAltText': {
      if (!isName(one)) return undefined
      const by = ({ getByText: 'text', getByLabel: 'label', getByPlaceholder: 'placeholder', getByTitle: 'title', getByAltText: 'alt' } as const)[l.name]
      if (opts !== undefined && (Object.keys(opts).some(k => k !== 'exact') || typeof opts.exact !== 'boolean')) return undefined
      return opts === undefined ? { by, text: one } : { by, text: one, exact: opts.exact as boolean }
    }
    case 'getByTestId':
      return isName(one) && a.length === 1 ? { by: 'testid', id: one } : undefined
    case 'locator': {
      if (typeof one !== 'string') return undefined
      if (opts === undefined) return { by: 'css', sel: one }
      if (Object.keys(opts).some(k => k !== 'hasText') || !isName(opts.hasText)) return undefined
      return { by: 'css', sel: one, hasText: opts.hasText }
    }
    case 'first':
    case 'last':
    case 'contentFrame':
      return a.length === 0 ? { by: l.name === 'contentFrame' ? 'frame' : l.name } : undefined
    case 'nth':
      return a.length === 1 && typeof one === 'number' && Number.isInteger(one) && one >= -1 && one < 10_000 ? { by: 'nth', n: one } : undefined
    case 'filter': {
      if (a.length !== 1 || !isObj(one)) return undefined
      const f: { by: 'filter'; hasText?: Name; hasNotText?: Name } = { by: 'filter' }
      for (const [k, v] of Object.entries(one)) {
        if ((k !== 'hasText' && k !== 'hasNotText') || !isName(v)) return undefined
        f[k] = v
      }
      return f.hasText === undefined && f.hasNotText === undefined ? undefined : f
    }
    default:
      return undefined
  }
}

/** An action's options, plain values alone: none crew does not know. */
function actOpts(a: Arg | undefined): Record<string, string | number | boolean | string[]> | undefined | null {
  if (a === undefined) return undefined
  if (!isObj(a)) return null
  const kept: Record<string, string | number | boolean | string[]> = {}
  for (const [k, v] of Object.entries(a)) {
    if (!ACT_OPTS.has(k)) return null
    if (typeof v === 'string' || typeof v === 'number' || typeof v === 'boolean') kept[k] = v
    else if (Array.isArray(v) && v.every(x => typeof x === 'string')) kept[k] = v as string[]
    else if (k === 'position' && isObj(v) && typeof v.x === 'number' && typeof v.y === 'number') kept[k] = [String(v.x), String(v.y)]
    else return null
  }
  return Object.keys(kept).length === 0 ? undefined : kept
}

/** A statement's links as a step: undefined for one that changes nothing on the page (a read, a screenshot), null for one crew cannot read. */
export function stepOf(links: Link[]): Step | undefined | null {
  const [head, ...rest] = links
  if (head === undefined) return null
  const a = head.args
  if (rest.length === 0 && a !== undefined) {
    if (head.name === 'goto') return typeof a[0] === 'string' && (a.length === 1 || isObj(a[1])) ? { do: 'goto', url: a[0] } : null
    if (head.name === 'goBack' || head.name === 'goForward' || head.name === 'reload') return { do: head.name === 'goBack' ? 'back' : head.name === 'goForward' ? 'forward' : 'reload' }
    if (head.name === 'setViewportSize') {
      const o = isObj(a[0]) ? a[0] : undefined
      return typeof o?.width === 'number' && typeof o?.height === 'number' && o.width > 0 && o.height > 0 && o.width <= 10_000 && o.height <= 10_000 ? { do: 'viewport', width: Math.round(o.width), height: Math.round(o.height) } : null
    }
    if (['evaluate', 'screenshot', 'waitForTimeout', 'waitForLoadState', 'title', 'content', 'url', 'pdf', 'bringToFront'].includes(head.name)) return undefined
    if (head.name === 'close') return { do: 'close' }
    return null
  }
  if (head.name === 'keyboard' && a === undefined && rest.length === 1) {
    const k = rest[0]
    if (k?.name === 'press' && typeof k.args?.[0] === 'string') return { do: 'key', key: k.args[0] }
    if ((k?.name === 'type' || k?.name === 'insertText') && typeof k.args?.[0] === 'string') return { do: 'keys', value: k.args[0] }
    return null
  }
  // A locator chain, then what is done with it.
  const loc: Loc[] = []
  for (const l of links.slice(0, -1)) {
    const one = locOf(l)
    if (one === undefined) return null
    loc.push(one)
  }
  const last = links[links.length - 1]
  if (loc.length === 0 || last?.args === undefined) return null
  const la = last.args
  const plain: Partial<Record<string, Act>> = { click: 'click', dblclick: 'dblclick', check: 'check', uncheck: 'uncheck', hover: 'hover', clear: 'clear', focus: 'focus', blur: 'blur', waitFor: 'wait', scrollIntoViewIfNeeded: 'hover' }
  const act = plain[last.name]
  if (act !== undefined) {
    if (la.length > 1) return null
    const opts = actOpts(la[0])
    if (opts === null) return null
    if (act === 'wait' && opts?.state !== undefined && !['visible', 'hidden', 'attached', 'detached'].includes(String(opts.state))) return null
    return { do: 'act', loc, act: last.name === 'scrollIntoViewIfNeeded' ? 'hover' : act, ...(opts === undefined ? {} : { opts }) }
  }
  if (last.name === 'setChecked') return typeof la[0] === 'boolean' ? { do: 'act', loc, act: la[0] ? 'check' : 'uncheck' } : null
  if (last.name === 'fill' || last.name === 'pressSequentially' || last.name === 'type') {
    if (typeof la[0] !== 'string' || la.length > 2) return null
    return { do: 'act', loc, act: last.name === 'fill' ? 'fill' : 'type', value: la[0] }
  }
  if (last.name === 'press') return typeof la[0] === 'string' && la.length <= 2 ? { do: 'act', loc, act: 'press', value: la[0] } : null
  if (last.name === 'selectOption') {
    const v = la[0]
    const list = typeof v === 'string' ? [v] : Array.isArray(v) && v.every(x => typeof x === 'string') ? (v as string[]) : isObj(v) && typeof v.label === 'string' ? [v.label] : undefined
    return list === undefined || la.length > 2 ? null : { do: 'act', loc, act: 'select', values: list }
  }
  return null
}

/** The code Playwright MCP said it ran for a call, from its answer's text. */
export function codeOf(text: string): string | undefined {
  const m = /### Ran Playwright code\s*\n```(?:js|javascript|ts)?\s*\n([\s\S]*?)\n```/.exec(text)
  return m?.[1]
}

/** An address without a login in it (`http://user:pass@host`): one is never kept. */
export function bareUrl(url: string): string {
  try {
    const u = new URL(url)
    if (u.username === '' && u.password === '') return url
    u.username = ''
    u.password = ''
    return u.href
  } catch {
    return url
  }
}

/** The page the browser said it was on after a call. */
export function pageUrlOf(text: string): string | undefined {
  const m = /^- Page URL: (\S+)\s*$/m.exec(text)
  return m?.[1] === undefined ? undefined : bareUrl(m[1])
}

/** The page's title the browser said with it. */
export function pageTitleOf(text: string): string | undefined {
  const m = /^- Page Title: (.*?)\s*$/m.exec(text)
  return m?.[1] === undefined || m[1] === '' ? undefined : m[1].slice(0, 200)
}

/** Words a page says when what it shows is not there: walk.mjs's own, the same. */
export const GONE = /找不到|不存在|已刪除|已被刪除|查無|無此|not found|does not exist|no longer exists|\b404\b/i

/**
 * The page's snapshot in a browser's answer says so: in a heading or an alert
 * (what that alert holds included), as walk.mjs looks. A sidebar's 查無通知 or
 * an order #404 in a list is no sign.
 */
export const saysGone = (text: string): boolean => {
  const at = text.indexOf('### Snapshot')
  if (at < 0) return false
  const lines = text.slice(at).split('\n')
  for (let k = 0; k < lines.length; k++) {
    const m = /^(\s*)- (heading|alert)\b/.exec(lines[k] ?? '')
    if (m === null) continue
    if (GONE.test(lines[k] ?? '')) return true
    if (m[2] !== 'alert') continue
    const depth = (m[1] ?? '').length
    for (let j = k + 1; j < lines.length; j++) {
      const l = lines[j] ?? ''
      if (l.trim() === '') continue
      if ((/^(\s*)/.exec(l)?.[1] ?? '').length <= depth) break
      if (GONE.test(l)) return true
    }
  }
  return false
}

/** The tools whose answers change nothing on the page: not kept. */
const LOOKS = new Set(['browser_snapshot', 'browser_console_messages', 'browser_network_requests', 'browser_evaluate', 'browser_tabs'])

/**
 * The steps one answered call of QA's adds to its way: from the tool, its
 * input and the text of the browser's answer. A screenshot is a mark, a
 * dialog's answer a step of its own, the reads none; a call whose code crew
 * cannot read is an odd step, where a walk stops.
 */
export function entriesOf(tool: string, input: Record<string, unknown>, text: string): Entry[] {
  const name = tool.slice(tool.lastIndexOf('__') + 2)
  const url = pageUrlOf(text)
  // The page's title goes with its address: a walk that opens a picture's page by its address checks it is that page.
  const title = url === undefined ? undefined : pageTitleOf(text)
  const gone = url !== undefined && saysGone(text)
  const at = (step: Step): Entry => (url === undefined ? { step } : { step, url, ...(title === undefined ? {} : { title }), ...(gone ? { gone: true as const } : {}) })
  if (name === 'browser_take_screenshot') {
    const file = typeof input.filename === 'string' ? (input.filename.split('/').pop() ?? '') : ''
    return file === '' ? [] : [at({ do: 'shot', file })]
  }
  if (name === 'browser_handle_dialog') {
    const accept = input.accept === true
    return [at(typeof input.promptText === 'string' && accept ? { do: 'dialog', accept, value: input.promptText } : { do: 'dialog', accept })]
  }
  if (LOOKS.has(name)) return []
  if (name === 'browser_wait_for' && typeof input.text !== 'string' && typeof input.textGone !== 'string') return []
  if (name === 'browser_close') return [at({ do: 'close' })]
  const code = codeOf(text)
  if (code === undefined) return [at({ do: 'odd', tool: name })]
  const steps: Step[] = []
  for (const links of statementsOf(code)) {
    if (links === null) {
      steps.push({ do: 'odd', tool: name })
      continue
    }
    const s = stepOf(links)
    if (s === null) steps.push({ do: 'odd', tool: name })
    else if (s !== undefined) steps.push(s.do === 'goto' ? { ...s, url: bareUrl(s.url) } : s)
  }
  // The page the call left the browser on goes with its last step.
  return steps.map((step, k) => (k === steps.length - 1 ? at(step) : { step }))
}

// ---------------------------------------------------------------------------
// Test account values: kept as digests, found again in the file

/** The digest a test account's value is kept as. */
export async function credDigest(value: string): Promise<string> {
  const d = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(`crew-trail:${value}`))
  return [...new Uint8Array(d)].map(b => b.toString(16).padStart(2, '0')).join('')
}

/** The values of the test accounts file a typed value is compared with: each one crew reads there. */
export type CredValues = { secrets: readonly string[]; accounts: readonly string[]; plain: readonly string[]; weak?: readonly string[]; users?: readonly string[] }

const allOf = (c: CredValues): string[] => [...new Set([...c.secrets, ...c.accounts, ...c.plain, ...(c.weak ?? []), ...(c.users ?? [])])].filter(v => v !== '')

/** A field named for a password or a code: what is typed there is never kept, even when the accounts file does not hold it. */
const SECRET_FIELD = /密碼|密码|口令|驗證碼|验证码|password|passwd|passcode|passphrase|\bpin\b|otp|secret|token/i

/** A value typed into a secret field that the accounts file does not hold: kept as nothing, and a walk stops there. */
export const UNKEPT = '-'

const secretField = (loc: readonly Loc[]): boolean =>
  loc.some(l => (l.by === 'role' && SECRET_FIELD.test(nameSaid(l.opts?.name as Name | undefined))) || ((l.by === 'label' || l.by === 'placeholder') && SECRET_FIELD.test(nameSaid(l.text))) || (l.by === 'css' && /type=["']?password|pass|#pw\b|\bpwd?\b/i.test(l.sel)) || (l.by === 'testid' && SECRET_FIELD.test(nameSaid(l.id))))

/** A step with every value typed that is a test account's kept as its digest, and one typed into a secret field not kept at all. */
export async function masked(step: Step, creds: CredValues): Promise<Step> {
  const all = new Set(allOf(creds))
  // An account's name (an email, a user id): one of the users, and no password. crew's reading puts each in accounts or plain too.
  const pw = new Set([...creds.secrets, ...(creds.weak ?? [])])
  const names = new Set((creds.users ?? []).filter(v => !pw.has(v)))
  const one = async (v: Val): Promise<Val> => (typeof v === 'string' && all.has(v) ? (names.has(v) ? { cred: await credDigest(v), user: true } : { cred: await credDigest(v) }) : v)
  if (step.do === 'keys') return { ...step, value: await one(step.value) }
  if (step.do === 'dialog' && step.value !== undefined) return { ...step, value: await one(step.value) }
  if (step.do === 'act') {
    const s: Step = { ...step }
    const secret = (step.act === 'fill' || step.act === 'type') && secretField(step.loc)
    if (step.value !== undefined) {
      const v = await one(step.value)
      s.value = secret && typeof v === 'string' && v !== '' ? { cred: UNKEPT } : v
    }
    if (step.values !== undefined) s.values = await Promise.all(step.values.map(one))
    return s
  }
  return step
}

/** The test account values a walk types, by digest: only those its steps name, found again in the file now. */
export async function credsFor(steps: readonly Entry[], creds: CredValues): Promise<{ found: Record<string, string>; missing: number }> {
  const wanted = new Set<string>()
  const add = (v: Val | undefined) => {
    if (typeof v === 'object' && v !== null) wanted.add(v.cred)
  }
  for (const { step } of steps) {
    if (step.do === 'keys' || step.do === 'dialog') add(step.value)
    if (step.do === 'act') {
      add(step.value)
      for (const v of step.values ?? []) add(v)
    }
  }
  const found: Record<string, string> = {}
  if (wanted.size > 0)
    for (const v of allOf(creds)) {
      const d = await credDigest(v)
      if (wanted.has(d)) found[d] = v
    }
  return { found, missing: [...wanted].filter(d => found[d] === undefined).length }
}

// ---------------------------------------------------------------------------
// What a walk does again: the login, and the steps that may change the app's data

const credIn = (step: Step, c: (v: Val | undefined) => boolean): boolean => {
  if (step.do === 'keys' || step.do === 'dialog') return c(step.value)
  return step.do === 'act' && (c(step.value) || (step.values ?? []).some(c))
}
/** A step that types or picks a test account's value. */
const holdsCred = (step: Step): boolean => credIn(step, v => typeof v === 'object' && v !== null)
/** One that types a password-like one (not only an account's name): what makes a form a login. */
const holdsSecret = (step: Step): boolean => credIn(step, v => typeof v === 'object' && v !== null && v.user !== true)
/** A step that holds a test account's name (an email, a user name). */
const holdsUser = (step: Step): boolean => credIn(step, v => typeof v === 'object' && v !== null && v.user === true)

/** A press named for a change to the app's data. */
const CHANGE = /新增|建立|送出|提交|儲存|存檔|保存|刪除|移除|確認|確定|購買|付款|結帳|寄出|發送|上傳|匯入|核准|退回|更新|修改|編輯|發佈|發布|生成|產生|封存|邀請|套用|重設|完成|註冊|預約|報名|下單|\b(add|create|submit|save|delete|remove|confirm|send|upload|import|buy|pay|checkout|approve|reject|update|edit|publish|generate|archive|invite|apply|reset|done|register|book|order|post)\b/i

/** A press named for going somewhere or showing something, and for nothing else: 取消 is, 取消訂單 is not. */
const NAV = /^(?:[\s<>‹›«»←→↑↓↗·…|/:：、，,.()（）]|下一步|上一步|下一頁|上一頁|返回|取消|關閉|展開|收合|收起|更多|篩選|排序|檢視|查看|打開|開啟|選單|詳情|明細|首頁|next|back|previous|prev|cancel|close|expand|collapse|more|filter|sort|view|open|show|details|menu|home)+$/i

/** Elements a press on always changes what they hold: a switch, a box ticked, a choice picked. */
const SETS = new Set(['switch', 'checkbox', 'radio', 'menuitemcheckbox', 'menuitemradio', 'slider', 'spinbutton'])

/** Elements a press on goes somewhere or shows something (a link, a tab, a row), rather than does something. */
const GOES = new Set(['link', 'tab', 'treeitem', 'row', 'cell', 'gridcell', 'rowheader', 'columnheader', 'listitem', 'heading', 'img', 'article', 'region', 'navigation', 'banner', 'paragraph', 'generic', 'list', 'table', 'main'])

/** The words a locator chain finds its element by, joined. */
const chainSaid = (loc: readonly Loc[]): string =>
  loc
    .map(l => (l.by === 'role' ? nameSaid(l.opts?.name as Name | undefined) : 'text' in l ? nameSaid(l.text) : l.by === 'testid' ? nameSaid(l.id) : l.by === 'css' ? `${l.sel} ${nameSaid(l.hasText)}` : l.by === 'filter' ? nameSaid(l.hasText) : ''))
    .join(' ')

/** Enter: a key that sends the form it is pressed in. */
const ENTER = /(^|\+)(Enter|NumpadEnter)$/i

/**
 * A step that may change the app's data when done again: a value typed or
 * picked that is not a test account's, a dialog accepted, Enter, and a press
 * on anything but what plainly goes somewhere. A press on a link, a tab or a
 * row changes data only when named for a change; on anything else (a button,
 * a menu item, a text, an element found by its css) it does unless named for
 * going somewhere or showing something. What crew cannot tell is a change.
 */
export function changesData(step: Step): boolean {
  if (step.do === 'keys') return !holdsCred(step)
  if (step.do === 'dialog') return step.accept
  if (step.do === 'key') return ENTER.test(step.key)
  if (step.do !== 'act') return false
  if (step.act === 'fill' || step.act === 'type') return !holdsCred(step) && (typeof step.value !== 'string' || step.value !== '')
  if (step.act === 'select' || step.act === 'check' || step.act === 'uncheck') return true
  if (step.act === 'press') return typeof step.value === 'string' && ENTER.test(step.value)
  if (step.act !== 'click' && step.act !== 'dblclick') return false
  const said = chainSaid(step.loc)
  if (CHANGE.test(said)) return true
  const role = [...step.loc].reverse().find((l): l is Extract<Loc, { by: 'role' }> => l.by === 'role')?.role
  if (role !== undefined && SETS.has(role)) return true
  if (role !== undefined && GOES.has(role)) return false
  return !NAV.test(said.trim())
}

/** Steps that leave the page where it is: a picture, a size, a wait, a pointer over something. */
const STAYS = (s: Step): boolean => s.do === 'shot' || s.do === 'viewport' || (s.do === 'act' && (s.act === 'wait' || s.act === 'hover' || s.act === 'focus' || s.act === 'blur'))

/** A step filling a field of a form, or leaving the page where it is. */
const FIELD = (s: Step): boolean =>
  s.do === 'keys' ||
  STAYS(s) ||
  (s.do === 'key' && !ENTER.test(s.key)) ||
  (s.do === 'act' && (s.act === 'fill' || s.act === 'type' || s.act === 'clear' || s.act === 'check' || s.act === 'uncheck' || s.act === 'select' || (s.act === 'press' && !(typeof s.value === 'string' && ENTER.test(s.value))) || (s.act === 'click' && setsField(s.loc))))

/** A press that fills a form rather than sends it: a box ticked (記住我), a password shown or hidden. */
const PEEK = /^\s*(顯示|隱藏|show|hide)\s*(密碼|password)?\s*$/i
const setsField = (loc: readonly Loc[]): boolean => {
  const role = [...loc].reverse().find((l): l is Extract<Loc, { by: 'role' }> => l.by === 'role')?.role
  return (role !== undefined && SETS.has(role)) || PEEK.test(chainSaid(loc))
}

/** A step that sends a form: a click, Enter. */
const SENDS = (s: Step): boolean => (s.do === 'key' && ENTER.test(s.key)) || (s.do === 'act' && (s.act === 'click' || s.act === 'dblclick' || (s.act === 'press' && typeof s.value === 'string' && ENTER.test(s.value))))

/**
 * The steps of each login on a way: the fields of a form filled around a test
 * account's password-like value (a picture between them included), and the
 * press that sends it. Done again as QA did them, they log in and change
 * nothing else. A form with an account's name alone (an invitation, a reset
 * mail) is no login.
 */
export function loginSteps(steps: readonly Entry[]): Set<number> {
  return new Set(loginRuns(steps).flatMap(([a, b]) => Array.from({ length: b - a + 1 }, (_, i) => a + i)))
}

/**
 * Each login as the first and last of its steps. Before the password the run
 * takes what fills the form, no press (a switch turned before a password asked
 * again is the change it guards); after a first login, a password with no account's name from the file since
 * it, or sent by a press named for a change, is that asking again, no login:
 * what it guards is a change. A second login under a name typed as it is (not
 * the file's) is taken for asking again too; either way a password after the
 * last login makes the walk do QA's steps (wayPlan), the card warning so.
 */
function loginRuns(steps: readonly Entry[]): [number, number][] {
  const out: [number, number][] = []
  const at = (k: number): Step | undefined => steps[k]?.step
  const before = (s: Step | undefined): boolean => s !== undefined && FIELD(s) && !(s.do === 'act' && (s.act === 'click' || s.act === 'dblclick'))
  for (let k = 0; k < steps.length; k++) {
    const s = at(k)
    if (s === undefined || !holdsSecret(s)) continue
    let a = k
    while (a > 0 && before(at(a - 1))) a--
    let b = k
    while (b + 1 < steps.length && FIELD(at(b + 1) ?? { do: 'odd', tool: '' })) b++
    const send = at(b + 1)
    const end = send !== undefined && SENDS(send) ? b + 1 : b
    k = b
    // After a first login, another is one with the account's name since the login before (a two-step login's first page included), sent by a press not named for a change (確認、儲存 guard one).
    const from = (out[out.length - 1]?.[1] ?? -1) + 1
    const named = Array.from({ length: end - from + 1 }, (_, i) => at(from + i)).some(x => x !== undefined && holdsUser(x))
    const sent = end > b ? at(end) : undefined
    const guards = sent !== undefined && sent.do === 'act' && CHANGE.test(chainSaid(sent.loc))
    if (out.length > 0 && (!named || guards)) continue
    out.push([a, end])
  }
  return out
}

/** Where a way's last login ends: the press that sends it (past a picture taken before it), or -1 with none. */
export function loginEnd(steps: readonly Entry[]): number {
  return Math.max(-1, ...loginSteps(steps))
}

/**
 * How a walk goes to a picture. `risky`: a step besides the logins may change
 * the app's data when done again (adding what QA added). `jumps`: each such
 * step comes after the last login, and no password is typed after it, so the
 * walk logs in and opens the picture's page by its address instead of doing
 * them again. `login` is
 * where the last login ends and `start` where it starts (-1 for none).
 */
export function wayPlan(steps: readonly Entry[]): { login: number; start: number; again: number; at?: string; risky: boolean; jumps: boolean } {
  const runs = loginRuns(steps)
  const login = loginSteps(steps)
  const [start, end] = runs[runs.length - 1] ?? [-1, -1]
  const risky = steps.flatMap((e, k) => (!login.has(k) && changesData(e.step) ? [k] : []))
  // A login done once more starts at the address that opened its page (a two-step login's first step among what follows), when nothing on the way there changes data.
  let open = -1
  for (let k = start - 1; k >= 0; k--)
    if (steps[k]?.step.do === 'goto') {
      open = k
      break
    }
  const again = open >= 0 && !risky.some(k => k >= open && k < start) ? open : start
  // The page the login is filled on: what the browser said last before it.
  let at: string | undefined
  for (let k = start - 1; k >= 0 && at === undefined; k--) at = steps[k]?.url
  // A password typed after the last login crew knows (asked again, or a login under another account crew did not take for one): QA's steps, so the page is the account's QA saw.
  const asked = steps.some((e, k) => k > end && !login.has(k) && holdsSecret(e.step))
  return { login: end, start, again, ...(at === undefined ? {} : { at }), risky: risky.length > 0, jumps: risky.length > 0 && risky.every(k => k > end) && !asked }
}


/**
 * The page a picture was taken on, as the browser said it after the last step
 * that could move the page: none when that step's answer did not say (the page
 * may have moved since the last one that did).
 */
export function pageAt(steps: readonly Entry[], shot: Entry): { url: string; title?: string; gone?: true } | undefined {
  const of = (e: Entry, gone: boolean) => ({ url: e.url ?? '', ...(e.title === undefined ? {} : { title: e.title }), ...(gone ? { gone: true as const } : {}) })
  if (typeof shot.url === 'string') return of(shot, shot.gone === true)
  for (let k = steps.length - 1; k >= 0; k--) {
    const e = steps[k]
    if (e === undefined || STAYS(e.step)) continue
    // The page said "not there" at that step, at one after it that leaves it where it is, or as the picture was taken.
    return typeof e.url === 'string' ? of(e, shot.gone === true || steps.slice(k).some(x => x.gone === true)) : undefined
  }
  return undefined
}

// ---------------------------------------------------------------------------
// Where a picture is on the way, and the way in the person's words

/**
 * How many steps lead to a screenshot QA took (its file name as QA gave it):
 * the steps before its mark, the last time it was taken. Undefined when the
 * way has no such mark.
 */
export function stepsTo(trail: Trail, file: string): number | undefined {
  for (let k = trail.steps.length - 1; k >= 0; k--) {
    const s = trail.steps[k]?.step
    if (s?.do === 'shot' && s.file === file) return k
  }
  return undefined
}

/** A screenshot crew keeps with a report, as QA named it: crew's copy adds `<feature>-r<round>-` before it. */
export const shotAsTaken = (kept: string, feature: string, round: number): string => {
  const prefix = `${feature.toLowerCase()}-r${round}-`
  return kept.startsWith(prefix) ? kept.slice(prefix.length) : kept
}

const nameSaid = (n: Name | undefined): string => (n === undefined ? '' : typeof n === 'string' ? n : n.re)
const clip = (s: string, max = 24): string => {
  const one = s.replace(/\s+/g, ' ').trim()
  return one.length > max ? `${one.slice(0, max - 1)}…` : one
}

/** What a locator finds, in the person's words: the last name or text in its chain. */
function locSaid(loc: readonly Loc[]): string {
  for (let k = loc.length - 1; k >= 0; k--) {
    const l = loc[k]
    if (l === undefined) continue
    if (l.by === 'role') {
      const name = nameSaid(l.opts?.name as Name | undefined)
      if (name !== '') return `「${clip(name)}」`
      if (k === loc.length - 1 || loc.length === 1) return `一個 ${l.role}`
    }
    if (l.by === 'text' || l.by === 'label' || l.by === 'placeholder' || l.by === 'title' || l.by === 'alt') return `「${clip(nameSaid(l.text))}」`
    if (l.by === 'testid') return `「${clip(nameSaid(l.id))}」`
    if (l.by === 'css' && l.hasText !== undefined) return `「${clip(nameSaid(l.hasText))}」`
    if (l.by === 'filter' && l.hasText !== undefined) return `「${clip(nameSaid(l.hasText))}」`
  }
  return '一個元素'
}

/** The path of an address, for the person: never its query (a search, a token). */
const pathSaid = (url: string): string => {
  try {
    return clip(new URL(url).pathname, 40)
  } catch {
    return '一個網址'
  }
}

/** A step in the person's words, never with what was typed: a password, a search. */
export function stepSaid(step: Step): string {
  switch (step.do) {
    case 'goto':
      return `打開 ${pathSaid(step.url)}`
    case 'back':
      return '回上一頁'
    case 'forward':
      return '到下一頁'
    case 'reload':
      return '重新整理'
    case 'close':
      return '關掉瀏覽器重來'
    case 'viewport':
      return `視窗改成 ${step.width}×${step.height}`
    case 'key':
      return `按 ${clip(step.key, 16)}`
    case 'keys':
      return '打字'
    case 'shot':
      return '截圖'
    case 'dialog':
      return step.accept ? '在跳出的對話框按確定' : '在跳出的對話框按取消'
    case 'odd':
      return 'crew 看不懂的一步'
    case 'act': {
      const what = locSaid(step.loc)
      const cred = [step.value, ...(step.values ?? [])].some(v => typeof v === 'object' && v !== null)
      switch (step.act) {
        case 'click':
          return `點${what}`
        case 'dblclick':
          return `連點兩下${what}`
        case 'check':
          return `勾選${what}`
        case 'uncheck':
          return `取消勾選${what}`
        case 'hover':
          return `移到${what}上`
        case 'fill':
        case 'type':
          return `在${what}填入${cred ? '測試帳號' : '文字'}`
        case 'clear':
          return `清掉${what}`
        case 'press':
          return `在${what}按 ${clip(typeof step.value === 'string' ? step.value : '', 16)}`
        case 'select':
          return `在${what}選一項`
        case 'wait':
          return step.opts?.state === 'hidden' || step.opts?.state === 'detached' ? `等${what}消失` : `等${what}出現`
        case 'focus':
        case 'blur':
          return `移到${what}`
      }
    }
  }
  return '一步'
}

/** A trail read back from its file: anything else is none. */
export function trailOf(raw: string | undefined): Trail | undefined {
  if (raw === undefined) return undefined
  try {
    const t = JSON.parse(raw) as Partial<Trail>
    if (t.v !== 1 || typeof t.feature !== 'string' || typeof t.round !== 'number' || typeof t.origin !== 'string' || !Array.isArray(t.steps)) return undefined
    const steps = t.steps.filter((e): e is Entry => typeof e === 'object' && e !== null && typeof (e as Entry).step === 'object' && (e as Entry).step !== null && typeof (e as Entry).step.do === 'string')
    return { v: 1, feature: t.feature, round: t.round, at: typeof t.at === 'number' ? t.at : 0, origin: t.origin, steps: steps.slice(0, TRAIL_MAX), ...(typeof t.by === 'string' ? { by: t.by } : {}) }
  } catch {
    return undefined
  }
}

// ---------------------------------------------------------------------------
// Keeping a check's way as it goes

/** The way of each check under way, by its QA agent: a new agent's starts over. */
const going = new Map<string, Trail>()
/** Each file's writes, one after another: the last one written is the way as it stands then. */
const writing = new Map<string, Promise<unknown>>()

/** Where a check's way is kept: beside crew's designs, in a folder of its own that git and crew's web page leave alone. */
export const trailPath = (crew: string, designDir: string, feature: string, round: number): string => `${crew}/trails/${designDir.split('/').pop() ?? 'prd'}/${feature.toLowerCase()}-r${round}.json`

export type Keep = {
  agent: string
  feature: string
  round: number
  /** The app's address QA checked on. */
  origin: string
  file: string
  now: number
  creds: () => Promise<CredValues>
  /** Writes the file under .crew, readable by this user alone; false when it could not. */
  write: (path: string, text: string) => Promise<boolean>
  /** Reads it back: the way this agent kept before crew was reloaded goes on. */
  read?: (path: string) => Promise<string | undefined>
}

/** Adds an answered call of QA's to its check's way, and keeps the way. Nothing for a call the browser refused or a hook denied. */
export async function keepStep(tool: string, input: Record<string, unknown>, r: { deny?: unknown; isError?: unknown; text?: unknown } | undefined, k: Keep): Promise<void> {
  if (r === undefined || r.deny !== undefined || r.isError === true || typeof r.text !== 'string') return
  // QA reading the page (its snapshot, the page's text in full): a page that says what it shows is not there marks the way's last step, on that page.
  if (tool.endsWith('browser_snapshot')) {
    const w = going.get(k.agent)
    const last = w?.steps[w.steps.length - 1]
    if (w === undefined || last === undefined || w.feature !== k.feature || w.round !== k.round || !saysGone(r.text) || last.gone === true) return
    const url = pageUrlOf(r.text)
    const on = [...w.steps].reverse().find(e => typeof e.url === 'string')?.url
    if (url === undefined || on !== url) return
    last.gone = true
    return keepWay(w, k)
  }
  const fresh = entriesOf(tool, input, r.text)
  if (fresh.length === 0) return
  const creds = await k.creds()
  const kept: Entry[] = []
  // An address or title that holds a password-like value of the accounts file is not kept: that step's page is then not known.
  const held = [...new Set([...creds.secrets, ...creds.accounts, ...creds.plain, ...(creds.weak ?? [])])].filter(v => v.length >= 4)
  const holds = (t: string | undefined): boolean => t !== undefined && held.some(v => t.includes(v) || t.includes(encodeURIComponent(v)))
  for (const e of fresh) {
    const step = await masked(e.step, creds)
    kept.push(holds(e.url) || holds(e.title) ? { step } : { ...e, step })
  }
  let t = going.get(k.agent)
  if (t === undefined || t.feature !== k.feature || t.round !== k.round) {
    // The same agent's way, kept before crew was reloaded, goes on; another agent's check starts its own.
    const was = going.has(k.agent) || k.read === undefined ? undefined : trailOf(await k.read(k.file).catch(() => undefined))
    t = going.get(k.agent)
    if (t === undefined || t.feature !== k.feature || t.round !== k.round) {
      for (const [agent, w] of going) if (w.feature === k.feature && w.round === k.round) going.delete(agent)
      t = was !== undefined && was.by === k.agent && was.feature === k.feature && was.round === k.round ? was : { v: 1, feature: k.feature, round: k.round, at: k.now, origin: k.origin, steps: [], by: k.agent }
      going.set(k.agent, t)
    }
  }
  const way = t
  for (const e of kept) {
    if (way.steps.length >= TRAIL_MAX) break
    way.steps.push(e)
  }
  return keepWay(way, k)
}

/** Writes a way. */
async function keepWay(way: Trail, k: Keep): Promise<void> {
  way.at = k.now
  // Calls answered together write one after another, each the way as it stands when it writes: an older one never lands last.
  const before = writing.get(k.file) ?? Promise.resolve()
  const mine = before.catch(() => undefined).then(() => k.write(k.file, `${JSON.stringify(way)}\n`))
  writing.set(k.file, mine)
  await mine.finally(() => {
    if (writing.get(k.file) === mine) writing.delete(k.file)
  })
}

/** The checks under way crew keeps a way of: for tests. */
export const trailsGoing = (): ReadonlyMap<string, Trail> => going
