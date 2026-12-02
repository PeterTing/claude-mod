import { describe, expect, test } from 'claude-code/testing'

import { causeOf, FOUND_CHIPS, foundCmd, foundShown, foundWhere, foundWhy, hintsOf, LOCK_PYTEST, missingSaid, nodepBroken, nodepKeys, nodepSaid, planFound, scanFound, testedOf, testedSaid } from './found'
import type { GitRun } from './found'
import { causeSaid } from './runs'

/**
 * A repo as git shows it at HEAD: `ls-files` lists every path (crew keeps the
 * names it asked for), `grep -l` lists those whose text has a test case id or,
 * with -F, the word given, and `show HEAD:path` prints a file.
 */
/** The options of git grep crew uses: the test's git fails on any other, as git does. */
const GREP_FLAGS = ['-l', '-z', '-I', '-i', '-E', '-F', '-w']

const repo = (files: Readonly<Record<string, string>>): GitRun & { calls: string[][] } => {
  const calls: string[][] = []
  const run = async (args: string[]) => {
    calls.push(args)
    const paths = Object.keys(files)
    if (args[0] === 'ls-files') return { exitCode: 0, stdout: paths.map(p => `${p}\0`).join('') }
    if (args[0] === 'grep') {
      const at = args.indexOf('--')
      // As git grep: an option it does not have fails, as it does (exit 129).
      if (args.slice(1, at - 1).some(f => !GREP_FLAGS.includes(f))) return { exitCode: 129, stdout: '' }
      const pattern = args[at - 1] ?? ''
      const word = args.includes('-F') ? pattern : undefined
      const specs = args.slice(at + 1).map(s => s.replace(/^:\(literal\)/, ''))
      // -E without -i: an extended regexp, line by line ([[:space:]] as \s).
      const ere = args.includes('-E') && !args.includes('-i') ? new RegExp(pattern.replace(/\[\[:space:\]\]/g, '\\s'), 'm') : undefined
      const holds = (text: string): boolean => (ere !== undefined ? ere.test(text) : new RegExp(`\\b${word}\\b`).test(text))
      const hits =
        word !== undefined || ere !== undefined
          ? paths.filter(p => specs.some(s => (s.includes('*') ? new RegExp(`^${s.replace(/[.]/g, '\\.').replace(/\*/g, '[^/]*')}$`).test(p) : s === p)) && holds(files[p] ?? ''))
          : paths.filter(p => /TC[-_ ]?\d+/i.test(files[p] ?? ''))
      return { exitCode: hits.length === 0 ? 1 : 0, stdout: hits.map(p => `${p}\0`).join('') }
    }
    if (args[0] === 'show') {
      const path = (args[1] ?? '').replace(/^HEAD:/, '')
      return path in files ? { exitCode: 0, stdout: files[path] ?? '' } : { exitCode: 128, stdout: '' }
    }
    return { exitCode: 1, stdout: '' }
  }
  return Object.assign(run, { calls })
}

const UV_PROJECT = `[project]
name = "sample-service"
requires-python = ">=3.11,<3.14"
dependencies = [
    "pypdf==5.9.0",
    "pymupdf==1.26.7",
]

[tool.pytest.ini_options]
testpaths = ["tests"]
pythonpath = ["src"]
addopts = "-q --strict-markers"
`
const WORKFLOW = 'env:\n  PYTEST_DEPS: >-\n    --python 3.12 --with pytest --with fastapi==0.133.1\njobs:\n  shard:\n    steps:\n      - run: uv run ${PYTEST_DEPS} python -m pytest -n auto\n'

const plain = (rows: Awaited<ReturnType<typeof scanFound>>) => planFound(rows?.rows ?? [], { user: [], off: new Set(), back: new Set() })

