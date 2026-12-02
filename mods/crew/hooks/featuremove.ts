/**
 * A PRD crew began on its branch alone, every feature's work there, moved to a
 * branch per feature (the person's word for the PRDs under way): once nothing
 * of a feature is under way, crew picks its tasks' commits off the PRD's
 * branch, in the order they went in, onto a branch of its own, made from the
 * shared tasks' (moved first, onto the PRD's base), and runs the tests there.
 * A feature whose commits clash there, that shares a commit with another, or
 * whose own test cases do worse there than on the PRD's branch stays on the
 * PRD's branch, the old way, and says why; a commit of no task's on the PRD's
 * branch keeps the whole PRD there. The PRD's branch is left as it is: what
 * crew goes back to. The commits are made without a worktree (git merge-tree);
 * the tests run in crew's worktree, in its turn with the merges and runs.
 */

import { atom, read } from 'claude-code'

import type { Tracker } from './board'
import type { FeatureWork, Move } from './feature'
import { BASE, featureBranchOf, featureOf, mainlineOf, planSplit, splitOn, underWay } from './feature'
import type { Ran } from './git'
import { emptyLive } from './live'
import { redact } from './memory'
import { cut, fingerprint } from './prd'
import { appBusy, asTestRun, changesIn, files, gitIn, loadBoard, loadSetupCommand, note, prepDone, prepOwed, progressMoved, relativeOf, serial, sharedBusy, squeeze, startPrep, tellBrain, testsAfterMerge, toast } from './register'
import { syslog } from './syslog'
import { ownUntested } from './untested'
import type { TaskWork, Work } from './workgit'
import { branchTip, loadWork, saveWork, SHA, syncCommits, tidyTask } from './workgit'

const live = atom({ plugin: 'crew', key: 'live' } as const, emptyLive())

/** crew's git in the person's checkout. */
function git($: any, args: readonly string[]) {
  return gitIn($, files.root, args)
}

/** One look at a time: a look still at it (its tests take minutes) is not started again. */
const moving = { now: false }

/** What kept a PRD from moving that the person can change, told once each in a load of crew's. */
const toldWhy = new Set<string>()

/** The stages a PRD moves in: built, tested or handed over, not yet done. */
const STAGES: readonly string[] = ['building', 'testing', 'accepting']

/**
 * Moves what of the PRD crew is at can move now, if anything is still to move:
 * in crew's worktree's turn. The features' turn (a task's branch made from its
 * feature's) is held only as what moved is kept: a task begun meanwhile goes
 * on as the PRD's branch has it, and keeps its feature there till it is done.
 */
export async function moveFeatures($: any): Promise<void> {
  if (moving.now) return
  const l = await read($, live)
  if (l.prdPath === null || l.paused !== undefined || !STAGES.includes(l.flow.stage)) return
  const path = relativeOf(l.prdPath)
  const work = await loadWork($, path)
  if (work === undefined || !owed(work) || !(await splitOn($))) return
  moving.now = true
  try {
    await serial('integrate', () => moveNow($, path))
  } finally {
    moving.now = false
  }
}

/** Something still to move: a record from before that crew has not tried, or features left till nothing of theirs is under way. */
const owed = (work: Work): boolean => work.split?.whole === undefined && (work.features === undefined ? work.split === undefined : (work.split?.pending ?? []).length > 0)

