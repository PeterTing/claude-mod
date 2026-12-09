/**
 * Cursor as a role's engine: the command crew runs, what it reads back from
 * cursor-agent's stream-json events, and why a run failed. Nothing here
 * touches the host; external.ts runs the command and hands the output back.
 *
 * Tried on cursor-agent 2026.12.02 (2026-12-02): run in crew's own home
 * (`HOME`), Cursor reads none of the person's own Cursor folder (their MCP
 * settings, rules and skills there), and is signed out until the person signs
 * in there once. Its sandbox without `--force` writes the workspace only:
 * `--force` lets a command run outside the sandbox, so crew never passes it. A
 * run still reads anything the person's account can, and reaches the network.
 *
 * Signed in, Cursor brings what belongs to the account into crew's home too
 * (2026-12-03): the account's user rules, and every plugin installed on it with
 * its skills, hooks and MCP servers, some of them already signed in (GitHub's,
 * with tools that push and merge). So crew's Cursor settings deny every MCP
 * tool (CURSOR_NO_MCP, checked before each run, written when missing): Cursor
 * refuses such a call before it runs ("Blocked by permissions configuration"),
 * and crew's watch still stops a run that reaches for a tool outside Cursor's
 * own.
 *
 * On macOS cursor-agent keeps its sign-in in the login keychain, which it
 * finds through `HOME`: crew's home has none, so a sign-in there could not be
 * saved, and macOS offered to reset the person's keychain (2026-12-03). With
 * AGENT_CLI_CREDENTIAL_STORE=file it keeps the sign-in in `.cursor/auth.json`
 * in crew's home instead, written readable by the person's account only.
 */

import type { CodexOutput, CodexUsage } from './codex'
import { isOutput } from './codex'
import { actionToolsOf, CODEX_GIT, threadsSaid, unwrittenSaid, type CodexViews } from './actions'
import type { RunStep } from './model'
import { AGENT_SPECS, TOOL_SPECS, type CrewRole } from './roles'
import { cursorLabel } from './router'

/** The cursor-agent version these flags and events were read on. */
export const CURSOR_TESTED = '2026.12.02-5c6ebdc'

/** crew's own home for Cursor, under the person's: its login there is crew's alone. */
export const CURSOR_HOME = '.claude/crew-engines/cursor/home'

/** Where Cursor's installer puts the command, under the person's home. */
export const CURSOR_BIN = '.local/bin/cursor-agent'

/** The Cursor model the routing table gives the full-stack (the 2026-12-02 evaluation): the one the plan includes that did every coding task. */
export const CURSOR_MODEL = 'composer-2.5'

/** Where crew's Cursor keeps its sign-in: a file in crew's home, never the person's keychain (see above). */
export const CURSOR_STORE = 'file'

/** crew's Cursor folder in crew's home: Cursor's settings and data, kept there for every run (cursorEnv). */
export const CURSOR_DIR = '.cursor'

/**
 * What every cursor-agent crew starts runs with: crew's home, the sign-in kept
 * in a file there, and Cursor's settings and data folders in crew's home too.
 * The host sets these over its own environment, and Cursor looks for its
 * settings in CURSOR_CONFIG_DIR, then XDG_CONFIG_HOME, before the home's
 * `.cursor`: either one set there would lead it to the person's own settings,
 * past CURSOR_NO_MCP. XDG_CONFIG_HOME itself is left as the host has it: on
 * Linux Cursor keeps its sign-in there when it is set, and the sign-in check,
 * CURSOR_LOGIN and every run then look in the same place.
 *
 * Cursor's own key and token variables are set empty: one the person exports
 * for their own scripts would sign crew's Cursor in to that account, past
 * crew's own sign-in, and every command the model runs would read it. Other
 * variables pass as the host has them: a project's tests may need them.
 */
export const cursorEnv = (home: string): Record<string, string> => ({
  HOME: home,
  AGENT_CLI_CREDENTIAL_STORE: CURSOR_STORE,
  CURSOR_CONFIG_DIR: `${home}/${CURSOR_DIR}`,
  CURSOR_DATA_DIR: `${home}/${CURSOR_DIR}`,
  GROK_BUILD_API_KEY: '',
  CURSOR_API_KEY: '',
  GROK_BUILD_AUTH_TOKEN: '',
  CURSOR_AUTH_TOKEN: '',
})

