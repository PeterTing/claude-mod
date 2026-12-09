import { describe, expect, test } from 'claude-code/testing'

import type { CheckReport } from './app'
import { applyOps, designsOf, newTracker } from './board'
import type { Op, Tracker } from './board'
import { withDecisions } from './designs'
import { step } from './flow'
import type { FlowAction, FlowEvent, FlowState } from './flow'
import { withCommits, withResults, withReviews } from './git'
import { credentialValues } from './memory'
import { asTerminal, matchCmds, NEVER_ENDS, NO_APP_MEANS, PAGE_ALL, PAGE_BUDGET, PAGE_OUT, pageRuns, recordOf, termRefused, terminalPrompt, terminalTail } from './termrun'
import type { TermRun } from './termrun'

/**
 * QA in a terminal, for a project with no app: what crew records of each
 * command QA runs, how it matches QA's report to that record, and what of it
 * goes on the decide page.
 */

const NONE = credentialValues('')
const CREDS = credentialValues('{"email":"qa.tester@example.com","password":"Zx9pq7Lm2Kw"}')

const utf8 = (s: string): number => {
  let n = 0
  for (const ch of s) {
    const c = ch.codePointAt(0) ?? 0
    n += c < 0x80 ? 1 : c < 0x800 ? 2 : c < 0x10000 ? 3 : 4
  }
  return n
}