async function moveNow($: any, path: string): Promise<void> {
  const l = await read($, live)
  let work = await loadWork($, path)
  if (l.prdPath === null || relativeOf(l.prdPath) !== path || work === undefined || !owed(work) || l.paused !== undefined || !STAGES.includes(l.flow.stage)) return
  const board = await loadBoard($)
  if (board === null) return
  // The app up (for a check, or kept for the person's acceptance) holds the tests: crew moves nothing till it is down, and the features' turn stays free meanwhile.
  if (appBusy()) return
  // A full-stack at work in crew's worktree, not on a task branch of its own (a question of the person's): the tests there would move its files under it.
  if (sharedBusy(l)) return
  // What of the PRD is under way: its tasks begun and not done, and those built on a branch of their own that crew keeps still
  // (cut from the PRD's branch, with the other features' work: it merges back there, never into a feature's).
  const busy = underWay(board, l.flow.jobs ?? {})
  // A task merged back whose worktree stayed (the session was in it, or the prep left something there): tidied again now.
  for (const [id, t] of Object.entries(work.tasks ?? {})) {
    if (busy.has(id) || t.into !== undefined) continue
    const at = await branchTip($, t.branch)
    if (at !== undefined && (await git($, ['merge-base', '--is-ancestor', at, `refs/heads/${work.branch}`])).exitCode === 0) await tidyTask($, path, id, work.dir)
  }
  work = await loadWork($, path)
  if (work === undefined || !owed(work)) return
  const at = new Set(busy.values())
  for (const [id, t] of Object.entries(work.tasks ?? {})) {
    const f = t.into === undefined ? featureOf(board, id) : undefined
    if (f !== undefined) at.add(f)
  }
  // A task under way in crew's worktree itself (one agent, the old way) has that worktree, and its commits go on the PRD's branch as made.
  if ([...busy.keys()].some(id => work.tasks?.[id] === undefined)) return
  // The shared tasks first, once: each feature's branch is made from theirs.
  const first = work.features === undefined
  if (first && at.has(BASE)) return
  // The tests run in crew's worktree: what is in it, not committed, is not crew's to throw away.
  // A prep of crew's worktree under way goes first: what it writes there is no one's change, and is not thrown away mid-way.
  await prepDone(work.dir)
  const dirty = await gitIn($, work.dir, ['status', '--porcelain'])
  if (dirty.exitCode !== 0) return
  // What the person's prep set up there (a link to the packages, an env file) is no one's change.
  const left = (await changesIn($, work.dir, String(dirty.stdout))).map(line => line.slice(3)).join('、')
  if (left !== '') {
    const key = `${path}:dirty`
    if (!toldWhy.has(key)) {
      toldWhy.add(key)
      tell($, `crew 要把這份 PRD 換成每個功能一條分支，但 crew 的工作目錄 ${work.dir} 有還沒 commit 的修改（${cut(squeeze(left), 120)}），crew 不動它：清掉或 commit 之後，crew 下一次檢查時就換`)
    }
    return
  }
  const tip = await branchTip($, work.branch)
  if (tip === undefined) return
  const log = await git($, ['log', '--first-parent', '--reverse', '--format=%H%x09%P%x09%s', `refs/heads/${work.branch}`, '--not', work.base, '--'])
  if (log.exitCode !== 0) {
    syslog($, `crew: could not read ${work.branch} to move it to a branch per feature: ${cut(squeeze(String(log.stderr)), 200)}`, { to: 'debug' })
    return
  }
  const mainline = mainlineOf(String(log.stdout))
  const subjects = new Map(mainline.map(c => [c.sha, c.subject]))
  const plan = planSplit(mainline, board)
  const was = work.features ?? {}
  const pending = work.split?.pending ?? []
  const said: string[] = []
  const added: Record<string, FeatureWork> = {}
  // The branches crew makes now, by feature, at the commit made: one not kept goes, as made.
  const made: Record<string, string> = {}
  const keep = (feature: string, why: string) => {
    added[feature] = { branch: featureBranchOf(work.branch, feature), legacy: why }
    said.push(`${feature} 留在 ${work.branch}：${why}`)
  }
  // Something on the PRD's branch no task did: the PRD stays there, all of it; what was moved already stays moved.
  if (plan.whole !== undefined) {
    if (first) return keepWhole($, path, work, tip, plan.whole)
    for (const f of pending) keep(f, plan.whole)
    return save($, path, work, tip, added, [], said)
  }
  let base = work.base
  if (first) {
    const moves = plan.moves[BASE] ?? []
    if (moves.length > 0) {
      const r = await pick($, path, work, BASE, moves, work.base, subjects)
      if ('why' in r) return keepWhole($, path, work, tip, `共用基礎（station base）的 commit 搬不過去：${r.why}`)
      added[BASE] = { branch: r.branch }
      made[BASE] = r.tip
      base = r.tip
      said.push(`共用基礎 → ${r.branch}（${moves.length} 個 commit）`)
    }
  } else {
    const shared = was[BASE]
    base = shared === undefined || shared.legacy !== undefined ? work.base : ((await branchTip($, shared.branch)) ?? work.base)
  }
  // A commit that did tasks of two features keeps both on the PRD's branch, all their commits with them.
  for (const [f, why] of Object.entries(plan.legacy)) if (f !== BASE && was[f] === undefined && (first || pending.includes(f))) keep(f, why)
  // Each feature with work on the PRD's branch, or a task under way there; then, the ones left before, once theirs are done.
  const wanted = first ? [...new Set([...Object.keys(plan.moves), ...at])] : pending
  const wait: string[] = []
  // Those whose tests could not run for the app crew put up meanwhile: moved at the next look.
  const later: string[] = []
  // Of those, the ones the app up kept from their tests.
  const app: string[] = []
  for (const f of wanted) {
    if (f === BASE || was[f] !== undefined || added[f] !== undefined) continue
    if (at.has(f)) {
      wait.push(f)
      continue
    }
    const moves = plan.moves[f] ?? []
    // Nothing of it on the PRD's branch: its branch is made, from the shared tasks', once a task of it starts.
    if (moves.length === 0) continue
    const r = await pick($, path, work, f, moves, base, subjects)
    if ('why' in r) {
      keep(f, r.why)
      continue
    }
    const t = await testOn($, path, work, f, r.branch, r.tip, board)
    if (t.worse !== undefined || t.busy === true || t.later !== undefined) {
      // Not kept: the branch goes, and so does its name, for the next try to make anew.
      await git($, ['update-ref', '-d', `refs/heads/${r.branch}`, r.tip])
      if (t.worse !== undefined) keep(f, t.worse)
      else {
        later.push(f)
        if (t.busy === true) app.push(f)
        if (t.later !== undefined) said.push(`${f} ${t.later}，下次再搬`)
      }
      continue
    }
    made[f] = r.tip
    added[f] = { branch: r.branch, ...(t.ran === undefined ? {} : { ran: t.ran }) }
    said.push(`${f} → ${r.branch}（搬了 ${moves.length} 個 commit${t.ran === undefined ? '' : `，測試 exit ${t.ran.exit}`}）`)
  }
  if (wait.length > 0) said.push(`${wait.join('、')} 還有任務在做，做完再搬（這之前照舊合回 ${work.branch}）`)
  if (app.length > 0) said.push(`${app.join('、')} 等 crew 開著的 app 關掉再搬（這之前照舊在 ${work.branch}）`)
  return save($, path, work, tip, added, [...wait, ...later], said, made)
}

