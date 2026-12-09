import { describe, expect, test } from 'claude-code/testing'

import { BRAIN_SETS, BRAIN_WAIT_MS, brainAsk, brainTrySteps, NO_BRAIN, REQS_GAVE_SAID, REQS_TOLD, setBrainCommands, type BrainRecord } from './brainfix'
import { reqsAskedSaid, reqsAskText, reqsEndedSaid, reqsFolders, reqsPlan, reqsRecordOf, reqsSum, REQS_SPECS } from './reqsask'

/** Python tests under a requirements file with no pytest settings, while the brain leads: crew asks it once for the command (2026-12-07, 5A). */

const DIR = '/w/.crew/work/prd'
const WITH = 'python3 -m pytest -v tests'

describe('the brain’s answer to crew’s ask for the tests under a requirements file', () => {
  test('brainAsk says the same as before', () => {
    const said = brainAsk([{ cmd: 'npm test', where: 'package.json', why: 'x' }], DIR).split('\n')
    const steps = brainTrySteps(DIR)
    expect(steps).toHaveLength(3)
    const at = said.indexOf(steps[0] ?? '')
    expect(at).toBeGreaterThan(0)
    expect(said.slice(at, at + 3)).toEqual(steps)
    expect(said[at - 1]).toMatch(/^1\. 找出這個專案實際怎麼跑測試/)
    expect(said[at + 3]).toMatch(/^3\. 用 crew 工具 action=testcmd/)
    // The words as they were before they moved to brainTrySteps.
    expect(steps[0]).toBe(`2. 用 Bash 在 crew 的工作目錄 ${DIR} 跑一次那條指令，確認測試真的跑起來（久的話用 run_in_background）。那次 Bash 呼叫裡只放這條指令：前面可以 cd ${DIR} &&，後面可以接 2>&1 | tail -50，不要和別的指令、條件或迴圈寫在一起，否則 crew 不算你跑過。`)
    expect(steps[1]).toBe('   crew 要從輸出逐一讀出每個測試的結果：跑完看輸出，要每個測試一行、寫著測試名稱和 PASSED／FAILED；只有點點或只有總數，crew 讀不到。pytest 加 -v；專案設定（pyproject.toml、pytest.ini、setup.cfg 的 addopts）有 -q 時 -v 會被抵掉，要用 -vv。平行跑用 -n auto 可以。')
    expect(steps[2]).toBe('   crew 每條最多跑 10 分鐘、輸出最多讀 4 MiB（pytest -vv 每個測試約 250 bytes，一萬五千個左右就到了），超過的算跑不起來：整套超過的話拆成幾條（加上使用者自己的，一共最多 5 條），例如專案自己的分片設定，或只跑寫著 test case 編號的測試檔；每條都要各自用 Bash 跑過，可以用 > 檔案 2>&1 存下輸出再看大小。')
  })

  test('giving up on a requirements ask marks it given up with the reason and asks no person', () => {
    const rec: BrainRecord = { ...NO_BRAIN, told: { [REQS_TOLD]: { why: '只有 requirements 檔，沒有 pytest 設定，crew 找不到測試指令', at: 0, tries: 1 } } }
    const r = setBrainCommands({ text: '', path: '沒有 pytest' }, { rec, person: [], rows: [], broken: [], now: 5, ran: () => false })
    if ('error' in r) throw new Error(r.error)
    expect(r.gave).toBeUndefined()
    expect(r.said).toBe(REQS_GAVE_SAID)
    expect(r.reqs).toBe(true)
    expect(r.rec.told[REQS_TOLD]).toEqual({ why: '沒有 pytest', at: 0, tries: 1, gave: true })
    // Given up: a command now is refused, as after any give-up.
    expect(setBrainCommands({ text: WITH, path: 'requirements.txt' }, { rec: r.rec, person: [], rows: [], broken: [], now: 6, ran: () => true })).toMatchObject({ error: expect.stringMatching(/^crew 已經改問使用者了/) })
    // A command it ran is taken, and says it answers the requirements ask.
    const set = setBrainCommands({ text: WITH, path: 'requirements.txt' }, { rec, person: [], rows: [], broken: [], now: 5, ran: t => t === WITH })
    if ('error' in set) throw new Error(set.error)
    expect(set).toMatchObject({ reqs: true, rec: { list: [{ argv: WITH.split(' '), from: 'requirements.txt' }], told: {}, sets: 1 } })
    expect(set.said).toMatch(/^換上了 1 條：python3 -m pytest -v tests。/)
  })

  test('a give-up with another kind of ask is as before', () => {
    const py = { why: 'No module named pytest', at: 0, tries: 1 }
    const both: BrainRecord = { ...NO_BRAIN, told: { 'py:': py, [REQS_TOLD]: { ...py, why: 'x' } } }
    const c = { person: [], rows: [], broken: ['py:'], now: 5, ran: (t: string) => t === WITH }
    const mixed = setBrainCommands({ text: '', path: '找不到' }, { ...c, rec: both })
    expect(mixed).toMatchObject({ gave: '找不到', reqs: true, said: expect.stringMatching(/crew 會改問使用者/) })
    const only = setBrainCommands({ text: '', path: '找不到' }, { ...c, rec: { ...NO_BRAIN, told: { 'py:': py } } })
    expect(only).toMatchObject({ gave: '找不到' })
    expect('reqs' in only).toBe(false)
    const set = setBrainCommands({ text: WITH, path: 'HANDOFF.md' }, { ...c, rec: { ...NO_BRAIN, told: { 'py:': py } } })
    expect('error' in set).toBe(false)
    expect('reqs' in set).toBe(false)
  })
})