describe('a command QA ran in a terminal, as crew records it', () => {
  test('records the exit code, masks a secret and keeps the head and tail of a long output', () => {
    const failed = recordOf(1, 'node bin/greet.js', { isError: true, result: 'Exit code 2\n用法：greet <名字>' }, 10, NONE)
    expect(failed).toMatchObject({ n: 1, cmd: 'node bin/greet.js', code: 2, out: '用法：greet <名字>', at: 10 })
    const ok = recordOf(2, 'node bin/greet.js Peter', { result: { stdout: 'Hello, Peter', stderr: 'warn: x', interrupted: false } }, 11, NONE)
    expect(ok).toMatchObject({ code: 0, out: 'Hello, Peter\n[stderr]\nwarn: x' })
    // A secret in what it printed is masked before crew keeps it.
    const secret = recordOf(3, 'cat config', { result: { stdout: 'password=hunter2xyz\nok', stderr: '', interrupted: false } }, 12, NONE)
    expect(secret.out).not.toMatch(/hunter2xyz/)
    expect(secret.out).toMatch(/password=/)
    // A long output keeps its first 2,000 and last 8,000 characters, and says how many it left out between.
    const long = `HEAD${'a'.repeat(50_000)}TAIL`
    const big = recordOf(4, 'yes', { result: { stdout: long, stderr: '', interrupted: false } }, 13, NONE)
    expect(big.out.startsWith('HEAD')).toBe(true)
    expect(big.out.endsWith('TAIL')).toBe(true)
    expect(big.more).toBe(long.length - 10_000)
    expect(big.out).toMatch(/…（中間省略 40008 個字）…/)
    expect(big.out.length).toBeLessThan(10_100)
    // No exit code to tell: one moved to the background, timed out or interrupted says why, never 0.
    expect(recordOf(5, 'sleep 999', { result: { stdout: '', stderr: '', interrupted: false, backgroundTaskId: 'b1', timedOutAfterMs: 120000 } }, 14, NONE)).toMatchObject({ code: null, why: '逾時' })
    expect(recordOf(6, 'sleep 9', { result: { stdout: '', stderr: '', interrupted: false, backgroundTaskId: 'b2' } }, 15, NONE)).toMatchObject({ code: null, why: '移到背景' })
    expect(recordOf(7, 'sleep 9', { result: { stdout: '', stderr: '', interrupted: true } }, 16, NONE)).toMatchObject({ code: null, why: '被中斷' })
    // Terminal colours are no part of what the person reads.
    expect(recordOf(8, 'npm test', { result: { stdout: '\u001b[32m✔ pass\u001b[0m', stderr: '', interrupted: false } }, 17, NONE).out).toBe('✔ pass')
  })

  test('hides a command whose text holds a value of the test accounts file', () => {
    const r = recordOf(1, 'node bin/login.js qa.tester@example.com Zx9pq7Lm2Kw', { result: { stdout: 'logged in', stderr: '', interrupted: false } }, 1, CREDS)
    expect(r).toMatchObject({ n: 1, cmd: '', out: '', code: 0, hidden: true })
    // Its output holding one is hidden the same.
    expect(recordOf(2, 'cat seed.json', { result: { stdout: '{"password":"Zx9pq7Lm2Kw"}', stderr: '', interrupted: false } }, 2, CREDS)).toMatchObject({ cmd: '', out: '', hidden: true })
    // Neither: kept.
    expect(recordOf(3, 'node bin/greet.js Peter', { result: { stdout: 'Hello, Peter', stderr: '', interrupted: false } }, 3, CREDS).hidden).toBeUndefined()
    // A file crew could not read whole leaves it nothing to compare with: nothing is kept.
    expect(recordOf(4, 'node bin/greet.js Peter', { result: { stdout: 'Hello, Peter', stderr: '', interrupted: false } }, 4, { ...NONE, unknown: '讀不到' }).hidden).toBe(true)
  })

  test('D7-3 a value of the test accounts file split by colour codes is hidden the same, its command too; with no colours, as before', () => {
    // A coloured log printing the password with part of it coloured: whole once the colours are off, so nothing of it is kept.
    const out = recordOf(1, 'node bin/seed.js', { result: { stdout: 'seeded: Zx9p\u001b[1;33mq7Lm\u001b[0m2Kw', stderr: '', interrupted: false } }, 1, CREDS)
    expect(out).toMatchObject({ n: 1, cmd: '', out: '', code: 0, hidden: true })
    expect(JSON.stringify(out)).not.toMatch(/Zx9p|q7Lm/)
    // In its stderr the same.
    expect(recordOf(2, 'node bin/seed.js', { result: { stdout: 'ok', stderr: 'user qa.tester@\u001b[2mexample.com\u001b[0m', interrupted: false } }, 2, CREDS)).toMatchObject({ cmd: '', out: '', hidden: true })
    // A command whose text holds one split by colour codes.
    expect(recordOf(3, 'node bin/login.js Zx9pq7\u001b[0mLm2Kw', { result: { stdout: 'ok', stderr: '', interrupted: false } }, 3, CREDS)).toMatchObject({ cmd: '', out: '', hidden: true })
    // Colours with no value of the file: kept, its colours off.
    expect(recordOf(4, 'npm test', { result: { stdout: '\u001b[32m✔ pass\u001b[0m Zx9p', stderr: '', interrupted: false } }, 4, CREDS)).toMatchObject({ cmd: 'npm test', out: '✔ pass Zx9p', code: 0 })
    expect(recordOf(4, 'npm test', { result: { stdout: '\u001b[32m✔ pass\u001b[0m Zx9p', stderr: '', interrupted: false } }, 4, CREDS).hidden).toBeUndefined()
  })
})

describe('QA’s report in a terminal round, against crew’s record', () => {
  test('matches cmds to the latest record of the same command; one never run is unseen', () => {
    const cases: CheckReport['cases'] = [
      { id: 'TC-001', result: 'passed' },
      { id: 'TC-002', result: 'passed' },
    ]
    const seen = [
      { n: 1, raw: 'node bin/greet.js Peter' },
      { n: 2, raw: 'node bin/greet.js' },
      { n: 3, raw: 'node bin/greet.js Peter' },
    ]
    const r = matchCmds(
      [
        { id: 'TC-001', result: 'passed', cmds: ['  node bin/greet.js Peter  '] },
        { id: 'TC-002', result: 'passed', cmds: ['node bin/greet.js', 'node bin/greet.js --help', 'a', 'b'] },
      ],
      cases,
      seen,
    )
    expect(cases[0]?.runs).toEqual([3])
    expect(cases[1]?.runs).toEqual([2])
    expect(r.unseen).toEqual(['TC-002 的「node bin/greet.js --help」', 'TC-002 的「a」'])
  })

  test('refuses a pass of a QA case with no command, and a command crew did not see', () => {
    const cases: CheckReport['cases'] = [
      { id: 'TC-001', result: 'passed' },
      { id: 'TC-002', result: 'passed', runs: [1] },
      { id: 'TC-003', result: 'blocked', note: '在終端機做不到：要看畫面' },
    ]
    expect(termRefused(['TC-001', 'TC-003'], cases, ['TC-002 的「npm test」'])).toMatch(/^這些 test case 附的指令，crew 沒有看到你在這一輪用 Bash 執行過：TC-002 的「npm test」。cmds 要照你執行時的原樣填/)
    expect(termRefused(['TC-001', 'TC-003'], cases, [])).toBe('這些 test case 要用 QA 實際操作驗證，在終端機驗證時回報通過要附你執行的指令：TC-001。在 cases 裡每一個的 cmds 填你用 Bash 執行的指令（照原樣），再用 check_report 送一次。')
    // A test case set to the test commands passes with no command; one set to QA with one passes too.
    expect(termRefused(['TC-002'], cases, [])).toBeUndefined()
  })
})