describe('python tests whose pytest is in none of the dependencies', () => {
  test('a uv project: crew runs no command sure not to find pytest, says why, and names where the project runs pytest', async () => {
    const git = repo({ 'pyproject.toml': UV_PROJECT, 'uv.lock': 'version = 1', '.github/workflows/test.yml': WORKFLOW, '.github/workflows/deploy.yml': 'jobs: {}', 'tests/test_line.py': 'def test_tc_277_reply(): pass', 'src/app.py': '' })
    const scan = await scanFound(git, 'TC-')
    expect(scan?.rows).toHaveLength(1)
    const [row] = scan?.rows ?? []
    expect(row).toMatchObject({ key: 'py:', kind: 'py', tool: 'uv', file: 'pyproject.toml', said: '[tool.pytest.ini_options]（有 uv.lock，用 uv 跑；pytest 沒有列在相依套件裡）', tc: true, nodep: { file: 'pyproject.toml', tool: 'uv', ci: ['.github/workflows/test.yml'] } })
    expect(row?.argv).toBeUndefined()
    // Where the project runs pytest is looked up by name only: the workflow is never read as a command.
    expect(git.calls.some(a => a[0] === 'show' && a[1] === 'HEAD:.github/workflows/test.yml')).toBe(false)
    const plan = plain(scan)
    expect(plan.rows[0]?.status).toBe('nodep')
    expect(plan.run).toEqual([])
    expect(FOUND_CHIPS.nodep.text).toBe('不自動跑')
    expect(foundWhy(plan.rows[0]!, plan)).toBe(
      'pytest 沒有列在 pyproject.toml 的相依套件裡（[project] 的 dependencies、[dependency-groups]、[tool.uv] dev-dependencies 都沒有），uv run 找不到 pytest；專案的 .github/workflows/test.yml 有跑 pytest。crew 不替專案裝套件，所以不自動跑這條。要跑的話，把 pytest 加進專案的相依套件，或在下面自己加一條（可以照專案跑 pytest 的寫法）。整個專案（根目錄）的 test case 在測試那一關算缺口，不算通過。',
    )
    expect(causeOf(plan.rows[0]!)).toBe('nodep')
    expect(hintsOf(plan)).toEqual([{ dir: '', kind: 'py', cause: 'nodep', error: 'pytest 沒有列在 pyproject.toml 的相依套件裡（[project] 的 dependencies、[dependency-groups]、[tool.uv] dev-dependencies 都沒有），uv run 找不到 pytest；專案的 .github/workflows/test.yml 有跑 pytest', file: 'pyproject.toml' }])
    expect(causeSaid('nodep', '')).toBe('crew 不自動跑 專案根目錄 的 python 測試（pytest 沒有列在專案的相依套件裡）')
    expect(testedSaid(testedOf(plan))).toBe(
      'crew 從專案找到 1 條，跑了 0 條；整個專案（根目錄）的 python 測試不自動跑：pytest 沒有列在 pyproject.toml 的相依套件裡（[project] 的 dependencies、[dependency-groups]、[tool.uv] dev-dependencies 都沒有），uv run 找不到 pytest；專案的 .github/workflows/test.yml 有跑 pytest；你自己設定的 0 條',
    )
  })

  test('a command of the person’s that runs the folder whole runs it, as for any found folder', async () => {
    const scan = await scanFound(repo({ 'pyproject.toml': UV_PROJECT, 'uv.lock': '', 'tests/test_a.py': '' }), 'TC-')
    const plan = planFound(scan?.rows ?? [], { user: [['uv', 'run', '--with', 'pytest', 'python', '-m', 'pytest', '-v']], off: new Set(), back: new Set() })
    expect(plan.rows[0]).toMatchObject({ status: 'replaced', by: 1 })
    expect(testedSaid(testedOf(plan))).toBe('crew 從專案找到 1 條，跑了 0 條、1 條由別條指令代跑；你自己設定的 1 條')
    // Run in place of it: not one the brain is asked to set a command for.
    expect(nodepBroken(plan)).toEqual({})
  })

  test('no CI file running pytest: the reason stands without one', async () => {
    const scan = await scanFound(repo({ 'pyproject.toml': UV_PROJECT, 'uv.lock': '', 'Makefile': 'lint:\n\truff .\n', 'tests/test_a.py': '' }), 'TC-')
    expect(scan?.rows[0]?.nodep).toEqual({ file: 'pyproject.toml', tool: 'uv', ci: [] })
    expect(foundWhy(plain(scan).rows[0]!, plain(scan))).toMatch(/uv run 找不到 pytest。crew 不替專案裝套件，所以不自動跑這條。要跑的話，把 pytest 加進專案的相依套件，或在下面自己加一條。/)
  })

  test('poetry with pytest declared nowhere: not run either, said for poetry', async () => {
    const scan = await scanFound(repo({ 'pyproject.toml': '[tool.poetry.dependencies]\npython = "^3.11"\n[tool.pytest.ini_options]\naddopts = "-v"\n', 'poetry.lock': '', 'tests/test_a.py': '' }), 'TC-')
    expect(scan?.rows[0]).toMatchObject({ tool: 'poetry', nodep: { tool: 'poetry' } })
    expect(scan?.rows[0]?.argv).toBeUndefined()
    expect(hintsOf(plain(scan))[0]?.error).toMatch(/^pytest 沒有列在 pyproject\.toml 的相依套件裡（\[tool\.poetry\] 的 dependencies、group、dev-dependencies，以及 \[project\] 的 dependencies 都沒有），poetry run 找不到 pytest$/)
  })
})

