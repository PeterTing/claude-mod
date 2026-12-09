/**
 * crew's guard for Antigravity: a PreToolUse hook agy asks before every tool
 * call (spec 3.4). The script (AGY_GUARD_PY) is the one tried on agy 1.5.23
 * on 2026-12-07, its debug log taken out, its tool lists made from AGY_TOOLS
 * (agy.ts): what it lets through and what crew watches the stream for are
 * one list. It lives next to crew's home for agy, where agy's sandbox neither
 * sees nor writes it, and crew's home for agy names it in its hooks.json.
 * When the hook itself breaks, agy blocks the tool rather than run it (tried).
 *
 * Before every run crew writes both when they are not this version, reads
 * them back, and runs nothing when they do not match (installGuard).
 */

import { AGY_GUARD_REL, AGY_HOME_REL, AGY_TOOLS } from './agy'

/** A Python set literal of these names. */
const setOf = (names: readonly string[]): string => `{${names.map(n => JSON.stringify(n)).join(', ')}}`

/**
 * The guard script. Read tools may only name paths in the workspace (or
 * agy's own notes folder); write tools only when the role writes
 * (CREW_AGY_WRITES=1), never `.git` or `.agents`, under any spelling or as
 * another name of the same file or folder (a hard link, a case alias: tried
 * on agy 1.5.23, its file tools write in place), and never a file that has
 * another name elsewhere (a hard link out of the workspace); a command never asks to
 * leave the sandbox, and runs in the workspace; the run's own bookkeeping is
 * let through; anything else (the web, the browser, MCP, sub-agents,
 * schedules, messages, asking the person) is denied. A denied call does not
 * end the turn: the model sees why. No workspace set denies everything.
 */
export const AGY_GUARD_PY = `#!/usr/bin/env python3
"""crew's guard for Antigravity (agy) tool calls, run as a PreToolUse hook.

agy gives the proposed tool call on stdin as JSON and reads the decision from
stdout. This allows agy's own file, search and shell tools inside the workspace
crew started the run in (CREW_AGY_WORKSPACE) and denies everything else: the
web, the browser, MCP, sub-agents, schedules, messages. "allow" still leaves
agy's own permission rules and sandbox in charge of the call.
"""
import json
import os
import stat
import sys
import unicodedata

READ = ${setOf(AGY_TOOLS.read)}
WRITE = ${setOf(AGY_TOOLS.write)}
RUN = ${setOf(AGY_TOOLS.run)}
PLAIN = ${setOf(AGY_TOOLS.plain)}
PATHY = ("path", "dir", "file", "folder", "cwd", "root", "uri")


def say(decision, reason=""):
    sys.stdout.write(json.dumps({"decision": decision, "reason": reason}))
    sys.exit(0)


def main():
    try:
        event = json.load(sys.stdin)
    except Exception:
        say("deny", "crew: the tool call could not be read")
    if not isinstance(event, dict):
        say("deny", "crew: the tool call could not be read")
    call = event.get("toolCall") or {}
    if not isinstance(call, dict):
        say("deny", "crew: the tool call could not be read")
    name = call.get("name") or ""
    args = call.get("args") if isinstance(call.get("args"), dict) else {}
    workspace = os.environ.get("CREW_AGY_WORKSPACE") or ""
    if not workspace or not os.path.isabs(workspace):
        say("deny", "crew: no workspace is set for this run")
    root = os.path.realpath(workspace)
    writes = os.environ.get("CREW_AGY_WRITES") == "1"
    home = os.path.realpath(os.path.expanduser("~"))
    notes = os.path.join(home, ".gemini", "antigravity-cli", "brain")

    def real(p):
        if p.startswith("file://"):
            p = p[len("file://"):]
        if p.startswith("~"):
            p = os.path.expanduser(p)
        if not os.path.isabs(p):
            p = os.path.join(root, p)
        return os.path.realpath(p)

    def under(rp, base):
        return rp == base or rp.startswith(base.rstrip(os.sep) + os.sep)

    def paths():
        found = []
        for key, value in args.items():
            if not any(k in key.lower() for k in PATHY):
                continue
            values = value if isinstance(value, list) else [value]
            found.extend(v for v in values if isinstance(v, str) and v)
        return found

    def kept_out(rp):
        # macOS's disk does not tell .GIT, .Agents or .agent + U+017F (a long s) from .git or
        # .agents: neither does the guard. lower() keeps the long s; casefold() makes it s.
        parts = [unicodedata.normalize("NFKC", part).casefold() for part in os.path.relpath(rp, root).split(os.sep)]
        return ".git" in parts or parts[0] == ".agents"

    def there(p):
        # Whether a path is there, not followed: one that is not is nobody's other name. Any other error
        # is not knowing, which the caller denies.
        try:
            os.lstat(p)
            return True
        except FileNotFoundError:
            return False

    def same_as_kept(rp):
        # The file a write names, and each folder on its way up to the workspace (not the workspace
        # itself), held up against the workspace's own .git and .agents: a hard link to one of them, or a
        # spelling the disk takes for one, is that one under another name, which no name check catches.
        kept = [k for k in (os.path.join(root, ".git"), os.path.join(root, ".agents")) if there(k)]
        p = rp
        while p != root and under(p, root):
            if there(p):
                for k in kept:
                    if os.path.samefile(p, k):
                        return True
            p = os.path.dirname(p)
        return False

    def linked(rp):
        # A file already there that has another name elsewhere (a hard link): a write in place changes
        # it under that name too, wherever that is.
        try:
            st = os.lstat(rp)
        except FileNotFoundError:
            return False
        return stat.S_ISREG(st.st_mode) and st.st_nlink > 1

    if name in READ:
        for p in paths():
            rp = real(p)
            if not (under(rp, root) or under(rp, notes)):
                say("deny", "crew: this run reads files in its workspace only (%s)" % root)
        say("allow")
    if name in WRITE:
        if not writes:
            say("deny", "crew: this role does not change files; say what should change in your answer")
        found = paths()
        if not found:
            say("deny", "crew: the file to change is not named")
        for p in found:
            rp = real(p)
            if under(rp, notes):
                continue
            if not under(rp, root):
                say("deny", "crew: this run changes files in its workspace only (%s)" % root)
            if kept_out(rp):
                say("deny", "crew: .git and .agents are not this run's to change")
            try:
                alias = same_as_kept(rp)
                other = linked(rp)
            except Exception:
                say("deny", "crew: the file to change could not be checked")
            if alias:
                say("deny", "crew: .git and .agents are not this run's to change")
            if other:
                say("deny", "crew: this file has another name elsewhere too (a hard link); change a copy of it instead")
        say("allow")
    if name in RUN:
        if args.get("BypassSandbox"):
            say("deny", "crew: commands run inside the sandbox only")
        cwd = args.get("Cwd")
        if isinstance(cwd, str) and cwd and not under(real(cwd), root):
            say("deny", "crew: commands run in the workspace only (%s)" % root)
        say("allow")
    if name in PLAIN:
        say("allow")
    say("deny", "crew: %s is not a tool this run may use; work with the files and the shell in the workspace" % (name or "this"))


main()
`

