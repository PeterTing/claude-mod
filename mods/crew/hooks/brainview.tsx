/**
 * The 大腦處理 tab: crew's own system problems the brain looked into before
 * the person, newest first, each with what the brain found and did, and the
 * person's way to take one back (with a word on what that does first); and
 * the overview's line on them.
 */

import type { FixRow, FixesView } from './brainops'
import { FIX_STATE_WORDS } from './brainops'

type El = any
type Act = { tab: (id: any) => void | Promise<void>; toggle: (key: string) => void | Promise<void>; reopenFix: (id: string) => void | Promise<void> }
type Seen = { shown: readonly string[] }

const FILTERS: readonly [string, string, (r: FixRow) => boolean][] = [
  ['fixed', '修好', r => r.state === 'fixed'],
  ['working', '處理中', r => r.state === 'working'],
  ['you', '要你處理', r => r.state === 'you' || r.yours.length > 0],
  ['bug', 'crew 的 bug', r => r.state === 'bug' || r.bug !== undefined],
  ['reopened', '交回給你', r => r.state === 'reopened'],
]

const COLOR: Record<FixRow['state'], string | undefined> = { working: 'suggestion', fixed: 'success', you: 'warning', bug: 'error', reopened: 'warning', moot: undefined }

const at = (t: number): string => {
  const d = new Date(t)
  const two = (n: number) => String(n).padStart(2, '0')
  return `${two(d.getMonth() + 1)}/${two(d.getDate())} ${two(d.getHours())}:${two(d.getMinutes())}`
}

const cls = (el: El, c: string): { cls?: string } => (el.web === true ? { cls: c } : {})

function FixCard({ el, r, view, act }: { el: El; r: FixRow; view: Seen; act: Act }) {
  const { Box, Text, Button } = el
  const confirming = view.shown.includes(`fix-confirm-${r.id}`)
  const open = view.shown.includes(`fix-more-${r.id}`)
  return (
    <Box flexDirection="column" rowGap="xs" {...cls(el, 'card')}>
      <Box flexDirection="row" flexWrap="wrap" columnGap={1}>
        <Text bold color={COLOR[r.state]}>
          {FIX_STATE_WORDS[r.state]}
        </Text>
        <Text dimColor>
          {r.id}　{at(r.at)}　{r.qs.join('、')}
        </Text>
      </Box>
      <Text wrap="wrap">{r.what}</Text>
      {r.cause !== undefined && <Text wrap="wrap">原因：{r.cause}</Text>}
      {(r.did ?? []).map(d => (
        <Text wrap="wrap">大腦做了：{d}</Text>
      ))}
      {r.result !== undefined && (
        <Text wrap="wrap" dimColor>
          {r.state === 'fixed' ? '結果：' : '說明：'}
          {r.result}
        </Text>
      )}
      {r.state === 'working' && r.cause === undefined && <Text dimColor>大腦正在查，一小時內沒回報就交給你。</Text>}
      {r.why !== undefined && r.state !== 'fixed' && <Text dimColor wrap="wrap">{r.why}</Text>}
      {r.bug !== undefined && (
        <Text wrap="wrap" color="error">
          crew 的 bug：{r.bug.id}（報告在 .crew/bugs/）
        </Text>
      )}
      {r.yours.length > 0 && <Text color="warning">{r.yours.join('、')} 在「待你決定」等你回答</Text>}
      <Box flexDirection="row" flexWrap="wrap" columnGap={1}>
        <Button key={`fix-more-${r.id}`} label={open ? '收起原本的問題' : '看原本的問題'} plain onPress={() => act.toggle(`fix-more-${r.id}`)} />
        {r.reopen && !confirming && <Button key={`fix-ask-${r.id}`} label="交回給我決定" onPress={() => act.toggle(`fix-confirm-${r.id}`)} />}
      </Box>
      {open && (
        <Text wrap="wrap" dimColor>
          {r.asked}
        </Text>
      )}
      {r.reopen && confirming && (
        <Box flexDirection="column" rowGap="xs">
          <Text wrap="wrap" color="warning">
            交回給你決定？大腦做過的事不會自動還原。交回後「待你決定」會出現一題，附上大腦查到的原因和做了什麼。
          </Text>
          <Box flexDirection="row" columnGap={1}>
            <Button key={`fix-reopen-${r.id}`} label="交回給我" variant="primary" onPress={() => act.reopenFix(r.id)} />
            <Button key={`fix-cancel-${r.id}`} label="取消" onPress={() => act.toggle(`fix-confirm-${r.id}`)} />
          </Box>
        </Box>
      )}
    </Box>
  )
}

