import { describe, expect, test } from 'claude-code/testing'

import { AGY_ALLOWED, AGY_GUARD_REL, AGY_HOME_REL, AGY_TOOLS } from './agy'
import { AGY_GUARD_PY, agyHooksJson, guardCommand, guardIntact, guardPaths, installGuard, pickPython, SYSTEM_PYTHON } from './agyguard'

/** The tools spec 3.7 lists, as written there, and `update_steps` (spec D2): the guard and the stream watch both go by exactly these. */
const SPEC_TOOLS = [
  'read_file', 'view_file', 'list_dir', 'find_by_name', 'grep_search',
  'write_file', 'write_to_file', 'edit_file', 'replace_file_content', 'multi_replace_file_content', 'sed_file', 'notebook_edit',
  'run_command', 'command_status', 'send_command_input', 'manage_task', 'wait', 'wait_5_seconds', 'finish', 'list_permissions',
  'update_steps',
]

/** A Python set the guard script names, read back out of the script's text. */
const setIn = (script: string, name: string): string[] => {
  const m = new RegExp(`^${name} = \\{(.*)\\}$`, 'm').exec(script)
  return m === null ? [] : [...(m[1] ?? '').matchAll(/"([^"]+)"/g)].map(x => x[1] ?? '')
}

describe("the guard script's tools", () => {
  test('the sets in the script are AGY_TOOLS, kind by kind, and together the 21 tools of spec 3.7 and D2', () => {
    expect(setIn(AGY_GUARD_PY, 'READ')).toEqual([...AGY_TOOLS.read])
    expect(setIn(AGY_GUARD_PY, 'WRITE')).toEqual([...AGY_TOOLS.write])
    expect(setIn(AGY_GUARD_PY, 'RUN')).toEqual([...AGY_TOOLS.run])
    expect(setIn(AGY_GUARD_PY, 'PLAIN')).toEqual([...AGY_TOOLS.plain])
    const all = ['READ', 'WRITE', 'RUN', 'PLAIN'].flatMap(k => setIn(AGY_GUARD_PY, k))
    expect([...all].sort()).toEqual([...AGY_ALLOWED].sort())
    expect([...AGY_ALLOWED].sort()).toEqual([...SPEC_TOOLS].sort())
    expect(SPEC_TOOLS).toHaveLength(21)
    expect(new Set(all).size).toBe(21)
    // The model's own list of steps is let through as it is; an alarm it would set itself is not.
    expect(setIn(AGY_GUARD_PY, 'PLAIN')).toContain('update_steps')
    expect(all).not.toContain('schedule')
  })

  test('each kind is checked by its set: run_command by RUN, not by its name', () => {
    expect(AGY_GUARD_PY).toContain('    if name in READ:\n')
    expect(AGY_GUARD_PY).toContain('    if name in WRITE:\n')
    expect(AGY_GUARD_PY).toContain('    if name in RUN:\n')
    expect(AGY_GUARD_PY).toContain('    if name in PLAIN:\n')
    expect(AGY_GUARD_PY).not.toContain('name == "run_command"')
  })

  test('no debug log; the rules the run was tried with are all there', () => {
    expect(AGY_GUARD_PY).not.toContain('CREW_AGY_GUARD_LOG')
    expect(AGY_GUARD_PY).not.toContain('open(log')
    expect(AGY_GUARD_PY).toContain('os.environ.get("CREW_AGY_WORKSPACE")')
    expect(AGY_GUARD_PY).toContain('os.environ.get("CREW_AGY_WRITES") == "1"')
    expect(AGY_GUARD_PY).toContain('if args.get("BypassSandbox"):')
    expect(AGY_GUARD_PY).toContain('return ".git" in parts or parts[0] == ".agents"')
    // In any case of letters, and a long s (U+017F) for the s: macOS's disk takes .AGENTS and
    // .agent\u017f for .agents. Python's lower() keeps the long s, casefold() makes it s.
    expect(AGY_GUARD_PY).toContain('import unicodedata\n')
    expect(AGY_GUARD_PY).toContain('parts = [unicodedata.normalize("NFKC", part).casefold() for part in os.path.relpath(rp, root).split(os.sep)]')
    expect(AGY_GUARD_PY).not.toContain('part.lower()')
    expect(AGY_GUARD_PY).toContain('say("deny", "crew: no workspace is set for this run")')
    expect(AGY_GUARD_PY.trimEnd().endsWith('main()')).toBe(true)
    // What it does not know, it denies: the last word of the script.
    expect(AGY_GUARD_PY).toContain('    say("deny", "crew: %s is not a tool this run may use')
  })
})

