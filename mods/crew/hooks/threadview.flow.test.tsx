import { describe, expect, test } from 'claude-code/testing'

import { estimateTokens } from './memory'
import { command, done, ROOT, SPLIT, start, world, write } from './world'

/** thread_read within a limit of tokens: a role woken to read a long thread does not spend its context on it. */

describe('crew thread_read', () => {
  test('a long thread comes back within 10K tokens, the newest message in it and the file named', async ($, on) => {
    const w = world($, on)
    await start($)
    await $.command.run(command('start docs/PRD.md'))
    await write($, 'a-pm-1', SPLIT)
    await done($, 'a-pm-1', '拆成 2 個功能、2 條驗收條件')
    const long = '請照這條驗收條件補上取消後到期前仍可使用的情境與步驟。'.repeat(60)
    for (let i = 1; i <= 8; i += 1) {
      await $.tool.call({ tool: 'mcp__crew__thread_post', tool_use_id: `t-post-${i}`, agentId: 'a-pm-1', item: 'AC-002', to: 'qa', text: `第 ${i} 次說明：${long}` } as never)
    }
    const thread = await $.tool.call({ tool: 'mcp__crew__thread_read', tool_use_id: 't-read', agentId: 'a-pm-1', item: 'AC-002' } as never)
    const text = String((thread as { result: unknown }).result)
    expect(estimateTokens(text)).toBeLessThanOrEqual(10_000)
    expect(text).toContain('第 8 次說明：')
    // The file by its whole path: a full-stack reads from its own work folder, where `.crew/threads` is not this one.
    expect(text.split('\n')[0]).toContain(`全文在 ${ROOT}/.crew/threads/AC-002.jsonl：`)
    expect(w.disk.get(`${ROOT}/.crew/threads/AC-002.jsonl`)).toContain('第 1 次說明：')
  })
})