const run = (n: number, out: string, cmd = `node bin/greet.js ${n}`): TermRun => ({ n, cmd, code: 0, out, at: n })

describe('what of the record goes on the decide page', () => {
  test('puts at most the last 3,000 characters of an output on the page, 60,000 a card', () => {
    const runs = Array.from({ length: 30 }, (_, k) => run(k + 1, `${'x'.repeat(4000)}${k}`))
    const left = { card: PAGE_BUDGET, page: PAGE_ALL }
    const r = pageRuns(runs.map(x => x.n), runs, left)
    expect(r.off).toBeUndefined()
    expect(r.runs).toHaveLength(30)
    // Its end alone, and how much of its front was left out.
    expect(r.runs[0]?.out).toHaveLength(PAGE_OUT)
    expect(r.runs[0]?.out?.endsWith('x0')).toBe(true)
    expect(r.runs[0]?.more).toBe(1001)
    // The card holds 60,000 characters of output: 20 such; the rest go with their command and exit code alone.
    expect(r.runs.filter(x => x.out !== undefined)).toHaveLength(20)
    expect(r.runs[20]).toEqual({ cmd: 'node bin/greet.js 21', code: 0, cut: true })
    expect(left.card).toBe(0)
  })

  test('the outputs on the page stay under PAGE_ALL however many cards, and the cards waiting for the person get theirs first', () => {
    // Long commands and outputs of Chinese with terminal colours, as JSON writes them.
    const out = `\u001b[31m失敗\u001b[0m${'中文輸出'.repeat(2500)}`
    const cmd = `node bin/greet.js ${'參數'.repeat(1000)}`
    const page = { page: PAGE_ALL }
    const cards = Array.from({ length: 40 }, (_, c) => {
      const left = { card: PAGE_BUDGET, page: page.page }
      const cases = Array.from({ length: 30 }, (_, k) => {
        const runs = [1, 2, 3].map(n => run(n, out, cmd))
        const r = pageRuns([1, 2, 3], runs, left)
        return { id: `TC-${c}-${k}`, ...r }
      })
      page.page = left.page
      return cases
    })
    expect(utf8(JSON.stringify(cards))).toBeLessThanOrEqual(PAGE_ALL + 40 * 30 * 40)
    const bytes = cards.flat().reduce((n, c) => n + c.runs.reduce((m, r) => m + utf8(JSON.stringify(r)), 0), 0)
    expect(bytes).toBeLessThanOrEqual(PAGE_ALL)
    // The first card (one waiting for the person) has outputs; the last ones only commands left off, or none.
    expect(cards[0]?.[0]?.runs[0]?.out).toBeDefined()
    const last = cards[39] ?? []
    expect(last.every(c => c.runs.every(r => r.out === undefined))).toBe(true)
    expect(last.some(c => (c.off ?? 0) > 0)).toBe(true)
  })
})