/** Characters a hook command cannot hold for crew: the shell would read them, and crew does not try to quote them. */
const UNQUOTABLE = /['"$`\\\r\n]/

/**
 * The command agy's hooks.json runs: python3 and the guard, each in single
 * quotes when it holds a space. undefined when either holds a character crew
 * does not quote (a quote, `$`, a backquote, a backslash, a newline): crew
 * then does not use that python3, or Antigravity at all.
 */
export const guardCommand = (python: string, guard: string): string | undefined => {
  if (UNQUOTABLE.test(python) || UNQUOTABLE.test(guard)) return undefined
  const q = (p: string): string => (/\s/.test(p) ? `'${p}'` : p)
  return `${q(python)} ${q(guard)}`
}

/** crew's home for agy's hooks.json, exactly: the guard before every tool call, ten seconds at most. */
export const agyHooksJson = (command: string): string => JSON.stringify({ 'crew-guard': { PreToolUse: [{ matcher: '', hooks: [{ type: 'command', command, timeout: 10 }] }] } })

/** Where python3 can be on this machine when PATH has none crew can use. */
export const SYSTEM_PYTHON = '/usr/bin/python3'

/**
 * The python3 that runs the guard, found as crew's web page server finds
 * its own (the first `python3` on PATH), then the system's: never a version
 * manager's shim (with crew's home as HOME it may find no version, and agy
 * then blocks every tool), nor one crew cannot put in the hook's command.
 */
export async function pickPython(path: readonly string[], isFile: (p: string) => boolean | Promise<boolean>): Promise<string | undefined> {
  const tries = [...path.filter(d => d.startsWith('/') && !/(^|\/)shims(\/|$)/.test(d)).map(d => `${d.replace(/\/+$/, '')}/python3`), SYSTEM_PYTHON]
  for (const p of tries) {
    if (guardCommand(p, '/') === undefined) continue
    if (await isFile(p)) return p
  }
  return undefined
}

/** Where the guard and crew's home's hooks.json are, under the person's home. */
export function guardPaths(home: string): { dir: string; guard: string; hooksDir: string; hooks: string } {
  const guard = `${home}/${AGY_GUARD_REL}`
  const hooksDir = `${home}/${AGY_HOME_REL}/.gemini/config`
  return { dir: guard.slice(0, guard.lastIndexOf('/')), guard, hooksDir, hooks: `${hooksDir}/hooks.json` }
}

/** A file's text, or undefined when it cannot be read. */
async function textOf($: any, path: string): Promise<string | undefined> {
  try {
    if (!(await $.fs.exists(path))) return undefined
    return String(await $.fs.read(path))
  } catch {
    return undefined
  }
}

/** A name for one write's file beside its target: two runs putting the guard in place at once (two lanes, two crew sessions) never share one. */
const besideName = (path: string): string => `${path}.${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 10)}.tmp`

/**
 * Writes a file whole: to a file beside it first, then moved in place, so agy
 * never reads half of it. A move that fails while the file already holds this
 * text (another run put the same version in place at the same moment) is
 * done all the same.
 */
async function putWhole($: any, path: string, text: string): Promise<void> {
  const tmp = besideName(path)
  await $.fs.write(tmp, text)
  try {
    await $.fs.rename(tmp, path)
  } catch (err) {
    // Its own file beside the target is not left behind, whichever way it went.
    try {
      await $.process.run(['/bin/rm', '-f', '--', tmp], { timeoutMs: 10_000 })
    } catch {
      // Left beside it: a stray file in crew's own folder, never read.
    }
    if ((await textOf($, path)) !== text) throw err
  }
}

/** The install under way in this load: the next waits for it, so two runs never write the guard at once. */
let installing: Promise<unknown> = Promise.resolve()

/**
 * Puts crew's guard and its hooks.json in place before a run (spec 3.4): the
 * folders made (readable by the person's account only), each file written
 * whole when it is not this version, both read back. `step` says in the
 * person's words which step failed: no run then. One at a time in this load;
 * another load's (another crew session) writes its own files beside the
 * target, so either way neither run is refused for the other's.
 */
export async function installGuard($: any, home: string, python: string | undefined): Promise<{ ok: true } | { ok: false; step: string }> {
  const mine = installing.then(() => installOnce($, home, python))
  installing = mine.catch(() => undefined)
  return mine
}

async function installOnce($: any, home: string, python: string | undefined): Promise<{ ok: true } | { ok: false; step: string }> {
  if (python === undefined) return { ok: false, step: '找不到 crew 能用的 python3' }
  const at = guardPaths(home)
  const command = guardCommand(python, at.guard)
  if (command === undefined) return { ok: false, step: `python3 或守門程式的路徑有 crew 不能放進指令的字元（${python}）` }
  const hooks = agyHooksJson(command)
  try {
    const made = await $.process.run(['/bin/mkdir', '-p', '-m', '700', at.dir, at.hooksDir], { timeoutMs: 10_000 })
    if (made.exitCode !== 0) return { ok: false, step: '建立守門程式的資料夾' }
  } catch {
    return { ok: false, step: '建立守門程式的資料夾' }
  }
  try {
    if ((await textOf($, at.guard)) !== AGY_GUARD_PY) await putWhole($, at.guard, AGY_GUARD_PY)
  } catch {
    return { ok: false, step: `寫入守門程式（${at.guard}）` }
  }
  try {
    if ((await textOf($, at.hooks)) !== hooks) await putWhole($, at.hooks, hooks)
  } catch {
    return { ok: false, step: `寫入 hooks.json（${at.hooks}）` }
  }
  if ((await textOf($, at.guard)) !== AGY_GUARD_PY) return { ok: false, step: `讀回守門程式比對（${at.guard}）` }
  if ((await textOf($, at.hooks)) !== hooks) return { ok: false, step: `讀回 hooks.json 比對（${at.hooks}）` }
  return { ok: true }
}

/** The guard file or hooks.json that is not crew's as it should be: none when both are. */
export async function guardIntact($: any, home: string, python: string): Promise<string | undefined> {
  const at = guardPaths(home)
  const command = guardCommand(python, at.guard)
  if ((await textOf($, at.guard)) !== AGY_GUARD_PY) return at.guard
  if (command === undefined || (await textOf($, at.hooks)) !== agyHooksJson(command)) return at.hooks
  return undefined
}
