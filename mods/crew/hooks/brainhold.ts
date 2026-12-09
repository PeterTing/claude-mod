/**
 * The brain's hand on crew's system problems, at work: crew hands a question
 * to the brain (brainTake), takes the brain's fix (brainFix), hands a problem
 * on to the person (handOn: the brain's word, the hour gone by, the brain no
 * longer leading, or the person's own press on crew's page), and looks over
 * the records on each heartbeat (brainTick). What crew does around a question
 * (answering it, telling the brain, the toast, the page) it lends in `d`,
 * each bound to the hook's own `$` by crew (the engine takes `$` passed only
 * to a named function, never to a member call).
 */

import { atom, read, update } from 'claude-code'
import type { CrewFix, CrewLive, CrewQuestion } from '../types'
import { brainOptions, bugFile, fixInput, goOnOnly, handedSaid, remindSaid, reopenAsk, takeFix, takeSaid, tickPlan, unreachedIn } from './brainops'
import { normalizeFlow, UNRUN_GO } from './flow'
import { emptyLive } from './live'
import { cut } from './prd'

/** crew's live state, the same as register.tsx's (the scan reads an atom only where it is made). */
const live = atom({ plugin: 'crew', key: 'live' } as const, emptyLive())

export type BrainDeps = {
  tell: (text: string) => void
  toast: (text: string) => void
  refresh: () => Promise<void>
  note: (e: Record<string, unknown>) => Promise<void>
  save: () => Promise<void>
  /** crew's own answer to a question, recorded as the brain's fix `rec`, not the person's decision. */
  answer: (q: CrewQuestion, text: string, rec: string) => Promise<string>
  /** A question of the brain's to the person: their answer goes to the brain. */
  ask: (text: string) => Promise<string>
  write: (path: string, text: string) => Promise<boolean>
  crewDir: () => string
}

const unheld = (q: CrewQuestion): CrewQuestion => {
  const { brain: _, ...rest } = q
  return rest
}

/** A question as one the brain did not answer: what the page and the record say of who answered goes with it. */
const unanswered = (q: CrewQuestion): CrewQuestion => {
  const { answeredBy: _, ...rest } = q
  return rest
}

/**
 * The records this load of crew told the brain of. A note waits in crew's
 * queue (a module's, gone with a reload) up to a minute before it goes out,
 * while the record is saved at once: a reload or a restart meanwhile left the
 * brain unaware and the problem stuck for its hour. Empty again after a
 * reload, so each problem still in the brain's hands is told once more then.
 */
const told = new Set<string>()

function setFix($: any, d: BrainDeps, id: string, change: Partial<CrewFix>) {
  return update($, live, (l: CrewLive) => ({ ...l, fixes: (l.fixes ?? []).map(f => (f.id === id ? { ...f, ...change } : f)) }))
}

/** A question crew asked and holds for the brain: into a record, and the brain told. */
export async function brainTake($: any, d: BrainDeps, id: string): Promise<string> {
  const t: number = await $.clock.now()
  let said = ''
  let rec = ''
  await update($, live, (l: CrewLive) => {
    const q = l.questions.find(x => x.id === id)
    if (q === undefined) return l
    const got = takeFix(l.fixes ?? [], q, t)
    said = takeSaid(got.rec, q, got.joined)
    rec = got.rec.id
    return { ...l, fixes: got.fixes, questions: l.questions.map(x => (x.id === id ? { ...x, brain: { rec, at: t } } : x)) }
  })
  await d.save()
  if (rec === '') return id
  await d.note({ kind: 'brain_take', id, rec })
  d.tell(said)
  told.add(rec)
  return id
}

