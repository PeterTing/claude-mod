/**
 * The git arguments crew adds in a worktree a full-stack on Codex wrote, apart
 * from the module that runs git there. Pure.
 */

/**
 * In a worktree a full-stack on Codex has written (hardIn), git looks into no
 * submodule or nested repo: one the builder made would run what its own config
 * says (a filter, a fetch's command) in crew's git, outside the sandbox. These
 * settings alone do not do it: a submodule's `ignore` in .gitmodules, which
 * the builder writes (or a commit holds), wins over them, so every git there
 * that diffs (status, diff of any kind, log) also says --ignore-submodules=all
 * on the command line (gitArgs), which wins over that; and a submodule's
 * change is said by its commit ids alone (`diff.submodule=short`), whatever
 * the person's own git says (`log` and `diff` open the submodule's repo to
 * show its commits). What still looks in whatever is said (git add -A, git
 * stash create, git commit with nothing staged, git stash apply's own status)
 * crew runs there otherwise (stageAll, shelveOnce, commitForCodex,
 * restoreShelf); a merge or a stash apply, which open a submodule's repo when
 * its commit conflicts, runs only with none there crew cannot trust (gitIn).
 */
export const SUBMODULES_SHUT = ['-c', 'diff.ignoreSubmodules=all', '-c', 'submodule.recurse=false', '-c', 'status.submoduleSummary=false', '-c', 'diff.submodule=short'] as const

/** The git commands that diff (a worktree, the index or commits) and so can look into a submodule: in a Codex builder's worktree, each says --ignore-submodules=all. */
const DIFFING = new Set(['status', 'diff', 'diff-index', 'diff-files', 'diff-tree', 'log', 'show', 'whatchanged'])

/** A git command's arguments in a worktree a Codex builder wrote: one that diffs also says --ignore-submodules=all, before any `--`. */
export const gitArgs = (args: readonly string[], hard: boolean): readonly string[] => {
  if (!hard || !DIFFING.has(args[0] ?? '')) return args
  const at = args.indexOf('--')
  return at === -1 ? [...args, '--ignore-submodules=all'] : [...args.slice(0, at), '--ignore-submodules=all', ...args.slice(at)]
}

/**
 * A builder worktree whose `.git` file no longer names the git dir git made it
 * with: crew merges and commits nothing of the builder's there, and says how to
 * put it right. (crew's other git there, a status or a merge back, goes by the
 * `.git` file as git does: Codex's sandbox does not let a run write it.
 * Cursor's neither, as tried on cursor-agent 2026.12.02-5c6ebdc (CURSOR_TESTED)
 * on macOS, 2026-12-06, with crew's own flags (sandbox on, no `--force`) in a
 * worktree whose `.git` is a file: writing, removing or renaming it from the
 * shell, `git init` there, and Cursor's own write and delete tools on it were
 * all refused, and it was unchanged after each run. Tried again on the same
 * version, 2026-12-07: Cursor's write tool on `.GIT` (another case of the name)
 * was refused, `>> .GIT` and `ln .git x` in the sandbox gave Operation not
 * permitted, and neither the write tool nor the sandbox could make `.cursor/`.
 * Not tried on Linux's sandbox. A new Cursor version is to be tried again
 * before crew relies on it.)
 */
export const tampered = (dir: string): string =>
  `${dir}/.git 已經不是 git 建立這個工作目錄時寫的那個檔（被改成連結、資料夾，或指到別的地方），crew 為了安全不在這裡替全端合併或 commit。先看看它是怎麼被改的；是資料夾或連結就先移到別處，再在主 repo 跑 git worktree repair ${dir}，git 會把正確的 .git 檔寫回去`
