import { describe, expect, test } from 'claude-code/testing'

import { isPytest, pytestDeclared, readToml } from './pydeps'

/** A project's pyproject.toml as crew met it on 2026-11-18: pytest only in CI's `uv run --with pytest`. */
const UV_PROJECT = `[project]
name = "sample-service"
version = "0.1.0"
description = "示範服務：產生 PDF 報表"
requires-python = ">=3.11,<3.14"
dependencies = [
    "pypdf==5.9.0",
    # 產生 PDF 報表用；和正式映像同一版。
    "pymupdf==1.26.7",
]

[tool.pytest.ini_options]
testpaths = ["tests"]
pythonpath = ["src"]
addopts = "-q --strict-markers"
`

describe('reading a pyproject.toml', () => {
  test('reads tables, arrays over lines with comments, inline tables and all four kinds of string', () => {
    const doc = readToml(`# top
title = 'literal \\n stays'
[project]
dependencies = [ # why
  "a>=1",  # pinned
  'b',
]
desc = """two
lines"""
raw = '''keep "this"'''
[tool.poetry.dependencies]
python = "^3.11"
pytest = { version = "^8", optional = true }
[[tool.poetry.source]]
name = "private"
[tool . uv]
dev-dependencies = ["pytest>=8"]
when = 1979-05-27 07:32:00
on = true
`)
    expect(doc).toEqual({
      title: 'literal \\n stays',
      project: { dependencies: ['a>=1', 'b'], desc: 'two\nlines', raw: 'keep "this"' },
      tool: { poetry: { dependencies: { python: '^3.11', pytest: { version: '^8', optional: true } } }, uv: { 'dev-dependencies': ['pytest>=8'], when: '1979-05-27 07:32:00', on: true } },
    })
    expect(readToml(UV_PROJECT)).toMatchObject({ project: { dependencies: ['pypdf==5.9.0', 'pymupdf==1.26.7'] }, tool: { pytest: { ini_options: { addopts: '-q --strict-markers' } } } })
  })

  test('gives nothing for a text it cannot read, a key defined twice, or a key that reaches a prototype', () => {
    expect(readToml('[project\nname = "x"')).toBeUndefined()
    expect(readToml('a = "open')).toBeUndefined()
    expect(readToml('a = [1, 2')).toBeUndefined()
    expect(readToml('a = 1\na = 2')).toBeUndefined()
    expect(readToml('a = "x" "y"')).toBeUndefined()
    expect(readToml('[__proto__]\npolluted = true')).toBeUndefined()
    expect(readToml('x = { constructor = 1 }')).toBeUndefined()
    expect(({} as Record<string, unknown>).polluted).toBeUndefined()
    expect(readToml('a = "x"\r\nb = 2\r\n')).toEqual({ a: 'x', b: '2' })
  })

  test('tells pytest from its plugins and spellings of its name', () => {
    for (const req of ['pytest', 'pytest>=8.0', 'PyTest == 8.3', 'pytest[testing]; python_version > "3.8"', 'pytest @ https://x/y.whl', 'pytest (>=7)', '  pytest~=8.1']) expect([req, isPytest(req)]).toEqual([req, true])
    for (const req of ['pytest-xdist', 'pytest_cov>=4', 'pytest.mock', 'pytestx', 'my-pytest', '', 'fastapi']) expect([req, isPytest(req)]).toEqual([req, false])
    expect(isPytest(true)).toBe(false)
  })
})