/** A record's questions held for the brain, handed to the person with what the brain found: the toast and 待你決定 show them. */
export async function handOn($: any, d: BrainDeps, id: string, state: 'you' | 'reopened', why: string, found?: { cause?: string; did?: readonly string[]; text?: string }): Promise<string[]> {
  const t: number = await $.clock.now()
  let ids: string[] = []
  await update($, live, (l: CrewLive) => {
    const f = (l.fixes ?? []).find(x => x.id === id)
    if (f === undefined) return l
    ids = f.qs.filter(q => l.questions.some(x => x.id === q && x.status === 'open' && x.brain?.rec === id))
    return {
      ...l,
      fixes: (l.fixes ?? []).map(x => (x.id === id ? { ...x, state, why, done: t, ...(found?.text === undefined || found.text === '' ? {} : { result: found.text }) } : x)),
      questions: l.questions.map(q => (ids.includes(q.id) ? { ...unheld(q), question: handedSaid(q.question, id, why, found) } : q)),
    }
  })
  await d.save()
  await d.note({ kind: 'brain_give', rec: id, ids, why })
  if (ids.length > 0) {
    d.toast(`crew：${ids.join('、')} 交給你（${id}：${why}），在 crew 網頁的「待你決定」回答`)
    await d.refresh()
  }
  return ids
}

/** Records whose questions crew is answering with the brain's fix right now: let go of while it does, not yet moot. */
const answering = new Set<string>()

