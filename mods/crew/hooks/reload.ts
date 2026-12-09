/**
 * The flow's Codex runs a load of crew cut: a Codex run is a child of the
 * hooks module, so any load of crew ends it (a new version of crew, another
 * plugin's update that reloads every plugin, the person switching crew off
 * and on, a restart of Claude Code). A new version's load starts them again
 * by itself; so does any other load in the same Claude Code of a flow the
 * brain leads (a reload, another conversation, crew switched off and on), as
 * nobody is there to press 接續 for it, whoever later switched the brain's
 * takeover off: the flow is the brain's still, as everywhere else in crew. A
 * restart of Claude Code waits for the person. Pure.
 */

/** Why a Codex run ended that crew's own reload cut: its process was a child of the module that went. */
export const RELOAD_CUT = 'Codex 這一輪被 crew 重新載入打斷'

/** The same for a run on Cursor, a child of the module as well. */
export const CURSOR_RELOAD_CUT = 'Cursor 這一輪被 crew 重新載入打斷'

/** The same for a run on Antigravity (agy), a child of the module as well. */
export const AGY_RELOAD_CUT = 'Antigravity 這一輪被 crew 重新載入打斷'

/** Whether a run ended for a reload of crew's: on Codex, on Cursor or on Antigravity. */
export const isReloadCut = (reason: unknown): boolean => reason === RELOAD_CUT || reason === CURSOR_RELOAD_CUT || reason === AGY_RELOAD_CUT

/** Why a run on this engine ended that crew's own reload cut. */
export const reloadCutFor = (engine: unknown): string => (engine === 'cursor' ? CURSOR_RELOAD_CUT : engine === 'agy' ? AGY_RELOAD_CUT : RELOAD_CUT)

/**
 * Whether a load of crew starts again by itself the flow's work the last load
 * cut: a new version of crew (`news`), or a reload in the same Claude Code
 * (`reload`: the version crew ran here is kept, which a restart's empty state
 * is not) of a flow the brain leads.
 */
export const goesOnByItself = (o: { news: boolean; reload: boolean; lead: unknown }): boolean => o.news || (o.reload && o.lead === 'brain')

/** A lane an earlier load's cut left waiting for 接續: the flow's Codex, Cursor or Antigravity run there ended by crew's own reload, not started again. */
export const cutLeft = (r: { state?: unknown; engine?: unknown; doing?: unknown; run?: unknown }): boolean =>
  r.state === 'blocked' && (r.engine === 'codex' || r.engine === 'cursor' || r.engine === 'agy') && typeof r.doing === 'string' && (r.doing.includes(RELOAD_CUT) || r.doing.includes(CURSOR_RELOAD_CUT) || r.doing.includes(AGY_RELOAD_CUT)) && r.run !== 'person'

/** How a Codex run a load of crew cut goes on: started again by itself after a new version (`news`), or after another load (`reload`: one the brain leads, or one while an earlier load's word to start it again stands), or left for 接續 (`false`). */
export type CutAgain = 'news' | 'reload' | false

// Work tried on Cursor or Antigravity goes on on Claude, the routing table's next step: a cut run there starts again on Claude.
const notEngine = (engine: string): string =>
  engine === 'Cursor' || engine === 'Antigravity'
    ? `這不是 ${engine} 或模型的問題。這件工作重新開始時，照分派表改在 Claude 上做（試過 ${engine} 的工作接著由 Claude 做），跑在 Claude 上的角色不受影響。`
    : `這不是 ${engine} 或模型的問題，跑在 Claude 上的角色不受影響，不需要換引擎。`
const AGAIN = 'crew 會讓這一輪重新開始（其他角色還在工作時，等它們這一輪做完），開始了會告訴你。'

/** What a Codex (or Cursor) run a load of crew cut says, to the person and to the role's threads. */
export const cutSaid = (who: string, again: CutAgain, engine = 'Codex'): string =>
  again === 'news'
    ? `${who} 這一輪沒有完成：crew 換上新版本時，跑在 ${engine} 上的這一輪跟著結束。${notEngine(engine)}${AGAIN}`
    : again === 'reload'
      ? `${who} 這一輪沒有完成：crew 重新載入了（別的 plugin 更新時，Claude Code 會重新載入所有 plugin），跑在 ${engine} 上的這一輪跟著結束。${notEngine(engine)}${AGAIN}`
      : `${who} 這一輪沒有完成：crew 的程式重新載入了（有人在改 crew、別的 plugin 更新，或 Claude Code 重開），跑在 ${engine} 上的這一輪跟著結束。${notEngine(engine)}在面板的「設定」分頁按［接續］重新開始。`

/** crew's words to the person, as the brain takes them in a flow it goes on with: the brain cannot press the pane, it calls crew's resume. */
export const forBrain = (text: string): string => text.replace(/(?:在面板的「設定」分頁)?按［接續］/g, '用 crew 工具的 resume（action: resume）')

/** crew's words to the person, as the brain passes them on: a flow it does not lead, or one held for the person, goes on by the person's own 接續, which crew's resume refuses the brain. */
export const forPerson = (text: string): string => text.replace(/(?:在面板的「設定」分頁)?按［接續］/g, '請使用者在面板的「設定」分頁按［接續］')

/**
 * The brain's word on a Codex run that ended unfinished: it goes on with it
 * itself only in a flow it leads that nobody held. Not while designs wait for
 * the person (`approving`): a load then may hold the flow for them after the
 * run is told of, and the person's 接續 always does.
 */
export const brainCut = (text: string, l: { lead?: unknown; paused?: unknown; flow?: { stage?: unknown } }): string =>
  l.lead === 'brain' && l.paused === undefined && l.flow?.stage !== 'approving' ? forBrain(text) : forPerson(text)

/**
 * The brain's word on the cut work a load started again (`goes`), or could
 * not, which holds the flow for the person: after a new version (`news`), or
 * another load.
 */
export const redoBrain = (news: boolean, said: string, goes: boolean): string => `${news ? 'crew 換上新版本' : 'crew 重新載入後'}：${goes ? forBrain(said) : forPerson(said)}`