describe('python tests whose pytest is declared', () => {
  test('in the dev group, or the project: the command as before', async () => {
    for (const deps of ['[dependency-groups]\ndev = ["pytest>=8"]', '[project]\ndependencies = ["pytest"]']) {
      const scan = await scanFound(repo({ 'pyproject.toml': `${deps}\n[tool.pytest.ini_options]\n`, 'uv.lock': '', 'tests/test_a.py': '' }), 'TC-')
      expect([deps, scan?.rows[0]?.argv, scan?.rows[0]?.said]).toEqual([deps, ['uv', 'run', 'python', '-m', 'pytest', '-v'], '[tool.pytest.ini_options]（有 uv.lock，用 uv 跑）'])
    }
  })

  test('in a group or extra uv installs only when asked: asked for by name', async () => {
    const group = await scanFound(repo({ 'pyproject.toml': '[dependency-groups]\ntest = ["pytest"]\n[tool.pytest.ini_options]\n', 'uv.lock': '', 'tests/test_a.py': '' }), 'TC-')
    expect(group?.rows[0]).toMatchObject({ argv: ['uv', 'run', '--group', 'test', 'python', '-m', 'pytest', '-v'], said: '[tool.pytest.ini_options]（有 uv.lock，用 uv 跑；pytest 在 [dependency-groups] 的 test）' })
    const extra = await scanFound(repo({ 'svc/pyproject.toml': '[project.optional-dependencies]\ntest = ["pytest"]\n[tool.pytest.ini_options]\n', 'svc/uv.lock': '', 'svc/tests/test_a.py': '' }), 'TC-')
    expect(foundCmd(extra?.rows[0] ?? {})).toBe('uv --directory svc run --extra test python -m pytest -v')
  })

  test('a member’s own pyproject.toml declares it, or crew could not read one: not known, so the command runs as before', async () => {
    const member = await scanFound(repo({ 'pyproject.toml': '[project]\nname = "root"\n', 'uv.lock': '', 'pkg/pyproject.toml': '[dependency-groups]\ndev = ["pytest"]\n[tool.pytest.ini_options]\n', 'pkg/tests/test_a.py': '' }), 'TC-')
    expect(member?.rows[0]).toMatchObject({ dir: 'pkg', argv: ['uv', 'run', 'python', '-m', 'pytest', '-v', 'pkg'] })
    const unread = await scanFound(repo({ 'pyproject.toml': '[tool.pytest.ini_options]\n[project\n', 'uv.lock': '', 'tests/test_a.py': '' }), 'TC-')
    expect(unread?.rows[0]?.argv).toEqual(['uv', 'run', 'python', '-m', 'pytest', '-v'])
    expect(unread?.rows[0]?.nodep).toBeUndefined()
  })

  test('python3 with no lock: crew cannot tell what this computer has, so it runs as before', async () => {
    const scan = await scanFound(repo({ 'pyproject.toml': UV_PROJECT, 'tests/test_a.py': '' }), 'TC-')
    expect(scan?.rows[0]).toMatchObject({ tool: 'python', argv: ['python3', '-m', 'pytest', '-v'] })
    expect(scan?.rows[0]?.nodep).toBeUndefined()
  })
})

