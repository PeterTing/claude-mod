import { describe, expect, test } from 'claude-code/testing'

import { AGY_COMMANDS_SAID, AGY_PRINT_TIMEOUT_S, agyCard, agyFailureOf, readAgyEvents } from './agy'
import { AGY_PID_SAID, agyErrReader, agyGroup, agyIdleTasks, agyPidOf } from './agyidle'
import { AGY_IDLE_GRACE_MS } from './agytable'

/**
 * agy's model done, its answer held back while only background commands it
 * started are left that never end (spec D1): what crew reads of agy's stderr
 * (agy's pid, the line that says so), and what it takes as the run's answer
 * when agy hands it in at its print timeout.
 */

const VIEWS = { board: '/repo/.crew/codex/board.md', cases: '/repo/.crew/codex/cases.md', threads: '/repo/.crew/threads', memories: '/repo/.crew/memory.jsonl' }

describe("agy's line once its model is done and it waits only on background commands", () => {
  test('read whatever time is left of the print timeout, as Go writes a duration; the number of commands it waits on', () => {
    expect(agyIdleTasks('root agent idle; waiting up to 2m0s for 1 background task(s)')).toBe(1)
    expect(agyIdleTasks('root agent idle; waiting up to 3h59m50s for 1 background task(s)')).toBe(1)
    expect(agyIdleTasks('root agent idle; waiting up to 45s for 2 background task(s)')).toBe(2)
    expect(agyIdleTasks('root agent idle; waiting up to 1m30.5s for 12 background task(s)')).toBe(12)
    expect(agyIdleTasks('root agent idle; waiting up to 500ms for 1 background task(s)')).toBe(1)
    // A pipe's line end as Windows writes it.
    expect(agyIdleTasks('root agent idle; waiting up to 45s for 1 background task(s)\r')).toBe(1)
  })

  test('any other line is none: a word short, no number, no time, more around it', () => {
    for (const line of [
      'root agent idle; waiting up to 2m0s for 1 background task',
      'root agent idle waiting up to 2m0s for 1 background task(s)',
      'agent idle; waiting up to 2m0s for 1 background task(s)',
      'root agent idle; waiting up to 2m0s for one background task(s)',
      'root agent idle; waiting up to 2m0s for 0 background task(s)',
      'root agent idle; waiting up to 2m0s for -1 background task(s)',
      'root agent idle; waiting up to 2m0s for 1.5 background task(s)',
      'root agent idle; waiting up to  for 1 background task(s)',
      'root agent idle; waiting up to soon for 1 background task(s)',
      '[agy] root agent idle; waiting up to 2m0s for 1 background task(s)',
      'root agent idle; waiting up to 2m0s for 1 background task(s) more',
      'terminating 1 background task(s) on exit',
      '',
    ])
      expect(agyIdleTasks(line)).toBeUndefined()
  })
})

describe("agy's pid, as crew's group script says it", () => {
  test('the whole line, a pid any process of agy can have', () => {
    expect(agyPidOf(`${AGY_PID_SAID} 21805`)).toBe(21805)
    expect(agyPidOf('crew-agy-pid 21805\r')).toBe(21805)
    for (const line of ['crew-agy-pid 1', 'crew-agy-pid 0', 'crew-agy-pid 012', 'crew-agy-pid 12a', 'crew-agy-pid -5', 'crew-agy-pid', 'crew-agy-pid 21805 21806', ' crew-agy-pid 21805', 'crew-agy-pid 12345678901'])
      expect(agyPidOf(line)).toBeUndefined()
  })

  test("the group script is the one it is made from, with the pid said on stderr once agy is started and the script's trap set; none from a script that does not start one", () => {
    const said = `printf 'crew-agy-pid %s\\n' "$pid" >&2`
    const trap = `trap 'kill -KILL -"$pid" 2>/dev/null; exit 143' HUP INT TERM`
    expect(agyGroup(['set -m', '"$@" <&0 &', 'pid=$!', trap, 'wait "$pid"', 'exit "$?"'].join('\n'))?.split('\n')).toEqual(['set -m', '"$@" <&0 &', 'pid=$!', trap, said, 'wait "$pid"', 'exit "$?"'])
    expect(agyGroup(['set -m', '"$@" <&0 &', 'pid=$!', 'wait "$pid"', 'exit "$?"'].join('\n'))?.split('\n')).toEqual(['set -m', '"$@" <&0 &', 'pid=$!', said, 'wait "$pid"', 'exit "$?"'])
    expect(agyGroup('set -m\n"$@" &\nwait')).toBeUndefined()
  })
})