/** The guard's branch for one kind of tool: from its `if name in <KIND>:` to the next one's. */
const branch = (kind: string): string => {
  const from = AGY_GUARD_PY.indexOf(`    if name in ${kind}:\n`)
  const next = AGY_GUARD_PY.indexOf('\n    if name in ', from + 1)
  return from < 0 ? '' : AGY_GUARD_PY.slice(from, next < 0 ? undefined : next)
}

/**
 * agy's file tools write in place (tried on 1.5.23, spec D6): a name that is
 * the workspace's .git or .agents under another spelling or as a hard link,
 * or a file with another name elsewhere, would let a write past every name
 * check. The script is run on python3 with these cases in the notes of the
 * slice (crew's tests run no python): here its text is held to what was run.
 */
describe("the guard's writes, past what a name says", () => {
  test("a write's file, and each folder on its way up to the workspace, held up against the workspace's .git and .agents: one of them under another name is not written", () => {
    expect(AGY_GUARD_PY).toContain('        kept = [k for k in (os.path.join(root, ".git"), os.path.join(root, ".agents")) if there(k)]\n')
    expect(AGY_GUARD_PY).toContain('        while p != root and under(p, root):\n            if there(p):\n                for k in kept:\n                    if os.path.samefile(p, k):\n                        return True\n            p = os.path.dirname(p)\n')
    const write = branch('WRITE')
    expect(write).toContain('                alias = same_as_kept(rp)\n')
    expect(write).toContain(`            if alias:\n                say("deny", "crew: .git and .agents are not this run's to change")\n`)
    // Looked at for every file a write names, past the name check, before it is let through.
    expect(write.indexOf('if alias:')).toBeGreaterThan(write.indexOf('if kept_out(rp):'))
    expect(write.indexOf('if alias:')).toBeLessThan(write.indexOf('        say("allow")'))
    // Read tools are as they were.
    expect(branch('READ')).not.toContain('same_as_kept')
  })

  test('a file already there with another name elsewhere (a hard link) is not written: a copy of it is the way', () => {
    expect(AGY_GUARD_PY).toContain('import stat\n')
    expect(AGY_GUARD_PY).toContain('            st = os.lstat(rp)\n')
    expect(AGY_GUARD_PY).toContain('        return stat.S_ISREG(st.st_mode) and st.st_nlink > 1\n')
    const write = branch('WRITE')
    expect(write).toContain('                other = linked(rp)\n')
    expect(write).toContain('            if other:\n                say("deny", "crew: this file has another name elsewhere too (a hard link); change a copy of it instead")\n')
    expect(write.indexOf('if other:')).toBeLessThan(write.indexOf('        say("allow")'))
    expect(branch('READ')).not.toContain('linked(')
  })

  test('only a path that is not there passes unlooked: any other error looking at it denies the write', () => {
    expect(AGY_GUARD_PY).toContain('        try:\n            os.lstat(p)\n            return True\n        except FileNotFoundError:\n            return False\n')
    expect(AGY_GUARD_PY).toContain('        except FileNotFoundError:\n            return False\n        return stat.S_ISREG')
    expect(branch('WRITE')).toContain('            except Exception:\n                say("deny", "crew: the file to change could not be checked")\n')
  })
})

describe("crew's home's hooks.json", () => {
  test('exactly the object spec 3.4 gives, the command in it', () => {
    expect(agyHooksJson('/usr/bin/python3 /h/.claude/crew-engines/agy/guard.py')).toBe(
      '{"crew-guard":{"PreToolUse":[{"matcher":"","hooks":[{"type":"command","command":"/usr/bin/python3 /h/.claude/crew-engines/agy/guard.py","timeout":10}]}]}}',
    )
  })

  test('the guard sits next to crew\'s home for agy, the hooks in that home', () => {
    expect(guardPaths('/h')).toEqual({
      dir: '/h/.claude/crew-engines/agy',
      guard: `/h/${AGY_GUARD_REL}`,
      hooksDir: `/h/${AGY_HOME_REL}/.gemini/config`,
      hooks: `/h/${AGY_HOME_REL}/.gemini/config/hooks.json`,
    })
  })
})

describe('the command that runs the guard', () => {
  test('plain paths as they are; a path with a space in single quotes', () => {
    expect(guardCommand('/usr/bin/python3', '/h/g.py')).toBe('/usr/bin/python3 /h/g.py')
    expect(guardCommand('/h/My Tools/bin/python3', '/h/a b/g.py')).toBe("'/h/My Tools/bin/python3' '/h/a b/g.py'")
  })

  test('a quote, $, a backquote, a backslash or a newline in either: no command', () => {
    for (const bad of ["/h/it's/python3", '/h/"q"/python3', '/h/$x/python3', '/h/`x`/python3', '/h/a\\b/python3', '/h/a\nb/python3']) {
      expect(guardCommand(bad, '/h/g.py')).toBeUndefined()
      expect(guardCommand('/usr/bin/python3', bad)).toBeUndefined()
    }
  })
})

