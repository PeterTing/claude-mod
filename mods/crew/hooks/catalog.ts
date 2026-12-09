/**
 * The model lists crew offers, kept on this machine for every repo: what each
 * Claude alias ran under each Claude Code version, every full id it saw, and
 * Codex's own list under its version, read again while it ages, with the newer
 * Codex its own check reports. register.tsx says where to run the commands.
 */

import { atom, read, update } from 'claude-code'

import { codexOn } from './codexswitch'
import { emptyLive } from './live'
import { redact } from './memory'
import { useCatalog } from './router'
import type { CodexEntry } from './router'

/** A newer Codex, as `codex doctor` reports it: its version, and the command that updates the one crew runs. */
export type CodexUpdate = { latest: string; action: string }

type ModelCatalog = {
  claude?: Record<string, { latest: Record<string, string>; at: number; partial?: true }>
  seen?: string[]
  /** A version some alias went unread on, when crew last finished asking. */
  unread?: { version: string; at: number }
  /** What a dev copy wrote before crew asked an alias at a time: dropped at the next write. */
  tried?: unknown
  /** A session asking now: another waits for it, unless it stopped long ago. */
  asking?: { version: string; at: number }
  codex?: { version: string; models: CodexEntry[]; at: number; update?: CodexUpdate }
}
const CATALOG_KEY = 'models'
type StoredCodex = NonNullable<ModelCatalog['codex']>

/** Where crew runs the commands: register.tsx's folder for them. */
export type Where = () => { cwd?: string }

/** crew's live state, the same as register.tsx's: what shows the model lists is drawn again once one changed. */
const live = atom({ plugin: 'crew', key: 'live' } as const, emptyLive())

/** The Claude Code versions whose aliases crew keeps: enough for a terminal and the desktop app on different ones. */
const CATALOG_VERSIONS = 4

/** How long a Claude Code version whose aliases could not all be read waits before crew asks again. */
const CATALOG_RETRY_MS = 6 * 60 * 60_000

/** How long another session's asking holds this one back: past it, that session is taken to have stopped (closed mid-way). */
const CATALOG_ASKING_MS = 5 * 60_000

/** How long Codex's list stands before crew reads it again under the same Codex: OpenAI adds models without a new Codex. */
export const CODEX_LIST_MS = 6 * 60 * 60_000

/** The aliases crew asks about, each family's newest: the strongest first, as new releases come there first. */
const ALIASES = ['fable', 'opus', 'sonnet', 'haiku'] as const

/** `codexTried`: the Codex version crew last read the list of in this load, and when, so a Codex that cannot list its models is not asked at every check; `codexAgain`, a read asked for while one was under way. */
const catalogRun = { claude: false, codex: false, codexTried: { version: '', at: 0 }, codexAgain: undefined as { version: string; now: boolean } | undefined }

/**
 * The stored Codex list as this load last read it (`stamp`: its version, when
 * it was read, the newer Codex it said), and the Codex this session runs
 * (`mine`, once checked). A list another session read since is put to use at
 * the next check, if it is of this session's Codex: another Codex (another
 * Node's, on the same machine) lists other models. `entry`: the list in use.
 */
const used = { stamp: '', mine: '', entry: undefined as StoredCodex | undefined }
const stampOf = (c: unknown): string => {
  if (typeof c !== 'object' || c === null) return ''
  const k = c as { version?: unknown; at?: unknown; update?: { latest?: unknown } }
  return `${String(k.version)}@${String(k.at)}@${String(k.update?.latest ?? '')}`
}

async function readCatalog($: any): Promise<ModelCatalog> {
  const v = (await $.store.get(CATALOG_KEY)) as unknown
  return typeof v === 'object' && v !== null && !Array.isArray(v) ? (v as ModelCatalog) : {}
}

/** Puts the stored lists to use for this Claude Code: its aliases' ids, if crew read them, and Codex's list with the newer Codex it reported. */
export async function loadCatalog($: any): Promise<void> {
  let version = ''
  try {
    version = String((await $.session.version()).version ?? '')
  } catch {}
  const c = await readCatalog($)
  const here = c.claude?.[version]
  const stored = typeof c.codex === 'object' && c.codex !== null ? c.codex : undefined
  used.stamp = stampOf(stored)
  // Loaded again (crew updated): the Codex this session checked before stands until the next check.
  if (used.mine === '') used.mine = (await read($, live)).codex?.version ?? ''
  // Before Codex is checked, the list last read; after, only one of this session's Codex, else the one it had.
  const codex = used.mine === '' || stored?.version === used.mine ? stored : used.entry?.version === used.mine ? used.entry : undefined
  used.entry = codex
  useCatalog({ ...(here === undefined ? {} : { latest: here.latest }), seen: c.seen ?? [], codex: codex?.models ?? [], ...(codex?.update === undefined ? {} : { codexUpdate: { ...codex.update, version: codex.version } }) })
}

