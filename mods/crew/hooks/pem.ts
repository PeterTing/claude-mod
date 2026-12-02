/**
 * Private keys masked in a text: the key itself, however it is written (whole, cut short, its lines quoted, prefixed or
 * joined in code), and not the text after it. A begin line that only names a key (a test's id in a test run's output)
 * masks itself alone.
 */

const BEGIN = /-----BEGIN [A-Z ]*PRIVATE KEY-----/g
const END = /-----END [A-Z ]*PRIVATE KEY-----/
/** What a key's block holds between its begin and end lines: base64, line breaks real or written as `\n`, its headers. */
const BLOCK = /^[A-Za-z0-9+/=\s\\:,.-]*$/
const RUN = /[A-Za-z0-9+/=]+/g
const BREAK = /\r\n|\n|\r|\\r\\n|\\n|\\r/g
/** The same breaks, for `matchAll` (which starts where a regex's last search left off). */
const BREAKS = /\r\n|\n|\r|\\r\\n|\\n|\\r/g
/** An encrypted key's headers as they are written (`Proc-Type: 4,ENCRYPTED`, `DEK-Info: AES-128-CBC,<IV>`, `Comment: "…"`), anywhere on a line. */
const HEADER = /(?<![A-Za-z0-9_-])(?:Proc-Type:[ \t]*\d+,[A-Z-]+|DEK-Info:[ \t]*[A-Z0-9-]+(?:,[0-9A-Fa-f]+)?|Comment:[ \t]*(?:"[^"\r\n]*"?|[^\s'"`\])]+))/
/** A begin or end line of any PEM block (a key, a certificate): a key's lines end there. */
const BOUNDARY = /-----(?:BEGIN|END) [A-Z0-9 ]+-----/
/** Something on a line: a letter or a digit of any script. */
const CONTENT = /[\p{L}\p{N}]/u
/** How far an end line is looked for after a begin line; a key's lines are followed as far as they go. */
const SPAN = 12_000
/** Blank lines in a row a key's lines may have between them (after an encrypted key's headers, or code's quotes). */
const BLANKS = 2
/** The widest prefix a key's lines are taken to share (a time stamp, `api-1  | `, `E       `, code's indent and quote). */
const PREFIX = 40

/** A run of base64 that reads as a key's: long, with capitals, small letters and a digit or `+`/`/` (a hex hash has no capitals). */
const keyish = (run: string, min: number): boolean => run.length >= min && /[A-Z]/.test(run) && /[a-z]/.test(run) && /[0-9+/]/.test(run)
/** A run with two kinds of character or more (`MIIEpAIB`, `8A==`): not a word of the output (`the`, `PASSED`). */
const mixed = (run: string): boolean => [/[A-Z]/, /[a-z]/, /[0-9+/=]/].filter(re => re.test(run)).length >= 2
/** A run that is surely a key's: long, with capitals, small letters and digits (a path or a name has none such). */
const definite = (run: string): boolean => keyish(run, 40) && /[0-9]/.test(run)

type Cut = [number, number]
/** Where a key's lines start on theirs, `col` in, after a prefix of the shape `pre` (a log's, code's indent and quote). */
type Column = { col: number; pre: string }

/** A run that ends where it does: a name or a path does not go on from it (`tests/test_x.py`, `src/Foo/Bar.cs`, `Foo.py::t`). */
const whole = (s: string, end: number): boolean => !/^(?:_|[.:-][\p{L}\p{N}_])/u.test(s.slice(end, end + 2))
/** The runs in a text that read as a key's, each a whole run: those at least `min` long (`definite`, surely a key's). */
const keyRuns = (s: string, min: number, sure = false): RegExpExecArray[] =>
  [...s.matchAll(RUN)].filter(m => (sure ? definite(m[0]) : keyish(m[0], min)) && whole(s, (m.index ?? 0) + m[0].length))

/** The runs of key on one line, from `at` in the text: those at least `min` long. */
const runsIn = (line: string, at: number, min: number): Cut[] => keyRuns(line, min).map(m => [at + (m.index ?? 0), at + (m.index ?? 0) + m[0].length])

/** The line that starts at `p`, where the next one starts (one past the text's end after the last), and whether a `\n` written as text ends it. */
const lineAt = (text: string, p: number): { line: string; next: number; literal: boolean } => {
  BREAK.lastIndex = p
  const br = BREAK.exec(text)
  return br === null
    ? { line: text.slice(p), next: text.length + 1, literal: false }
    : { line: text.slice(p, br.index), next: br.index + br[0].length, literal: br[0].startsWith('\\') }
}

/** A prefix by its kinds of character, digits as 0 and letters as a: a time stamp's numbers change, its shape does not. */
const shape = (s: string): string => s.replace(/\p{N}/gu, '0').replace(/\p{L}/gu, 'a').trimEnd()

/** The column of `col` on its line in the text, the prefix before it as the key's. */
const columnAt = (line: string, col: number): Column => ({ col, pre: shape(line.slice(0, col)) })

/** Where the begin marker at `at` is on its line: the prefix the key's lines share, none past `PREFIX`. */
const columnOf = (text: string, at: number): Column => {
  const from = Math.max(0, at - PREFIX - 1)
  let start = from === 0 ? 0 : -1
  for (const b of text.slice(from, at).matchAll(BREAKS)) start = from + (b.index ?? 0) + b[0].length
  return start < 0 || at - start > PREFIX ? { col: 0, pre: '' } : columnAt(text.slice(start, at), at - start)
}

/** The line starts with the key's lines' prefix: as wide, of the same shape. */
const prefixed = (line: string, c: Column): boolean => c.col > 0 && shape(line.slice(0, c.col)) === c.pre

/** A line with nothing on it, or nothing past the key's prefix: empty, a quote and `+` of code, `==========`, `api-1  | `. */
const blank = (line: string, c: Column): boolean =>
  !CONTENT.test(line) || (prefixed(line, c) && !CONTENT.test(line.slice(c.col))) || (c.col > 0 && loose(shape(line)) === loose(c.pre))
/** A shape with each run of digits as one: `[9:59:59]` and `[10:59:59]` alike, a time stamp that widened. */
const loose = (s: string): string => s.replace(/0+/g, '0')

/** What a line holds past the key's prefix, when it starts with it: a log's line past its time stamp. */
const past = (line: string, c: Column): string => (prefixed(line, c) ? line.slice(c.col) : line).trim()

/** A line that is key read strictly, as before any of a key's lines: base64 alone past the prefix, long and mixed, or a long run of key. */
const keyLine = (line: string, c: Column): boolean => {
  const t = past(line, c)
  return !BOUNDARY.test(line) && (runsIn(line, 0, 24).length > 0 || (/^[A-Za-z0-9+/=]+$/.test(t) && t.length >= 16 && mixed(t)))
}

/**
 * Whether the key goes on after the line ending at `from`: within the next `n` lines (a line of code written with `\n`
 * counted once), the first with something on it is key, or, `over` other output, any is. Never past a PEM block's line.
 */
const ahead = (text: string, from: number, c: Column, n: number, over: boolean, literal: boolean): boolean => {
  let p = from
  let lit = literal
  let crossed = false
  for (let seen = 0; seen < n && p <= text.length; ) {
    const s = lineAt(text, p)
    if (BOUNDARY.test(s.line)) return false
    const empty = blank(s.line, c)
    if (!empty) {
      // Past other output only a line that is surely key's goes on: a run a path or a name has none such, or base64 alone (a key's short last line).
      const alone = past(s.line, c)
      if (crossed ? keyRuns(s.line, 40, true).length > 0 || (/^[A-Za-z0-9+/=]+$/.test(alone) && keyish(alone, 16)) : keyLine(s.line, c)) return true
      if (!over) return false
      crossed = true
    }
    if (!(lit && !s.literal && empty)) seen++
    lit = s.literal
    p = s.next
  }
  return false
}

/** A word the output starts a line with (`Error`, `Traceback`, `Caused`, `AssertionError`): letters, capitals only where a word starts. */
const LABEL = /^[A-Za-z][a-z]+(?:[A-Z][a-z]+)*$/
/** A name a `:` follows at a line's start (`x509:`, `crypto/x509:`, `IOError:`, `OpenSSL:`): small letters and a number or a package path (`crypto/rsa`), a word and a number (`Ed25519`), a word with an acronym before or after it, or any name of an error (`X509Error`). */
const NAMED = /^(?:(?:[a-z]+\/)*[a-z]+\d+|(?:[a-z]+\/)+[a-z]+|[A-Z][a-z]+\d+|[A-Z]{2,}[a-z]+(?:[A-Z][a-z]+)*|[A-Z][a-z]+(?:[A-Z][a-z]+)*[A-Z]{2,}|[A-Za-z0-9]+(?:Error|Exception))$/

/** The key's last line cut short on this line: at the key's column (past its prefix), or after a quote or spaces at its start. */
const cutOff = (line: string, c: Column): Cut | undefined => {
  // A run a name or a path goes on from is that name's start, and a word the output starts a line with is that word: not a key's last line.
  const last = (end: number, run: string): boolean => whole(line, end) && !LABEL.test(run) && !(line[end] === ':' && NAMED.test(run))
  const at = c.col < line.length && prefixed(line, c) && !/[A-Za-z0-9+/=]/.test(line[c.col - 1] ?? '') ? /^[A-Za-z0-9+/=]+/.exec(line.slice(c.col)) : null
  if (at !== null && mixed(at[0]) && last(c.col + at[0].length, at[0])) return [c.col, c.col + at[0].length]
  const lead = /^[\s'"`]*([A-Za-z0-9+/=]+)/.exec(line)
  const run = lead?.[1]
  return lead !== null && run !== undefined && mixed(run) && last(lead[0].length, run) ? [lead[0].length - run.length, lead[0].length] : undefined
}

