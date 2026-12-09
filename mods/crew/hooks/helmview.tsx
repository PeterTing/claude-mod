/**
 * What the pane says of the sessions of this copy of crew on one repo
 * (decision 4, the design of 11-25): the mark at the head of the pane and of
 * the line above the prompt (● 主控, ◌ 旁觀, ⇄ 交接中), and the band on top
 * of the overview: who leads, a handover under way, a lead taken. Nothing at
 * all while this session is the only one (no `snap.helm`).
 */

import { NOTHING_TO_RESUME } from './helmflag'
import type { HelmAfter, HelmView } from './model'

type El = any

/** How long ago, for the person: seconds within a minute, else minutes. */
export function agoWords(ms: number): string {
  const s = Math.max(0, Math.round(ms / 1000))
  return s < 60 ? `${s} 秒` : `${Math.floor(s / 60)} 分鐘`
}

/** The head's mark: this session leads, follows, or hands the lead over; nothing while it is the only one. */
export function helmMark(h: HelmView | undefined): string {
  if (h === undefined) return ''
  if (h.handover !== undefined) return '⇄ 交接中'
  return h.mode === 'follow' ? '◌ 旁觀・主控在另一個 session' : '● 主控'
}

/**
 * What the web page's head says first, before where the work stands: who
 * leads and how many follow, or the handover under way. The page is the
 * leader's alone (a follower serves none), so nothing while this session is
 * the only one, or follows.
 */
export function helmHead(h: HelmView | undefined): string {
  if (h?.mode !== 'lead') return ''
  if (h.handover !== undefined) return h.handover.list.length === 0 ? `⇄ 交接中：改由 ${h.handover.to} 主控・` : `⇄ 交接中：等 ${h.handover.list.length} 件做完，改由 ${h.handover.to} 主控・`
  const n = h.followers?.length ?? 0
  return n === 0 ? '' : `主控：${h.leader}・另有 ${n} 個 session 旁觀・`
}

/** What the roles at work are at, one after the other. */
const listOf = (list: readonly string[]): string => list.join('、')

/** What a new leader says when its 接續 found no work half done: not that it went on. */
export const NOTHING_UNDER_WAY = '現在沒有做到一半的工作，不用接續。有等你決定或等你驗收的事的話，照舊在面板總覽和 crew 網頁。'

/**
 * What a new leader says of its automatic 接續, after `stopped` (what came
 * first, if anything) and with `by` (who went on): with no work half done,
 * that there was none to go on with; else that it went on, and the reply.
 */
export function resumedWords(reply: string, stopped = '', by = ''): string {
  if (reply === NOTHING_TO_RESUME) return stopped === '' ? NOTHING_UNDER_WAY : `${stopped}。${NOTHING_UNDER_WAY}`
  return `${stopped === '' ? '' : `${stopped}，`}${by}已自動接續：${reply}`
}

/** What became of the flow as this session took the lead ({接手後}). */
export function afterWords(a: HelmAfter): string {
  if (a.kind === 'paused') return '流程原本暫停中，照樣暫停：要繼續請在面板按［接續］。'
  if (a.kind === 'stale') return '這裡沒有它最新的進度，先不接續：請看過總覽再在面板按［接續］。'
  if (a.kind === 'resumed') return resumedWords(a.reply)
  // With no list (known only by the old seat's count), no brackets.
  const roles = `它那邊還有 ${a.n} 個角色可能還在做${a.list.length === 0 ? '' : `（${listOf(a.list)}）`}`
  return a.stale === true
    ? `${roles}，這裡也沒有它最新的進度，所以不會自己接續：等它們停下 crew 會告訴你；那個 session 已經關掉的話，請看過總覽再在面板按［接續］。`
    : `${roles}，等它們停下 crew 才接續；那個 session 已經關掉的話，請在面板按［接續］。`
}