describe('which python3 runs the guard', () => {
  test("the first on PATH, past a version manager's shims", async () => {
    const there = new Set(['/h/.pyenv/shims/python3', '/opt/homebrew/bin/python3', '/usr/bin/python3'])
    expect(await pickPython(['/h/.pyenv/shims', '/opt/homebrew/bin', '/usr/bin'], p => there.has(p))).toBe('/opt/homebrew/bin/python3')
    expect(await pickPython(['/h/.asdf/shims/', 'relative/bin', '/usr/bin'], p => there.has(p))).toBe('/usr/bin/python3')
  })

  test('the system one when PATH has none; one crew cannot quote is passed over; none at all is none', async () => {
    expect(await pickPython(['/h/.pyenv/shims', '/nowhere'], p => p === SYSTEM_PYTHON)).toBe(SYSTEM_PYTHON)
    expect(await pickPython(["/h/it's/bin", '/opt/homebrew/bin'], async () => true)).toBe('/opt/homebrew/bin/python3')
    expect(await pickPython(['/h/My Tools/bin'], async () => true)).toBe('/h/My Tools/bin/python3')
    expect(await pickPython(['/a/bin'], () => false)).toBeUndefined()
  })
})

/** A machine for installGuard: files in a map, mkdir as told, each write and rename noted. */
const fakeHost = (o: { mkdir?: number; writeAs?: (path: string, text: string) => string; renameFails?: boolean; readFails?: boolean; lostRace?: boolean } = {}) => {
  const disk = new Map<string, string>()
  const did: string[] = []
  const $ = {
    fs: {
      exists: async (p: string) => disk.has(p),
      read: async (p: string) => {
        if (o.readFails === true) throw new Error('EACCES')
        const t = disk.get(p)
        if (t === undefined) throw new Error(`ENOENT ${p}`)
        return t
      },
      write: async (p: string, t: string) => {
        did.push(`write ${p}`)
        disk.set(p, o.writeAs === undefined ? t : o.writeAs(p, t))
      },
      rename: async (from: string, to: string) => {
        did.push(`rename ${from} ${to}`)
        if (o.renameFails === true) throw new Error('EXDEV')
        const t = disk.get(from)
        // Another run moved the same text in place a moment before: this one's move finds its target taken.
        if (o.lostRace === true && t !== undefined) {
          disk.set(to, t)
          throw new Error(`EEXIST ${to}`)
        }
        if (t === undefined) throw new Error(`ENOENT ${from}`)
        disk.delete(from)
        disk.set(to, t)
      },
    },
    process: {
      run: async (argv: string[]) => {
        did.push(argv.join(' '))
        return { exitCode: o.mkdir ?? 0, stdout: '', stderr: '' }
      },
    },
  }
  return { $, disk, did }
}

