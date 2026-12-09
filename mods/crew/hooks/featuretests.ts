/**
 * The PRD's own test run when each feature has a branch of its own: the tests
 * on each branch, one after another, in crew's worktree. Moved out of
 * register.tsx as it was (that file is near the 1 MiB a hooks file may be).
 */
import { gateG6 } from './board'
import { testEntries } from './brainfix'
import { BASE, branchFor, featureOn, ranOn, withRanOn } from './feature'
import type { Ran } from './git'
import { redact } from './memory'
import { cut, type Requirement } from './prd'
import { boardProblem, brainNews, commandText, detectFound, feed, gitIn, idleRun, loadBoard, loadSetupCommand, loadTestCommands, note, ON_TIMER, prepDone, prepOwed, ranOutput, ranSame, relativeOf, serial, squeeze, startPrep, TEST_OUTPUT, testsAfterMerge, toast, whose, whyFed } from './register'
import { outputTail, summaryWith } from './runs'
import { testedRun } from './testsaid'
import { suspectsSaid, withSuspects } from './untested'
import { branchTip, bringBase, loadWork, saveWork, syncCommits, type Work } from './workgit'

/**
 * The PRD's own run when each feature has a branch of its own: the tests on
 * each branch its features are on (testedBranchesOf), in crew's worktree
 * detached at its newest commit, each feature's branch with the shared tasks'
 * work and the work it needs taken in first, kept as that branch's latest run; one already run on
 * that commit with the same commands when its last task merged is taken as it
 * is. A run that cannot start stops them all, as on the PRD's one branch; what
 * crew found and could not start is the brain's, as there. The flow is told
 * once, of them all.
 */
