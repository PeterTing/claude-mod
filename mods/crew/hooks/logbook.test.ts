import { describe, expect, test } from 'claude-code/testing'
import { logOf } from './logbook'

const line = (t: number, e: Record<string, unknown>) => JSON.stringify({ t, ...e })

describe('the log tab with builders side by side', () => {
  const lines = [
    line(1, { kind: 'start', role: 'fullstack', model: 'Sonnet・high' }),
    line(2, { kind: 'start', role: 'fullstack', slot: 2, model: 'Opus 5.5・high' }),
    line(3, { kind: 'post', item: 'TASK-002', from: 'crew', to: 'fullstack', slot: 2, text: 'TASK-002 review 要改：補上錯誤處理' }),
    line(4, { kind: 'compact', role: 'fullstack', slot: 2, trigger: 'auto' }),
    line(5, { kind: 'wake', role: 'fullstack', slot: 2, model: 'Sonnet・high' }),
  ]
  const log = logOf(lines, 10).reverse()

  test('each builder keeps its own model: a second builder on another model is no move', () => {
    const moves = log.filter(e => e.word === '換模型')
    expect(moves.map(e => [e.who, e.text])).toEqual([['全端 2', 'Opus 5.5・high → Sonnet・high']])
  })

  test('work handed to a builder by message and its context compacted name the builder', () => {
    expect(log.find(e => e.item === 'TASK-002')?.who).toBe('crew → 全端 2')
    expect(log.find(e => e.word === '壓縮 context')?.who).toBe('全端 2')
  })
})

describe('the log tab on a round outside Claude', () => {
  test('a round on Antigravity is no move to another model: its row names the model by id, the start by name', () => {
    const log = logOf(
      [
        line(1, { kind: 'start', role: 'fullstack', model: 'Gemini 4 Hydrogen (High)' }),
        line(2, { kind: 'agy', role: 'fullstack', thread: 't1', modelId: 'gemini-4-hydrogen-high', exit: 0, commands: 4, printed: 100 }),
        line(3, { kind: 'start', role: 'fullstack', model: 'Gemini 4 Hydrogen (High)' }),
        line(4, { kind: 'agy', role: 'fullstack', thread: 't2', modelId: 'gemini-4-hydrogen-high', exit: 0, commands: 6, printed: 100 }),
      ],
      10,
    )
    expect(log.filter(e => e.word === '換模型')).toEqual([])
    expect(log.filter(e => e.word === 'Antigravity 跑完').map(e => e.text)).toEqual(['跑了 6 個指令', '跑了 4 個指令'])
  })
})

describe('the log tab on merges', () => {
  test('the merges crew asks again, lost with a load before, are said by task; a record of no merge says nothing', () => {
    const log = logOf([line(1, { kind: 'merge', lost: ['TASK-215', 'TASK-219', 7] }), line(2, { kind: 'merge', lost: [] })], 10)
    expect(log.map(e => [e.word, e.text])).toEqual([['重新合回', 'TASK-215、TASK-219：流程還在等它們合回，crew 這邊沒有在合']])
  })

  test('crew’s merge of the shared work, and of the work of a feature another needs, into a feature’s branch: said by what it took in', () => {
    const sha = 'abc1234'.padEnd(40, '0')
    const log = logOf(
      [
        line(1, { kind: 'merge', into: 'crew/prd-prd-002', from: 'crew/prd-base', commit: sha }),
        line(2, { kind: 'merge', into: 'crew/prd-prd-002', from: 'crew/prd-prd-001', commit: sha, need: 'PRD-001' }),
      ],
      10,
    )
    expect(log.map(e => [e.word, e.who, e.text]).reverse()).toEqual([
      ['合回', 'crew', '共用基礎（crew/prd-base）併進 crew/prd-prd-002（commit abc1234）'],
      ['合回', 'crew', 'PRD-001 的程式（crew/prd-prd-001）併進 crew/prd-prd-002（commit abc1234）'],
    ])
  })
})

describe('the log tab on Cursor', () => {
  const words = (e: Record<string, unknown>) => logOf([line(1, e)], 10).map(x => ({ word: x.word, who: x.who, text: x.text, failed: x.failed, role: x.role }))

  test('a run Cursor finished says how many commands it ran', () => {
    expect(words({ kind: 'cursor', role: 'fullstack', slot: 2, thread: 't1', exit: 0, commands: 7, printed: 900 })).toEqual([
      { word: 'Cursor 跑完', who: '全端 2', text: '跑了 7 個指令', failed: undefined, role: 'fullstack' },
    ])
  })

  test('a run that failed says why', () => {
    expect(words({ kind: 'cursor', role: 'fullstack', exit: 1, commands: 2, failed: '結束碼 1：沒有網路' })).toEqual([
      { word: 'Cursor 跑完', who: '全端', text: '失敗：結束碼 1：沒有網路', failed: true, role: 'fullstack' },
    ])
  })

  test('a run crew stopped for a tool outside the project says which', () => {
    expect(words({ kind: 'cursor', role: 'fullstack', exit: null, commands: 1, outside: 'mcp__github__create_issue' })).toEqual([
      { word: 'Cursor 跑完', who: '全端', text: 'crew 停掉了這一輪：它用了 mcp__github__create_issue', failed: true, role: 'fullstack' },
    ])
  })

  test('work moved from Cursor to Claude says why and to what', () => {
    expect(words({ kind: 'cursor-fallback', role: 'fullstack', slot: 3, why: 'Cursor 的額度用完了', to: 'Sonnet・high' })).toEqual([
      { word: '改用 Claude', who: '全端 3', text: 'Cursor 的額度用完了，改用 Claude Sonnet・high', failed: undefined, role: 'fullstack' },
    ])
  })
})

