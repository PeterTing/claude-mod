/**
 * Whether a python project declares pytest where the runner crew runs its
 * tests with installs it: uv's `uv run` installs the project's dependencies
 * and its default dependency groups (dev, unless [tool.uv] default-groups says
 * otherwise), and the groups and extras asked for; poetry's `poetry run`
 * installs nothing, and uses what `poetry install` set up from any of them.
 * Read from pyproject.toml's text with a small TOML reader of its own. Pure.
 */

/** A TOML value as the reader keeps it: dates and numbers stay as their text. */
type TomlValue = string | boolean | TomlValue[] | TomlTable
type TomlTable = { [key: string]: TomlValue }

/** The most text crew reads as TOML: a pyproject.toml is far smaller. */
const TOML_MAX = 1_000_000

/** Keys that would reach an object's prototype: a manifest that has one is not read. */
const UNSAFE = new Set(['__proto__', 'constructor', 'prototype'])

class TomlError extends Error {}

/** The escapes of a basic string that stand for one character. */
const ESCAPES: Readonly<Record<string, string>> = { b: '\b', t: '\t', n: '\n', f: '\f', r: '\r', e: '\x1b', '"': '"', '\\': '\\' }

/**
 * The tables, keys and values of a TOML text, as far as a pyproject.toml has
 * them: strings of all four kinds, arrays, inline tables, booleans, and
 * numbers and dates as their text. Arrays of tables are read past and not
 * kept. Undefined for a text it cannot read. Pure.
 */
export const readToml = (text: string): TomlTable | undefined => {
  if (text.length > TOML_MAX) return undefined
  const s = text.replace(/\r\n?/g, '\n')
  const n = s.length
  let i = 0
  const fail = (): never => {
    throw new TomlError()
  }
  const spaces = (): void => {
    while (i < n && (s[i] === ' ' || s[i] === '\t')) i++
  }
  const comment = (): void => {
    if (s[i] === '#') while (i < n && s[i] !== '\n') i++
  }
  // Inside an array: spaces, comments and line ends alike.
  const blank = (): void => {
    for (;;) {
      spaces()
      comment()
      if (s[i] !== '\n') return
      i++
    }
  }
  const lineEnd = (): void => {
    spaces()
    comment()
    if (i < n && s[i] !== '\n') fail()
    i++
  }
  const quoted = (q: '"' | "'"): string => {
    const three = q.repeat(3)
    if (s.startsWith(three, i)) {
      const end = s.indexOf(three, i + 3)
      if (end < 0) fail()
      // Up to two quotes may close the text before the three that end it.
      let j = end
      while (j < end + 2 && s[j + 3] === q) j++
      const body = s.slice(i + 3, j)
      i = j + 3
      return body
    }
    i++
    let out = ''
    while (i < n && s[i] !== q) {
      if (s[i] === '\n') fail()
      if (q === '"' && s[i] === '\\') {
        const c = s[i + 1] ?? fail()
        const simple = ESCAPES[c]
        if (simple !== undefined) {
          out += simple
          i += 2
          continue
        }
        // \uXXXX and \UXXXXXXXX: the character of that code point.
        const len = c === 'u' ? 4 : c === 'U' ? 8 : 0
        const hex = s.slice(i + 2, i + 2 + len)
        const code = len === 0 || !/^[0-9A-Fa-f]+$/.test(hex) || hex.length !== len ? -1 : parseInt(hex, 16)
        if (code < 0 || code > 0x10ffff || (code >= 0xd800 && code <= 0xdfff)) fail()
        out += String.fromCodePoint(code)
        i += 2 + len
        continue
      }
      out += s[i]
      i++
    }
    if (i >= n) fail()
    i++
    return out
  }
  const keyPart = (): string => {
    const c = s[i]
    if (c === '"' || c === "'") return quoted(c)
    const m = /^[A-Za-z0-9_-]+/.exec(s.slice(i, i + 200))
    if (m === null) fail()
    i += (m as RegExpExecArray)[0].length
    return (m as RegExpExecArray)[0]
  }
  const key = (): string[] => {
    const parts = [keyPart()]
    for (;;) {
      spaces()
      if (s[i] !== '.') break
      i++
      spaces()
      parts.push(keyPart())
    }
    if (parts.some(p => UNSAFE.has(p))) fail()
    return parts
  }
  const tableAt = (root: TomlTable, path: readonly string[]): TomlTable => {
    let t = root
    for (const p of path) {
      const v = Object.prototype.hasOwnProperty.call(t, p) ? t[p] : undefined
      if (v === undefined) {
        const made: TomlTable = {}
        t[p] = made
        t = made
      } else if (typeof v === 'object' && !Array.isArray(v)) t = v
      else fail()
    }
    return t
  }
  const put = (table: TomlTable, path: readonly string[], v: TomlValue): void => {
    const t = tableAt(table, path.slice(0, -1))
    const last = path[path.length - 1] ?? fail()
    if (Object.prototype.hasOwnProperty.call(t, last)) fail()
    t[last] = v
  }
  const value = (depth: number): TomlValue => {
    if (depth > 20) fail()
    const c = s[i]
    if (c === '"' || c === "'") return quoted(c)
    if (c === '[') {
      i++
      const out: TomlValue[] = []
      blank()
      while (s[i] !== ']') {
        out.push(value(depth + 1))
        blank()
        if (s[i] === ',') {
          i++
          blank()
        } else if (s[i] !== ']') fail()
      }
      i++
      return out
    }
    if (c === '{') {
      i++
      const out: TomlTable = {}
      spaces()
      if (s[i] === '}') {
        i++
        return out
      }
      for (;;) {
        spaces()
        const k = key()
        spaces()
        if (s[i] !== '=') fail()
        i++
        spaces()
        put(out, k, value(depth + 1))
        spaces()
        if (s[i] === ',') {
          i++
          continue
        }
        if (s[i] === '}') {
          i++
          return out
        }
        fail()
      }
    }
    // A boolean, a number or a date (one with a time after a space included).
    const m = /^[A-Za-z0-9_+\-.:]+(?: \d{2}:\d{2}[0-9:.+\-Z]*)?/.exec(s.slice(i, i + 100))
    if (m === null) fail()
    i += (m as RegExpExecArray)[0].length
    const word = (m as RegExpExecArray)[0]
    return word === 'true' ? true : word === 'false' ? false : word
  }
  try {
    const root: TomlTable = {}
    // While in an array of tables, its keys are read and not kept.
    let table: TomlTable | undefined = root
    while (i < n) {
      blank()
      if (i >= n) break
      if (s[i] === '[') {
        const many = s[i + 1] === '['
        i += many ? 2 : 1
        spaces()
        const path = key()
        spaces()
        if (!s.startsWith(many ? ']]' : ']', i)) fail()
        i += many ? 2 : 1
        table = many ? undefined : tableAt(root, path)
        lineEnd()
        continue
      }
      const path = key()
      spaces()
      if (s[i] !== '=') fail()
      i++
      spaces()
      const v = value(0)
      if (table !== undefined) put(table, path, v)
      lineEnd()
    }
    return root
  } catch (err) {
    if (err instanceof TomlError) return undefined
    throw err
  }
}