/** The brain's report on a problem crew handed it: fixed (crew's answer), the person's, or crew's own bug. */
export async function brainFix($: any, d: BrainDeps, e: Record<string, unknown>): Promise<string> {
  const l: CrewLive = await read($, live)
  const got = fixInput(e, l.fixes ?? [], l.questions)
  if ('error' in got) return got.error
  const { rec, outcome, text, cause, did } = got
  const t: number = await $.clock.now()
  let bug: CrewFix['bug']
  if (got.bug !== undefined) {
    const dir = `${d.crewDir()}/bugs`
    let n = 0
    try {
      for (const x of (await $.fs.list(dir)) as { name: string }[]) n = Math.max(n, Number(/^BUG-(\d+)\.md$/.exec(x.name)?.[1] ?? 0))
    } catch {
      // No bugs written yet.
    }
    const bugId = `BUG-${String(n + 1).padStart(3, '0')}`
    let kept = false
    try {
      kept = await d.write(`${dir}/${bugId}.md`, bugFile(bugId, rec, got.bug, new Date(t).toISOString()))
    } catch {
      // Kept in the record alone.
    }
    bug = { id: bugId, report: cut(got.bug, 4000) }
    if (!kept) bug = { ...bug, id: `${bugId}（檔案沒寫成，報告只在紀錄裡）` }
  }
  // Not written to its file, the report is in crew's record alone: the brain says it from there.
  const bugSaid = bug === undefined ? '' : bug.id.includes('（') ? `bug 報告的檔案沒寫成（${bug.id.split('（')[0]}），報告只在 crew 的紀錄裡（crew 網頁「大腦處理」看得到）：請在對話裡把報告內容告訴使用者。` : `bug 報告存在 .crew/bugs/${bug.id}.md，請在對話裡把它告訴使用者。`
  if (outcome === 'person') {
    await setFix($, d, rec.id, { cause, did, ...(bug === undefined ? {} : { bug }) })
    const ids = await handOn($, d, rec.id, 'you', '大腦查過，要你處理', { cause, did, text })
    await d.note({ kind: 'brain_fix', rec: rec.id, outcome, ids })
    return `已把 ${ids.length === 0 ? rec.id : ids.join('、')} 交給使用者，附上你查到的原因和要他做的事。${bugSaid}`
  }
  if (outcome === 'hold') {
    await setFix($, d, rec.id, { state: 'bug', cause, did, done: t, result: text === '' ? '等 crew 修好' : text, ...(bug === undefined ? {} : { bug }) })
    await d.save()
    await d.note({ kind: 'brain_fix', rec: rec.id, outcome, ids: rec.qs })
    d.toast(`crew：大腦查到 crew 的 bug（${bug?.id ?? rec.id}），${rec.qs.join('、')} 先停著等 crew 修好；在 crew 網頁「大腦處理」可以交回給你`)
    return `${rec.id} 記成 crew 的 bug，題目先停著，不會交給使用者，除非他在 crew 網頁「大腦處理」按［交回給我決定］。${bugSaid}`
  }
  // Fixed: crew's answer to each question still open, as crew's own; one crew does not take stays with the brain.
  const open = rec.qs.flatMap(id => l.questions.filter(q => q.id === id && q.status === 'open'))
  // One the brain may not answer this way stays in its hands, untouched: it hands it to the person instead.
  const unrun = normalizeFlow(l.flow).unrun
  const refused = open.filter(q => goOnOnly(q, text, unrun))
  const said: string[] = []
  answering.add(rec.id)
  try {
    // Each leaves the brain's hands as it is answered: those still to come are not shown to the person meanwhile.
    for (const q of open) {
      if (refused.includes(q)) continue
      // Marked as the brain's before crew answers it: the page and the record never show it as the person's.
      await update($, live, (s: CrewLive) => ({ ...s, questions: s.questions.map(x => (x.id === q.id ? { ...unheld(x), answeredBy: 'brain' as const } : x)) }))
      said.push(`${q.id}：${await d.answer(unheld(q), text, rec.id)}`)
    }
  } finally {
    answering.delete(rec.id)
    // One crew did not take (or an answer that stopped short) is still open: no longer marked as the brain's answer.
    await update($, live, (s: CrewLive) => ({ ...s, questions: s.questions.map(x => (x.status === 'open' && x.answeredBy !== undefined && open.some(q => q.id === x.id) ? unanswered(x) : x)) }))
  }
  const after: CrewLive = await read($, live)
  const left = open.filter(q => after.questions.some(x => x.id === q.id && x.status === 'open'))
  if (left.length > 0) {
    const back = new Map(left.map(q => [q.id, q.brain ?? { rec: rec.id, at: t }]))
    await update($, live, (s: CrewLive) => ({ ...s, questions: s.questions.map(q => (back.has(q.id) && q.status === 'open' ? { ...q, brain: back.get(q.id) as { rec: string; at: number } } : q)) }))
  }
  const fixedAll = left.length === 0
  await setFix($, d, rec.id, {
    cause,
    did,
    ...(bug === undefined ? {} : { bug }),
    ...(fixedAll ? { state: 'fixed' as const, done: t, result: cut(open.length === 0 ? '題目在你回報前已經不用回答了' : said.join('\n'), 600) } : {}),
  })
  await d.save()
  await d.note({ kind: 'brain_fix', rec: rec.id, outcome, ids: open.map(q => q.id), ...(left.length === 0 ? {} : { left: left.map(q => q.id) }) })
  const notTaken = left.filter(q => !refused.includes(q))
  const allowed = [...new Set(refused.flatMap(q => brainOptions(q, unrun)))]
  return [
    ...said,
    ...(refused.length === 0
      ? []
      : [
          `${refused.map(q => q.id).join('、')} crew 沒有收下：讓沒有結果的 test case 照現在繼續（「${UNRUN_GO}」）只有使用者能決定。${allowed.length === 0 ? '這題沒有你能回的選項' : `你能回的只有${allowed.map(o => `「${o}」`).join('、')}`}；不然請用 outcome: person 把它交給使用者，附上你查到的原因。${unreachedIn(unrun) ? `題目裡「沒跑到」的那幾個（測試在測試指令沒跑的資料夾），全端補的測試也跑不到、QA 也不會為它們提議：先用 testcmd 換上跑得到那些資料夾的測試指令（換上後 crew 自己重跑，不用回答這題），或交給使用者。` : ''}`,
        ]),
    fixedAll
      ? `已記成 ${rec.id} 修好，使用者在 crew 網頁的「大腦處理」看得到你查到的原因和做的事。${bugSaid}`
      : notTaken.length === 0
        ? bugSaid
        : `${notTaken.map(q => q.id).join('、')} crew 沒有收下這個回答，還在你手上：照上面 crew 的回覆改回答，或用 outcome: person 交給使用者。${bugSaid}`,
  ].filter(x => x !== '').join('\n')
}