/** The band's words, as the overview's first line says them. */
export function helmWords(h: HelmView): string {
  if (h.mode === 'lead') {
    if (h.handover !== undefined) return `交接中：等 ${listOf(h.handover.list)} 做完，就改由 ${h.handover.to} 主控。新的工作先不開始。`
    if (h.became !== undefined) {
      const after = afterWords(h.became.after)
      if (h.became.why === 'handover') return `已改由這個 session 主控 crew。${after}`
      // Its session ended and let the lead go (a few seconds ago): not two minutes of silence.
      // A leader that took its own lead back after a long pause knows no name for whoever led meanwhile: none is said.
      const was = h.became.from === '' ? '原本主控 crew 的 session ' : `原本主控 crew 的 session（${h.became.from}）`
      if (h.became.why === 'left') return `${was}已經結束，改由這個 session 跑 crew。${after}`
      return `${was}2 分鐘沒有回應，可能關掉了或當掉了。改由這個 session 跑 crew。${after}`
    }
    const followers = h.followers ?? []
    return `這個 session 主控 crew。另有 ${followers.length} 個 session 旁觀：${listOf(followers)}。`
  }
  if (h.trouble !== undefined) return `crew 讀不到「誰主控這個專案」的紀錄（${h.trouble}），這個 session 先不跑流程，10 秒後再試。`
  if (h.handover?.taker === true) return `交接中：等主控那邊 ${h.handover.list.length} 件做完（${listOf(h.handover.list)}），就由這個 session 接手。`
  if (h.lost !== undefined) return `這個 session 有一段時間沒有回應，${h.lost} 起 crew 改由 ${h.leader} 主控。這裡改成旁觀：你按的按鈕會交給它做。`
  return `crew 由另一個 session 主控：${h.leader}・最後動作 ${agoWords(h.ago ?? 0)}前。這裡的進度跟它一樣；你在這裡按的按鈕、跟大腦說要 crew 做的事，都會交給它做。`
}

/**
 * The band on top of the overview (and of the pane's few lines while the page
 * is up): its words in blue where this session follows, and its controls,
 * each a press of `helm-*` that `press` takes. With ［改在這裡跑］ pressed, the
 * card that asks first.
 */
export function HelmBand({ el, v, press = () => {} }: { el: El; v: HelmView; press?: (key: string) => void }) {
  const { Box, Text, Button } = el
  const button = (key: string, label: string, primary = false) => <Button key={key} label={label} {...(primary ? { variant: 'primary' } : {})} onPress={() => press(key)} />
  const handing = v.handover !== undefined && (v.mode === 'lead' || v.handover.taker === true)
  const offers = v.mode === 'follow' && v.trouble === undefined && !handing && v.confirm === undefined
  return (
    <Box flexDirection="column" rowGap="sm">
      <Box flexDirection="row" flexWrap="wrap" rowGap="sm" columnGap={1}>
        <Text color={v.mode === 'follow' ? 'suggestion' : undefined} wrap="wrap">
          {helmWords(v)}
        </Text>
        {offers && button('helm-here', v.handed === true ? '改回這裡跑' : '改在這裡跑')}
        {handing && button('helm-cancel', '取消交接')}
        {v.mode === 'lead' && !handing && v.became !== undefined && button('helm-ok', '知道了')}
      </Box>
      {v.mode === 'follow' && v.confirm !== undefined && !handing && HelmConfirm({ el, v, c: v.confirm, button })}
    </Box>
  )
}

/** The card ［改在這裡跑］ opens: what the leader's roles are at, and what moves with the lead. */
function HelmConfirm({ el, v, c, button }: { el: El; v: HelmView; c: NonNullable<HelmView['confirm']>; button: (key: string, label: string, primary?: boolean) => unknown }) {
  const { Box, Text } = el
  const busy = c.busy.length > 0
  return (
    <Box flexDirection="column" rowGap="xs">
      <Text bold>改由這個 session 跑 crew？</Text>
      {busy ? (
        <Text wrap="wrap">
          主控的 session（{v.leader}）還有 {c.busy.length} 個角色在做：{listOf(c.busy)}。它們會在那邊做完才交接，這段時間新的工作先不開始。
        </Text>
      ) : (
        <Text wrap="wrap">主控那邊沒有角色在做，會馬上交接。</Text>
      )}
      <Text wrap="wrap">交接後，角色、網頁和給大腦的通知都改在這個 session。</Text>
      {c.app === true && <Text wrap="wrap">你開著驗收用的 app，交接時會關掉；交接後在面板按［開 app 並打開這一頁］再開。</Text>}
      <Box flexDirection="row" flexWrap="wrap" rowGap="sm" columnGap={1}>
        {button('helm-go', busy ? '等它們做完再交接' : '改在這裡跑', true)}
        {button('helm-stop', '取消')}
      </Box>
    </Box>
  )
}