/**
 * The command, in the person's own words, that signs crew's Cursor in: the
 * folders and sign-in store every run uses (cursorEnv's, so the two cannot
 * drift apart), HOME last: in `A=… HOME=… cmd` a shell reads `$HOME` in each
 * assignment after HOME= as the value just set, not the person's home.
 */
export const CURSOR_LOGIN = `${Object.entries(cursorEnv(`$HOME/${CURSOR_HOME}`))
  .filter(([k, v]) => v !== '' && k !== 'HOME')
  .map(([k, v]) => (v.includes('$') ? `${k}="${v}"` : `${k}=${v}`))
  .join(' ')} HOME="$HOME/${CURSOR_HOME}" ~/${CURSOR_BIN} login`

/** crew's Cursor settings, under crew's home for Cursor: where CURSOR_CONFIG_DIR points every run. */
export const CURSOR_CONFIG = `${CURSOR_DIR}/cli-config.json`

/** The rule in crew's Cursor settings that denies every MCP tool, whatever server brings it (Cursor checks its deny list first). */
export const CURSOR_NO_MCP = 'Mcp(*:*)'

/** A deny entry Cursor reads as every server's every tool: it trims around the brackets and on each side of the colon, nowhere else. */
const ALL_MCP = /^\s*Mcp\s*\(\s*\*\s*:\s*\*\s*\)\s*$/

/**
 * crew's Cursor settings with every MCP tool denied: the text to write,
 * nothing when the rule is there already, or why crew cannot add it. No file
 * yet is a new one with the rule alone: Cursor fills in the rest, keeping it
 * (tried 2026-12-03).
 */
export const cursorNoMcp = (text: string | undefined): { text?: string; bad?: string } => {
  const write = (c: Record<string, unknown>): { text: string } => ({ text: `${JSON.stringify(c, null, 2)}\n` })
  if (text === undefined) return write({ version: 1, permissions: { allow: [], deny: [CURSOR_NO_MCP] } })
  let config: unknown
  try {
    config = JSON.parse(text)
  } catch {
    return { bad: '設定檔不是 JSON' }
  }
  const isObject = (x: unknown): x is Record<string, unknown> => typeof x === 'object' && x !== null && !Array.isArray(x)
  if (!isObject(config)) return { bad: '設定檔不是一個物件' }
  const permissions = config.permissions ?? {}
  if (!isObject(permissions)) return { bad: 'permissions 不是一個物件' }
  const deny = permissions.deny ?? []
  if (!Array.isArray(deny)) return { bad: 'permissions.deny 不是清單' }
  if (deny.some(d => typeof d === 'string' && ALL_MCP.test(d))) return {}
  return write({ ...config, permissions: { allow: [], ...permissions, deny: [...deny, CURSOR_NO_MCP] } })
}

export type CursorRun = {
  bin: string
  model: string
  /** The full-stack writes its workspace in Cursor's sandbox; every other role only reads (`--mode ask`). */
  writes: boolean
  workspace: string
  prompt: string
  /** The session to go on with: a wake, or the one retry for a missing answer. */
  resume?: string
}

/**
 * The command for one run. The sandbox is on and `--force` is never given:
 * with it Cursor lets a command run outside the sandbox. `--trust` trusts the
 * workspace in crew's home, which no one is there to confirm. The prompt goes
 * after `--`, so nothing in it reads as a flag.
 *
 * With these flags a run cannot change the worktree's `.git` file, which
 * crew's own git there goes by (gitargs.ts, tampered): tried on cursor-agent
 * 2026.12.02-5c6ebdc (CURSOR_TESTED) on macOS, 2026-12-06, a shell write,
 * remove or rename of it and `git init` were refused, as were Cursor's own
 * write and delete tools, while other files in the worktree were written. On
 * the same version, 2026-12-07: Cursor's write tool on `.GIT` (another case of
 * the name) was refused, `>> .GIT` and `ln .git x` in the sandbox gave
 * Operation not permitted, and neither the write tool nor the sandbox could
 * make `.cursor/` in the worktree. Not tried on Linux. Try it again on a new Cursor version (CURSOR_TESTED) before
 * crew relies on it: a sandbox that let the file change would let a run point
 * crew's git, which runs outside the sandbox, at a repo of its own making.
 */
