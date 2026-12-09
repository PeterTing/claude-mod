/**
 * The test commands crew finds in the project on its own: each folder whose
 * package.json has a test script, each go.mod, each python folder with pytest
 * settings, as of a commit of crew's branch. A command is made from a fixed
 * template for its runner, never copied from the repo (no README, Makefile or
 * CI file is read as a command), and runs with no shell. The person's own
 * commands go first and take the places of the most crew runs at once; one of
 * theirs that crew can tell runs a folder's whole tests runs it in place of
 * crew's. Pure, but for the scan, which reads git through the runner given.
 */

import type { NoneCause } from './board'
import { pytestDeclared, type PytestDecl } from './pydeps'
import { composable, idPattern, MAX_TEST_COMMANDS, reachOf, rootOf, runnerOf, TEST_FILES, testScriptIn, type RowHint, type TestRoot } from './runs'

/** The manifests and lock files crew reads a folder's runner from. */
export const MANIFESTS: readonly string[] = ['package.json', 'go.mod', 'pyproject.toml', 'pytest.ini', 'setup.cfg', 'package-lock.json', 'pnpm-lock.yaml', 'yarn.lock', 'uv.lock', 'poetry.lock']

/** What git lists them by: every folder's, none in node_modules or vendor. */
const MANIFEST_SPECS: readonly string[] = [...MANIFESTS.map(m => `:(glob)**/${m}`), ':(exclude,glob)**/node_modules/**', ':(exclude,glob)**/vendor/**']

/** The most manifests crew reads at a scan, the folders nearest the repo's root first. */
export const FOUND_READ = 40

/** The test files a found command's folder keeps, for telling whether another command's output shows them. */
const FILES_KEPT = 40

/** The longest a script or module crew shows from a manifest. */
const SHOWN = 80

/** A folder's runner as its command calls it: npm, pnpm or yarn for a package.json; go; python, uv or poetry for pytest. */
export type FoundTool = 'npm' | 'pnpm' | 'yarn' | 'go' | 'python' | 'uv' | 'poetry'

/**
 * A folder crew found tests and a runner for, as the scan read it: its key
 * (runner and folder: the person's turning it off stays with it), the
 * command crew makes for it (none for python with no pytest settings, or a
 * folder crew puts in no command), where it came from, whether its tests name
 * test case ids, a few of its test files, and an npm folder's test script.
 */
export type FoundScanRow = {
  key: string
  kind: TestRoot['kind']
  dir: string
  tool?: FoundTool
  argv?: string[]
  /** The manifest it came from, and what in it ('' for one whose name says it, as pytest.ini). */
  file: string
  said: string
  tc?: true
  files?: string[]
  /** npm's test script, as the manifest has it. */
  script?: string
  module?: string
  /** Python tests, and no pytest settings in their folder or above. */
  norule?: true
  /** A folder whose name crew puts in no command (composable). */
  bad?: true
  /**
   * Pytest settings, and pytest declared nowhere uv or poetry installs it
   * from: the pyproject.toml crew read it from, the runner, and the files
   * that run pytest in the project's CI and the like (named, never run).
   */
  nodep?: NoDep
}

/** A python folder crew does not run for pytest declared in none of the project's dependencies. */
export type NoDep = { file: string; tool: 'uv' | 'poetry'; ci: string[] }

/** A scan: the commit it read, when, the folders found, and whether there were more manifests than crew reads. */
export type FoundScan = { sha: string; at: number; rows: FoundScanRow[]; cut?: true }

/**
 * Where a found folder stands this time: its command runs (`run`), the
 * person turned it off (`off`), one of the person's commands runs its whole
 * tests (`replaced`), the root's test script runs it (`covered`), crew makes
 * no command for it (`norule`, `bad`), pytest is in none of the project's
 * dependencies, so the command would not find it (`nodep`), or it is past the
 * most crew runs at once (`over`).
 */
export type FoundStatus = 'run' | 'off' | 'replaced' | 'covered' | 'norule' | 'nodep' | 'bad' | 'over'

/** A found folder planned: its place among those that run (`n`, 1 the first), its place in the queue past the most crew runs (`rank`), the person's command that runs it instead (`by`, 1 the first of theirs), and whether it was added back because the root's run showed none of its tests (`back`). */
export type FoundRow = FoundScanRow & { status: FoundStatus; n?: number; rank?: number; by?: number; back?: true }

/**
 * The plan of a run: each found folder in order, those whose commands run in
 * order, how many commands are given besides crew's (`user`: the person's,
 * then the brain's), how many of those are the person's (`mine`), and how
 * many commands run in all.
 */
export type FoundPlan = { rows: FoundRow[]; run: FoundRow[]; user: number; mine: number; total: number }