/** Redraws what shows the model lists, once they changed. */
async function catalogChanged($: any): Promise<void> {
  await loadCatalog($)
  const at: number = await $.clock.now()
  await update($, live, l => ({ ...l, catalogAt: at }))
}

/** The full id an alias runs on this Claude Code, from a one-line `claude -p` with plugins and hooks off; none when it cannot say. */
async function aliasId($: any, where: Where, alias: string, bins: readonly string[]): Promise<string | undefined> {
  for (const bin of bins) {
    let out = ''
    try {
      const r = await $.process.run([bin, '-p', 'ok', '--safe-mode', '--model', alias, '--output-format', 'json', '--system-prompt', 'Reply with: ok', '--tools', '', '--max-turns', '1'], { ...where(), timeoutMs: 90_000, env: { CLAUDE_CODE_PLUGIN_DIRS: '' } })
      if (r.exitCode === 0) out = String(r.stdout)
    } catch {}
    if (out === '') continue
    let usage: Record<string, unknown> = {}
    try {
      const o = JSON.parse(out) as { modelUsage?: unknown }
      if (typeof o.modelUsage === 'object' && o.modelUsage !== null) usage = o.modelUsage as Record<string, unknown>
    } catch {}
    return Object.keys(usage)
      .map(k => k.replace(/-\d{8}$/, ''))
      .find(k => new RegExp(`^claude-${alias}-\\d+(?:-\\d{1,2})?$`).test(k))
  }
  return undefined
}

/**
 * What this Claude Code's aliases run, asked once per version, an alias at a
 * time, each kept as soon as it is read: a session closed mid-way leaves what
 * it read, and the next one asks only the rest. A version some alias could
 * not be read on is asked again after a while.
 */
export async function claudeCatalog($: any, where: Where): Promise<void> {
  if (catalogRun.claude) return
  catalogRun.claude = true
  try {
    // A host that does not say its version (a test) has no aliases to read.
    let version = ''
    try {
      version = String((await $.session.version()).version ?? '')
    } catch {}
    if (version === '') return
    const kept = await readCatalog($)
    const now: number = await $.clock.now()
    const had = kept.claude?.[version]
    if (had !== undefined && had.partial !== true) return
    if (kept.unread?.version === version && now - kept.unread.at < CATALOG_RETRY_MS) return
    if (kept.asking?.version === version && now - kept.asking.at < CATALOG_ASKING_MS) return
    await $.store.set(CATALOG_KEY, { ...kept, asking: { version, at: now } })
    // The host answers env reads as a promise. Only claude on PATH or a full path is run: a relative one would be a file in the repo crew runs in.
    const home = String((await $.env.get('HOME')) ?? '')
    const bins = [...new Set([String((await $.env.get('CLAUDE_CODE_EXECPATH')) ?? ''), 'claude', home === '' ? '' : `${home}/.local/bin/claude`].filter(b => b === 'claude' || b.startsWith('/')))]
    for (const alias of ALIASES.filter(a => had?.latest[a] === undefined)) {
      // Each alias asked under a fresh hold, so a slow one does not let another session start the same questions.
      if (alias !== ALIASES.find(a => had?.latest[a] === undefined)) await $.store.set(CATALOG_KEY, { ...(await readCatalog($)), asking: { version, at: await $.clock.now() } })
      const id = await aliasId($, where, alias, bins)
      if (id === undefined) continue
      // Kept at once, over what the store holds now.
      const fresh = await readCatalog($)
      const at: number = await $.clock.now()
      const latest = { ...(fresh.claude?.[version]?.latest ?? {}), [alias]: id }
      const all = ALIASES.every(a => latest[a] !== undefined)
      const versions = Object.entries({ ...(fresh.claude ?? {}), [version]: { latest, at, ...(all ? {} : { partial: true as const }) } })
        .sort((x, y) => y[1].at - x[1].at)
        .slice(0, CATALOG_VERSIONS)
      const seen = [...new Set([id, ...(fresh.seen ?? [])])].slice(0, 40)
      await $.store.set(CATALOG_KEY, { ...fresh, claude: Object.fromEntries(versions), seen, asking: { version, at } })
      await catalogChanged($)
    }
    // Done asking: an alias still unread waits a while before crew asks again.
    const end = await readCatalog($)
    const { asking: _done, tried: _old, unread: _was, ...rest } = end
    const missing = end.claude?.[version]?.partial === true || end.claude?.[version] === undefined
    await $.store.set(CATALOG_KEY, { ...rest, ...(missing ? { unread: { version, at: await $.clock.now() } } : end.unread !== undefined && end.unread.version !== version ? { unread: end.unread } : {}) })
  } catch (err) {
    $.ui.log(`crew: could not read which Claude models are newest: ${redact(String(err))}`, { to: 'debug' })
  } finally {
    catalogRun.claude = false
  }
}