/**
 * The lines of key after a begin line with no end line of a key, from `open` (where the begin line's marker ends), at
 * the column `at0` (past the prefix a log or code puts before them): the begin line's rest, then each line that is key
 * and nothing else, or that holds a run of key whatever is around it (a quote, `> `, a time stamp, `E   `), over other
 * output or a few blank lines when key follows (up to four lines once a key is sure), then the start of the line the key
 * was cut short on. An encrypted key's headers go with it once a line of key follows them, never alone (a test named
 * after one). Up to the first line that holds no key, or a PEM block's begin or end line. Returns where it stopped.
 */
const keyLines = (text: string, open: number, at0: Column, cuts: Cut[]): number => {
  const first = lineAt(text, open)
  const own = runsIn(first.line, open, 16)
  const held: Cut[] = []
  let started = own.length > 0
  let sure = own.some(([a, b]) => definite(text.slice(a, b)))
  let headed = false
  let c = at0
  let blanks = 0
  let lit = first.literal
  const keyAt = (line: string, found: Cut[], p: number): void => {
    own.push(...found)
    c = columnAt(line, (found[0]?.[0] ?? p) - p)
    started = true
    sure ||= found.some(([a, b]) => definite(text.slice(a, b)))
    blanks = 0
  }
  const stop = ((): number => {
    let p = first.next
    while (p <= text.length) {
      const { line, next, literal } = lineAt(text, p)
      const tail = lit
      lit = literal
      if (BOUNDARY.test(line)) {
        // The key's own end line, past where one is looked for, goes with it; another block's line is that block's.
        const end = END.exec(line)
        if (end === null || !started) return p
        own.push([p + end.index, p + end.index + end[0].length])
        return p + end.index + end[0].length
      }
      const t = line.trim()
      const header = HEADER.exec(line)
      const wider = (): boolean => (started || headed) && ahead(text, next, c, sure ? 4 : 2, sure, literal)
      if (blank(line, c)) {
        // The rest of a line of code a `\n` written as text ends (`' +`) is that line's, not a blank one.
        if (!(tail && !literal) && ++blanks > BLANKS && !wider()) return p
      } else if (header !== null) {
        held.push([p + header.index, p + header.index + header[0].length])
        headed = true
        c = columnAt(line, header.index)
        blanks = 0
      } else if (/^[A-Za-z0-9+/=]+$/.test(t) && (started ? mixed(t) || next > text.length : t.length >= 16 && mixed(t))) {
        // Once key, a line of one word is key's when mixed, or the text's last (cut there); `PASSED` and `FAILED` are a test's.
        const col = line.indexOf(t)
        keyAt(line, [[p + col, p + col + t.length]], p)
      } else {
        const found = runsIn(line, p, 24)
        if (found.length > 0) keyAt(line, found, p)
        else if (!wider()) {
          // The key cut short on this line: its start, and what follows it stays. Other output between its lines is passed.
          const end = started ? cutOff(line, c) : undefined
          if (end !== undefined) own.push([p + end[0], p + end[1]])
          return p
        }
      }
      p = next
    }
    return p
  })()
  cuts.push(...own, ...(started ? held : []))
  return stop
}