/** How a command crew runs from its own folder reads: one that runs another (uv, poetry) is a word of its own. */
const shownArgv = (argv: readonly string[]): string => argv.map(a => (a === '' || /[\s"']/.test(a) ? (a.includes('"') ? `'${a}'` : `"${a}"`) : a)).join(' ')

/** A found row's command as the person reads it. */
export const foundCmd = (r: Pick<FoundScanRow, 'argv'>): string => (r.argv === undefined ? '' : shownArgv(r.argv))

const base = (path: string): string => path.slice(path.lastIndexOf('/') + 1)
const dirOf = (path: string): string => (path.includes('/') ? path.slice(0, path.lastIndexOf('/')) : '')
const depth = (dir: string): number => (dir === '' ? 0 : dir.split('/').length)
/** Whether a folder is the one given or inside it ('' holds every folder). */
const inside = (dir: string, top: string): boolean => top === '' || dir === top || dir.startsWith(`${top}/`)
/** A path crew does not look in: packages installed, vendored code, git's own. */
const skipped = (path: string): boolean => path.split('/').some(p => p === 'node_modules' || p === 'vendor' || p === '.git')

/** Whether a path is a test file as TEST_FILES has them. Pure. */
export const isTestFile = (path: string): boolean => {
  if (path === '' || skipped(path)) return false
  const name = base(path)
  if (/\.(?:test|spec|e2e-spec)\.[^/]+$/.test(name) || /_test\.go$/.test(name) || /^test_.*\.py$/.test(name) || /_test\.py$/.test(name) || /_spec\.rb$/.test(name) || /Test\.java$/.test(name)) return true
  return path.split('/').slice(0, -1).some(p => p === 'test' || p === 'tests' || p === '__tests__')
}

/** Whether a manifest's text holds pytest settings: pyproject.toml's [tool.pytest.ini_options], setup.cfg's [tool:pytest]. Pure. */
export const pytestIn = (file: string, text: string): boolean => {
  const name = base(file)
  if (name === 'pytest.ini') return true
  if (name === 'pyproject.toml') return /^\s*\[\s*tool\.pytest\.ini_options\s*\]/m.test(text)
  if (name === 'setup.cfg') return /^\s*\[\s*tool:pytest\s*\]/m.test(text)
  return false
}

/** npm's test script in a package.json, cut to SHOWN; none when there is none. Pure. */
const scriptIn = (text: string): string | undefined => {
  try {
    const test = (JSON.parse(text) as { scripts?: { test?: unknown } } | null)?.scripts?.test
    return typeof test === 'string' ? test.trim().replace(/\s+/g, ' ').slice(0, SHOWN) : undefined
  } catch {
    return undefined
  }
}

/** The tool of the lock nearest a folder (its own, else one above): pnpm's, yarn's or npm's for JavaScript; uv's or poetry's for python. */
const lockOf = (dir: string, locks: ReadonlyMap<string, readonly string[]>, order: readonly [string, FoundTool][]): { tool: FoundTool; at: string } | undefined => {
  for (let at: string | undefined = dir; at !== undefined; at = at === '' ? undefined : dirOf(at)) {
    const here = locks.get(at) ?? []
    const hit = order.find(([file]) => here.includes(file))
    if (hit !== undefined) return { tool: hit[1], at }
  }
  return undefined
}

/** The files a project runs its tests from besides a manifest: CI settings, tox, nox, make, just. Named to the person, never run. */
const PYTEST_RUNNERS: readonly string[] = ['.github/workflows/*.yml', '.github/workflows/*.yaml', '.gitlab-ci.yml', '.circleci/config.yml', 'azure-pipelines.yml', 'Jenkinsfile', 'tox.ini', 'noxfile.py', 'Makefile', 'justfile']

/** The most of them crew names. */
const CI_SHOWN = 3

/** A path crew names as it is: no space, control character or other mark a person would misread. */
const SHOWN_PATH = /^[A-Za-z0-9._/@+-]{1,200}$/

/** One of PYTEST_RUNNERS by its path, as git grep lists it: what crew names is only ever one of those. */
const RUNNER_PATH = /^(?:\.github\/workflows\/[^\0]+\.ya?ml|\.gitlab-ci\.yml|\.circleci\/config\.yml|azure-pipelines\.yml|Jenkinsfile|tox\.ini|noxfile\.py|Makefile|justfile)$/

const JS_LOCKS: readonly [string, FoundTool][] = [['pnpm-lock.yaml', 'pnpm'], ['yarn.lock', 'yarn'], ['package-lock.json', 'npm']]
const PY_LOCKS: readonly [string, FoundTool][] = [['uv.lock', 'uv'], ['poetry.lock', 'poetry']]

/**
 * The command crew makes for a folder, from its runner's fixed template, run
 * from the repo's root: the test script with npm --prefix, pnpm --dir or
 * yarn --cwd; go test -v ./... in the module's folder; pytest -v on the
 * folder, in uv's or poetry's environment when the project has their lock
 * (from the lock's folder when it is not the root's), uv asked for the
 * dependency group or extra that declares pytest (`uvAsk`). Pure.
 */
export const commandFor = (tool: FoundTool, dir: string, lockAt = '', uvAsk: readonly string[] = []): string[] => {
  if (tool === 'npm') return dir === '' ? ['npm', 'test'] : ['npm', '--prefix', dir, 'test']
  if (tool === 'pnpm') return dir === '' ? ['pnpm', 'test'] : ['pnpm', '--dir', dir, 'test']
  if (tool === 'yarn') return dir === '' ? ['yarn', 'test'] : ['yarn', '--cwd', dir, 'test']
  if (tool === 'go') return dir === '' ? ['go', 'test', '-v', './...'] : ['go', '-C', dir, 'test', '-v', './...']
  const rel = lockAt === '' ? dir : dir === lockAt ? '' : dir.slice(lockAt.length + 1)
  const pytest = ['python', '-m', 'pytest', '-v', ...(rel === '' ? [] : [rel])]
  if (tool === 'uv') return lockAt === '' ? ['uv', 'run', ...uvAsk, ...pytest] : ['uv', '--directory', lockAt, 'run', ...uvAsk, ...pytest]
  if (tool === 'poetry') return lockAt === '' ? ['poetry', 'run', ...pytest] : ['poetry', '-C', lockAt, 'run', ...pytest]
  return ['python3', '-m', 'pytest', '-v', ...(dir === '' ? [] : [dir])]
}

/**
 * The program a found command runs the tests with, as what it prints names
 * it when it is not installed: npm's test script's first command (past
 * NAME=value settings), pytest for python. None for go, which is its own.
 * Pure.
 */
export const runnerName = (r: Pick<FoundScanRow, 'kind' | 'script'>): string | undefined => {
  if (r.kind === 'py') return 'pytest'
  if (r.kind !== 'npm' || r.script === undefined) return undefined
  const first = r.script.split(/\s+/).find(w => w !== '' && !/^[A-Za-z_][A-Za-z0-9_]*=/.test(w))
  return first === undefined || !/^[A-Za-z0-9@._/-]+$/.test(first) ? undefined : first.slice(first.lastIndexOf('/') + 1)
}

/** What the scan reads git with: a command's words past `git`, run in the folder scanned. */
export type GitRun = (args: string[]) => Promise<{ exitCode: number; stdout: string; isStdoutTruncated?: boolean }>

/** The paths a `git ls-files -z` or `git grep -l -z` printed, each once, none crew does not look in: NUL ends each, so a name with a newline in it stays whole. */
const pathsOf = (stdout: string): string[] => [...new Set(stdout.split('\0').filter(p => p !== '' && !skipped(p)))]

/**
 * Reads the project at the scanned folder's commit (HEAD): its manifests, its
 * test files, and those that name a test case id, and makes a found row for
 * each folder that holds tests of a runner crew knows. Only manifests of a
 * folder that holds tests are read, at most FOUND_READ, the nearest the root
 * first. Undefined when git could not list the files.
 */
/** A uv.lock's or poetry.lock's line naming the package pytest, as git grep -E reads it: a plugin's own name is not it. */
export const LOCK_PYTEST = '^name = "pytest"[[:space:]]*$'

export async function scanFound(git: GitRun, prefix: string, prepped = false): Promise<{ rows: FoundScanRow[]; cut?: true } | undefined> {
  const listed = await git(['ls-files', '-z', '--', ...MANIFEST_SPECS])
  if (listed.exitCode !== 0) return undefined
  const manifests = pathsOf(listed.stdout).filter(p => MANIFESTS.includes(base(p)))
  const all = await git(['ls-files', '-z', '--', ...TEST_FILES])
  const pattern = idPattern(prefix)
  const grep = pattern === undefined ? undefined : await git(['grep', '-l', '-z', '-I', '-i', '-E', pattern, '--', ...TEST_FILES])
  // Exit 1: no test file names one.
  const named = new Set(grep === undefined || grep.exitCode > 1 ? [] : pathsOf(grep.stdout).filter(isTestFile))
  const tests = [...new Set([...(all.exitCode === 0 ? pathsOf(all.stdout) : []), ...named])].filter(isTestFile)
  const at = new Map<string, string[]>()
  for (const m of manifests) at.set(dirOf(m), [...(at.get(dirOf(m)) ?? []), base(m)])
  const has = (dir: string, file: string): boolean => (at.get(dir) ?? []).includes(file)
  // The manifests of folders that hold tests of their runner, or one above them: only these say anything.
  const wanted = new Set<string>()
  for (const f of tests) {
    const kind = runnerOf(f)
    if (kind === undefined || kind === 'other') continue
    for (let d: string | undefined = dirOf(f); d !== undefined; d = d === '' ? undefined : dirOf(d)) {
      if (kind === 'npm' && has(d, 'package.json')) wanted.add(d === '' ? 'package.json' : `${d}/package.json`)
      if (kind === 'go' && has(d, 'go.mod')) wanted.add(d === '' ? 'go.mod' : `${d}/go.mod`)
      if (kind === 'py') for (const m of ['pyproject.toml', 'setup.cfg', 'pytest.ini']) if (has(d, m)) wanted.add(d === '' ? m : `${d}/${m}`)
    }
  }
  const order = [...wanted].sort((a, b) => depth(dirOf(a)) - depth(dirOf(b)) || (a < b ? -1 : a > b ? 1 : 0))
  const texts = new Map<string, string>()
  let cut = false
  let reads = 0
  for (const path of order) {
    // pytest.ini is pytest's own: its name says it.
    if (base(path) === 'pytest.ini') {
      texts.set(path, '')
      continue
    }
    if (reads >= FOUND_READ) {
      cut = true
      continue
    }
    reads++
    const shown = await git(['show', `HEAD:${path}`])
    if (shown.exitCode === 0) texts.set(path, shown.stdout)
  }
  const roots: TestRoot[] = []
  const scripts = new Map<string, string>()
  const pytestAt = new Map<string, string>()
  const modules = new Map<string, string>()
  for (const path of order) {
    const d = dirOf(path)
    const text = texts.get(path)
    if (text === undefined) continue
    if (base(path) === 'package.json') {
      const script = scriptIn(text)
      roots.push({ dir: d, kind: 'npm', test: testScriptIn(text) })
      if (script !== undefined && testScriptIn(text)) scripts.set(d, script)
    } else if (base(path) === 'go.mod') {
      const module = /^\s*module\s+("?)([^\s"]+)\1\s*$/m.exec(text)?.[2]
      roots.push({ dir: d, kind: 'go', ...(module === undefined ? {} : { module }) })
      if (module !== undefined) modules.set(d, module.slice(0, SHOWN))
    } else {
      if (!roots.some(r => r.kind === 'py' && r.dir === d)) roots.push({ dir: d, kind: 'py' })
      if (pytestIn(path, text) && !pytestAt.has(d)) pytestAt.set(d, path)
    }
  }
  // Each test file to the folder whose command runs it: npm's deepest package with a test script (past one without),
  // go's module, python's nearest folder with pytest settings (else its own, which crew does not run).
  const groups = new Map<string, { kind: TestRoot['kind']; dir: string; files: string[]; tc: boolean; norule?: string }>()
  for (const f of tests) {
    // A data file under a tests folder goes with no runner of its own.
    const runner = runnerOf(f)
    if (runner === undefined || runner === 'other') continue
    const r = rootOf(f, roots)
    if (r === undefined) continue
    let dir = r.dir
    let norule: string | undefined
    if (r.kind === 'npm' && r.test !== true) continue
    if (r.kind === 'py') {
      let up: string | undefined = r.dir
      while (up !== undefined && !pytestAt.has(up)) up = up === '' ? undefined : dirOf(up)
      if (up === undefined) {
        const own = ['pyproject.toml', 'setup.cfg'].find(m => has(r.dir, m))
        norule = own === undefined ? undefined : r.dir === '' ? own : `${r.dir}/${own}`
        if (norule === undefined) continue
      } else dir = up
    }
    const key = `${r.kind}:${dir}`
    const g = groups.get(key) ?? { kind: r.kind, dir, files: [], tc: false, ...(norule === undefined ? {} : { norule }) }
    if (g.files.length < FILES_KEPT) g.files.push(f)
    if (named.has(f)) g.tc = true
    groups.set(key, g)
  }
  // A root package.json with a test script runs the packages below it (a monorepo's turbo, workspaces): it is a row of
  // its own though no test file sits at the root, and planFound covers those packages with it.
  const top = roots.find(r => r.kind === 'npm' && r.dir === '' && r.test === true)
  const below = [...groups.values()].filter(g => g.kind === 'npm' && g.dir !== '')
  if (top !== undefined && !groups.has('npm:') && below.length > 0) groups.set('npm:', { kind: 'npm', dir: '', files: [], tc: below.some(g => g.tc) })
  const locks = new Map<string, string[]>()
  for (const [d, files] of at) locks.set(d, files.filter(f => [...JS_LOCKS, ...PY_LOCKS].some(([l]) => l === f)))
  const pyproject = (d: string): string => (d === '' ? 'pyproject.toml' : `${d}/pyproject.toml`)
  // Where the pyproject.toml files from a python folder up to its lock's folder declare pytest: one that puts it in
  // what the runner installs by default settles it; else a group or extra of the lock's own project, asked for; one
  // crew could not read, or another's group or extra, is not known; none at all is none.
  const declaredFor = (dir: string, top: string, tool: 'uv' | 'poetry'): { decl: PytestDecl; file?: string } => {
    let atTop: PytestDecl | undefined
    let first: string | undefined
    let other = false
    for (let d: string | undefined = dir; d !== undefined; d = d === top || d === '' ? undefined : dirOf(d)) {
      if (!has(d, 'pyproject.toml')) continue
      const text = texts.get(pyproject(d))
      if (text === undefined) return { decl: { at: 'unknown' } }
      const decl = pytestDeclared(text, tool)
      if (decl.at === 'default') return { decl }
      first ??= pyproject(d)
      if (d === top) atTop = decl
      else if (decl.at !== 'none') other = true
    }
    if (atTop !== undefined && (atTop.at === 'group' || atTop.at === 'extra')) return { decl: atTop }
    if (other || first === undefined || atTop?.at === 'unknown') return { decl: { at: 'unknown' } }
    return { decl: { at: 'none' }, file: has(top, 'pyproject.toml') ? pyproject(top) : first }
  }
  const rows: FoundScanRow[] = []
  // Python folders whose pytest is in none of the dependencies, till their lock is looked in.
  const maybe: { row: FoundScanRow; argv: string[]; lock: string }[] = []
  const lockName = (tool: FoundTool): string => PY_LOCKS.find(([, t]) => t === tool)?.[0] ?? ''
  for (const [key, g] of groups) {
    const common = { key, kind: g.kind, dir: g.dir, ...(g.tc ? { tc: true as const } : {}), files: g.files }
    if (g.norule !== undefined) {
      rows.push({ ...common, file: g.norule, said: '沒有 pytest 設定', norule: true })
      continue
    }
    const lock = lockOf(g.dir, locks, g.kind === 'npm' ? JS_LOCKS : PY_LOCKS)
    const tool: FoundTool = g.kind === 'go' ? 'go' : g.kind === 'npm' ? (lock?.tool ?? 'npm') : (lock?.tool ?? 'python')
    const file = g.kind === 'npm' ? (g.dir === '' ? 'package.json' : `${g.dir}/package.json`) : g.kind === 'go' ? (g.dir === '' ? 'go.mod' : `${g.dir}/go.mod`) : (pytestAt.get(g.dir) ?? '')
    const script = scripts.get(g.dir)
    const py = g.kind === 'py' && lock !== undefined && (lock.tool === 'uv' || lock.tool === 'poetry') ? declaredFor(g.dir, lock.at, lock.tool) : undefined
    const decl = py?.decl
    const uvAsk = decl?.at === 'group' ? ['--group', decl.name] : decl?.at === 'extra' ? ['--extra', decl.name] : []
    const declSaid = decl?.at === 'group' ? `；pytest 在 [dependency-groups] 的 ${decl.name}` : decl?.at === 'extra' ? `；pytest 在 [project.optional-dependencies] 的 ${decl.name}` : decl?.at === 'none' ? '；pytest 沒有列在相依套件裡' : ''
    const lockSaid = lock === undefined || lock.tool === 'npm' ? '' : `（有 ${lock.at === '' ? '' : `${lock.at}/`}${[...JS_LOCKS, ...PY_LOCKS].find(([, t]) => t === lock.tool)?.[0] ?? ''}，用 ${lock.tool} 跑${declSaid}）`
    const said =
      g.kind === 'npm'
        ? `scripts.test：${script ?? ''}${lockSaid}`
        : g.kind === 'go'
          ? modules.has(g.dir)
            ? `module：${modules.get(g.dir) ?? ''}`
            : ''
          : `${base(file) === 'pytest.ini' ? '' : base(file) === 'setup.cfg' ? '[tool:pytest]' : '[tool.pytest.ini_options]'}${lockSaid}`
    const extra = { ...(script === undefined ? {} : { script }), ...(modules.has(g.dir) ? { module: modules.get(g.dir) } : {}) }
    if (!composable(g.dir)) {
      rows.push({ ...common, tool, file, said, ...extra, bad: true })
      continue
    }
    const argv = commandFor(tool, g.dir, g.kind === 'py' ? (lock?.at ?? '') : '', uvAsk)
    // pytest in none of the project's dependencies: uv run or poetry run would not find it, and crew installs nothing for
    // the project. Not with a worktree prep command, which may install it: crew cannot tell then, and runs it as before.
    if (decl?.at === 'none' && lock !== undefined && (tool === 'uv' || tool === 'poetry') && !prepped) {
      maybe.push({ row: { ...common, tool, file, said, ...extra, nodep: { file: py?.file ?? file, tool, ci: [] } }, argv, lock: lock.at === '' ? lockName(tool) : `${lock.at}/${lockName(tool)}` })
      continue
    }
    rows.push({ ...common, tool, argv, file, said, ...extra })
  }
  if (maybe.length > 0) {
    // A plugin (pytest-cov, pytest-xdist…) brings pytest with it: a lock with pytest in it may well install it, so the
    // command runs as before. Read by git grep for its package line alone (a [[package]]'s `name = "pytest"`, a line
    // end of \r too), never as a command; each lock's path taken literally, whatever its folder's name holds.
    const inLock = await git(['grep', '-l', '-z', '-I', '-E', LOCK_PYTEST, '--', ...[...new Set(maybe.map(m => m.lock))].map(l => `:(literal)${l}`)])
    // Exit 1: no lock lists it. Past that git could not look: crew cannot tell, and runs the command as before.
    const unsure = inLock.exitCode > 1
    const locked = new Set(inLock.exitCode === 0 ? pathsOf(inLock.stdout) : [])
    for (const m of maybe) {
      if (!unsure && !locked.has(m.lock)) rows.push(m.row)
      else {
        const { nodep: _nodep, ...row } = m.row
        rows.push({ ...row, argv: m.argv, said: row.said.replace('；pytest 沒有列在相依套件裡', unsure ? '' : `；pytest 沒有直接列在相依套件裡，${m.lock} 裡有`) })
      }
    }
    // Where the project itself runs pytest (its CI, tox, a Makefile): named to the person, never read as a command.
    if (rows.some(r => r.nodep !== undefined)) {
      const ran = await git(['grep', '-l', '-z', '-I', '-w', '-F', 'pytest', '--', ...PYTEST_RUNNERS])
      const ci = ran.exitCode === 0 ? pathsOf(ran.stdout).filter(p => SHOWN_PATH.test(p) && RUNNER_PATH.test(p)).sort().slice(0, CI_SHOWN) : []
      for (const r of rows) if (r.nodep !== undefined) r.nodep.ci = ci
    }
  }
  return { rows: sortRows(rows), ...(cut || listed.isStdoutTruncated === true || all.isStdoutTruncated === true ? { cut: true as const } : {}) }
}

const KIND_RANK: Record<TestRoot['kind'], number> = { npm: 0, go: 1, py: 2 }

/** Found rows in the order crew runs them: folders whose tests name test case ids first, then by folder path (the root first). */
export const sortRows = <T extends Pick<FoundScanRow, 'dir' | 'kind' | 'tc'>>(rows: readonly T[]): T[] =>
  [...rows].sort((a, b) => (a.tc === true ? 0 : 1) - (b.tc === true ? 0 : 1) || (a.dir === b.dir ? 0 : a.dir === '' ? -1 : b.dir === '' ? 1 : a.dir < b.dir ? -1 : 1) || KIND_RANK[a.kind] - KIND_RANK[b.kind])

/**
 * The run's plan: crew's found folders, the person's commands, the folders
 * the person turned off, and those added back because the root's run showed
 * none of their tests. The person's commands go first for places: crew runs
 * at most MAX_TEST_COMMANDS less theirs, in the rows' order. One of theirs
 * that crew can tell runs a folder's whole tests runs it in place of crew's;
 * a root package.json with a test script runs the JavaScript of each folder
 * below it. Pure.
 */
export const planFound = (scan: readonly FoundScanRow[], o: { user: readonly (readonly string[])[]; off: ReadonlySet<string>; back?: ReadonlySet<string>; mine?: number; instead?: ReadonlyMap<string, number> }): FoundPlan => {
  const back = o.back ?? new Set<string>()
  const mine = Math.min(o.mine ?? o.user.length, o.user.length)
  const rows: FoundRow[] = sortRows(scan).map(r => {
    if (r.bad === true) return { ...r, status: 'bad' }
    if (r.norule === true) return { ...r, status: 'norule' }
    // The brain's commands (past the person's) never take the place of one the person turned off: it stays theirs to put back.
    const by = o.user.findIndex((argv, i) => (i < mine || !o.off.has(r.key)) && reachOf(argv, { dir: r.dir, kind: r.kind, ...(r.kind === 'npm' ? { test: true } : {}) }) === 'all')
    if (by >= 0) return { ...r, status: 'replaced', by: by + 1 }
    if (o.off.has(r.key)) return { ...r, status: 'off' }
    // One that could not run when the brain set its commands in its place: the brain's that may run its folder runs instead.
    const instead = o.instead?.get(r.key)
    if (instead !== undefined && instead > mine && instead <= o.user.length) return { ...r, status: 'replaced', by: instead }
    // Sure not to find pytest: not run, unless a command of the person's or the brain's runs its folder in its place.
    if (r.nodep !== undefined) return { ...r, status: 'nodep' }
    return { ...r, status: 'run' }
  })
  const root = rows.find(r => r.kind === 'npm' && r.dir === '')
  const slots = Math.max(0, MAX_TEST_COMMANDS - o.user.length)
  const runnable = rows.filter(r => r.status === 'run')
  // The root's test script runs every package below it: those are covered, unless its run showed none of their tests.
  // The rest take the places left in order; past them, a folder waits its turn (`rank`, the person's commands counted).
  const fill = (covering: boolean): void => {
    let i = 0
    for (const r of runnable) {
      delete r.rank
      delete r.back
      if (covering && r.kind === 'npm' && r.dir !== '') {
        if (!back.has(r.key)) {
          r.status = 'covered'
          continue
        }
        r.back = true
      }
      i++
      if (i <= slots) r.status = 'run'
      else {
        r.status = 'over'
        r.rank = o.user.length + i
      }
    }
  }
  const covering = root !== undefined && (root.status === 'run' || root.status === 'replaced')
  fill(covering)
  // The root's command past the most crew runs: nothing covers the packages below, which take their own places.
  if (covering && root?.status === 'over') fill(false)
  let n = 0
  for (const r of rows) if (r.status === 'run') r.n = ++n
  return { rows, run: rows.filter(r => r.status === 'run'), user: o.user.length, mine, total: n + o.user.length }
}

/** The cause a found folder's test cases with no result have, from where it stands: none for one whose command ran; the root's script, the person's command or the brain's (`brain`) for one another was to run. */
export const causeOf = (r: FoundRow, broken?: string, brain = false): NoneCause | undefined =>
  r.status === 'off'
    ? 'off'
    : r.status === 'over'
      ? 'over'
      : r.status === 'norule'
        ? 'norule'
        : r.status === 'nodep'
          ? 'nodep'
          : r.status === 'bad'
          ? 'bad'
          : r.status === 'covered'
            ? 'covered'
            : r.status === 'replaced'
              ? brain
                ? 'brain'
                : 'replaced'
              : r.status === 'run' && broken !== undefined
                ? 'broken'
                : undefined

/** What a run's reasons read of each found folder. Pure. */
export const hintsOf = (plan: FoundPlan, broken: Readonly<Record<string, string>> = {}): RowHint[] =>
  plan.rows.map(r => {
    const cause = causeOf(r, broken[r.key], r.status === 'replaced' && (r.by ?? 1) > plan.mine)
    return {
      dir: r.dir,
      kind: r.kind,
      ...(cause === undefined ? {} : { cause }),
      ...(r.argv === undefined ? {} : { cmd: foundCmd(r) }),
      ...(r.rank === undefined ? {} : { rank: r.rank }),
      ...(cause === 'broken' ? { error: broken[r.key] } : {}),
      ...(cause === 'nodep' && r.nodep !== undefined ? { error: nodepWhy(r.nodep), file: r.nodep.file } : {}),
      ...(r.norule === true ? { file: r.file } : {}),
    }
  })

/** A path with each control character in it (a newline) written out, so it stays on its line. Pure. */
export const controlShown = (path: string): string => path.replace(/[\0-\x1f\x7f]/g, c => (c === '\n' ? '\\n' : c === '\t' ? '\\t' : `\\x${c.charCodeAt(0).toString(16).padStart(2, '0')}`))

/** A folder as the settings show it: the repo's root by name, any other with a / after it, a control character in its name (a newline) written out. */
export const dirShown = (dir: string): string => (dir === '' ? '整個專案（根目錄）' : `${controlShown(dir)}/`)

/** The folders below the root whose tests the root's test script was to run and its output does not show: their own commands run next time. */
export const backAfter = (plan: FoundPlan, outputOf: (r: FoundRow | number) => string | undefined, shown: (output: string, r: FoundRow) => boolean, was: ReadonlySet<string>): Set<string> => {
  const root = plan.rows.find(r => r.kind === 'npm' && r.dir === '')
  if (root === undefined || (root.status !== 'run' && root.status !== 'replaced')) return new Set(was)
  const output = outputOf(root.status === 'replaced' ? (root.by ?? 0) : root)
  if (output === undefined) return new Set(was)
  const out = new Set<string>()
  for (const r of plan.rows) {
    if (r.kind !== 'npm' || r.dir === '' || r.argv === undefined) continue
    if (r.status !== 'covered' && r.back !== true) continue
    if ((r.files ?? []).length > 0 && !shown(output, r)) out.add(r.key)
  }
  return out
}

/** A found row's chip: what the settings say of where it stands. */
export const FOUND_CHIPS: Record<FoundStatus, { text: string; tone: 'run' | 'todo' | 'kind' | 'wait' }> = {
  run: { text: '會跑', tone: 'run' },
  off: { text: '你關掉了', tone: 'todo' },
  replaced: { text: '由你的指令取代', tone: 'kind' },
  covered: { text: '根目錄那條會跑', tone: 'kind' },
  norule: { text: '不自動跑', tone: 'todo' },
  nodep: { text: '不自動跑', tone: 'todo' },
  bad: { text: '不自動跑', tone: 'todo' },
  over: { text: `這次不跑：超過 ${MAX_TEST_COMMANDS} 條`, tone: 'wait' },
}

/** Why a found row stands where it does, for the person; none for one that runs as found. `brain`: the brain sets a command in place of one that cannot run. */
export const foundWhy = (r: FoundRow, plan: FoundPlan, broken?: string, brain = false): string | undefined => {
  // The root's name ends in a bracket: no space before 的 there.
  const where = `${dirShown(r.dir)}${r.dir === '' ? '' : ' '}`
  if (r.status === 'off') return `你關掉了這條，記在這台電腦，之後再找到也不跑。${where}的 test case 在測試那一關算缺口，不算通過。`
  if (r.status === 'replaced' && (r.by ?? 1) > plan.mine) return `大腦換上的第 ${plan.run.length + (r.by ?? 1)} 條（從專案找到、試跑過的）會跑 ${where}的測試，這條就不跑。`
  if (r.status === 'replaced') return `你的第 ${plan.run.length + (r.by ?? 1)} 條會跑 ${where}的全部測試，這條就不跑，免得重複。`
  if (r.status === 'covered') {
    const root = plan.rows.find(x => x.kind === 'npm' && x.dir === '')
    const whose = (root?.by ?? 1) > plan.mine ? '大腦換上的' : '你的'
    // The root's command in its place is the person's or the brain's own: the root's script is not what it runs.
    const lead =
      root === undefined ? '根目錄的 npm test ' : root.status === 'replaced' ? `${whose}第 ${plan.run.length + (root.by ?? 1)} 條` : `根目錄的 ${foundCmd(root)}${root.script === undefined ? ' ' : `（${root.script}）`}`
    return `${lead}會跑每個子專案，這裡再跑一次會重複。跑完輸出裡看不到 ${where}的測試檔的話，下次把這條加回來跑。`
  }
  if (r.status === 'norule') return `${r.file} 沒有 pytest 設定，看不出這裡用什麼跑測試。要跑的話，在下面自己加一條。`
  if (r.status === 'nodep' && r.nodep !== undefined && brain) return `${nodepSaid(r.nodep)}。大腦會從專案找出能跑的指令${ciOf(r.nodep).length === 0 ? '' : `（例如照 ${ciOf(r.nodep).join('、')}）`}、試跑過再換上，crew 換上後自己重跑，不用你做什麼。`
  if (r.status === 'nodep' && r.nodep !== undefined) return `${nodepSaid(r.nodep)}。要跑的話，把 pytest 加進專案的相依套件，或在下面自己加一條${ciOf(r.nodep).length === 0 ? '' : '（可以照專案跑 pytest 的寫法）'}。${where}的 test case 在測試那一關算缺口，不算通過。`
  if (r.status === 'bad') return `資料夾名稱有 crew 不放進指令的字元（例如 ; | & $、換行或開頭的 -），crew 不幫它組指令。要跑的話，在下面自己加一條。`
  if (r.status === 'over') return `排第 ${r.rank ?? ''}，一次最多跑 ${MAX_TEST_COMMANDS} 條。${where}的 test case 這次在測試那一關算缺口。`
  if (broken !== undefined && brain) return `上次跑不起來（${broken}）。大腦會從專案找出能跑的指令、試跑過再換上，crew 換上後自己重跑，不用你做什麼；換上之前這條照樣再試。`
  if (broken !== undefined) return `上次跑不起來（${broken}）。這次照樣再試；其他條照跑、照算。${where}的 test case 跑不起來時沒有結果，在測試那一關算缺口。`
  if (r.back === true) return `上次根目錄那條跑完，輸出裡看不到 ${where}的測試檔，所以這次把這條加回來跑。`
  return undefined
}

/** The files a kept record names as running pytest: only names, as crew wrote them. */
const ciOf = (n: NoDep): string[] => (Array.isArray(n.ci) ? n.ci.filter((x): x is string => typeof x === 'string').slice(0, 3) : [])

/** Why the command would not find pytest in a python folder crew does not run, and where the project runs pytest itself. Pure. */
export const nodepWhy = (n: NoDep): string =>
  `pytest 沒有列在 ${String(n.file)} 的相依套件裡（${n.tool === 'poetry' ? '[tool.poetry] 的 dependencies、group、dev-dependencies，以及 [project] 的 dependencies' : '[project] 的 dependencies、[dependency-groups]、[tool.uv] dev-dependencies'} 都沒有），${n.tool === 'poetry' ? 'poetry run' : 'uv run'} 找不到 pytest${ciOf(n).length === 0 ? '' : `；專案的 ${ciOf(n).join('、')} 有跑 pytest`}`

/** The found folders crew does not run as their pytest is in none of the dependencies, with why: the brain's to set a command for, as one that could not run. Pure. */
export const nodepBroken = (plan: Pick<FoundPlan, 'rows'>): Record<string, string> =>
  Object.fromEntries(plan.rows.flatMap(r => (r.status === 'nodep' && r.nodep !== undefined ? [[r.key, nodepSaid(r.nodep)]] : [])))

/** The keys of the found folders a kept look marks as having pytest in none of the dependencies. */
export const nodepKeys = (rows: readonly FoundScanRow[] = []): string[] => rows.filter(r => r.nodep !== undefined).map(r => r.key)

/** A found folder's command as crew shows it; for one crew builds none, the folder's tests. */
export const foundShown = (r: Pick<FoundScanRow, 'argv' | 'dir' | 'kind'>): string =>
  r.argv === undefined ? `${dirShown(r.dir)}${r.dir === '' ? '' : ' '}的${r.kind === 'py' ? ' python ' : ''}測試` : foundCmd(r)

/** Where a found command came from, as the brain is told of one that cannot run: none of crew's for python it does not run for pytest missing. Pure. */
export const foundWhere = (r: Pick<FoundScanRow, 'file' | 'dir' | 'nodep'>): string =>
  r.nodep !== undefined ? `crew 照 ${r.file} 找到，pytest 沒有列在相依套件裡，crew 沒有替它組指令、不自動跑` : `crew 照 ${r.file} 組的，跑${dirShown(r.dir)}`

/** Why crew does not run a python folder whose pytest is in none of the project's dependencies, as the settings say it. Pure. */
export const nodepSaid = (n: NoDep): string => `${nodepWhy(n)}。crew 不替專案裝套件，所以不自動跑這條`

/**
 * A found command's runner missing, in plain words before the line that says
 * so: pytest missing from the environment uv, poetry or python3 runs in, and
 * what sets it up. The line alone for any other, and for a command crew did
 * not build (`tool` undefined): crew cannot tell why there. Pure.
 */
export const missingSaid = (tool: string | undefined, line: string): string => {
  if (!/No module named pytest\s*$/.test(line)) return line
  const plain =
    tool === 'uv'
      ? 'uv 的環境裡沒有 pytest（專案的相依套件裡沒有它，或它在 uv run 預設不裝的 group、extra）'
      : tool === 'poetry'
        ? 'poetry 的環境裡沒有 pytest（還沒跑 poetry install，例如在「設定」分頁的 worktree 準備指令跑）'
        : tool === 'python'
          ? '這台電腦的 python3 沒有裝 pytest（例如在「設定」分頁的 worktree 準備指令裝好）'
          : undefined
  return plain === undefined ? line : `${plain}：${line}`
}

/**
 * The test commands of a run as the person and the brain are told of them:
 * how many crew found and how many of those ran, each found one that did not
 * (what it is, how it stands, why), and how many the person set. Kept with
 * the flow, so the finish says it.
 */
export type Tested = { found: number; ran: number; user: number; brain?: number; instead?: number; out: { what: string; how: string; why: string }[] }

/** The most found commands that did not run told one by one. */
const OUT_TOLD = 5

/**
 * A run's test commands told from its plan, the commands that could not
 * start (by key), and the brain's that run (`brain`, each by its key and as
 * shown). Pure.
 */
export const testedOf = (plan: FoundPlan, broken: Readonly<Record<string, string>> = {}, brain: readonly { key: string; cmd: string }[] = []): Tested => {
  const out: Tested['out'] = []
  let ran = 0
  let instead = 0
  for (const r of plan.rows) {
    const what = foundShown(r)
    const why = broken[r.key]
    if (r.status === 'replaced' || r.status === 'covered') instead++
    else if (r.status === 'run' && why === undefined) ran++
    else if (r.status === 'run' && why !== undefined) out.push({ what, how: '跑不起來', why })
    else if (r.status === 'nodep' && r.nodep !== undefined) out.push({ what, how: '不自動跑', why: nodepWhy(r.nodep) })
    else if (r.status === 'norule') out.push({ what, how: '不自動跑', why: `${r.file} 沒有 pytest 設定` })
    else if (r.status === 'bad') out.push({ what, how: '不自動跑', why: '資料夾名稱有 crew 不放進指令的字元' })
    else if (r.status === 'over') out.push({ what, how: '這次沒排進去', why: `一次最多跑 ${MAX_TEST_COMMANDS} 條` })
    else if (r.status === 'off') out.push({ what, how: '沒跑', why: '你關掉了這條' })
  }
  for (const b of brain) if (broken[b.key] !== undefined) out.push({ what: `大腦換上的 ${b.cmd}`, how: '跑不起來', why: broken[b.key] ?? '' })
  return { found: plan.rows.length, ran, user: plan.mine, ...(brain.length === 0 ? {} : { brain: brain.length }), ...(instead === 0 ? {} : { instead }), out }
}

/** A run's test commands in one sentence: how many crew found and ran, each that did not and why, and the person's. Pure. */
export const testedSaid = (t: Tested): string => {
  const out = (Array.isArray(t.out) ? t.out : []).filter(o => typeof o?.what === 'string' && typeof o.how === 'string' && typeof o.why === 'string')
  const count = (n: unknown): number => (typeof n === 'number' && Number.isFinite(n) ? n : 0)
  // A command ends in a word of its own; a folder's tests end in Chinese, which takes no space.
  const told = out.slice(0, OUT_TOLD).map(o => `${o.what}${/[\x21-\x7e]$/.test(o.what) ? ' ' : ''}${o.how}：${o.why}`)
  const more = out.length > OUT_TOLD ? `，還有 ${out.length - OUT_TOLD} 條沒跑` : ''
  const instead = typeof t.instead === 'number' && t.instead > 0 ? `、${t.instead} 條由別條指令代跑` : ''
  const brain = typeof t.brain === 'number' && t.brain > 0 ? `，大腦換上的 ${t.brain} 條` : ''
  return `crew 從專案找到 ${count(t.found)} 條${count(t.found) === 0 ? '' : `，跑了 ${count(t.ran)} 條${instead}`}${told.length === 0 ? '' : `；${told.join('；')}${more}`}；你自己設定的 ${count(t.user)} 條${brain}`
}