const tableOf = (v: TomlValue | undefined): TomlTable | undefined => (typeof v === 'object' && v !== null && !Array.isArray(v) ? v : undefined)
const listOf = (v: TomlValue | undefined): TomlValue[] => (Array.isArray(v) ? v : [])
const own = (t: TomlTable | undefined, k: string): TomlValue | undefined => (t !== undefined && Object.prototype.hasOwnProperty.call(t, k) ? t[k] : undefined)

/** A package's name as PEP 503 compares names: case and runs of - _ . alike. */
const normal = (name: string): string => name.toLowerCase().replace(/[-_.]+/g, '-')

/** Whether a requirement (PEP 508: `pytest>=8`, `pytest[testing]; python_version>"3.8"`) is pytest itself, not a plugin of it. */
export const isPytest = (req: TomlValue): boolean => {
  if (typeof req !== 'string') return false
  const name = /^\s*([A-Za-z0-9](?:[A-Za-z0-9._-]*[A-Za-z0-9])?)/.exec(req)?.[1]
  return name !== undefined && normal(name) === 'pytest'
}

/** A group or extra name crew puts in a command: one no runner reads as an option. */
const SAFE_NAME = /^[A-Za-z0-9][A-Za-z0-9._-]{0,63}$/

/**
 * Where a pyproject.toml declares pytest for a runner: in what it installs by
 * default (`default`), only in a dependency group or an extra uv installs when
 * asked (`group`, `extra`, with its name), nowhere (`none`), or crew cannot
 * tell (`unknown`: a text it cannot read, dependencies the build backend
 * makes, a group or extra name it puts in no command).
 */
export type PytestDecl = { at: 'default' } | { at: 'group'; name: string } | { at: 'extra'; name: string } | { at: 'none' } | { at: 'unknown' }