/**
 * A branch of a feature's name crew's record does not hold, which a move made
 * and did not save (crew reloaded first): every commit on it past the PRD's
 * base, and past what this move makes it from (the shared tasks' branch), one
 * crew picked, and no worktree on it.
 */
async function leftByMove($: any, work: Work, branch: string, there: string, at: string, from: string): Promise<boolean> {
  if (Object.values(work.features ?? {}).some(f => f.branch === branch)) return false
  const trees = await git($, ['worktree', 'list', '--porcelain'])
  if (trees.exitCode !== 0 || String(trees.stdout).split('\n').some(l => l.trim() === `branch refs/heads/${branch}`)) return false
  if (there === at) return true
  const log = await git($, ['log', '--format=%H%x09%s', '-n', '2000', `refs/heads/${branch}`, '--not', work.base, from, '--'])
  const lines = String(log.stdout).split('\n').filter(l => l.trim() !== '')
  return log.exitCode === 0 && lines.length > 0 && lines.length < 2000 && lines[0]?.startsWith(`${there}\t`) === true && lines.every(l => (l.split('\t')[1] ?? '').startsWith('crew: 搬來 '))
}

/**
 * A feature's commits picked onto a new branch of its own, made from `from`,
 * each by itself and without a worktree: the change it made against the
 * commit before it on the PRD's branch (a merge of crew's, against its first
 * parent: all of its task). Each new commit's subject starts with crew's word,
 * not a task id: it is no new work of the task's, and the reviews hold.
 */