export async function runPerFeature($: any, prdPath: string, work: Work, branches: readonly string[], home: string, reuse: boolean, commands: Awaited<ReturnType<typeof loadTestCommands>>, requirements: readonly Requirement[] | undefined, tell: (error: string) => Promise<string>): Promise<string> {
  const path = relativeOf(prdPath)
  const runs: { branch: string; ran: Ran; reused: boolean }[] = []
  const suspects = new Set<string>()
  const prep = (await loadSetupCommand($)) !== undefined
  // What crew found to run on each branch and could not start: the brain's to replace, told once of them all.
  const broken: Record<string, string> = {}
  let found: Awaited<ReturnType<typeof detectFound>> | undefined
  let stopped: string | undefined
  let at = home
  try {
    for (const branch of branches) {
      // The shared tasks' work and the work it needs, merged since its own last task: in it before it is tested, as QA will see it.
      if (branch !== work.branch) await bringBase($, path, branch)
      const tip = await branchTip($, branch)
      if (tip === undefined) continue
      const moved = await gitIn($, work.dir, ['checkout', '--detach', '--quiet', '--force', tip])
      if (moved.exitCode !== 0) {
        stopped = `crew 的工作目錄切不到 ${branch}（${tip.slice(0, 7)}），所以沒有跑測試：${cut(squeeze(moved.stderr), 160)}`
        break
      }
      const kept = ranOn((await loadWork($, path)) ?? work, branch)
      if (reuse && kept !== undefined && kept.sha === tip) {
        // Taken as it is only when it ran the commands that would run now: one added, changed or found since runs again.
        const here = await detectFound($, work.dir, tip, true, commands)
        const ranThen = testEntries(here.plan, commands, here.brain)
          .filter(e => e.key === undefined || here.rec.broken[e.key] === undefined)
          .map(e => redact(commandText(e.argv)))
        if (await ranSame($, kept, ranThen)) {
          found ??= here
          for (const [k, v] of Object.entries(here.rec.broken)) broken[k] = v
          runs.push({ branch, ran: kept, reused: true })
          continue
        }
      }
      // The packages differ from what the person's prep set crew's worktree up for: it runs again first, as before a merge's tests.
      if (prep && (await prepOwed($, work.dir, at, tip))) {
        await startPrep($, work.dir, undefined, 'merge')
        await prepDone(work.dir)
      }
      at = tip
      const r = await testsAfterMerge($, path, work.dir, tip, (featureOn(work, branch) ?? 'prd').toLowerCase(), '整份測試', false, branch, true, true)
      if ('error' in r && r.error !== undefined) {
        stopped = `在 ${branch}（${tip.slice(0, 7)}）跑測試沒有成功，所以這次沒有跑完：${r.error}`
        break
      }
      if (r.found !== undefined) found = r.found
      for (const [k, v] of Object.entries(r.broken ?? {})) broken[k] = v
      if (r.ran === undefined) continue
      const ran = r.ran
      for (const s of [...('broke' in r ? (r.untested ?? []) : []), ...(r.swapped?.tasks ?? [])]) suspects.add(s)
      runs.push({ branch, ran, reused: false })
      await serial('board', async () => {
        const latest = await loadWork($, path)
        if (latest !== undefined) await saveWork($, path, withRanOn(latest, branch, ran))
      })
    }
  } finally {
    // Back on the PRD's branch, as it was: crew's worktree is the features' workbench, and nothing is built there.
    await gitIn($, work.dir, ['checkout', '--quiet', '--force', work.branch])
  }
  if (stopped !== undefined) return tell(stopped)
  // Nothing to run on any of them: the test cases have no result for that reason, as for the PRD's one branch.
  if (runs.length === 0) return idleRun($, prdPath, work.dir, home, await detectFound($, work.dir, home, true, commands), requirements, tell)
  await syncCommits($)
  const board = await loadBoard($)
  if (board === null) return tell(boardProblem() ?? '找不到看板。')
  const g6 = gateG6(board)
  const latest = (await loadWork($, path)) ?? work
  const nameOf = (branch: string): string => {
    const f = featureOn(latest, branch)
    return f === BASE ? '共用基礎' : (f ?? branch)
  }
  // Each run counts the test cases of the features on its branch: another feature's are not in it.
  const counts = (branch: string, ran: Ran): { passed: number; total: number } => {
    const cases = board.prd_items.filter(i => branchFor(latest, i.id) === branch).flatMap(i => i.test_cases)
    return { passed: cases.filter(c => ran.results[c.id]?.result === 'passed').length, total: cases.length }
  }
  for (const r of runs) await note($, { kind: 'tests', run: r.ran.run, sha: r.ran.sha, exit: r.ran.exit, ...counts(r.branch, r.ran), ...(r.reused ? { reused: true } : {}), feature: nameOf(r.branch) })
  const failed = runs.filter(r => r.ran.exit !== 0)
  const exit = failed[0]?.ran.exit ?? 0
  // What failed is what the tech lead reads first: those runs' output, each named for its feature.
  const logs = await Promise.all((failed.length > 0 ? failed : runs).map(async r => ({ cmd: nameOf(r.branch), exit: r.ran.exit, output: await ranOutput($, r.ran) })))
  const summary = withSuspects(runs.map(r => `${nameOf(r.branch)}：${summaryWith(r.ran.parts ?? [], r.ran.stopped ?? [])}`).join('\n'), [...suspects])
  const said = `測試跑完，每個功能在自己的分支（${runs.map(r => `${nameOf(r.branch)} ${r.ran.sha.slice(0, 7)} exit ${r.ran.exit}${r.reused ? '，合回時跑過' : ''}`).join('；')}）：test case 通過 ${g6.covered}/${g6.total}。證據在 .crew/runs/。${suspectsSaid([...suspects], '失敗')}`
  toast($, `crew：${said}`)
  const first = runs[0]?.ran
  // A command that could not run is the brain's to replace, while it leads crew: the flow waits for it rather than ask.
  const fixing = found === undefined ? {} : await brainNews($, broken, found, work.dir)
  const tested = found === undefined ? {} : { tested: testedRun(found.plan, broken, found.brain) }
  await feed($, { type: 'tests_ran', board, output: outputTail(logs, TEST_OUTPUT), summary, exit, counted: runs.every(r => r.ran.counted === true), ...whose(runs.flatMap(r => r.ran.parts ?? [])), ...(first === undefined ? {} : whyFed(first)), ...tested, ...(requirements === undefined ? {} : { requirements }), ...fixing }, ON_TIMER)
  return said
}