describe('the words of a terminal round', () => {
  test('say the terminal, the commands QA names and where it runs; never the app or the browser', () => {
    const p = terminalPrompt({
      id: 'F-001',
      title: '問候指令',
      round: 2,
      why: '上一輪的問題修好了',
      criteria: [{ id: 'AC-001', text: '印出問候' }],
      cases: [
        { id: 'TC-001', title: '問候', qa: true },
        { id: 'TC-002', qa: false },
      ],
      steps: '步驟用 board_read 讀',
      failed: 'AC-001 印錯字',
    })
    expect(p).toMatch(/^請在終端機照 test case 執行指令，驗證 F-001 問候指令（第 2 輪：上一輪的問題修好了，再驗一次）。/)
    expect(p).toMatch(/其中 TC-001 由你在終端機執行指令來驗證[\s\S]*沒有指令不算通過/)
    expect(p).toMatch(/其他 test case 用使用者測試指令的結果當證據[\s\S]*在終端機做不到：/)
    expect(p).toMatch(/上一輪沒過的地方（這一輪一定要再驗）：AC-001 印錯字/)
    // D7-2: a command that never ends on its own is not to be run; one the test case needs runs with a time limit, or the case is blocked with why.
    expect(p).toContain('\n不要執行不會自己結束的指令（例如常駐的服務、watch 模式）。test case 需要常駐的程式時，改用會自己結束的方式執行，例如加上時間上限。做不到的話，那個 test case 的 result 填 blocked，note 寫「在終端機做不到：」加原因。\n')
    expect(terminalPrompt({ id: 'F-002', title: '說再見', round: 1, why: '', criteria: [{ id: 'AC-002', text: '印出再見' }], cases: [], steps: '' })).toContain(NEVER_ENDS)
    const t = terminalTail({ prompt: p, dir: '/r/.crew/work/prd-qa', sha: 'abcdef1234', feature: 'F-001' }, undefined, '/r')
    expect(t).toMatch(/crew 分支合併後的版本在 \/r\/.crew\/work\/prd-qa（commit abcdef1）：你的終端機就在這個工作目錄/)
    expect(t).toMatch(/沒有設定測試帳號/)
    expect(t).toMatch(/feature 填 F-001；不用填 shot 和 where。$/)
    expect(`${p}${t}`).not.toMatch(/瀏覽器|在 app 裡|截圖/)
    // What the person reads of the choice says QA runs commands, under their permission settings, and never hands over unchecked.
    expect(NO_APP_MEANS).toMatch(/用終端機照 test case 執行指令驗證（跟全端一樣照你的 Claude Code 權限設定）/)
    expect(NO_APP_MEANS).not.toMatch(/直接交給你驗收/)
  })

  test('the app’s words of a check, as said of the terminal', () => {
    expect(asTerminal('QA 用 crew 分支的版本把 app 開起來，用瀏覽器實際操作了 F-001（第 1 輪），這些地方沒有過：')).toBe('QA 在 crew 分支版本的工作目錄，用終端機照 test case 執行指令驗證了 F-001（第 1 輪），這些地方沒有過：')
    expect(asTerminal('QA 的截圖和紀錄在 .crew/designs')).toBe('QA 執行的指令、輸出和紀錄在 .crew/designs')
    expect(asTerminal('QA 在 app 裡實際操作 F-001（第 1 輪）：通過')).toBe('QA 在終端機執行指令驗證 F-001（第 1 輪）：通過')
    expect(asTerminal('有 1 個 test case QA 在 app 裡沒辦法操作')).toBe('有 1 個 test case QA 在終端機沒辦法操作')
  })

  test('a terminal check says 在終端機, never 在 app 裡', () => {
    // A no-app project's board: one feature, its test case set to QA, its task built, reviewed and through its tests.
    const ops = (t: Tracker, list: readonly Op[], by: string): Tracker => {
      const r = applyOps(t, list, { by, today: '2026-12-07', prefixes: { feature: 'PRD-', testCase: 'TC-' } })
      if (!r.ok) throw new Error(r.errors.join('; '))
      return r.tracker
    }
    const cased = ops(
      ops(newTracker('greeter'), [{ op: 'add_feature', title: '打招呼', summary: '' }, { op: 'add_criterion', feature: 'PRD-001', text: '印出 Hello 加名字' }] as Op[], 'pm'),
      [{ op: 'add_test_case', criteria: ['AC-001'], title: 't1', steps: ['s'], expected: 'e' }] as Op[],
      'qa',
    )
    const drawn = ops(cased, [{ op: 'add_design', feature: 'PRD-001', title: '打招呼 畫面', kind: 'none', body: '沒有畫面' }] as Op[], 'uiux')
    const approved = withDecisions(drawn, new Map(drawn.prd_items.flatMap(i => designsOf(i)).map(d => [d.id, { verdict: 'approved' as const }]))) ?? drawn
    const planned = ops(approved, [{ op: 'add_task', feature: 'PRD-001', criteria: ['AC-001'], title: '印 Hello', detail: '', size: 'S' }] as Op[], 'techlead')
    const committed = withCommits(planned, new Map([['TASK-001', ['abc0001']]])) ?? planned
    const reviewed = withReviews(committed, new Map([['TASK-001', { sha: 'abc0001', verdict: 'approve' as const }]])) ?? committed
    const ran = withResults(reviewed, new Map([['TC-001', { result: 'passed' as const, sha: 'run0001', run: 'r1' }] as const])) ?? reviewed
    const b: Tracker = { ...ran, prd_items: ran.prd_items.map(i => ({ ...i, test_cases: i.test_cases.map(c => ({ ...c, crew_method: 'qa' })) })) }
    const noApp = (e: FlowEvent): FlowEvent => ({ ...e, noApp: true }) as FlowEvent
    const building: FlowState = { stage: 'building', round: 0, retries: 0 }
    const started = step(building, noApp({ type: 'look', board: b }))
    expect(started.state.checks?.['PRD-001']).toMatchObject({ round: 1, terminal: true })
    const said = (actions: readonly FlowAction[]): string => actions.map(a => ('question' in a ? String(a.question) : 'text' in a ? String(a.text) : '')).join('\n')
    const app = /在 app 裡|瀏覽器|截圖|截好圖|app 開起來|同一個 app|app 要登入|app 做錯/
    // The test case set to QA that QA could not run: crew's question (blockedQuestion), in the terminal's words.
    const stuck = step(started.state, noApp({ type: 'checked', feature: 'PRD-001', board: b, blocked: [{ case: 'TC-001', what: '環境缺：要登入，沒有測試帳號' }], passed: 0, shown: 0 } as FlowEvent))
    const question = said(stuck.actions)
    expect(question).toMatch(/^\*\*QA 沒辦法在終端機執行指令驗證 PRD-001 打招呼 的 1 個 test case\*\*/)
    expect(question).toMatch(/要 QA 在終端機照步驟執行指令，才算有證據/)
    expect(question).toMatch(/不是程式做錯：在同一台電腦上一樣做不到/)
    expect(question).toMatch(/- 要登入才能執行，crew 找不到測試帳號/)
    expect(question).not.toMatch(app)
    // A failure: the fix the full-stack gets (its text), in the terminal's words.
    const failed = step(started.state, noApp({ type: 'checked', feature: 'PRD-001', board: b, failed: [{ case: 'TC-001', what: '沒有印出問候' }], shown: 0 } as FlowEvent))
    const fix = failed.state.checks?.['PRD-001']?.fix?.text ?? ''
    expect(fix).toMatch(/^QA 在 crew 分支版本的工作目錄，用終端機照 test case 執行指令驗證了 PRD-001 打招呼（第 1 輪），這些地方沒有過：\n- TC-001：沒有印出問候\n/)
    expect(fix).toMatch(/然後 QA 再在終端機驗證一次。QA 執行的指令、輸出和紀錄在 \.crew\/designs 底下這份 PRD 的 checks 資料夾和 acceptance\.json/)
    expect(fix).not.toMatch(app)
    expect(fix).not.toMatch(/實際操作/)
    // A round crew stopped, in the terminal's words.
    expect(asTerminal('crew 停下 PRD-001 的實際操作')).toBe('crew 停下 PRD-001 的終端機驗證')
  })
})
