import type { PromptOrigin, RenderPropsOf } from 'claude-code'
import { describe, expect, test } from 'claude-code/testing'

import { renderBoard, type Tracker } from './board'
import { estimateTokens } from './memory'
import { accepted, build, command, designed, done, PLAN, ROOT, SPLIT, start, world, write } from './world'

describe('crew, PM and QA', () => {
  test('registers its tools and its roles when the session starts', async ($, on) => {
    const w = world($, on)
    await start($)
    expect(w.registered.tools).toEqual(['board_read', 'board_write', 'thread_post', 'thread_read', 'ask_person', 'review_submit', 'check_report', 'app_setup', 'memory_save', 'memory_search', 'crew'])
    expect(w.registered.agents).toEqual(['pm', 'qa', 'uiux', 'techlead', 'fullstack', 'checker', 'finder', 'runner'])
  })

  test('walks a PRD from split to every criterion covered', async ($, on) => {
    const w = world($, on)
    await start($)

    const started = await $.command.run(command('start docs/PRD.md'))
    expect(started.text).toMatch(/PM 正在拆 docs\/PRD\.md/)
    expect(w.spawned[0]).toMatchObject({ subagentType: 'crew:pm', model: 'sonnet' })
    // Unnamed, so a team-enabled session runs it as a background agent, not a teammate.
    expect(w.spawned[0]?.name).toBeUndefined()
    expect(w.spawned[0]?.prompt).toMatch(/docs\/PRD\.md/)
    expect(w.board()?.mode).toBe('local-only')
    expect(w.disk.get(`${ROOT}/.crew/.gitignore`)).toBe('usage/\nlog/\nwork/\nruns/\ncodex/\nshelved/\ndesigns/*/index.html\ndesigns/*/web.html\ndesigns/*/data.json\ndesigns/*/prd.json\nqa-shots/\ndesigns/*/checks/\ndesigns/*/acceptance.json\ntrails/\nuploads/\nsession.json\nwriter.json\nhelm/\n')

    const wrote = await write($, 'a-pm-1', SPLIT)
    expect(String(wrote.result)).toMatch(/已寫入：PRD-001、PRD-002、AC-001、AC-002/)
    await done($, 'a-pm-1')
    expect(w.spawned[1]).toMatchObject({ subagentType: 'crew:qa', model: 'sonnet' })

    await write($, 'a-qa-2', [{ op: 'add_test_case', criteria: ['AC-001'], title: '選月繳', steps: ['選月繳'], expected: '扣款成功' }])
    await done($, 'a-qa-2')
    expect(w.sent.at(-1)?.to).toBe('a-pm-1')
    expect(w.sent.at(-1)?.text).toMatch(/AC-002 取消後仍可使用到期末/)
    expect(w.disk.get(`${ROOT}/.crew/threads/AC-002.jsonl`)).toMatch(/AC-002/)

    await $.tool.call({ tool: 'mcp__crew__thread_post', tool_use_id: 't-post', agentId: 'a-pm-1', item: 'AC-002', to: 'qa', text: '要做：取消後到期前登入仍可使用' } as never)
    await done($, 'a-pm-1')
    expect(w.sent.at(-1)?.to).toBe('a-qa-2')
    const thread = await $.tool.call({ tool: 'mcp__crew__thread_read', tool_use_id: 't-read', agentId: 'a-qa-2', item: 'AC-002' } as never)
    expect(String((thread as { result: unknown }).result)).toMatch(/pm → qa：要做/)

    await write($, 'a-qa-2', [{ op: 'add_test_case', criteria: ['AC-002'], title: '取消後仍可用', steps: ['取消', '登入'], expected: '可以使用' }])
    await done($, 'a-qa-2')
    // Every criterion tested: the designer designs each feature, and the person approves the designs.
    expect(w.spawned[2]).toMatchObject({ subagentType: 'crew:uiux', model: 'fable' })
    await designed($)
    // Every design approved: the tech lead breaks the criteria into tasks.
    expect(w.spawned[3]).toMatchObject({ subagentType: 'crew:techlead', model: 'sonnet' })
    expect(w.spawned[3]?.prompt).toMatch(/2 條驗收條件[\s\S]*add_task/)
    await write($, 'a-techlead-4', PLAN)
    await done($, 'a-techlead-4')
    // Every criterion planned: the full-stack builds the tasks, one at a time.
    expect(w.spawned[4]).toMatchObject({ subagentType: 'crew:fullstack', model: 'sonnet' })
    expect(w.spawned[4]?.prompt).toMatch(/TASK-001[\s\S]*工作目錄：\/repo\/\.crew\/work\/prd（分支 crew\/prd）/)
    await build($)
    // Built and tested: QA hands each feature over and the person passes it; the pass is said after the finish.
    await accepted($)
    expect(w.toasts.find(t => /crew 完成/.test(t))).toMatch(/G4 2\/2[\s\S]*G3 2\/2[\s\S]*G5 2\/2/)

    const tracker = w.board()
    expect(tracker?.prd_items.flatMap(i => i.test_cases.map(c => c.id))).toEqual(['TC-001', 'TC-002'])
    expect(tracker?.summary).toMatchObject({ total_prds: 2, total_test_cases: 2 })
  })

  test('counts as done only what moves progress: a feature’s first criterion, a criterion’s first test case', async ($, on) => {
    world($, on)
    await start($)
    await $.command.run(command('start docs/PRD.md'))
    await write($, 'a-pm-1', SPLIT)
    await done($, 'a-pm-1')
    await write($, 'a-qa-2', [
      { op: 'add_test_case', criteria: ['AC-001'], title: '選月繳', steps: ['s'], expected: 'e' },
      { op: 'add_test_case', criteria: ['AC-001'], title: '選月繳，餘額不足', steps: ['s'], expected: 'e' },
    ])
    const status = await $.command.run(command('status'))
    // The PRD's requirement, two features with criteria, one criterion with a test case; two designs, two criteria to plan, two cases to run.
    expect(status.text).toMatch(/進度 36%（4\/11）/)
    const ui = await $.ui.mount({
      plugin: 'crew',
      surface: 'terminal',
      component: 'Pane',
      requestId: 'crew',
      props: { title: 'Crew', isFocused: true, bodyColumns: 100, placement: 'dock', scroll: { offset: 0, bodyRows: 60 } } as unknown as RenderPropsOf['Pane'],
    })
    const text = (await ui.findAll({ type: 'Text' })).map(t => t.text).join('\n')
    expect(text).toMatch(/今天完成 3 項/)
  })

  test('wakes the PM for a question QA left in a thread, and counts each role’s wakes', async ($, on) => {
    const w = world($, on)
    await start($)
    await $.command.run(command('start docs/PRD.md'))
    await write($, 'a-pm-1', SPLIT)
    await done($, 'a-pm-1')
    await write($, 'a-qa-2', [{ op: 'add_test_case', criteria: ['AC-001', 'AC-002'], title: '全部', steps: ['s'], expected: 'e' }])
    await $.tool.call({ tool: 'mcp__crew__thread_post', tool_use_id: 't-q', agentId: 'a-qa-2', item: 'AC-002', to: 'pm', text: '到期日用哪個時區？' } as never)
    await done($, 'a-qa-2')
    expect(w.sent.at(-1)).toMatchObject({ to: 'a-pm-1' })
    expect(w.sent.at(-1)?.text).toMatch(/AC-002[\s\S]*thread_read/)
    const status = await $.command.run(command('status'))
    expect(status.text).toMatch(/confirming/)

    await done($, 'a-pm-1')
    expect((await $.command.run(command('status'))).text).toMatch(/designing/)
    await designed($)
    expect((await $.command.run(command('status'))).text).toMatch(/planning/)
    await write($, 'a-techlead-4', PLAN)
    await done($, 'a-techlead-4')
    await build($)
    // Built and tested: QA hands each feature over and the person passes it.
    await accepted($)
    const after = await $.command.run(command('status'))
    expect(after.text).toMatch(/done/)
    const usage = JSON.parse(w.disk.get(`${ROOT}/.crew/usage/2026-10-15.json`) ?? '{}') as { usage: Record<string, { wakes: number }> }
    expect([usage.usage.pm?.wakes, usage.usage.qa?.wakes]).toEqual([2, 1])
  })

  test('starts the role again with the message when it cannot be woken', async ($, on) => {
    const w = world($, on, { deliver: false })
    await start($)
    await $.command.run(command('start docs/PRD.md'))
    await write($, 'a-pm-1', SPLIT)
    await done($, 'a-pm-1')
    await write($, 'a-qa-2', [{ op: 'add_test_case', criteria: ['AC-001'], title: '選月繳', steps: ['s'], expected: 'e' }])
    await done($, 'a-qa-2')
    expect(w.spawned).toHaveLength(3)
    expect(w.spawned[2]).toMatchObject({ subagentType: 'crew:pm' })
    expect(w.spawned[2]?.prompt).toMatch(/^crew 幫你換了新的 context（原本的對話叫不醒[\s\S]*## 目前狀況\n[\s\S]*還沒有：AC-002[\s\S]*## 這次的工作\n[\s\S]*AC-002 取消後仍可使用到期末/)
  })

  test('hides the roles from the main model only', async ($, on) => {
    world($, on)
    await start($)
    const offer = await $.agent.offer({ agent: 'crew:pm', description: 'crew PM', source: 'plugin', provider: { plugin: 'crew', tier: 'user' } } as never)
    expect((offer as { isOffered: boolean }).isOffered).toBe(false)
    // QA in a terminal too: crew alone starts it.
    const runner = await $.agent.offer({ agent: 'crew:runner', description: 'crew QA in a terminal', source: 'plugin', provider: { plugin: 'crew', tier: 'user' } } as never)
    expect((runner as { isOffered: boolean }).isOffered).toBe(false)
  })

  test('lists the questions already waiting for the person when a role reads the board', async ($, on) => {
    world($, on)
    await start($)
    await $.command.run(command('start docs/PRD.md'))
    await write($, 'a-pm-1', SPLIT)
    await $.tool.call({ tool: 'mcp__crew__ask_person', tool_use_id: 't-ask', agentId: 'a-pm-1', question: '超過 100 字怎麼處理？' } as never)
    const read = await $.tool.call({ tool: 'mcp__crew__board_read', tool_use_id: 't-read', agentId: 'a-pm-1' } as never)
    expect(String((read as { result: unknown }).result)).toMatch(/等使用者回答[\s\S]*Q-01 超過 100 字怎麼處理？/)
  })

  test('lists a board too big to read whole one line a feature, and still reads one feature whole', async ($, on) => {
    world($, on)
    await start($)
    await $.command.run(command('start docs/PRD.md'))
    await write($, 'a-pm-1', SPLIT)
    const read = async (feature?: string): Promise<string> =>
      String(((await $.tool.call({ tool: 'mcp__crew__board_read', tool_use_id: `t-${feature ?? 'all'}`, agentId: 'a-pm-1', ...(feature === undefined ? {} : { feature }) } as never)) as { result: unknown }).result)
    // A small board is read whole, as before.
    expect(await read()).toMatch(/^PRD-001 [\s\S]*AC-001 [\s\S]*PRD-002 [\s\S]*AC-002 /)
    // 40 long criteria on PRD-001: about 13K tokens, past the 10K one output should hold.
    const long = '取消訂閱之後到期末之前仍然可以登入並使用全部的付費功能，'.repeat(10)
    await write($, 'a-pm-1', Array.from({ length: 40 }, (_, i) => ({ op: 'add_criterion', feature: 'PRD-001', text: `第 ${i + 1} 條：${long}` })))
    await $.tool.call({ tool: 'mcp__crew__ask_person', tool_use_id: 't-ask', agentId: 'a-pm-1', question: '超過 100 字怎麼處理？' } as never)
    const all = await read()
    expect(all).toMatch(/^看板整份約 1\dK token，太大，這裡只列功能（2 個功能，這份 PRD 的 2 個）：[\s\S]*用 board_read 帶 feature/)
    expect(all).toMatch(/\nPRD-001 .* · 驗收條件 41 · test case 0\n/)
    expect(all.includes(long)).toBe(false)
    // The questions waiting for the person are listed all the same.
    expect(all).toMatch(/等使用者回答[\s\S]*Q-01 超過 100 字怎麼處理？/)
    const one = await read('PRD-001')
    expect(one).toMatch(/^PRD-001 /)
    expect(one).toContain(`第 40 條：${long}`)
    expect(one).not.toMatch(/看板整份約/)
    // A criterion's id, as the prompts give, reads the feature holding it.
    const held = await read('AC-002')
    expect(held).toMatch(/^AC-002 在 PRD-002，以下是這個功能。\nPRD-002 /)
    expect(held.includes(long)).toBe(false)
    // A blank feature is none: the list, as when it is left out.
    expect(await read('  ')).toMatch(/^看板整份約/)
  })

  test('counts the questions it lists in what one read would cost', async ($, on) => {
    const w = world($, on)
    await start($)
    await $.command.run(command('start docs/PRD.md'))
    await write($, 'a-pm-1', SPLIT)
    const read = async (): Promise<string> => String(((await $.tool.call({ tool: 'mcp__crew__board_read', tool_use_id: 't-all', agentId: 'a-pm-1' } as never)) as { result: unknown }).result)
    const long = '取消訂閱之後到期末之前仍然可以登入並使用全部的付費功能，'.repeat(10)
    // The board alone just under 10K tokens.
    for (let n = 1; estimateTokens(renderBoard(w.board() as Tracker)) < 9_000; n++) await write($, 'a-pm-1', [{ op: 'add_criterion', feature: 'PRD-001', text: `第 ${n} 條：${long}` }])
    expect(estimateTokens(renderBoard(w.board() as Tracker))).toBeLessThan(9_600)
    expect(await read()).toMatch(/^PRD-001 /)
    // Six questions of about 200 tokens each take what one read would send past it.
    for (let n = 1; n <= 6; n++) await $.tool.call({ tool: 'mcp__crew__ask_person', tool_use_id: `t-ask-${n}`, agentId: 'a-pm-1', question: `第 ${n} 題：${'超過一百字的訂閱說明要怎麼處理，要截斷還是換行，還是整段放進說明頁，'.repeat(6)}` } as never)
    const all = await read()
    expect(all).toMatch(/^看板整份約 1\dK token/)
    expect(all).toMatch(/等使用者回答[\s\S]*Q-06 第 6 題/)
  })

  test('gives test cases’ steps and expected results by their ids, which a feature’s read only names', async ($, on) => {
    world($, on)
    await start($)
    await $.command.run(command('start docs/PRD.md'))
    await write($, 'a-pm-1', SPLIT)
    await done($, 'a-pm-1')
    await write($, 'a-qa-2', [
      { op: 'add_test_case', criteria: ['AC-001'], title: '選月繳', steps: ['打開方案頁', '選月繳'], expected: '扣款成功', fixture: '測試信用卡' },
      { op: 'add_test_case', criteria: ['AC-002'], title: '取消後仍可用', steps: ['取消', '登入'], expected: '可以使用' },
    ])
    const read = async (feature: string): Promise<string> =>
      String(((await $.tool.call({ tool: 'mcp__crew__board_read', tool_use_id: `t-${feature}`, agentId: 'a-qa-2', feature } as never)) as { result: unknown }).result)
    expect(await read('TC-001、TC-002')).toBe(
      'TC-001 選月繳（PRD-001 的 test case，覆蓋 AC-001）\n  測試資料：測試信用卡\n  步驟：\n    1. 打開方案頁\n    2. 選月繳\n  預期結果：扣款成功\n' +
        'TC-002 取消後仍可用（PRD-002 的 test case，覆蓋 AC-002）\n  步驟：\n    1. 取消\n    2. 登入\n  預期結果：可以使用',
    )
    // A feature's read names its test cases, and says how to read their steps.
    const one = await read('PRD-001')
    expect(one).toMatch(/AC-001 [^\n]* ← TC-001[\s\S]*\n  test case 的標題、步驟和預期結果：board_read 的 feature 填 test case 編號（可以用逗號一次填好幾個）/)
    expect(one).not.toMatch(/打開方案頁/)
    // An id on no feature is said to be on no feature.
    expect(await read('AC-999')).toMatch(/^找不到 AC-999：看板上沒有這個功能、驗收條件、test case、任務或設計稿/)
    // Of several, the one mistyped is named, and an id that is not a test case's is read on its own.
    expect(await read('TC-001, TC-009')).toMatch(/^找不到 TC-009：看板上沒有這個編號的/)
    expect(await read('TC-001, AC-001')).toMatch(/^AC-001 不是 test case：一次填好幾個編號只能都是 test case/)
    // One id with a comma after it is that id.
    expect(await read('AC-001,')).toMatch(/^AC-001 在 PRD-001，以下是這個功能。\nPRD-001 /)
  })

  test('gives a feature read by one of its task ids with the other tasks in short', async ($, on) => {
    world($, on)
    await start($)
    await $.command.run(command('start docs/PRD.md'))
    await write($, 'a-pm-1', SPLIT)
    await done($, 'a-pm-1')
    await write($, 'a-qa-2', [{ op: 'add_test_case', criteria: ['AC-001', 'AC-002'], title: 't', steps: ['s'], expected: 'e' }])
    await done($, 'a-qa-2')
    await designed($)
    const LONG = '照設計稿 SCR-001。\n1. 先接好付款閘道的扣款通知，收到就更新會員狀態\n2. 扣款失敗時寫進失敗紀錄表，讓客服查得到'
    await write($, 'a-techlead-4', [
      { op: 'add_task', feature: 'PRD-001', criteria: ['AC-001'], title: '扣款', detail: LONG, size: 'M' },
      { op: 'add_task', feature: 'PRD-001', criteria: ['AC-001'], title: '方案頁', detail: '畫面照設計稿', size: 'S' },
    ])
    const read = async (feature: string): Promise<string> =>
      String(((await $.tool.call({ tool: 'mcp__crew__board_read', tool_use_id: `t-${feature}`, agentId: 'a-techlead-4', feature } as never)) as { result: unknown }).result)
    const whole = await read('PRD-001')
    expect(whole).toContain(`任務 TASK-001 扣款（M）← AC-001：${LONG}`)
    const byTask = await read('TASK-002')
    expect(byTask).toMatch(/^TASK-002 在 PRD-001，以下是這個功能。\n/)
    expect(byTask).toContain('任務 TASK-001 扣款（M）← AC-001：照設計稿 SCR-001。 1. 先接好付款閘道的扣款通知，收到就更新會員狀態 2. 扣款失敗時寫進失敗紀錄表，讓客服查…')
    expect(byTask).not.toContain('讓客服查得到')
    expect(byTask).toContain('任務 TASK-002 方案頁（S）← AC-001：畫面照設計稿')
    expect(byTask).toContain('（跟 TASK-002 無關的任務只列簡短版')
  })

  test('gives as many test cases as one output holds, naming the rest to read next', async ($, on) => {
    world($, on)
    await start($)
    await $.command.run(command('start docs/PRD.md'))
    await write($, 'a-pm-1', SPLIT)
    await done($, 'a-pm-1')
    const steps = Array.from({ length: 6 }, (_, n) => `第 ${n + 1} 步：打開方案頁，選月繳，填入測試信用卡號碼，確認扣款金額與到期日都對，再回到首頁看會員狀態`)
    await write($, 'a-qa-2', Array.from({ length: 40 }, (_, n) => ({ op: 'add_test_case', criteria: ['AC-001'], title: `第 ${n + 1} 種付款`, steps, expected: '扣款成功，會員狀態改為月繳，到期日是下個月同一天' })))
    const read = async (feature: string): Promise<string> =>
      String(((await $.tool.call({ tool: 'mcp__crew__board_read', tool_use_id: `t-${feature.length}`, agentId: 'a-qa-2', feature } as never)) as { result: unknown }).result)
    // Questions waiting for the person come after the test cases, within the same 10K.
    for (let n = 1; n <= 6; n++) await $.tool.call({ tool: 'mcp__crew__ask_person', tool_use_id: `t-ask-${n}`, agentId: 'a-qa-2', question: `第 ${n} 題：${'付款失敗時要退回方案頁還是留在付款頁，錯誤訊息要怎麼寫，要不要讓使用者換一張卡，'.repeat(6)}` } as never)
    const ids = Array.from({ length: 40 }, (_, n) => `TC-${String(n + 1).padStart(3, '0')}`)
    const first = await read(ids.join(','))
    expect(estimateTokens(first)).toBeLessThanOrEqual(10_000)
    expect(estimateTokens(first)).toBeGreaterThan(9_000)
    expect(first).toMatch(/\n\n等使用者回答的問題（不要重複問）：\n- Q-01 [\s\S]*- Q-06 第 6 題[^\n]*$/)
    const note = first.match(/還有 (\d+) 個 test case 這次沒有列（一次讀太多）：([^。]+)。要看再用 board_read 讀，feature 填這些編號。\n\n等使用者回答的問題/)
    expect(note).not.toBeNull()
    const rest = (note?.[2] ?? '').split('、')
    expect(rest.length).toBe(Number(note?.[1]))
    // Those given and those named make all forty, each once and in order.
    const given = [...first.matchAll(/^(TC-\d{3}) 第 \d+ 種付款/gm)].map(m => m[1])
    expect([...given, ...rest]).toEqual(ids)
    expect(given.length).toBeGreaterThan(0)
    const next = await read(rest.join('、'))
    expect([...next.matchAll(/^(TC-\d{3}) 第 \d+ 種付款/gm)].map(m => m[1])).toEqual(rest)
    expect(next).not.toMatch(/還有 \d+ 個 test case 這次沒有列/)
  })

  test('a Codex role reads test cases’ steps and expected results from a file of their own', async ($, on) => {
    const w = world($, on)
    w.store.set(`settings:${ROOT}`, { agents: 1, engines: { uiux: { engine: 'codex' } } })
    Object.assign(w.codexCli, { version: '0.162.1', models: JSON.stringify({ models: [{ slug: 'gpt-6.1-terra', display_name: 'GPT-6.1 Terra', visibility: 'list' }] }) })
    await start($)
    await $.command.run(command('start docs/PRD.md'))
    await write($, 'a-pm-1', SPLIT)
    await done($, 'a-pm-1')
    await write($, 'a-qa-2', [
      { op: 'add_test_case', criteria: ['AC-001'], title: '選月繳', steps: ['打開方案頁', '選月繳'], expected: '扣款成功' },
      { op: 'add_test_case', criteria: ['AC-002'], title: '取消後仍可用', steps: ['取消', '登入'], expected: '可以使用' },
    ])
    await done($, 'a-qa-2')
    for (let i = 0; i < 10; i++) await w.clock.advance(1_000)
    const exec = w.app.starts.find(s => s.argv[0] === 'codex' && s.argv.includes('exec'))
    expect(exec?.argv.join(' ')).toContain(`test case 的步驟和預期結果在 ${ROOT}/.crew/codex/cases.md`)
    expect(w.disk.get(`${ROOT}/.crew/codex/cases.md`)).toMatch(/^TC-001 選月繳（PRD-001 的 test case，覆蓋 AC-001）\n  步驟：\n    1. 打開方案頁\n    2. 選月繳\n  預期結果：扣款成功\nTC-002 /)
  })

  test('takes a role’s completion notice at the mailbox, before it becomes a prompt', async ($, on) => {
    world($, on)
    on('session.receive', (_$, e) => ({ text: e.text }))
    await start($)
    await $.command.run(command('start docs/PRD.md'))
    const r = await $.session.receive({ text: '<task-notification><task-id>a-pm-1</task-id></task-notification>', origin: { kind: 'task-notification' } } as never)
    expect(typeof (r as { consumed?: string }).consumed).toBe('string')
  })

  test('keeps each role to its own kind of change', async ($, on) => {
    world($, on)
    await start($)
    await $.command.run(command('start docs/PRD.md'))
    await write($, 'a-pm-1', SPLIT)
    await done($, 'a-pm-1')
    const r = await write($, 'a-qa-2', [{ op: 'add_feature', title: '偷加功能', summary: '' }])
    expect(String(r.result)).toMatch(/沒有生效[\s\S]*QA 不能做 add_feature/)
  })

  test('tells a role what is wrong with ops it wrote', async ($, on) => {
    world($, on)
    await start($)
    await $.command.run(command('start docs/PRD.md'))
    const r = await write($, 'a-pm-1', [{ op: 'add_criterion', feature: 'PRD-001' }])
    expect(String(r.result)).toMatch(/第 1 筆 add_criterion 缺少 text/)
  })

  test('drops a role’s completion notice so the main conversation is not woken', async ($, on) => {
    world($, on)
    await start($)
    await $.command.run(command('start docs/PRD.md'))
    // As Claude Code 2.1.308 does: the notice first, then the run's end.
    const early = $.prompt.submit({ text: '<task-notification><task-id>a-pm-1</task-id></task-notification>', wait: false, origin: { kind: 'task-notification' } as PromptOrigin, isMeta: true })
    await done($, 'a-pm-1')
    const r = await early
    expect((r as { drop?: string }).drop).toBe('crew：PM 的回報已收進面板，不用大腦處理')
    const other = await $.prompt.submit({ text: '<task-notification><task-id>a-other</task-id></task-notification>', wait: false, origin: { kind: 'task-notification' } as PromptOrigin, isMeta: true })
    expect(other.drop).toBeUndefined()
  })

  test('keeps a role’s team-mailbox message from the main conversation, and lets others through', async ($, on) => {
    world($, on)
    on('session.receive', (_$, e) => ({ text: e.text }))
    await start($)
    const fromCrew = await $.session.receive({ text: 'QA 寫完了 26 個 test case', origin: { kind: 'peer', teammate: 'crew-qa', isVerified: true } } as never)
    expect(typeof (fromCrew as { consumed?: string }).consumed).toBe('string')
    const fromOther = await $.session.receive({ text: 'hello', origin: { kind: 'peer', teammate: 'researcher', isVerified: true } } as never)
    expect((fromOther as { consumed?: string }).consumed).toBeUndefined()
    const toAgent = await $.session.receive({ text: 'x', origin: { kind: 'peer', teammate: 'crew-pm', isVerified: true }, agentId: 'a-qa-2' } as never)
    expect((toAgent as { consumed?: string }).consumed).toBeUndefined()
  })

  test('drops a peer prompt that names a crew role', async ($, on) => {
    world($, on)
    await start($)
    const r = await $.prompt.submit({ text: 'Message from @crew-qa: done', wait: false, origin: { kind: 'peer' } as PromptOrigin })
    expect(typeof (r as { drop?: string }).drop).toBe('string')
    const other = await $.prompt.submit({ text: 'Message from @researcher: done', wait: false, origin: { kind: 'peer' } as PromptOrigin })
    expect((other as { drop?: string }).drop).toBeUndefined()
  })

  test('passes a question to the person and their answer back to the role', async ($, on) => {
    const w = world($, on)
    await start($)
    await $.command.run(command('start docs/PRD.md'))
    const asked = await $.tool.call({ tool: 'mcp__crew__ask_person', tool_use_id: 't-ask', agentId: 'a-pm-1', question: '年繳要不要做？', item: 'PRD-001' } as never)
    expect(String((asked as { result: unknown }).result)).toMatch(/Q-01/)
    expect(w.toasts.at(-1)).toMatch(/有一件事等你決定（Q-01），待你決定頁更新後在「待你決定」按［開待你決定頁］/)

    const status = await $.command.run(command('status'))
    expect(status.text).toMatch(/待你決定 1/)

    const answered = await $.command.run(command('answer Q-01 這一版不做年繳'))
    expect(answered.text).toMatch(/轉給 PM/)
    expect(w.sent.at(-1)).toMatchObject({ to: 'a-pm-1' })
    expect(w.sent.at(-1)?.text).toMatch(/年繳要不要做？[\s\S]*這一版不做年繳/)

    const again = await $.command.run(command('answer Q-01 再答一次'))
    expect(again.text).toMatch(/用法/)
  })

  test('draws the pane and the line above the prompt from the real board', async ($, on) => {
    world($, on)
    await start($)
    await $.command.run(command('start docs/PRD.md'))
    await write($, 'a-pm-1', SPLIT)
    for (const surface of ['terminal', 'desktop'] as const) {
      const ui = await $.ui.mount({
        plugin: 'crew',
        surface,
        component: 'Pane',
        requestId: 'crew',
        props: { title: 'Crew', isFocused: true, bodyColumns: 100, placement: 'dock', scroll: { offset: 0, bodyRows: 60 } } as unknown as RenderPropsOf['Pane'],
      })
      const text = (await ui.findAll({ type: 'Text' })).map(t => t.text).join('\n')
      // The real board, not the design preview: no preview label, and the designer's row is a real one.
      expect(text).not.toMatch(/（設計稿）|示意資料/)
      expect(text).toMatch(/整體進度/)
      expect(text).toMatch(/UI\/UX\n待命/)
      expect(await ui.find({ key: 'gate-G1' })).toBeDefined()
      await ui.unmount()
    }
    const band = await $.ui.mount({
      plugin: 'crew',
      surface: 'terminal',
      component: 'AbovePrompt',
      props: { hasSurvey: false, isWorking: false, maxRows: 2, bodyColumns: 140 } as unknown as RenderPropsOf['AbovePrompt'],
    })
    const line = (await band.findAll({ type: 'Text' })).map(t => t.text).join('')
    expect(line).toMatch(/^crew │ 進度/)
  })

  test('draws a role’s words and a kept run with colour codes in them, the codes left out', async ($, on) => {
    const w = world($, on)
    await start($)
    await $.command.run(command('start docs/PRD.md'))
    await write($, 'a-pm-1', SPLIT)
    // What a role ran prints colour codes and the odd bell; a pane refuses a text that holds one, and draws nothing at all.
    await done($, 'a-pm-1', 'npm test：\u001b[32m✓ 3 passed\u001b[0m\u0007\t完成')
    w.disk.set(`${ROOT}/.crew/log/runs/pm.jsonl`, `${JSON.stringify({ t: 1, engine: 'claude', prompt: '拆 \u001b]8;;https://x\u0007PRD\u001b]8;;\u0007', steps: [{ kind: 'command', text: 'npm run dev', output: '--> GET /api/v1/nav-alerts \u001b[32m200\u001b[39m 12ms\r\n\u001b[1mready\u001b[22m' }], report: '好了\u001b[0m' })}\n`)
    const ui = await $.ui.mount({
      plugin: 'crew',
      surface: 'terminal',
      component: 'Pane',
      requestId: 'crew',
      props: { title: 'Crew', isFocused: true, bodyColumns: 120, placement: 'dock', scroll: { offset: 0, bodyRows: 80 } } as unknown as RenderPropsOf['Pane'],
    })
    await ui.press({ key: 'detail-pm' })
    let text = (await ui.findAll({ type: 'Text' })).map(t => t.text).join('\n')
    expect(text).toMatch(/npm test：✓ 3 passed {2}完成/)
    await ui.press({ key: 'run-pm' })
    text = (await ui.findAll({ type: 'Text' })).map(t => t.text).join('\n')
    expect(text).toMatch(/拆 PRD/)
    expect(text).toMatch(/--> GET \/api\/v1\/nav-alerts 200 12ms\nready/)
    expect(text).toMatch(/好了/)
    expect(text).not.toMatch(/[\u0000-\u0008\u000b-\u001f\u007f]/)
    await ui.unmount()
  })

  test('says what is missing when the PRD path is wrong or absent', async ($, on) => {
    world($, on)
    await start($)
    expect((await $.command.run(command('start'))).text).toMatch(/用法/)
    expect((await $.command.run(command('start docs/NOPE.md'))).text).toMatch(/找不到 docs\/NOPE\.md/)
  })
})