async function pick($: any, path: string, work: Work, feature: string, moves: readonly Move[], from: string, subjects: ReadonlyMap<string, string>): Promise<{ branch: string; tip: string } | { why: string }> {
  let at = from
  for (const m of moves) {
    const short = m.sha.slice(0, 7)
    const before = await git($, ['rev-parse', '--verify', '--quiet', `${m.sha}^1^{commit}`])
    const parent = String(before.stdout).trim()
    if (before.exitCode !== 0 || !SHA.test(parent)) return { why: `讀不到 ${short} 的上一個 commit` }
    const tree = await git($, ['merge-tree', '--write-tree', '--merge-base', parent, at, m.sha])
    const t = String(tree.stdout).split('\n')[0]?.trim() ?? ''
    if (tree.exitCode !== 0 || !SHA.test(t)) return { why: `${short}（${cut(subjects.get(m.sha) ?? '', 60)}）搬過去會衝突：它的修改依賴不屬於這個功能的 commit` }
    const made = await git($, ['commit-tree', t, '-p', at, '-m', `crew: 搬來 ${short}（${cut(subjects.get(m.sha) ?? '', 120)}）`, '-m', `(cherry picked from commit ${m.sha})`])
    const sha = String(made.stdout).trim()
    if (made.exitCode !== 0 || !SHA.test(sha)) return { why: `git commit-tree 沒有成功：${cut(squeeze(String(made.stderr)), 160)}` }
    at = sha
  }
  // A branch of the name that crew did not make is left alone: crew makes one of its own beside it. One a move of crew's
  // made and never saved (crew reloaded before it did) is made again in its place, not left beside it.
  let branch = featureBranchOf(work.branch, feature)
  const there = await branchTip($, branch)
  const mine = there !== undefined && (await leftByMove($, work, branch, there, at, from)) && (await git($, ['update-ref', '-d', `refs/heads/${branch}`, there])).exitCode === 0
  if (there !== undefined && !mine) branch = `${branch}-${fingerprint(`${path}${feature}${await $.clock.now()}`)}`
  const r = await git($, ['update-ref', `refs/heads/${branch}`, at, ''])
  if (r.exitCode !== 0) return { why: `建立 ${branch} 失敗：${cut(squeeze(String(r.stderr)), 160)}` }
  await note($, { kind: 'workdir', branch, base: from, feature })
  return { branch, tip: at }
}

/**
 * The tests on a feature's new branch, in crew's worktree, which ends back on
 * the PRD's branch: worse when a test case of the feature's own that passed in
 * the PRD's branch's last run does not pass there (the others' work is not on
 * it, so theirs say nothing).
 */
function testOn($: any, path: string, work: Work, feature: string, branch: string, tip: string, board: Tracker): Promise<{ ran?: Ran; worse?: string; busy?: true; later?: string }> {
  // The person's tests may start a server on the app's port: no check or app for acceptance starts there meanwhile.
  return asTestRun($, () => testingOn($, path, work, feature, branch, tip, board))
}

async function testingOn($: any, path: string, work: Work, feature: string, branch: string, tip: string, board: Tracker): Promise<{ ran?: Ran; worse?: string; busy?: true; later?: string }> {
  // A prep of crew's worktree under way goes first: the checkout would pull the folder from under it.
  await prepDone(work.dir)
  // A full-stack at work in crew's worktree (begun before these tests counted, which hold any new one) keeps its files: tried again later.
  const l = await read($, live)
  if (sharedBusy(l)) return { later: '等全端在 crew 的工作目錄做完這一輪' }
  const moved = await gitIn($, work.dir, ['checkout', '--detach', '--quiet', '--force', tip])
  if (moved.exitCode !== 0) return { worse: `crew 的工作目錄切不到 ${branch}，沒辦法跑測試確認搬過去沒有變差：${cut(squeeze(String(moved.stderr)), 160)}` }
  try {
    const head = (await branchTip($, work.branch)) ?? work.base
    // The packages differ from what the person's prep set crew's worktree up for: it runs again first, as before a merge's tests.
    if ((await loadSetupCommand($)) !== undefined && (await prepOwed($, work.dir, head, tip))) {
      await startPrep($, work.dir, undefined, 'merge')
      await prepDone(work.dir)
    }
    // Not waiting for the app: the features' turn is held, and a task of another feature would wait on it meanwhile.
    const r = await testsAfterMerge($, path, work.dir, tip, feature.toLowerCase(), '搬到功能分支後', false, branch, false)
    if ('busy' in r && r.busy === true) return { busy: true }
    // The tests did not run to an end (they could not start, or one timed out): nothing says it is no worse there, tried again later.
    if ('error' in r && r.error !== undefined) return { later: `測試這次沒有跑完（${cut(squeeze(r.error), 120)}）` }
    if (r.ran === undefined) return {}
    // The tasks merged untested on the PRD's branch that this branch keeps: its own and the shared tasks', the only work on it.
    const ran = ownUntested(r.ran, t => [feature, BASE].includes(featureOf(board, t) ?? ''))
    const own = (board.prd_items.find(i => i.id === feature)?.test_cases ?? []).map(c => c.id)
    const before = work.ran?.results ?? {}
    const worse = own.filter(id => before[id]?.result === 'passed' && ran.results[id]?.result !== 'passed')
    if (worse.length === 0) return { ran }
    return { worse: `搬到 ${branch} 後 ${worse.slice(0, 10).join('、')}${worse.length > 10 ? ` 等 ${worse.length} 個` : ''} 沒有通過（在 ${work.branch} 上是通過的）：它可能依賴別的功能的程式；輸出在 .crew/runs/${ran.run}.log` }
  } finally {
    await gitIn($, work.dir, ['checkout', '--quiet', '--force', work.branch])
  }
}