describe('the log tab at the day’s limit', () => {
  test('the line that closes the day says the rest is not kept', () => {
    const log = logOf([line(1, { kind: 'log-full', text: '今天的紀錄到了上限，之後的沒有記' })], 10)
    expect(log.map(e => [e.word, e.who, e.text])).toEqual([['紀錄', 'crew', '今天的紀錄到了上限，之後的沒有記']])
  })
})

describe('the log tab on QA’s checks', () => {
  const rows = (lines: string[]) => logOf(lines, 10).reverse().map(e => [e.word, e.who, e.text])
  const app = /瀏覽器|實際操作|app/

  test('a round in a terminal says each of its rows is QA running commands there: no browser, no app', () => {
    const log = rows([
      line(1, { kind: 'check_start', feature: 'PRD-002', round: 1, sha: '59d99dd', terminal: true }),
      line(2, { kind: 'check_qa', feature: 'PRD-002', round: 1, terminal: true }),
      line(3, { kind: 'check_end', feature: 'PRD-002', ok: true, terminal: true }),
      line(4, { kind: 'check_end', feature: 'PRD-002', blocked: 2, terminal: true }),
    ])
    expect(log).toEqual([
      ['QA 在終端機驗證', 'crew', '在 QA 的工作目錄（crew 分支 59d99dd）用終端機照 test case 執行指令驗證 PRD-002（第 1 輪）'],
      ['QA 執行指令', 'QA', '在終端機照 test case 執行指令驗證 PRD-002（第 1 輪）'],
      ['QA 驗證結果', 'QA', 'PRD-002：通過'],
      ['QA 驗證結果', 'QA', 'PRD-002：沒有地方沒過，2 個 test case 沒辦法在終端機驗證'],
    ])
    for (const [word, , text] of log) expect(`${String(word)} ${String(text)}`).not.toMatch(app)
  })

  test('a round in the app says it as before', () => {
    expect(
      rows([
        line(1, { kind: 'check_start', feature: 'PRD-001', round: 2, sha: 'abc1234', url: 'http://localhost:3000' }),
        line(2, { kind: 'check_qa', feature: 'PRD-001', round: 2 }),
        line(3, { kind: 'check_end', feature: 'PRD-001', failed: 1 }),
      ]),
    ).toEqual([
      ['QA 開 app', 'crew', '在 QA 的工作目錄（crew 分支 abc1234）開 app 給 QA 實際操作 PRD-001（第 2 輪）：http://localhost:3000'],
      ['QA 實際操作', 'QA', '用瀏覽器實際操作 PRD-001（第 2 輪）'],
      ['QA 操作結果', 'QA', 'PRD-001：1 個地方沒過'],
    ])
  })

  test('rows written before QA’s run and end said where: the start of the same feature’s round says a terminal', () => {
    const log = rows([
      line(1, { kind: 'check_start', feature: 'PRD-001', round: 1, sha: '0c4c0e4', terminal: true }),
      line(2, { kind: 'check_start', feature: 'PRD-002', round: 1, sha: 'abc1234', url: 'http://localhost:3000' }),
      line(3, { kind: 'check_qa', feature: 'PRD-001', round: 1 }),
      line(4, { kind: 'check_qa', feature: 'PRD-002', round: 1 }),
      line(5, { kind: 'check_end', feature: 'PRD-001', ok: true }),
      line(6, { kind: 'check_end', feature: 'PRD-002', ok: true }),
      // Another round than the start's is not taken for it.
      line(7, { kind: 'check_qa', feature: 'PRD-001', round: 2 }),
    ])
    expect(log.slice(2)).toEqual([
      ['QA 執行指令', 'QA', '在終端機照 test case 執行指令驗證 PRD-001（第 1 輪）'],
      ['QA 實際操作', 'QA', '用瀏覽器實際操作 PRD-002（第 1 輪）'],
      ['QA 驗證結果', 'QA', 'PRD-001：通過'],
      ['QA 操作結果', 'QA', 'PRD-002：通過'],
      ['QA 實際操作', 'QA', '用瀏覽器實際操作 PRD-001（第 2 輪）'],
    ])
  })
})

describe('the log tab on the board archive', () => {
  const rows = (e: Record<string, unknown>) => logOf([line(1, e)], 10).map(x => ({ word: x.word, who: x.who, text: x.text, failed: x.failed }))

  test("a move names how many of each kind it took, and a copy that failed says why", () => {
    expect(rows({ kind: 'archive', live: 1, dropped: 2, old: 0, text: 'crew 把 3 個功能（已上線的 1 個、移出範圍的 2 個）的設計稿、test case 步驟和任務細節搬到了 .crew/archive/。' })).toEqual([
      { word: '搬到封存', who: 'crew', text: 'crew 把 3 個功能（已上線的 1 個、移出範圍的 2 個）的設計稿、test case 步驟和任務細節搬到了 .crew/archive/。', failed: undefined },
    ])
    expect(rows({ kind: 'archive', backup: '寫入備份檔失敗（ENOSPC）', text: 'crew 沒辦法把封存檔備份到 ~/.claude/crew-archive/：寫入備份檔失敗（ENOSPC）。' })).toEqual([
      { word: '封存備份失敗', who: 'crew', text: 'crew 沒辦法把封存檔備份到 ~/.claude/crew-archive/：寫入備份檔失敗（ENOSPC）。', failed: true },
    ])
    expect(rows({ kind: 'archive' })).toEqual([])
  })
})