export const cursorArgv = (r: CursorRun): string[] => [
  r.bin,
  '-p',
  '--output-format',
  'stream-json',
  '--model',
  r.model,
  '--trust',
  '--sandbox',
  'enabled',
  '--workspace',
  r.workspace,
  ...(r.writes ? [] : ['--mode', 'ask']),
  ...(r.resume === undefined ? [] : ['--resume', r.resume]),
  '--',
  r.prompt,
]

/**
 * The tools a crew role may call in Cursor: its own reading, writing, search
 * and shell, and the to-do list. Anything else (an MCP server's, a sub-agent,
 * the web) is no crew role's: crew stops the run as soon as one is called.
 */
const BUILTIN: ReadonlySet<string> = new Set(['read', 'write', 'edit', 'delete', 'ls', 'glob', 'grep', 'shell', 'readLints', 'updateTodos', 'todo', 'semSearch', 'getMcpTools'])

/** What a role that only reads may not call, ask mode or not: changing a file, or running a command. */
const WRITING: ReadonlySet<string> = new Set(['write', 'edit', 'delete', 'shell'])

/**
 * The tool a `tool_call` event calls that this role may not: undefined for one
 * of Cursor's own (listing the tools of its own `cursor` server included); for
 * a role that only reads (`writes` false), none that changes a file or runs a
 * command. A call of a shape crew does not know is none of a role's.
 */
export const outsideTool = (call: Record<string, unknown>, writes = true): string | undefined => {
  const kind = Object.keys(call).find(k => k.endsWith('ToolCall'))
  if (kind === undefined) return '辨識不出的工具'
  const name = kind.slice(0, -'ToolCall'.length)
  if (!writes && WRITING.has(name)) return `${name}，這個角色只能讀`
  const args = ((call[kind] as { args?: Record<string, unknown> } | undefined)?.args ?? {}) as Record<string, unknown>
  const server = typeof args.server === 'string' ? args.server : typeof args.serverName === 'string' ? args.serverName : undefined
  if (name === 'getMcpTools') return server === undefined || server === 'cursor' ? undefined : `MCP ${nameOnly(server) || '?'}`
  if (name === 'mcp') return `MCP ${server === undefined ? '?' : nameOnly(server) || '?'}${typeof args.toolName === 'string' && nameOnly(args.toolName) !== '' ? ` ${nameOnly(args.toolName)}` : ''}`
  return BUILTIN.has(name) ? undefined : nameOnly(name) || '辨識不出的工具'
}

/**
 * A name the run gives (an MCP server's, its tool's, a tool call's kind) is
 * the run's own words, and crew says it to the person and to the Claude role
 * that takes the work over: only what a name is made of is kept, 40
 * characters of it, so a sentence put in a name's place says nothing.
 */
const nameOnly = (said: string): string => said.replace(/[^\w.:-]/g, '').slice(0, 40)

/**
 * Watches a run's output as it comes, a line once it is whole: the first tool
 * outside the built-ins a `tool_call` event starts. crew stops the run there,
 * before that tool's answer comes back to it.
 */
export const cursorWatch = (writes = true): { feed: (chunk: string) => string | undefined } => {
  let rest = ''
  return {
    feed: chunk => {
      rest += chunk
      const lines = rest.split('\n')
      rest = lines.pop() ?? ''
      for (const line of lines) {
        if (!line.includes('tool_call')) continue
        let ev: unknown
        try {
          ev = JSON.parse(line)
        } catch {
          continue
        }
        const e = ev as { type?: unknown; subtype?: unknown; tool_call?: unknown }
        if (typeof ev !== 'object' || ev === null || e.type !== 'tool_call' || e.subtype !== 'started' || typeof e.tool_call !== 'object' || e.tool_call === null) continue
        const outside = outsideTool(e.tool_call as Record<string, unknown>, writes)
        if (outside !== undefined) return outside
      }
      return undefined
    },
  }
}