describe('what the person and the brain are told of a run’s test commands', () => {
  test('a found command that could not start: which one, why, and how many crew found and ran', async () => {
    const scan = await scanFound(repo({ 'pyproject.toml': '[dependency-groups]\ndev = ["pytest"]\n[tool.pytest.ini_options]\n', 'uv.lock': '', 'tests/test_a.py': '', 'web/package.json': '{"scripts":{"test":"vitest run"}}', 'web/src/a.test.ts': '' }), 'TC-')
    const plan = plain(scan)
    const py = plan.rows.find(r => r.kind === 'py')!
    const t = testedOf(plan, { [py.key]: missingSaid('uv', '/w/.venv/bin/python3: No module named pytest') })
    expect(t).toEqual({ found: 2, ran: 1, user: 0, out: [{ what: 'uv run python -m pytest -v', how: '跑不起來', why: 'uv 的環境裡沒有 pytest（專案的相依套件裡沒有它，或它在 uv run 預設不裝的 group、extra）：/w/.venv/bin/python3: No module named pytest' }] })
    expect(testedSaid(t)).toBe('crew 從專案找到 2 條，跑了 1 條；uv run python -m pytest -v 跑不起來：uv 的環境裡沒有 pytest（專案的相依套件裡沒有它，或它在 uv run 預設不裝的 group、extra）：/w/.venv/bin/python3: No module named pytest；你自己設定的 0 條')
  })

  test('pytest missing said in plain words for each runner; any other line as it is', () => {
    expect(missingSaid('poetry', 'python: No module named pytest')).toMatch(/^poetry 的環境裡沒有 pytest（還沒跑 poetry install/)
    expect(missingSaid('python', '/usr/bin/python3: No module named pytest')).toBe('這台電腦的 python3 沒有裝 pytest（例如在「設定」分頁的 worktree 準備指令裝好）：/usr/bin/python3: No module named pytest')
    // A command crew did not build (the brain's): crew cannot tell why, and says the line as it is.
    expect(missingSaid(undefined, '/w/.venv/bin/python3: No module named pytest')).toBe('/w/.venv/bin/python3: No module named pytest')
    expect(missingSaid('npm', 'sh: vitest: command not found')).toBe('sh: vitest: command not found')
  })

  test('nothing found, and more than five not run: counted, the rest said in a word', () => {
    expect(testedSaid({ found: 0, ran: 0, user: 2, out: [] })).toBe('crew 從專案找到 0 條；你自己設定的 2 條')
    const out = Array.from({ length: 7 }, (_, i) => ({ what: `go -C m${i} test -v ./...`, how: '這次沒排進去', why: '一次最多跑 5 條' }))
    expect(testedSaid({ found: 7, ran: 0, user: 0, out })).toMatch(/go -C m4 test -v \.\/\.\.\. 這次沒排進去：一次最多跑 5 條，還有 2 條沒跑；你自己設定的 0 條$/)
  })
})

describe('python tests crew does not run for pytest missing, and the brain’s commands', () => {
  const BRAIN = ['uv', 'run', '--with', 'pytest', 'python', '-m', 'pytest', '-v']

  test('are the brain’s to set a command for, with why, and its command set in their place runs instead', async () => {
    const scan = await scanFound(repo({ 'pyproject.toml': UV_PROJECT, 'uv.lock': '', '.github/workflows/test.yml': WORKFLOW, 'tests/test_a.py': '' }), 'TC-')
    const rows = scan?.rows ?? []
    expect(nodepKeys(rows)).toEqual(['py:'])
    expect(nodepKeys()).toEqual([])
    const before = plain(scan)
    expect(nodepBroken(before)).toEqual({ 'py:': nodepSaid(rows[0]!.nodep!) })
    expect(nodepBroken(before)['py:']).toMatch(/^pytest 沒有列在 pyproject\.toml 的相依套件裡.*專案的 \.github\/workflows\/test\.yml 有跑 pytest。crew 不替專案裝套件，所以不自動跑這條$/)
    // While the brain sets commands, it is the brain's to find one, not the person's to add.
    expect(foundWhy(before.rows[0]!, before, undefined, true)).toMatch(/所以不自動跑這條。大腦會從專案找出能跑的指令（例如照 \.github\/workflows\/test\.yml）、試跑過再換上，crew 換上後自己重跑，不用你做什麼。$/)
    // The brain's command set in its place (a command reaching only part of the folder, so only by `instead`): replaced by it.
    const part = ['uv', 'run', '--with', 'pytest', 'python', '-m', 'pytest', '-v', 'tests/test_a.py']
    const after = planFound(rows, { user: [part], mine: 0, off: new Set(), instead: new Map([['py:', 1]]) })
    expect(after.rows[0]).toMatchObject({ status: 'replaced', by: 1 })
    expect(causeOf(after.rows[0]!, undefined, true)).toBe('brain')
    expect(nodepBroken(after)).toEqual({})
    // One the person turned off stays off, whatever the brain set.
    expect(planFound(rows, { user: [part], mine: 0, off: new Set(['py:']), instead: new Map([['py:', 1]]) }).rows[0]?.status).toBe('off')
    // A brain's command reaching the whole folder takes its place as the person's would.
    expect(planFound(rows, { user: [BRAIN], mine: 0, off: new Set() }).rows[0]).toMatchObject({ status: 'replaced', by: 1 })
  })

  test('a found folder with no command is shown by its tests, wherever it is', () => {
    expect(foundShown({ dir: '', kind: 'py' })).toBe('整個專案（根目錄）的 python 測試')
    expect(foundShown({ dir: 'svc', kind: 'py' })).toBe('svc/ 的 python 測試')
    expect(foundShown({ dir: 'web', kind: 'npm' })).toBe('web/ 的測試')
    expect(foundShown({ dir: 'svc', kind: 'py', argv: ['python3', '-m', 'pytest', '-v', 'svc'] })).toBe('python3 -m pytest -v svc')
  })

  test('the brain’s commands are counted apart from the person’s, one that could not start named with why', async () => {
    const scan = await scanFound(repo({ 'pyproject.toml': UV_PROJECT, 'uv.lock': '', 'tests/test_a.py': '' }), 'TC-')
    const plan = planFound(scan?.rows ?? [], { user: [['npm', 'test'], BRAIN], mine: 1, off: new Set() })
    const t = testedOf(plan, { 'brain:1': 'No module named fastapi' }, [{ key: 'brain:1', cmd: BRAIN.join(' ') }])
    expect(t).toMatchObject({ found: 1, ran: 0, user: 1, brain: 1, instead: 1 })
    expect(testedSaid(t)).toBe('crew 從專案找到 1 條，跑了 0 條、1 條由別條指令代跑；大腦換上的 uv run --with pytest python -m pytest -v 跑不起來：No module named fastapi；你自己設定的 1 條，大腦換上的 1 條')
  })

  test('names only the files a project runs its tests from, whatever else git lists', async () => {
    const git: GitRun = async args => {
      if (args[0] === 'ls-files') return { exitCode: 0, stdout: ['pyproject.toml', 'uv.lock', 'tests/test_a.py'].map(p => `${p}\0`).join('') }
      if (args[0] === 'show') return args[1] === 'HEAD:pyproject.toml' ? { exitCode: 0, stdout: UV_PROJECT } : { exitCode: 128, stdout: '' }
      if (args[0] === 'grep' && args.includes('-F')) return { exitCode: 0, stdout: 'tests/test_a.py\0.github/workflows/ci.yaml\0docs/how.md\0Makefile\0' }
      return { exitCode: 1, stdout: '' }
    }
    expect((await scanFound(git, 'TC-'))?.rows[0]?.nodep?.ci).toEqual(['.github/workflows/ci.yaml', 'Makefile'])
  })
})