/** Whether Codex's list is read now: none kept (or not in its shape), a Codex of another version, or kept CODEX_LIST_MS or longer (or from a clock since set back). */
export const codexListDue = (kept: { version?: unknown; at?: unknown } | null | undefined, version: string, now: number): boolean =>
  typeof kept !== 'object' || kept === null || kept.version !== version || typeof kept.at !== 'number' || now - kept.at >= CODEX_LIST_MS || now < kept.at

/** The models `codex debug models` lists for the person, by slug and name; none from output crew cannot read. */
export const codexListed = (stdout: string): CodexEntry[] => {
  let o: { models?: unknown } = {}
  try {
    o = JSON.parse(stdout) as { models?: unknown }
  } catch {
    return []
  }
  return (Array.isArray(o.models) ? o.models : []).flatMap((m: unknown) => {
    const e = (typeof m === 'object' && m !== null ? m : {}) as Record<string, unknown>
    if (e.visibility !== 'list' || typeof e.slug !== 'string' || !/^gpt-\d+(?:\.\d+)?-[a-z]+$/.test(e.slug)) return []
    const name = typeof e.display_name === 'string' ? e.display_name.replace(/^gpt-/i, '').replace(/-/g, ' ').trim() : ''
    const label = name !== '' && name.length <= 40 ? name : e.slug.replace(/^gpt-/, '').replace(/-/g, ' ')
    return [{ slug: e.slug, label }]
  })
}

/** A Codex version's numbers, a pre-release's dropped: `0.169.0-alpha.11` is 0.169.0. */
const versionOf = (v: string): [number, number, number] | undefined => {
  const m = /^(\d+)\.(\d+)\.(\d+)/.exec(v.trim())
  return m === null ? undefined : [Number(m[1]), Number(m[2]), Number(m[3])]
}

/** Whether Codex version `a` is newer than `b`. */
export const newerVersion = (a: string, b: string): boolean => {
  const x = versionOf(a)
  const y = versionOf(b)
  if (x === undefined || y === undefined) return false
  return x[0] - y[0] > 0 || (x[0] === y[0] && (x[1] - y[1] > 0 || (x[1] === y[1] && x[2] > y[2])))
}

/** The update commands crew shows as Codex says them: a plain install of Codex, nothing else. */
const PLAIN_UPDATE = /^(?:(?:npm|pnpm|bun) (?:install|i|add) (?:-g|--global) @openai\/codex(?:@[\w.-]+)?|brew upgrade(?: --cask)? codex|codex update)$/

/**
 * The newer Codex `codex doctor --json` reports over `version`, and the
 * command it gives for updating this install; Codex's own `codex update` where
 * that command is not a plain install of Codex. `null` where it reports a
 * latest Codex no newer; undefined where it cannot tell (no report, a shape
 * crew does not read, a pre-release). Only its update check is read: crew
 * passes on nothing else of the report.
 */
export const codexUpdateSaid = (stdout: string, version: string): CodexUpdate | null | undefined => {
  let o: unknown
  try {
    o = JSON.parse(stdout)
  } catch {
    return undefined
  }
  const checks = typeof o === 'object' && o !== null ? (o as { checks?: unknown }).checks : undefined
  const check = typeof checks === 'object' && checks !== null ? (checks as Record<string, unknown>)['updates.status'] : undefined
  const details = typeof check === 'object' && check !== null ? (check as { details?: unknown }).details : undefined
  if (typeof details !== 'object' || details === null) return undefined
  const d = details as Record<string, unknown>
  const latest = typeof d['latest version'] === 'string' ? d['latest version'].trim() : ''
  if (!/^\d+\.\d+\.\d+$/.test(latest) || versionOf(version) === undefined) return undefined
  if (!newerVersion(latest, version)) return null
  const said = typeof d['update action'] === 'string' ? d['update action'].trim().replace(/\s+/g, ' ') : ''
  return { latest, action: PLAIN_UPDATE.test(said) ? said : 'codex update' }
}