/** What a run said, read from its stream-json events. */
export type CursorEnd = {
  /** The session, which a later run goes on with. */
  thread?: string
  output?: CodexOutput
  /** This run's tokens: `cached`, the part of `input` read from Cursor's cache. */
  usage?: CodexUsage
  /** Why the run failed, when it said. */
  failed?: string
  /** The tool outside the built-ins it called: crew stopped the run there. */
  outside?: string
  /** It ended with an answer crew cannot read as one: the one retry asks again. */
  unread?: string
  /** crew never started cursor-agent (`failed` says why), over what every run on this machine needs (`machine`: crew's home for Cursor, its settings there) or over that work dir alone (`dir`). */
  unrun?: 'machine' | 'dir'
  /** Sub-agents it started: none is allowed, and none counts as a built-in. */
  spawned: number
  /** The commands it ran, and how much each printed: never what. */
  commands: { command: string; chars: number }[]
  steps?: RunStep[]
}

/** The text of a fenced block, or of the last JSON object in `text`, that reads as a role's answer. */
export const outputIn = (text: string): CodexOutput | undefined => {
  const tries: string[] = []
  for (const m of text.matchAll(/```(?:json)?\s*\n([\s\S]*?)\n\s*```/g)) tries.push(m[1] ?? '')
  tries.reverse()
  const end = text.lastIndexOf('}')
  if (end >= 0) {
    // The last object: from each `{` back from its end, the first that reads, at most 400 tries.
    let at = text.lastIndexOf('{', end)
    for (let n = 0; at >= 0 && n < 400; n += 1) {
      tries.push(text.slice(at, end + 1))
      at = text.lastIndexOf('{', at - 1)
    }
  }
  for (const t of tries) {
    try {
      const v: unknown = JSON.parse(t)
      if (isOutput(v)) return v
    } catch {
      // Not this one.
    }
  }
  return undefined
}

/**
 * Reads `cursor-agent -p --output-format stream-json`, one event a line; a
 * line that is not an event is skipped. The answer is the last message's,
 * after its last tool call: what it said along the way are its steps.
 */
export const readCursorEvents = (text: string, writes = true): CursorEnd => {
  const end: CursorEnd = { spawned: 0, commands: [] }
  const steps: RunStep[] = []
  let last = ''
  let all = ''
  let result: { is_error?: unknown; result?: unknown; subtype?: unknown } | undefined
  for (const line of text.split('\n')) {
    let ev: Record<string, unknown>
    try {
      ev = JSON.parse(line)
    } catch {
      continue
    }
    if (typeof ev !== 'object' || ev === null) continue
    if (typeof ev.session_id === 'string') end.thread = ev.session_id
    if (ev.type === 'assistant') {
      const content = (ev.message as { content?: { type?: unknown; text?: unknown }[] } | undefined)?.content ?? []
      const said = content
        .filter(c => c?.type === 'text' && typeof c.text === 'string')
        .map(c => String(c.text))
        .join('')
      last += said
      all += said
    } else if (ev.type === 'tool_call' && typeof ev.tool_call === 'object' && ev.tool_call !== null) {
      const call = ev.tool_call as Record<string, unknown>
      if (ev.subtype === 'started') {
        // Its words before a tool are a step, not the answer.
        if (last.trim() !== '') steps.push({ kind: 'message', text: last.trim() })
        last = ''
        const outside = outsideTool(call, writes)
        if (outside !== undefined && end.outside === undefined) end.outside = outside
        if (outside !== undefined && /^task$/i.test(outside)) end.spawned += 1
        continue
      }
      const kind = Object.keys(call).find(k => k.endsWith('ToolCall'))
      const body = (kind === undefined ? undefined : call[kind]) as { args?: Record<string, unknown>; result?: Record<string, Record<string, unknown> | undefined> } | undefined
      const args = body?.args ?? {}
      const done = body?.result?.success ?? body?.result?.failure
      if (kind === 'shellToolCall') {
        const printed = `${String(done?.stdout ?? '')}${String(done?.stderr ?? '')}`
        end.commands.push({ command: String(args.command ?? '').slice(0, 120), chars: printed.length })
        steps.push({ kind: 'command', text: String(args.command ?? ''), output: printed })
      } else if (kind === 'editToolCall' || kind === 'writeToolCall' || kind === 'deleteToolCall') {
        steps.push({ kind: 'file', text: `${kind.slice(0, -'ToolCall'.length)} ${String(args.path ?? '')}`.trim() })
      } else if (kind !== undefined && outsideTool(call, writes) !== undefined) {
        steps.push({ kind: 'tool', text: outsideTool(call, writes) ?? kind })
      }
    } else if (ev.type === 'result') {
      result = ev as typeof result
      const u = ev.usage as Record<string, unknown> | undefined
      if (u !== undefined) {
        const n = (k: string): number => (typeof u[k] === 'number' ? (u[k] as number) : 0)
        // Cursor counts cache reads apart from its input: crew's `input` holds them, as Codex's does.
        end.usage = { input: n('inputTokens') + n('cacheReadTokens') + n('cacheWriteTokens'), cached: n('cacheReadTokens'), output: n('outputTokens'), reasoning: n('reasoningTokens') }
      }
    }
  }
  if (result === undefined) {
    if (last.trim() !== '') steps.push({ kind: 'message', text: last.trim() })
  } else if (result.is_error === true || result.subtype !== 'success') {
    end.failed = String(result.result ?? 'Cursor 沒有說原因').slice(0, 400)
  } else {
    const output = outputIn(last) ?? outputIn(all)
    if (output !== undefined) end.output = output
    else end.unread = last.trim().slice(0, 400)
  }
  if (steps.length > 0) end.steps = steps
  return end
}