/** The whole PRD stays on its branch, the old way: crew does not try again. */
async function keepWhole($: any, path: string, work: Work, tip: string, why: string): Promise<void> {
  await serial('board', async () => {
    const latest = await loadWork($, path)
    if (latest === undefined || latest.branch !== work.branch || latest.features !== undefined) return
    await saveWork($, path, { ...latest, split: { from: tip, whole: why } })
  })
  await note($, { kind: 'split', branch: work.branch, whole: why })
  tell($, `crew 沒有把這份 PRD 換成每個功能一條分支：${why}。這份 PRD 照舊全部在 ${work.branch} 上做，驗收看到的也是整條分支。`)
}

/**
 * What moved kept with crew's record, and the person told, in the features'
 * turn: a feature a task of which began as it moved (from the PRD's branch, as
 * the record then said) waits instead, its new branch gone; on the first move,
 * one of the shared tasks keeps all as it was, for the next look. Nothing moved
 * and nothing to say is not told.
 */
async function save($: any, path: string, work: Work, tip: string, moved: Record<string, FeatureWork>, waits: readonly string[], told: readonly string[], made: Readonly<Record<string, string>> = {}): Promise<void> {
  let kept = false
  const added = { ...moved }
  const wait = [...waits]
  let said = [...told]
  const drop = async (f: string) => {
    const b = added[f]?.branch
    if (b !== undefined && made[f] !== undefined) await git($, ['update-ref', '-d', `refs/heads/${b}`, made[f]])
    delete added[f]
  }
  await serial('features', () =>
    serial('board', async () => {
      const latest = await loadWork($, path)
      const board = await loadBoard($)
      if (latest === undefined || latest.branch !== work.branch || board === null) {
        for (const f of Object.keys(made)) await drop(f)
        return
      }
      const begun = new Set(underWay(board, (await read($, live)).flow.jobs ?? {}).values())
      for (const [id, t] of Object.entries(latest.tasks ?? {})) {
        const f = t.into === undefined ? featureOf(board, id) : undefined
        if (f !== undefined) begun.add(f)
      }
      const late = Object.keys(made).filter(f => begun.has(f))
      if (work.features === undefined && late.includes(BASE)) {
        // A shared task begun on the PRD's branch as it moved: every feature's branch was made from theirs, none kept.
        for (const f of Object.keys(made)) await drop(f)
        return
      }
      for (const f of late) {
        await drop(f)
        wait.push(f)
        said = [...said.filter(s => !s.startsWith(`${f} → `)), `${f} 搬的時候有任務開始做，做完再搬`]
      }
      // A feature's branch crew made meanwhile (a task of a feature with nothing on the PRD's branch) stays as made.
      const features = { ...added, ...(latest.features ?? {}) }
      await saveWork($, path, { ...latest, features, split: { from: latest.split?.from ?? tip, ...(wait.length === 0 ? {} : { pending: [...new Set(wait)] }) } })
      kept = true
    }),
  )
  if (!kept) return
  await syncCommits($)
  // The cards say where each feature is now: crew's page is written again.
  await progressMoved($)
  const was = work.split?.pending ?? []
  // Nothing moved nor kept back, and the same left to wait: a look like the last, not told again.
  if (Object.keys(added).length === 0 && wait.length === was.length && wait.every(f => was.includes(f))) return
  await note($, { kind: 'split', branch: work.branch, moved: Object.keys(added).filter(f => added[f]?.legacy === undefined), kept: Object.keys(added).filter(f => added[f]?.legacy !== undefined), pending: [...wait] })
  const opening = work.features === undefined ? `crew 把這份 PRD 換成每個功能一條分支（原本的 ${work.branch} 沒有動）` : 'crew 接著把等任務做完的功能搬到自己的分支'
  tell($, `${opening}：${said.join('；')}。`)
}