describe("agy's stderr, read a line at a time as it comes", () => {
  const IDLE = 'root agent idle; waiting up to 3h59m50s for 1 background task(s)'

  test('crew’s pid line is read, and is no word of agy’s', () => {
    const r = agyErrReader()
    expect(r.feed('crew-agy-pid 21805\n')).toEqual({ said: '', pid: 21805 })
    expect(r.feed('agy: warming up\n')).toEqual({ said: 'agy: warming up\n' })
    expect(r.end()).toBe('')
  })

  test('a line cut in two pieces is read once it is whole', () => {
    const r = agyErrReader()
    expect(r.feed('crew-agy-pid 4100\nroot agent idle; waiting up to 3h59m50s ')).toEqual({ said: '', pid: 4100 })
    expect(r.feed('for 1 background task(s)\n')).toEqual({ said: `${IDLE}\n`, idle: 1 })
  })

  test('a line cut in three pieces, and crew’s pid line cut too', () => {
    const r = agyErrReader()
    expect(r.feed('crew-agy-')).toEqual({ said: '' })
    expect(r.feed('pid 4100\nroot agent id')).toEqual({ said: '', pid: 4100 })
    expect(r.feed('le; waiting up to 2m0s for 2 back')).toEqual({ said: '' })
    expect(r.feed('ground task(s)\nnext')).toEqual({ said: 'root agent idle; waiting up to 2m0s for 2 background task(s)\n', idle: 2 })
    expect(r.end()).toBe('next')
  })

  test('between other words of agy’s, in one piece; every word but crew’s line kept as it came', () => {
    const r = agyErrReader()
    const pieces = ['crew-agy-pid 4100\nwarn: slow disk\n', `${IDLE}\nmore output\n`, 'terminating 1 background task(s) on exit\nexit wo', 'rds']
    const read = pieces.map(p => r.feed(p))
    expect(read.map(p => p.idle)).toEqual([undefined, 1, undefined, undefined])
    expect(read.map(p => p.said).join('') + r.end()).toBe(`warn: slow disk\n${IDLE}\nmore output\nterminating 1 background task(s) on exit\nexit words`)
  })

  test("only the first line can be crew's: a pid line later is agy's own words, never a pid", () => {
    const r = agyErrReader()
    expect(r.feed('agy: starting\ncrew-agy-pid 4242\n')).toEqual({ said: 'agy: starting\ncrew-agy-pid 4242\n' })
    const late = agyErrReader()
    expect(late.feed('crew-agy-pid 4100\n')).toEqual({ said: '', pid: 4100 })
    expect(late.feed('crew-agy-pid 1234\n')).toEqual({ said: 'crew-agy-pid 1234\n' })
  })

  test('what is left at the end is said, unless it is crew’s pid line with no line end', () => {
    const r = agyErrReader()
    r.feed('crew-agy-pid 4100\n')
    r.feed('error: no network')
    expect(r.end()).toBe('error: no network')
    const pidOnly = agyErrReader()
    pidOnly.feed('crew-agy-pid 4100')
    expect(pidOnly.end()).toBe('')
  })

  test('a line too long to hold is said as it came, with no line read from it', () => {
    const r = agyErrReader()
    const long = 'x'.repeat(9_000)
    expect(r.feed(long)).toEqual({ said: long })
    expect(r.feed('crew-agy-pid 4100\n')).toEqual({ said: 'crew-agy-pid 4100\n' })
  })
})