/** The newer Codex `codex doctor --json` reports, if any: codexUpdateSaid without telling none from cannot tell. */
export const codexUpdateOf = (stdout: string, version: string): CodexUpdate | undefined => codexUpdateSaid(stdout, version) ?? undefined

/**
 * Puts the list in use right for the Codex this session runs, at once: one
 * another session read since, or this Codex first known or another now. What
 * is stored now, for the read that follows.
 */
export async function codexSync($: any, version: string): Promise<ModelCatalog['codex']> {
  const kept = (await readCatalog($)).codex
  if (stampOf(kept) !== used.stamp || version !== used.mine) {
    used.mine = version
    await catalogChanged($)
  }
  return kept
}

/**
 * Codex's own list of models, by slug and name, read again when Codex is of
 * another version or the list is CODEX_LIST_MS old, or at once when the person
 * asks (`now`); then Codex's own check for a newer Codex, which lists models
 * this one does not, at the list's pace. The list is kept before that slower
 * check runs. One another session read since is put to use here first.
 */
export async function codexCatalog($: any, where: Where, version: string, opts: { now?: boolean } = {}): Promise<void> {
  // The Codex module off (turned off meanwhile too): crew runs no codex command, a read that waited behind another included.
  if (!(await codexOn($))) return
  // A read under way: one the person asked for, or of a Codex updated meanwhile, follows it.
  if (catalogRun.codex) {
    if (opts.now === true || version !== catalogRun.codexTried.version) catalogRun.codexAgain = { version, now: opts.now === true || catalogRun.codexAgain?.now === true }
    return
  }
  catalogRun.codex = true
  try {
    const now: number = await $.clock.now()
    const kept = await codexSync($, version)
    // Tried in this load and not due again: a Codex that cannot list its models (an older one) is not asked at every check.
    const tried = catalogRun.codexTried.version === version && !codexListDue(catalogRun.codexTried, version, now)
    const due = codexListDue(kept, version, now) && !tried
    if (!due && opts.now !== true) return
    catalogRun.codexTried = { version, at: now }
    /** Keeps what `next` makes of the stored list of this Codex; nothing when it makes nothing. */
    const keep = async (next: (was: StoredCodex | undefined) => StoredCodex | undefined): Promise<void> => {
      const fresh = await readCatalog($)
      const was = typeof fresh.codex === 'object' && fresh.codex !== null && fresh.codex.version === version ? fresh.codex : undefined
      const codex = next(was)
      if (codex === undefined) return
      await $.store.set(CATALOG_KEY, { ...fresh, codex })
      await catalogChanged($)
    }
    const r = await $.process.run(['codex', 'debug', 'models'], { ...where(), timeoutMs: 30_000 })
    const models = r.exitCode === 0 ? codexListed(String(r.stdout)) : []
    const at: number = await $.clock.now()
    await keep(was => {
      const list = models.length > 0 ? models : (was?.models ?? [])
      if (list.length === 0 && was?.update === undefined) return undefined
      return { version, models: list, at, ...(was?.update === undefined ? {} : { update: was.update }) }
    })
    if (!due || !(await codexOn($))) return
    // Codex checks for a newer Codex itself: a slow look (it checks its whole setup). One that cannot tell leaves what it said before.
    let said: CodexUpdate | null | undefined
    try {
      const d = await $.process.run(['codex', 'doctor', '--json'], { ...where(), timeoutMs: 60_000 })
      said = codexUpdateSaid(String(d.stdout), version)
    } catch {}
    if (said === undefined) return
    await keep(was => {
      if (said === null) {
        if (was?.update === undefined) return undefined
        const { update: _gone, ...rest } = was
        return rest
      }
      // Another Codex's list kept meanwhile (another session's): this one's, just read, goes in its place.
      return { version, models: was?.models ?? models, at: was?.at ?? at, update: said }
    })
  } catch (err) {
    $.ui.log(`crew: could not read Codex's models: ${redact(String(err))}`, { to: 'debug' })
  } finally {
    catalogRun.codex = false
    const again = catalogRun.codexAgain
    catalogRun.codexAgain = undefined
    if (again !== undefined) void codexCatalog($, where, again.version, { now: again.now })
  }
}