describe('where a pyproject.toml declares pytest', () => {
  test('a uv project: pytest in none of the dependencies uv run installs', () => {
    expect(pytestDeclared(UV_PROJECT, 'uv')).toEqual({ at: 'none' })
    expect(pytestDeclared(UV_PROJECT, 'poetry')).toEqual({ at: 'none' })
  })

  test('uv: the project, its dev group (new and old spelling), the default groups it names, and groups the dev group includes', () => {
    expect(pytestDeclared('[project]\ndependencies = ["pytest>=8"]', 'uv')).toEqual({ at: 'default' })
    expect(pytestDeclared('[dependency-groups]\ndev = ["pytest", "ruff"]', 'uv')).toEqual({ at: 'default' })
    expect(pytestDeclared('[tool.uv]\ndev-dependencies = ["pytest"]', 'uv')).toEqual({ at: 'default' })
    expect(pytestDeclared('[dependency-groups]\ntest = ["pytest"]\ndev = [{include-group = "test"}, "ruff"]', 'uv')).toEqual({ at: 'default' })
    expect(pytestDeclared('[dependency-groups]\ntest = ["pytest"]\n[tool.uv]\ndefault-groups = ["dev", "test"]', 'uv')).toEqual({ at: 'default' })
    expect(pytestDeclared('[dependency-groups]\ntest = ["pytest"]\n[tool.uv]\ndefault-groups = "all"', 'uv')).toEqual({ at: 'default' })
  })

  test('uv: a group or extra uv installs only when asked, by name', () => {
    expect(pytestDeclared('[dependency-groups]\ntest = ["pytest"]', 'uv')).toEqual({ at: 'group', name: 'test' })
    expect(pytestDeclared('[dependency-groups]\ndev = ["pytest"]\n[tool.uv]\ndefault-groups = []', 'uv')).toEqual({ at: 'group', name: 'dev' })
    expect(pytestDeclared('[project]\ndependencies = []\n[project.optional-dependencies]\ntest = ["pytest", "pytest-cov"]', 'uv')).toEqual({ at: 'extra', name: 'test' })
    // Groups that include each other end.
    expect(pytestDeclared('[dependency-groups]\na = [{include-group = "b"}]\nb = [{include-group = "a"}]', 'uv')).toEqual({ at: 'none' })
  })

  test('uv: crew cannot tell for dependencies made elsewhere, a workspace root, a name it puts in no command, or a text it cannot read', () => {
    expect(pytestDeclared('[project]\ndynamic = ["dependencies"]', 'uv')).toEqual({ at: 'unknown' })
    expect(pytestDeclared('[tool.uv.workspace]\nmembers = ["packages/*"]', 'uv')).toEqual({ at: 'unknown' })
    expect(pytestDeclared('[dependency-groups]\n"-x" = ["pytest"]', 'uv')).toEqual({ at: 'unknown' })
    expect(pytestDeclared('[project\n', 'uv')).toEqual({ at: 'unknown' })
    // A plugin alone is not pytest.
    expect(pytestDeclared('[dependency-groups]\ndev = ["pytest-xdist"]', 'uv')).toEqual({ at: 'none' })
  })

  test('poetry: any of its groups, its dev-dependencies or the project table; none at all is none', () => {
    expect(pytestDeclared('[tool.poetry.dependencies]\npython = "^3.11"\nPyTest = "^8"', 'poetry')).toEqual({ at: 'default' })
    expect(pytestDeclared('[tool.poetry.group.test]\noptional = true\n[tool.poetry.group.test.dependencies]\npytest = "^8"', 'poetry')).toEqual({ at: 'default' })
    expect(pytestDeclared('[tool.poetry.dev-dependencies]\npytest = "*"', 'poetry')).toEqual({ at: 'default' })
    expect(pytestDeclared('[project]\ndependencies = []\n[project.optional-dependencies]\ntest = ["pytest"]', 'poetry')).toEqual({ at: 'default' })
    expect(pytestDeclared('[tool.poetry.dependencies]\npython = "^3.11"\npytest-cov = "*"', 'poetry')).toEqual({ at: 'none' })
  })
})

describe('pyproject.toml review found crew misread', () => {
  test('reads every escape of a basic string, and fails one that is not', () => {
    expect(readToml('a = "\\u0070ytest \\U0001F600 \\b\\f\\r\\e \\" \\\\"')).toEqual({ a: 'pytest \u{1F600} \b\f\r\x1b " \\' })
    expect(pytestDeclared('[project]\ndependencies = ["\\u0070ytest>=8"]', 'uv')).toEqual({ at: 'default' })
    expect(readToml('a = "\\x41"')).toBeUndefined()
    expect(readToml('a = "\\u12"')).toBeUndefined()
    expect(readToml('a = "\\uD800"')).toBeUndefined()
  })

  test('uv not managing the environment: crew cannot tell what it has', () => {
    expect(pytestDeclared('[project]\ndependencies = []\n[tool.uv]\nmanaged = false', 'uv')).toEqual({ at: 'unknown' })
  })

  test('a long chain of included groups, or a great many groups, is weighed in little time and never throws', () => {
    const chain = Array.from({ length: 20000 }, (_, i) => `g${i} = [{include-group = "g${i + 1}"}]`).join('\n')
    const start = Date.now()
    expect(pytestDeclared(`[dependency-groups]\n${chain}\ng20000 = ["pytest"]\n[tool.uv]\ndefault-groups = ["g0"]`, 'uv')).toEqual({ at: 'unknown' })
    const few = Array.from({ length: 150 }, (_, i) => `g${i} = [{include-group = "g${i + 1}"}]`).join('\n')
    expect(pytestDeclared(`[dependency-groups]\n${few}\ng150 = ["pytest"]\n[tool.uv]\ndefault-groups = ["g0"]`, 'uv')).toEqual({ at: 'default' })
    const wide = Array.from({ length: 3000 }, (_, i) => `g${i} = [${[1, 2, 3, 4, 5].map(k => `{include-group = "g${(i + k) % 3000}"}`).join(', ')}]`).join('\n')
    expect(pytestDeclared(`[dependency-groups]\n${wide}`, 'uv')).toEqual({ at: 'unknown' })
    expect(Date.now() - start).toBeLessThan(2000)
  })
})