/** agy's result line, at its print timeout while it waited on a background command (samples/idle-printtimeout.jsonl), its fields as a test sets them. */
const timedOut = (o: { response: string; reason?: string; error?: string }): string =>
  [
    JSON.stringify({ event: 'init', conversation_id: 'c-7', init: { model: 'gemini', cwd: '/w', tools: [], permission_mode: 'accept-edits' } }),
    JSON.stringify({ event: 'step_update', step_update: { conversation_id: 'c-7', step_index: 2, state: 'ACTIVE', step_type: 'tool', tool_name: 'run_command', tool_info: { name: 'run_command', parameters: { CommandLine: "sh -c 'cat; echo probe'" } } } }),
    JSON.stringify({ event: 'step_update', step_update: { conversation_id: 'c-7', step_index: 3, state: 'DONE', step_type: 'agent_response', text_delta: o.response } }),
    JSON.stringify({
      event: 'result',
      result: {
        conversation_id: 'c-7',
        status: 'ERROR',
        response: o.response,
        error: o.error ?? "print timeout after 45s while the agent was waiting on 1 background task(s); the response may be incomplete; terminated c-7/task-2 (sh -c 'cat; echo probe', running 38s)",
        num_turns: 1,
        usage: { input_tokens: 13362, output_tokens: 389, thinking_tokens: 335, cache_read_tokens: 8698, total_tokens: 13751 },
        finished_reason: o.reason ?? 'print_timeout',
      },
    }),
  ].join('\n')

describe('a run agy ended at its print timeout while it waited on background commands', () => {
  const ANSWER = { report: '審查做完了', actions: [] }

  test('its answer is the answer, as a SUCCESS’s: no failure', () => {
    const end = readAgyEvents(timedOut({ response: `\`\`\`json\n${JSON.stringify(ANSWER)}\n\`\`\`` }))
    expect(end.output).toEqual(ANSWER)
    expect(end.failed).toBeUndefined()
    expect(end.status).toBe('ERROR')
    expect(end.thread).toBe('c-7')
    expect(agyFailureOf(end)).toBeUndefined()
    // An answer crew cannot read is unread, to be asked again, as a SUCCESS's.
    const unread = readAgyEvents(timedOut({ response: 'DONE\n' }))
    expect(unread.unread).toBe('DONE')
    expect(unread.failed).toBeUndefined()
  })

  test('with no answer it failed; so did one agy ended any other way, or a timeout that names no background task', () => {
    const empty = readAgyEvents(timedOut({ response: '' }))
    expect(empty.output).toBeUndefined()
    expect(empty.failed).toMatch(/^print timeout after 45s while the agent was waiting on 1 background task/)
    expect(agyFailureOf(empty)?.kind).toBe('failed')
    // Ending agy itself: its answer gone, and failed even if it had one.
    for (const response of ['', `\`\`\`json\n${JSON.stringify(ANSWER)}\n\`\`\``]) {
      const cut = readAgyEvents(timedOut({ response, reason: 'interrupted', error: 'interrupted' }))
      expect(cut.output).toBeUndefined()
      expect(cut.failed).toBe('interrupted')
    }
    const plain = readAgyEvents(timedOut({ response: JSON.stringify(ANSWER), error: 'print timeout after 45s' }))
    expect(plain.output).toBeUndefined()
    expect(plain.failed).toBe('print timeout after 45s')
  })

  test('the print timeout is still four hours: crew ends what keeps agy waiting a minute after its model is done', () => {
    expect(AGY_PRINT_TIMEOUT_S).toBe(4 * 3_600)
    expect(AGY_IDLE_GRACE_MS).toBe(60_000)
  })
})

describe("what every role on Antigravity is told of its commands", () => {
  test('the full-stack and a role that only reads: no command waits on input, quotes right, every command ends, none left in the background', () => {
    for (const card of [agyCard('fullstack', VIEWS), agyCard('qa', VIEWS), agyCard('pm', VIEWS)]) expect(card).toContain(AGY_COMMANDS_SAID)
    expect(AGY_COMMANDS_SAID).toMatch(/沒有終端機/)
    expect(AGY_COMMANDS_SAID).toMatch(/沒有輸入可以讀/)
    expect(AGY_COMMANDS_SAID).toMatch(/沒有檔名的 `cat`/)
    expect(AGY_COMMANDS_SAID).toMatch(/引號要寫對（雙引號裡的 `\$變數` 會先被外層 shell 換掉）/)
    expect(AGY_COMMANDS_SAID).toMatch(/每個指令都要會自己結束，回答之前不要留著還在跑的背景指令/)
  })
})