/** The tab: what the brain handled, filtered by the person's picks (none picked: all). */
export function BrainTab({ el, fixes, view, act }: { el: El; fixes: FixesView | undefined; view: Seen; act: Act }) {
  const { Box, Text, Button } = el
  const rows = fixes?.rows ?? []
  const picked = FILTERS.filter(([k]) => view.shown.includes(`fix-filter-${k}`))
  const listed = picked.length === 0 ? rows : rows.filter(r => picked.some(([, , ok]) => ok(r)))
  const w = fixes?.week
  return (
    <Box flexDirection="column" gap={1}>
      <Text wrap="wrap" dimColor>
        crew 自己的系統問題（環境、權限、工具、指令出錯）先交給大腦查、處理，處理不了的才交給你；產品要怎麼做的問題一樣直接問你。
      </Text>
      {w !== undefined && (
        <Text wrap="wrap">
          最近 7 天 {w.total} 件：修好 {w.fixed}、處理中 {w.working}、要你處理 {w.you}、crew 的 bug {w.bug}、交回給你 {w.reopened}
        </Text>
      )}
      {rows.length > 0 && (
        <Box flexDirection="row" flexWrap="wrap" rowGap="sm" columnGap={1}>
          <Button key="fix-filter-all" label="全部" variant={picked.length === 0 ? 'primary' : 'secondary'} onPress={async () => { for (const [k] of picked) await act.toggle(`fix-filter-${k}`) }} />
          {FILTERS.map(([k, label]) => (
            <Button key={`fix-filter-${k}`} label={label} variant={view.shown.includes(`fix-filter-${k}`) ? 'primary' : 'secondary'} onPress={() => act.toggle(`fix-filter-${k}`)} />
          ))}
        </Box>
      )}
      {rows.length === 0 && <Text dimColor>大腦還沒有處理過 crew 的系統問題。</Text>}
      {rows.length > 0 && listed.length === 0 && <Text dimColor>沒有符合的紀錄。</Text>}
      {listed.slice(0, 40).map(r => FixCard({ el, r, view, act }))}
      {listed.length > 40 && <Text dimColor>只列最新 40 件，共 {listed.length} 件。</Text>}
    </Box>
  )
}

/** The overview's line: what the brain has in hand now, and the way to the tab. */
export function BrainLine({ el, fixes, act }: { el: El; fixes: FixesView | undefined; act: Act }) {
  const { Box, Text, Button } = el
  const working = (fixes?.rows ?? []).filter(r => r.state === 'working')
  // crew's bugs with a question still held: one whose questions the flow closed waits on nothing.
  const bugs = (fixes?.rows ?? []).filter(r => r.state === 'bug' && r.reopen)
  if (working.length === 0 && bugs.length === 0) return null
  return (
    <Box flexDirection="row" flexWrap="wrap" columnGap={1}>
      <Text color="suggestion" wrap="wrap">
        {working.length === 0 ? `crew 的 bug ${bugs.length} 件等 crew 修好：不用你處理。` : `大腦正在處理 crew 的系統問題 ${working.length} 件${bugs.length > 0 ? `，${bugs.length} 件是 crew 的 bug 等修` : ''}：不用你處理。`}
      </Text>
      <Button key="fix-see" label="看紀錄" plain onPress={() => act.tab('brain')} />
    </Box>
  )
}