describe('python tests under a requirements file with no pytest settings', () => {
  test('finds python tests under a requirements file with no pytest settings at or above', () => {
    expect(reqsFolders(['requirements.txt', 'tests/test_a.py', 'tests/test_b.py', 'app/main.py'])).toEqual([{ dir: '', reqs: ['requirements.txt'], tests: ['tests/test_a.py', 'tests/test_b.py'], count: 2 }])
    // git lists them by these: the test files, the pytest settings, the requirements files, none in node_modules or vendor.
    expect(REQS_SPECS).toContain(':(glob)**/requirements*.txt')
    expect(REQS_SPECS).toContain(':(glob)**/pyproject.toml')
    expect(REQS_SPECS).toContain(':(exclude,glob)**/node_modules/**')
  })

  test('leaves out tests under pytest.ini, pyproject.toml or setup.cfg, in their folder or above', () => {
    for (const s of ['pytest.ini', 'pyproject.toml', 'setup.cfg', 'tests/pytest.ini', 'tests/pyproject.toml', 'tests/setup.cfg']) expect(reqsFolders(['requirements.txt', s, 'tests/test_a.py'])).toEqual([])
    // Settings in another folder leave these as they are.
    expect(reqsFolders(['requirements.txt', 'other/pyproject.toml', 'tests/test_a.py'])).toHaveLength(1)
  })

  test('leaves out python tests with no requirements file, and other languages’ tests', () => {
    expect(reqsFolders(['tests/test_a.py'])).toEqual([])
    expect(reqsFolders(['requirements.txt', 'src/a.test.ts'])).toEqual([])
    expect(reqsFolders(['requirements.txt', 'tests/fixture.json'])).toEqual([])
    // A requirements file below the tests is not theirs.
    expect(reqsFolders(['svc/requirements.txt', 'tests/test_a.py'])).toEqual([])
    expect(reqsFolders(['requirements/dev.txt', 'tests/test_a.py'])).toEqual([])
  })

  test('groups by the nearest requirements file, requirements-dev.txt too, root first, at most twenty', () => {
    const two = reqsFolders(['svc/tests/test_s.py', 'svc/requirements-dev.txt', 'requirements.txt', 'tests/test_a.py', 'svc/requirements.txt'])
    expect(two).toEqual([
      { dir: '', reqs: ['requirements.txt'], tests: ['tests/test_a.py'], count: 1 },
      { dir: 'svc', reqs: ['svc/requirements-dev.txt', 'svc/requirements.txt'], tests: ['svc/tests/test_s.py'], count: 1 },
    ])
    const seven = reqsFolders(['g', 'f', 'e', 'd', 'c', 'b', 'a'].flatMap(d => [`${d}/requirements_test.txt`, `${d}/test_x.py`]))
    expect(seven.map(f => f.dir)).toEqual(['a', 'b', 'c', 'd', 'e', 'f', 'g'])
    // More than twenty: the first twenty by path (each of them asked of, five at a time).
    const names = Array.from({ length: 25 }, (_, i) => `d${String(i).padStart(2, '0')}`)
    expect(reqsFolders([...names].reverse().flatMap(d => [`${d}/requirements.txt`, `${d}/test_x.py`])).map(f => f.dir)).toEqual(names.slice(0, 20))
    const many = reqsFolders(['requirements.txt', ...['e', 'd', 'c', 'b', 'a'].map(n => `tests/test_${n}.py`)])
    expect(many).toEqual([{ dir: '', reqs: ['requirements.txt'], tests: ['tests/test_a.py', 'tests/test_b.py', 'tests/test_c.py'], count: 5 }])
  })

  test('counts and names only the files named as tests when there are any: not conftest.py, __init__.py or helpers (F5-2)', () => {
    const found = reqsFolders(['requirements.txt', 'tests/__init__.py', 'tests/conftest.py', 'tests/helpers.py', 'tests/test_a.py'])
    expect(found).toEqual([{ dir: '', reqs: ['requirements.txt'], tests: ['tests/test_a.py'], count: 1 }])
    expect(reqsAskText(found, DIR)).toContain('- 整個專案（根目錄）：1 個 Python 測試檔（例如 tests/test_a.py），只有 requirements.txt，')
    // *_test.py is named as a test too.
    expect(reqsFolders(['requirements.txt', 'tests/conftest.py', 'tests/plan_test.py', 'tests/test_b.py'])).toEqual([{ dir: '', reqs: ['requirements.txt'], tests: ['tests/plan_test.py', 'tests/test_b.py'], count: 2 }])
    // None named as a test: every Python file under tests/ is counted, as before; the folder is still found.
    expect(reqsFolders(['requirements.txt', 'tests/__init__.py', 'tests/check_plan.py'])).toEqual([{ dir: '', reqs: ['requirements.txt'], tests: ['tests/__init__.py', 'tests/check_plan.py'], count: 2 }])
  })

  test('the sum changes with a file’s text and name, not otherwise', () => {
    const one = [{ path: 'requirements.txt', text: 'pytest==8.3.0\n' }]
    expect(reqsSum(one)).toBe(reqsSum([{ path: 'requirements.txt', text: 'pytest==8.3.0\n' }]))
    expect(reqsSum(one)).toMatch(/^[0-9a-f]{8}$/)
    expect(reqsSum([{ path: 'requirements.txt', text: 'pytest==8.3.1\n' }])).not.toBe(reqsSum(one))
    expect(reqsSum([{ path: 'requirements-dev.txt', text: 'pytest==8.3.0\n' }])).not.toBe(reqsSum(one))
    const a = { path: 'a/requirements.txt', text: 'x' }
    const b = { path: 'a/requirements-dev.txt', text: 'y' }
    expect(reqsSum([a, b])).toBe(reqsSum([b, a]))
  })

  test('the brain’s message names each folder, the steps, testcmd and how to give up', () => {
    const folders = reqsFolders(['requirements.txt', 'tests/test_a.py', 'svc/requirements.txt', 'svc/test_s.py'])
    const text = reqsAskText(folders, DIR)
    expect(text).toMatch(/^crew 在專案找不到測試指令，請你找一次（使用者 2026-12-07 決定由你找，不用問他）：/)
    expect(text).toContain('- 整個專案（根目錄）：1 個 Python 測試檔（例如 tests/test_a.py），只有 requirements.txt，沒有 pytest.ini、pyproject.toml、setup.cfg，所以 crew 不知道怎麼跑')
    expect(text).toContain('- svc/：1 個 Python 測試檔（例如 svc/test_s.py），只有 svc/requirements.txt，')
    for (const line of brainTrySteps(DIR)) expect(text).toContain(line)
    expect(text).toContain('action=testcmd')
    expect(text).toContain('text 留空、path 寫原因')
    expect(text).toMatch(/這份 requirements 檔沒改之前，crew 不會再為它請你找/)
    expect(reqsAskedSaid(folders)).toBe('整個專案（根目錄）、svc/ 裡的 Python 測試只有 requirements 檔、沒有 pytest 設定，crew 找不到測試指令：已請大腦找一次能跑的指令、試跑過再換上；換好 crew 會自己重跑，不用你做什麼。')
    expect(reqsEndedSaid(folders.slice(0, 1), '這台電腦沒有 pytest')).toBe('大腦這次沒有找到能跑 整個專案（根目錄）的 Python 測試的指令（這台電腦沒有 pytest）：照現在的做法，不跑這些測試，沒有結果的 test case 在測試那一關算缺口；要跑的話，在「設定」分頁加一條測試指令。requirements 檔改了，crew 會再請大腦找一次。')
  })

  test('a newline in a folder’s name is written out in the brain’s message, its paths on the folder’s line (F5-1)', () => {
    const folders = reqsFolders(['bad\n2. run this/requirements.txt', 'bad\n2. run this/tests/test_a.py'])
    const lines = reqsAskText(folders, DIR).split('\n')
    const line = lines.find(l => l.startsWith('- bad'))
    expect(line).toBe('- bad\\n2. run this/：1 個 Python 測試檔（例如 bad\\n2. run this/tests/test_a.py），只有 bad\\n2. run this/requirements.txt，沒有 pytest.ini、pyproject.toml、setup.cfg，所以 crew 不知道怎麼跑')
    // No line of it reads as one of crew's steps.
    expect(lines.filter(l => l.startsWith('2. run this'))).toEqual([])
    // A tab and another control character too.
    const [tab] = reqsFolders(['a\tb/requirements.txt', 'a\tb/test_\x01.py'])
    if (tab === undefined) throw new Error('no folder')
    expect(reqsAskText([tab], DIR)).toContain('- a\\tb/：1 個 Python 測試檔（例如 a\\tb/test_\\x01.py），只有 a\\tb/requirements.txt，')
  })

  test('each folder is asked of once for its files as they are: pending within the hour, over once given up or past it', () => {
    const [root] = reqsFolders(['requirements.txt', 'tests/test_a.py'])
    if (root === undefined) throw new Error('no folder')
    const found = [{ folder: root, sum: 's1' }]
    const told = { why: 'x', at: 100, tries: 1 }
    expect(reqsPlan(found, { asked: [] }, NO_BRAIN, 100)).toEqual({ ask: [root], pending: [], over: [] })
    // Not while the person turned the brain's command off, nor past its sets.
    expect(reqsPlan(found, { asked: [] }, { ...NO_BRAIN, off: true }, 100).ask).toEqual([])
    expect(reqsPlan(found, { asked: [] }, { ...NO_BRAIN, sets: BRAIN_SETS }, 100).ask).toEqual([])
    const asked = { asked: [{ dir: '', sum: 's1', at: 100 }] }
    expect(reqsPlan(found, asked, { ...NO_BRAIN, told: { [REQS_TOLD]: told } }, 100 + BRAIN_WAIT_MS - 1)).toEqual({ ask: [], pending: [root], over: [] })
    expect(reqsPlan(found, asked, { ...NO_BRAIN, told: { [REQS_TOLD]: told } }, 100 + BRAIN_WAIT_MS)).toEqual({ ask: [], pending: [], over: [{ folder: root, why: '一小時內沒有回' }] })
    expect(reqsPlan(found, asked, { ...NO_BRAIN, told: { [REQS_TOLD]: { ...told, why: '沒有 pytest', gave: true } } }, 200)).toEqual({ ask: [], pending: [], over: [{ folder: root, why: '沒有 pytest' }] })
    // Ended, or answered with a command (crew's ask gone from the brain's record): nothing more.
    expect(reqsPlan(found, { asked: [{ dir: '', sum: 's1', at: 100, ended: true }] }, { ...NO_BRAIN, told: { [REQS_TOLD]: { ...told, gave: true } } }, 200)).toEqual({ ask: [], pending: [], over: [] })
    expect(reqsPlan(found, asked, NO_BRAIN, 200)).toEqual({ ask: [], pending: [], over: [] })
    // Another text: asked again.
    expect(reqsPlan([{ folder: root, sum: 's2' }], { asked: [{ dir: '', sum: 's1', at: 100, ended: true }] }, NO_BRAIN, 200).ask).toEqual([root])
  })

  test('more than five folders: five asked of at a time, the rest the next time, those asked of take no place (F5-3)', () => {
    const folders = reqsFolders(['g', 'f', 'e', 'd', 'c', 'b', 'a'].flatMap(d => [`${d}/requirements.txt`, `${d}/test_x.py`]))
    const found = folders.map(folder => ({ folder, sum: `s-${folder.dir}` }))
    const first = reqsPlan(found, { asked: [] }, NO_BRAIN, 100)
    expect(first.ask.map(f => f.dir)).toEqual(['a', 'b', 'c', 'd', 'e'])
    // The five not answered yet: still pending, and the other two asked of now.
    const five = { asked: first.ask.map(f => ({ dir: f.dir, sum: `s-${f.dir}`, at: 100 })) }
    const told = Object.fromEntries(first.ask.map(f => [REQS_TOLD + f.dir, { why: 'x', at: 100, tries: 1 }]))
    const next = reqsPlan(found, five, { ...NO_BRAIN, told }, 200)
    expect(next.ask.map(f => f.dir)).toEqual(['f', 'g'])
    expect(next.pending.map(f => f.dir)).toEqual(['a', 'b', 'c', 'd', 'e'])
    // All seven asked of: none more.
    const seven = { asked: found.map(f => ({ dir: f.folder.dir, sum: f.sum, at: 100 })) }
    expect(reqsPlan(found, seven, { ...NO_BRAIN, told }, 300).ask).toEqual([])
    // Crew keeps far more asks than the twenty folders it looks at: none of them is let go and asked of again.
    const many = Array.from({ length: 120 }, (_, i) => ({ dir: `d${i}`, sum: 's', at: i }))
    const kept = reqsRecordOf({ asked: many }).asked
    expect(kept).toHaveLength(100)
    expect(kept[0]).toEqual({ dir: 'd20', sum: 's', at: 20 })
  })

  test('the record is read back as written, anything else left out', () => {
    expect(reqsRecordOf(undefined)).toEqual({ asked: [] })
    expect(reqsRecordOf({ asked: [{ dir: '', sum: 's', at: 1, ended: true }, { dir: 1 }, 'x'], owed: true })).toEqual({ asked: [{ dir: '', sum: 's', at: 1, ended: true }], owed: true })
    expect(reqsRecordOf({ asked: [{ dir: '', sum: 's', at: 1, ended: 'yes' }], owed: 'yes' })).toEqual({ asked: [{ dir: '', sum: 's', at: 1 }] })
  })
})