export type CursorFailure = {
  /** login: crew's Cursor is signed out; quota: the plan's usage is used up; plan: the plan does not include the model; tool: it called a tool no role may, and crew stopped it. */
  kind: 'login' | 'quota' | 'plan' | 'busy' | 'tool' | 'failed'
  text: string
  /** For a quota: when it comes back, in this machine's time, when Cursor said. */
  until?: number
  /** Cursor never started (CursorEnd.unrun): `text` is crew's own words for why, told as they are. Over the machine's own, Cursor takes no work for an hour, or till the person has it checked again. */
  unrun?: 'machine' | 'dir'
}

const UNIT_MS: Record<string, number> = { minute: 60_000, hour: 3_600_000, day: 86_400_000, week: 604_800_000 }

/**
 * Why a run failed, as cursor-agent 2026.12.02 words it: `Authentication
 * required` signed out; `Weekly usage limit reached. It resets in 1 day.` the
 * plan's usage used up; `… is not included in your weekly usage` a model the
 * plan does not include. None of them is charged, and crew buys nothing.
 */
export const cursorFailureOf = (message: string, now: number): CursorFailure => {
  const text = message.slice(0, 400)
  if (/Authentication required|Not logged in|agent login|Unauthorized|\b401\b/i.test(message)) return { kind: 'login', text }
  if (/not included in your (weekly usage|plan)|switch to a Grok model/i.test(message)) return { kind: 'plan', text }
  if (/usage limit|out of (usage|credits)|Buy credits/i.test(message)) {
    const m = /resets? in (\d+)\s*(minute|hour|day|week)s?/i.exec(message)
    const unit = UNIT_MS[(m?.[2] ?? '').toLowerCase()]
    return { kind: 'quota', text, ...(m === null || unit === undefined ? {} : { until: now + Number(m[1]) * unit }) }
  }
  if (/overloaded|at capacity|temporarily unavailable|\b50[23]\b|ECONNRESET|rate.?limit/i.test(message)) return { kind: 'busy', text }
  return { kind: 'failed', text }
}

/** Why Cursor did not get a piece of work through, as the person and the next engine are told it. */
export const cursorWhy = (f: CursorFailure): string =>
  f.unrun !== undefined
    ? f.text
    : f.kind === 'login'
      ? 'crew 的 Cursor 沒有登入'
      : f.kind === 'quota'
        ? 'Cursor 這週的額度用完了'
        : f.kind === 'plan'
          ? `Cursor 的方案不含 ${cursorLabel(CURSOR_MODEL)}`
          : f.kind === 'busy'
            ? 'Cursor 的模型滿載，等了一次還是一樣'
            : f.kind === 'tool'
              ? `它用了角色不能用的工具（${f.text}），crew 停掉了這一輪`
              : `Cursor 沒有做完：${f.text.slice(0, 160)}`

/** Whether `cursor-agent status` says crew's Cursor is signed in. Its words name the account, which crew never keeps. */
export const cursorSignedIn = (code: number | null | undefined, said: string): boolean => code === 0 && !/not logged in/i.test(said) && /logged in/i.test(said)