/** The most dependency groups crew weighs: a pyproject.toml with more is not known. */
const GROUPS_MAX = 200

/**
 * The dependency groups that hold pytest, the groups each includes counted:
 * each group read once, with no recursion, so a long chain of includes or
 * groups that include each other end. Pure.
 */
const groupsWithPytest = (groups: TomlTable | undefined): Set<string> => {
  const names = Object.keys(groups ?? {})
  const includes = new Map<string, string[]>()
  const has = new Set<string>()
  for (const g of names) {
    const list = listOf(own(groups, g))
    if (list.some(isPytest)) has.add(g)
    includes.set(g, list.flatMap(x => {
      const inc = own(tableOf(x), 'include-group')
      return typeof inc === 'string' ? [inc] : []
    }))
  }
  // A group holds pytest when one it includes does: spread until nothing changes, at most once per group.
  for (let changed = true, rounds = 0; changed && rounds <= names.length; rounds++) {
    changed = false
    for (const g of names) if (!has.has(g) && (includes.get(g) ?? []).some(inc => has.has(inc))) {
      has.add(g)
      changed = true
    }
  }
  return has
}

/**
 * Where a pyproject.toml's text declares pytest for `uv run` (`uv`) or for an
 * environment `poetry install` set up (`poetry`). Pure.
 */
export const pytestDeclared = (text: string, tool: 'uv' | 'poetry'): PytestDecl => {
  const doc = readToml(text)
  if (doc === undefined) return { at: 'unknown' }
  const groups = tableOf(own(doc, 'dependency-groups'))
  if (Object.keys(groups ?? {}).length > GROUPS_MAX) return { at: 'unknown' }
  const withPytest = groupsWithPytest(groups)
  const project = tableOf(own(doc, 'project'))
  const dynamic = listOf(own(project, 'dynamic'))
  // Dependencies the build backend makes from elsewhere (a requirements file, setup.py): not in this text.
  if (dynamic.includes('dependencies') || dynamic.includes('optional-dependencies')) return { at: 'unknown' }
  const tools = tableOf(own(doc, 'tool'))
  const extras = tableOf(own(project, 'optional-dependencies'))
  const extra = Object.keys(extras ?? {}).find(e => listOf(own(extras, e)).some(isPytest))
  if (listOf(own(project, 'dependencies')).some(isPytest)) return { at: 'default' }
  if (tool === 'poetry') {
    const poetry = tableOf(own(tools, 'poetry'))
    const named = (t: TomlTable | undefined): boolean => Object.keys(t ?? {}).some(k => normal(k) === 'pytest')
    const pgroups = tableOf(own(poetry, 'group'))
    const inGroup = Object.keys(pgroups ?? {}).some(g => named(tableOf(own(tableOf(own(pgroups, g)), 'dependencies'))))
    // poetry run installs nothing: whichever of them declares it, poetry install may have set it up.
    const anywhere = named(tableOf(own(poetry, 'dependencies'))) || named(tableOf(own(poetry, 'dev-dependencies'))) || inGroup || extra !== undefined || withPytest.size > 0
    return anywhere ? { at: 'default' } : { at: 'none' }
  }
  const uv = tableOf(own(tools, 'uv'))
  // managed = false: uv run syncs nothing and runs in the environment as it is, which may have pytest.
  if (own(uv, 'managed') === false) return { at: 'unknown' }
  // [tool.uv] dev-dependencies are the dev group's, as uv reads them.
  const legacy = listOf(own(uv, 'dev-dependencies')).some(isPytest)
  const has = (g: string): boolean => withPytest.has(g) || (g === 'dev' && legacy)
  const names = [...new Set([...Object.keys(groups ?? {}), ...(legacy ? ['dev'] : [])])]
  const defaults = own(uv, 'default-groups')
  const installed = defaults === 'all' ? names : Array.isArray(defaults) ? defaults.filter((g): g is string => typeof g === 'string') : ['dev']
  if (installed.some(has)) return { at: 'default' }
  // A workspace's root: what uv run installs there depends on its members' own pyproject.toml.
  if (own(uv, 'workspace') !== undefined) return { at: 'unknown' }
  const group = names.find(has)
  if (group !== undefined) return SAFE_NAME.test(group) ? { at: 'group', name: group } : { at: 'unknown' }
  if (extra !== undefined) return SAFE_NAME.test(extra) ? { at: 'extra', name: extra } : { at: 'unknown' }
  return { at: 'none' }
}