/** The person's own press on crew's page: a record taken back from the brain. */
export async function brainReopen($: any, d: BrainDeps, id: string): Promise<void> {
  const l: CrewLive = await read($, live)
  const f = (l.fixes ?? []).find(x => x.id === id)
  if (f === undefined) return
  if (f.state === 'working' || f.state === 'bug') {
    const ids = await handOn($, d, id, 'reopened', '你在「大腦處理」交回給你', { ...(f.cause === undefined ? {} : { cause: f.cause }), ...(f.did === undefined ? {} : { did: f.did }) })
    d.tell(`使用者在 crew 網頁把 ${id} 交回給他自己決定${ids.length === 0 ? '' : `（${ids.join('、')}）`}：這件不用再處理，也不要再用 fix 回報。`)
    return
  }
  if (f.state !== 'fixed') return
  const t: number = await $.clock.now()
  const q = await d.ask(reopenAsk(f))
  await setFix($, d, id, { state: 'reopened', why: `你交回給你，crew 開了 ${q} 問你`, done: t })
  await d.save()
  await d.note({ kind: 'brain_give', rec: id, ids: [q], why: 'reopened' })
  d.tell(`使用者在 crew 網頁把大腦修好的 ${id}（${f.what}）交回給他自己決定，crew 開了 ${q} 問他，附上你查到的原因和做過的事。他回答後 crew 會通知你，照他的回答做。`)
}

/** On each heartbeat: problems the brain did not report on in time, or no longer leads for, go to the person; closed ones are marked. */
export async function brainTick($: any, d: BrainDeps): Promise<void> {
  const l: CrewLive = await read($, live)
  if (!(l.fixes ?? []).some(f => f.state === 'working' || f.state === 'bug') && !l.questions.some(q => q.brain !== undefined && q.status === 'open')) return
  const now: number = await $.clock.now()
  // One crew is answering with the brain's fix is not looked at till that is done.
  const plan = tickPlan((l.fixes ?? []).filter(f => !answering.has(f.id)), l.questions, l.lead, now)
  for (const g of plan.give) await handOn($, d, g.id, 'you', g.why)
  if (plan.moot.length > 0) {
    const moot = new Set(plan.moot)
    await update($, live, (s: CrewLive) => ({
      ...s,
      fixes: (s.fixes ?? []).map(f => (!moot.has(f.id) ? f : f.state === 'working' ? { ...f, state: 'moot' as const, done: now, why: '流程不用這幾題了' } : f.state === 'bug' ? { ...f, state: 'moot' as const, done: now, why: '題目已經不用了' } : f)),
    }))
  }
  if (plan.loose.length > 0) {
    const loose = new Set(plan.loose)
    await update($, live, (s: CrewLive) => ({ ...s, questions: s.questions.map(q => (loose.has(q.id) ? unheld(q) : q)) }))
    d.toast(`crew：${plan.loose.join('、')} 在「待你決定」等你回答`)
    await d.refresh()
  }
  if (plan.give.length === 0 && (plan.moot.length > 0 || plan.loose.length > 0)) await d.save()
  await remindLost($, d)
}

/**
 * Problems in the brain's hands this load did not tell it of, told in one
 * short note, once each. Not while the flow waits for ［接續］: crew spends
 * nothing on the brain before the person goes on, and tells it then.
 */
async function remindLost($: any, d: BrainDeps): Promise<void> {
  const l: CrewLive = await read($, live)
  if (l.lead !== 'brain' || l.paused !== undefined) return
  const lost = (l.fixes ?? []).filter(
    f => f.state === 'working' && !told.has(f.id) && !answering.has(f.id) && f.qs.some(id => l.questions.some(q => q.id === id && q.status === 'open' && q.brain?.rec === f.id)),
  )
  if (lost.length === 0) return
  for (const f of lost) told.add(f.id)
  d.tell(remindSaid(lost))
}