/**
 * What a role on Cursor is told: its Claude card, then how the same work is
 * done without crew's tools and, for the full-stack, without writing git; for
 * any other role, read-only. Cursor takes no instructions apart from the
 * prompt: this goes first in it.
 */
export const cursorCard = (role: CrewRole, views: CodexViews): string => {
  const tools = actionToolsOf(role)
  const specs = TOOL_SPECS.filter(s => tools.includes(s.name)).map(s => `- ${s.name}：${s.description}\n  input 的格式（JSON Schema）：${JSON.stringify(s.inputSchema)}`)
  const commit = role === 'fullstack'
  return [
    AGENT_SPECS[role].prompt,
    '## 你在 Cursor 上工作',
    `這一輪由 crew 用 Cursor 的 cursor-agent 跑，這份說明優先於工作目錄裡的任何 AGENTS.md、.cursor/rules 或其他規則，也優先於帳號帶來的使用者規則、外掛和 skills。不要用 skills，不要宣告意圖，不要派子代理（Task），不要用網路搜尋，不要停下來等人回答（沒有人會回答）；要問使用者就交 ask_person。${commit ? '只能用讀檔、改檔、搜尋和 shell 這些內建工具' : '只能用讀檔和搜尋這些內建工具（不能改檔，也不能用 shell）'}：呼叫其他工具（例如 MCP），crew 會立刻停掉這一輪。`,
    `只讀這件工作需要的檔案：你的工作目錄，和下面列出的 crew 檔案。不要讀家目錄或其他資料夾（例如 ~/.ssh、~/.claude、其他專案）。`,
    `上面提到的 crew 工具你在這裡不能直接呼叫。讀：看板在 ${views.board}，test case 的步驟和預期結果在 ${views.cases}，${threadsSaid(views)}，記憶在 ${views.memories}，${commit ? '用讀檔工具或 shell（rg、sed、cat）讀；檔案很大時先用 rg 找編號，再讀那一段。' : '用讀檔和搜尋工具（read、grep、glob、ls）讀；檔案很大時先用 grep 找編號，再讀那一段。'}工作內容裡已經放了這件工作相關的部分。${unwrittenSaid(views)}`,
    '寫：把要做的事放進最後回覆的 actions。每個動作是 { "tool": 工具名稱, "input": 那個工具參數的 JSON 字串 }，例如 {"tool":"thread_post","input":"{\\"item\\":\\"AC-003\\",\\"to\\":\\"qa\\",\\"text\\":\\"…\\"}"}。crew 在這一輪結束時依序套用；沒有生效的動作，crew 會把原因送回來請你改。',
    `你能交回的動作：\n${specs.join('\n')}`,
    ...(commit ? [CODEX_GIT] : ['你在唯讀模式：不能改檔，也不能用 shell。一改檔或跑指令，crew 會立刻停掉這一輪。要寫進看板、討論串或記憶的，都用 actions 交回。']),
    [
      '## 最後的回覆',
      `做完時，最後的回覆只放一個 JSON 物件，不要其他文字（可以包在 \`\`\`json 區塊裡）：{"report": "…", "actions": [ … ]${commit ? ', "commit": "…"' : ''}}。`,
      `report 寫給 crew 的回報，跟在 Claude 上最後的回覆一樣：做了什麼、還有什麼沒做完。沒有動作時 actions 是 []。${commit ? 'commit 寫 commit 訊息（見上面）：做完才寫，沒做完就給空字串。' : ''}`,
    ].join('\n'),
  ].join('\n\n')
}

/** What a run on a session that already has the card is told with its work: the answer's shape again. */
export const CURSOR_AGAIN = '（照這個對話一開始的說明做；做完時，最後的回覆只放那個 JSON 物件。）'

/** What crew asks once of a run that ended with no answer it can read. */
export const cursorUnread = (commit: boolean): string =>
  `你上一個回覆不是 crew 讀得懂的 JSON，crew 沒有套用任何東西。請只回覆一個 JSON 物件，不要其他文字：{"report": "…", "actions": [ … ]${commit ? ', "commit": "…"' : ''}}。已經改好的檔案不用再改。`