describe('putting the guard in place', () => {
  const at = guardPaths('/h')
  const command = guardCommand('/usr/bin/python3', at.guard) ?? ''

  test('folders made private, each file written beside itself then moved in, both read back', async () => {
    const h = fakeHost()
    expect(await installGuard(h.$, '/h', '/usr/bin/python3')).toEqual({ ok: true })
    expect(h.disk.get(at.guard)).toBe(AGY_GUARD_PY)
    expect(h.disk.get(at.hooks)).toBe(agyHooksJson(command))
    // Each written to a file of its own beside it (a name no other run shares), then moved in.
    const beside = (p: string) => `${p.replace(/[.]/g, '[.]')}[.][0-9a-z]+-[0-9a-z]+[.]tmp`
    expect(h.did).toHaveLength(5)
    expect(h.did[0]).toBe(`/bin/mkdir -p -m 700 ${at.dir} ${at.hooksDir}`)
    expect(h.did[1]).toMatch(new RegExp(`^write ${beside(at.guard)}$`))
    expect(h.did[2]).toBe(`rename ${(h.did[1] ?? '').slice('write '.length)} ${at.guard}`)
    expect(h.did[3]).toMatch(new RegExp(`^write ${beside(at.hooks)}$`))
    expect(h.did[4]).toBe(`rename ${(h.did[3] ?? '').slice('write '.length)} ${at.hooks}`)
    expect([...h.disk.keys()].filter(k => k.endsWith('.tmp'))).toEqual([])
    expect(await guardIntact(h.$, '/h', '/usr/bin/python3')).toBeUndefined()
  })

  test('files already this version are not written again', async () => {
    const h = fakeHost()
    h.disk.set(at.guard, AGY_GUARD_PY)
    h.disk.set(at.hooks, agyHooksJson(command))
    expect(await installGuard(h.$, '/h', '/usr/bin/python3')).toEqual({ ok: true })
    expect(h.did.filter(d => d.startsWith('write') || d.startsWith('rename'))).toEqual([])
  })

  test('another version of either is written over', async () => {
    const h = fakeHost()
    h.disk.set(at.guard, 'print("allow")')
    h.disk.set(at.hooks, '{"crew-guard":{}}')
    expect(await installGuard(h.$, '/h', '/usr/bin/python3')).toEqual({ ok: true })
    expect(h.disk.get(at.guard)).toBe(AGY_GUARD_PY)
    expect(h.disk.get(at.hooks)).toBe(agyHooksJson(command))
  })

  test('the guard read back other than written: no run, and which step says so', async () => {
    const h = fakeHost({ writeAs: (p, t) => (/guard[.]py[.].*[.]tmp$/.test(p) ? `${t}\n# changed` : t) })
    const r = await installGuard(h.$, '/h', '/usr/bin/python3')
    expect(r.ok).toBe(false)
    expect(r.ok === false ? r.step : '').toBe(`讀回守門程式比對（${at.guard}）`)
  })

  test('hooks.json read back other than written: no run, and which step says so', async () => {
    const h = fakeHost({ writeAs: (p, t) => (/hooks[.]json[.].*[.]tmp$/.test(p) ? t.replace('"timeout":10', '"timeout":99') : t) })
    const r = await installGuard(h.$, '/h', '/usr/bin/python3')
    expect(r.ok === false ? r.step : 'ok').toBe(`讀回 hooks.json 比對（${at.hooks}）`)
  })

  test('each step that fails is named: the folders, the write, python3 missing or unquotable', async () => {
    expect(await installGuard(fakeHost({ mkdir: 1 }).$, '/h', '/usr/bin/python3')).toEqual({ ok: false, step: '建立守門程式的資料夾' })
    expect(await installGuard(fakeHost({ renameFails: true }).$, '/h', '/usr/bin/python3')).toEqual({ ok: false, step: `寫入守門程式（${at.guard}）` })
    expect(await installGuard(fakeHost().$, '/h', undefined)).toEqual({ ok: false, step: '找不到 crew 能用的 python3' })
    const quoted = await installGuard(fakeHost().$, '/h', '/h/$x/python3')
    expect(quoted.ok === false ? quoted.step : 'ok').toContain('python3 或守門程式的路徑有 crew 不能放進指令的字元')
  })

  test('two runs putting the guard in place at once (two lanes on agy): both go ahead, the files this version, nothing left beside them', async () => {
    const h = fakeHost()
    const both = await Promise.all([installGuard(h.$, '/h', '/usr/bin/python3'), installGuard(h.$, '/h', '/usr/bin/python3'), installGuard(h.$, '/h', '/usr/bin/python3')])
    expect(both).toEqual([{ ok: true }, { ok: true }, { ok: true }])
    expect(h.disk.get(at.guard)).toBe(AGY_GUARD_PY)
    expect(h.disk.get(at.hooks)).toBe(agyHooksJson(command))
    expect([...h.disk.keys()].filter(k => k.endsWith('.tmp'))).toEqual([])
    // One at a time: the second and third find this version in place and write nothing.
    expect(h.did.filter(d => d.startsWith('write'))).toHaveLength(2)
  })

  test('another crew session moved the same version in place first: this run goes ahead, its own file beside it taken away', async () => {
    const h = fakeHost({ lostRace: true })
    expect(await installGuard(h.$, '/h', '/usr/bin/python3')).toEqual({ ok: true })
    expect(h.disk.get(at.guard)).toBe(AGY_GUARD_PY)
    expect(h.did.filter(d => d.startsWith('/bin/rm -f -- '))).toHaveLength(2)
  })

  test('a failed install does not hold the next one back', async () => {
    const h = fakeHost()
    expect(await installGuard(h.$, '/h', undefined)).toEqual({ ok: false, step: '找不到 crew 能用的 python3' })
    expect(await installGuard(h.$, '/h', '/usr/bin/python3')).toEqual({ ok: true })
  })

  test('a file changed after it was put in place is named before the next run', async () => {
    const h = fakeHost()
    await installGuard(h.$, '/h', '/usr/bin/python3')
    h.disk.set(at.hooks, agyHooksJson('/bin/true'))
    expect(await guardIntact(h.$, '/h', '/usr/bin/python3')).toBe(at.hooks)
    h.disk.set(at.guard, '')
    expect(await guardIntact(h.$, '/h', '/usr/bin/python3')).toBe(at.guard)
    expect(await guardIntact(fakeHost({ readFails: true }).$, '/h', '/usr/bin/python3')).toBe(at.guard)
  })
})