/**
 * The features' branches of a PRD's branch crew takes back from git, once it
 * has no record of them (adoptWork): each feature's and the shared tasks' kept
 * by their names; a feature with work on the PRD's branch and none of its own
 * stays there; each task's worktree merging back into its feature's branch
 * unless it holds the PRD's branch's own work. None found: a record from
 * before, which moves at its next look.
 */
export async function adoptFeatures($: any, branch: string, base: string, tasks: Readonly<Record<string, TaskWork>>): Promise<Pick<Work, 'features' | 'split' | 'tasks'>> {
  const board = await loadBoard($)
  if (board === null) return { tasks: { ...tasks } }
  const features: Record<string, FeatureWork> = {}
  for (const id of [BASE, ...board.prd_items.map(i => i.id)]) {
    const name = featureBranchOf(branch, id)
    if ((await branchTip($, name)) !== undefined) features[id] = { branch: name }
  }
  if (Object.keys(features).length === 0) return { tasks: { ...tasks } }
  const tip = await branchTip($, branch)
  const log = await git($, ['log', '--first-parent', '--reverse', '--format=%H%x09%P%x09%s', `refs/heads/${branch}`, '--not', base, '--'])
  const mainline = log.exitCode === 0 ? mainlineOf(String(log.stdout)) : []
  // Work on the PRD's branch: a feature of it with no branch of its own stays there, as it was.
  if (mainline.length > 0) {
    const plan = planSplit(mainline, board)
    const there = plan.whole !== undefined ? board.prd_items.map(i => i.id) : [...Object.keys(plan.moves), ...Object.keys(plan.legacy)]
    for (const f of there) if (f !== BASE && features[f] === undefined) features[f] = { branch: featureBranchOf(branch, f), legacy: `crew 接回分支時，它的工作在 ${branch} 上，照舊留在那裡` }
  }
  const out: Record<string, TaskWork> = {}
  const from = SHA.test(base) ? base : String((await git($, ['rev-parse', '--verify', '--quiet', `${base}^{commit}`])).stdout).trim()
  // The shared tasks' work crew took into the PRD's branch (a feature left there) is in it too: a task meeting it there was cut from theirs.
  const shared = features[BASE]?.branch
  const inShared = async (at: string): Promise<boolean> => shared !== undefined && (await git($, ['merge-base', '--is-ancestor', at, `refs/heads/${shared}`])).exitCode === 0
  for (const [id, t] of Object.entries(tasks)) {
    const f = featureOf(board, id)
    const own = f === undefined ? undefined : features[f]
    // One cut from the PRD's branch once it had work (where the two meet is past the PRD's base) merges back there:
    // in a feature's, it would bring the others' work with it. One cut from a feature's, or the shared tasks', meets it at the base,
    // or at the shared tasks' work crew took into the PRD's branch.
    const met = mainline.length > 0 ? await git($, ['merge-base', `refs/heads/${t.branch}`, `refs/heads/${branch}`]) : undefined
    const at = String(met?.stdout ?? '').trim()
    const holds = met !== undefined && (met.exitCode !== 0 || !SHA.test(at) || (at !== from && !(await inShared(at))))
    out[id] = own === undefined || own.legacy !== undefined || holds ? { ...t } : { ...t, into: own.branch }
  }
  return { features, ...(tip === undefined || mainline.length === 0 ? {} : { split: { from: tip } }), tasks: out }
}

function tell($: any, text: string) {
  toast($, `crew：${redact(text)}`)
  void read($, live)
    .then(l => {
      if (l.lead === 'brain') tellBrain(redact(text))
    })
    .catch(() => undefined)
}