describe('what review found of pytest missing', () => {
  const UV_LOCK_WITH = 'version = 1\n\n[[package]]\nname = "pytest"\nversion = "8.3.4"\n\n[[package]]\nname = "pytest-cov"\nversion = "6.0.0"\n'
  const PLUGIN = '[dependency-groups]\ndev = ["pytest-cov>=5"]\n[tool.pytest.ini_options]\naddopts = "-v"\n'

  test('a plugin that brings pytest with it, as the lock shows: the command runs as before', async () => {
    const git = repo({ 'pyproject.toml': PLUGIN, 'uv.lock': UV_LOCK_WITH, 'tests/test_a.py': '' })
    const scan = await scanFound(git, 'TC-')
    expect(scan?.rows[0]?.nodep).toBeUndefined()
    expect(scan?.rows[0]?.argv).toEqual(['uv', 'run', 'python', '-m', 'pytest', '-v'])
    expect(scan?.rows[0]?.said).toBe('[tool.pytest.ini_options]（有 uv.lock，用 uv 跑；pytest 沒有直接列在相依套件裡，uv.lock 裡有）')
    // The lock is looked in for its package line alone, never read.
    expect(git.calls.some(a => a[0] === 'show' && a[1] === 'HEAD:uv.lock')).toBe(false)
    expect(git.calls.find(a => a[0] === 'grep' && a.includes(LOCK_PYTEST))).toEqual(['grep', '-l', '-z', '-I', '-E', LOCK_PYTEST, '--', ':(literal)uv.lock'])
    // A lock with only a plugin's own line is no pytest.
    const none = await scanFound(repo({ 'pyproject.toml': PLUGIN, 'uv.lock': 'version = 1\n[[package]]\nname = "pytest-cov"\n', 'tests/test_a.py': '' }), 'TC-')
    expect(none?.rows[0]?.nodep).toMatchObject({ tool: 'uv' })
    // A member's lock is its own: looked in where it is.
    const member = await scanFound(repo({ 'svc/pyproject.toml': PLUGIN, 'svc/uv.lock': UV_LOCK_WITH, 'svc/tests/test_a.py': '' }), 'TC-')
    expect(member?.rows[0]).toMatchObject({ argv: ['uv', '--directory', 'svc', 'run', 'python', '-m', 'pytest', '-v'] })
  })

  test('a lock with line ends of \\r\\n, or in a folder whose name git would read as pathspec magic, is looked in all the same', async () => {
    const CRLF = UV_LOCK_WITH.replace(/\n/g, '\r\n')
    const crlf = await scanFound(repo({ 'pyproject.toml': PLUGIN, 'uv.lock': CRLF, 'tests/test_a.py': '' }), 'TC-')
    expect(crlf?.rows[0]?.argv).toEqual(['uv', 'run', 'python', '-m', 'pytest', '-v'])
    const git = repo({ ':x/pyproject.toml': PLUGIN, ':x/uv.lock': UV_LOCK_WITH, ':x/tests/test_a.py': '' })
    const magic = await scanFound(git, 'TC-')
    expect(magic?.rows[0]?.nodep).toBeUndefined()
    expect(git.calls.find(a => a.includes(LOCK_PYTEST))?.slice(-1)).toEqual([':(literal):x/uv.lock'])
  })

  test('when git cannot look in the lock, crew cannot tell, and runs the command as before', async () => {
    const files = { 'pyproject.toml': UV_PROJECT, 'uv.lock': '', 'tests/test_a.py': '' }
    const base = repo(files)
    const broken: GitRun = async args => (args[0] === 'grep' && args.includes(LOCK_PYTEST) ? { exitCode: 128, stdout: '' } : base(args))
    const row = (await scanFound(broken, 'TC-'))?.rows[0]
    expect(row?.nodep).toBeUndefined()
    expect(row?.argv).toEqual(['uv', 'run', 'python', '-m', 'pytest', '-v'])
    expect(row?.said).toBe('[tool.pytest.ini_options]（有 uv.lock，用 uv 跑）')
  })

  test('with a worktree prep command, which may install pytest, or uv not managing the environment: the command runs as before', async () => {
    const files = { 'pyproject.toml': UV_PROJECT, 'uv.lock': '', 'tests/test_a.py': '' }
    expect((await scanFound(repo(files), 'TC-'))?.rows[0]?.nodep).toBeDefined()
    const prepped = await scanFound(repo(files), 'TC-', true)
    expect(prepped?.rows[0]).toMatchObject({ argv: ['uv', 'run', 'python', '-m', 'pytest', '-v'] })
    expect(prepped?.rows[0]?.nodep).toBeUndefined()
    const unmanaged = await scanFound(repo({ ...files, 'pyproject.toml': `${UV_PROJECT}\n[tool.uv]\nmanaged = false\n` }), 'TC-')
    expect(unmanaged?.rows[0]?.argv).toEqual(['uv', 'run', 'python', '-m', 'pytest', '-v'])
  })

  test('one the person turned off is said, and those another command runs counted', async () => {
    const scan = await scanFound(repo({ 'pyproject.toml': '[dependency-groups]\ndev = ["pytest"]\n[tool.pytest.ini_options]\n', 'uv.lock': '', 'tests/test_a.py': '', 'go.mod': 'module x\n', 'x_test.go': '' }), 'TC-')
    const plan = planFound(scan?.rows ?? [], { user: [], off: new Set(['go:']), back: new Set() })
    expect(testedSaid(testedOf(plan))).toBe('crew 從專案找到 2 條，跑了 1 條；go test -v ./... 沒跑：你關掉了這條；你自己設定的 0 條')
  })

  test('a kept record of another shape says no number it does not have', () => {
    expect(testedSaid({ found: 'x', ran: undefined, user: null, out: [{ what: 1 }, { what: 'a', how: '跑不起來', why: 'b' }] } as never)).toBe('crew 從專案找到 0 條；a 跑不起來：b；你自己設定的 0 條')
  })
})

describe('where a found command came from, as the brain is told', () => {
  test('one crew built, and python it does not run for pytest missing, which has no command of crew\'s', () => {
    expect(foundWhere({ file: 'svc/package.json', dir: 'svc' })).toBe('crew 照 svc/package.json 組的，跑svc/')
    expect(foundWhere({ file: 'pyproject.toml', dir: '', nodep: { file: 'pyproject.toml', tool: 'uv', ci: [] } })).toBe('crew 照 pyproject.toml 找到，pytest 沒有列在相依套件裡，crew 沒有替它組指令、不自動跑')
  })
})
