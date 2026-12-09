import { describe, expect, test, type Engine } from 'claude-code/testing'
import type { On } from 'claude-code'

import { signedInAgy } from './agyworld'
import { frame, fullstackOnClaude, planned, settle } from './cursorworld'
import { ROOT, start, world } from './world'

/**
 * The full-stack's run on Cursor a load of crew cut, with crew's Antigravity
 * signed in: crew says the work starts again on Claude, as any run that fails
 * on Cursor midway goes there (D4: Antigravity takes the full-stack's work only
 * where Cursor took no turn), and so it does: no run on Antigravity for it.
 */

type W = ReturnType<typeof world>

/** crew's own files where crew looks for them, so a change on disk is a new version (as build.flow.test.tsx lays them). */
const lay = (w: W, root: string, board = 'export const a = 1\n') => {
  w.disk.set(`${root}/hooks/register.tsx`, "import { a } from './board'\nexport const register = a\n")
  w.disk.set(`${root}/hooks/board.ts`, board)
  w.disk.set(`${root}/web/server.py`, 'print(1)\n')
}

/** crew started with its own files laid where it looks for them. */
const rooted = async ($: Engine, w: W): Promise<string> => {
  await start($)
  const root = [...w.reads.keys()].find(p => p.endsWith('/hooks/register.tsx'))?.slice(0, -'/hooks/register.tsx'.length) ?? ''
  lay(w, root)
  await start($)
  return root
}

/**
 * The full-stack's run on Cursor, as the module before this one held it: at
 * crew's next write of its record, the lane's agent is one no run of this
 * module's is, as a reload leaves it.
 */
const heldBefore = (on: On) => {
  const armed = { on: false }
  on('state.set', (_$, e, next) => {
    const x = e as unknown as { plugin: string; key: string; value: { roles: Record<string, Record<string, unknown>>; agents: Record<string, string> } }
    if (!armed.on || x.plugin !== 'crew' || x.key !== 'live') return next(e)
    const r = x.value.roles.fullstack
    if (r?.engine !== 'cursor' || r.state !== 'working' || typeof r.agentId !== 'string') return next(e)
    armed.on = false
    const agents = Object.fromEntries(Object.entries(x.value.agents).filter(([id]) => id !== r.agentId))
    return next({ ...x, value: { ...x.value, roles: { ...x.value.roles, fullstack: { ...r, agentId: 'cursor:fullstack-9' } }, agents: { ...agents, 'cursor:fullstack-9': 'fullstack' } } } as never)
  })
  return armed
}

describe('the full-stack’s run on Cursor a load of crew cut, Antigravity signed in', () => {
  test('a new version starts its task again on Claude, as crew says: no run on Antigravity, and the task kept off it after a further load', { timeoutMs: 60_000 }, async ($, on) => {
    const w = world($, on)
    signedInAgy(w, {})
    // Cursor takes TASK-001 and is still at it when crew is replaced.
    w.cursorCli.answer = () => ({ hangs: true })
    const held = heldBefore(on)
    const root = await rooted($, w)
    await planned($, w)
    expect(w.cursorCli.runs).toHaveLength(1)
    expect(w.cursorCli.runs[0]?.argv.at(-1)).toMatch(/請實作 TASK-001/)
    held.on = true
    await w.clock.advance(60_000)
    expect(held.on).toBe(false)
    const from = w.toasts.length
    const claude = fullstackOnClaude(w).length
    // A new version of crew on disk, loaded.
    w.disk.set(`${root}/hooks/board.ts`, 'export const a = 22\n')
    await start($)
    await w.clock.advance(1)
    await frame($)
    await settle(w)
    const said = w.toasts.slice(from)
    expect(said.filter(t => /換上新版了/.test(t))).toEqual([expect.stringMatching(/全端 剛才在 Cursor 上的那一輪（改在 Claude 上做）重新開始/)])
    // What crew said is what it did: the task on Claude, never on Antigravity, nor again on Cursor.
    expect(w.agyCli.runs).toEqual([])
    expect(w.cursorCli.runs).toHaveLength(1)
    expect(fullstackOnClaude(w).slice(claude)).toHaveLength(1)
    expect(fullstackOnClaude(w).at(-1)?.prompt).toMatch(/TASK-001/)
    expect(said.join('\n')).not.toMatch(/Antigravity 沒有做完/)
    // The record that keeps it off Antigravity outlives this load: TASK-001 is on the list of work tried there.
    expect(w.store.get(`agy:tried:${ROOT}`)).toEqual(expect.arrayContaining(['docs/PRD.md#fullstack:TASK-001']))
  })
})