/** Cuts that only line breaks and spaces part (a key's lines), joined into one. */
const joined = (text: string, cuts: readonly Cut[]): Cut[] => {
  const out: Cut[] = []
  for (const c of cuts) {
    const last = out.at(-1)
    if (last !== undefined && /^(?:\s|\\r|\\n)*$/.test(text.slice(last[1], c[0]))) last[1] = Math.max(last[1], c[1])
    else out.push([c[0], c[1]])
  }
  return out
}

/** The text with every private key in it masked by `mask`. */
export const maskKeys = (text: string, mask: string): string => {
  if (!text.includes('PRIVATE KEY-----')) return text
  const cuts: Cut[] = []
  let from = 0
  for (const m of text.matchAll(BEGIN)) {
    const at = m.index ?? 0
    if (at < from) continue
    const open = at + m[0].length
    // An end line before the next begin line, near enough to close this key.
    const next = text.indexOf('-----BEGIN ', open)
    const end = END.exec(text.slice(open, Math.min(text.length, open + SPAN, next < 0 ? Infinity : next)))
    if (end !== null) {
      const body = text.slice(open, open + end.index)
      // A block of key alone, or one whose lines are quoted or prefixed (code, a quote, a log): masked whole.
      if (BLOCK.test(body) || keyRuns(body, 48).length > 0) {
        cuts.push([at, open + end.index + end[0].length])
        from = open + end.index + end[0].length
        continue
      }
    }
    cuts.push([at, open])
    from = keyLines(text, open, columnOf(text, at), cuts)
  }
  let out = ''
  let p = 0
  for (const [a, b] of joined(text, cuts.sort((x, y) => x[0] - y[0]))) {
    if (a < p) continue
    // A mask over line breaks leaves what follows it on its line there: what is read line by line (a test's result) stays with its own line.
    // Lines as they are read: up to a `\n` (a `\r` alone parts none); a `\n` written as text is no content of the line.
    const breaks = text.slice(a, b).match(/\r\n|\n|\r/g) ?? []
    const back = breaks.filter(x => x.includes('\n')).at(-1) ?? breaks.at(-1)
    const rest = (text.slice(b).split(back?.includes('\n') === true ? '\n' : /\r|\n/, 1)[0] ?? '').replace(/\\[rn]/g, '')
    out += `${text.slice(p, a)}${mask}${back !== undefined && CONTENT.test(rest) ? back : ''}`
    p = b
  }
  return `${out}${text.slice(p)}`
}
