/** What crew says of a builder's worktree and the person's checkout: plain words, from what git showed. */

import { cut } from './prd'

/** Why crew stages nothing with a nested repo there, and what the builder does about it. */
export const nestedSaid = (untracked: readonly string[], linked: readonly string[]): string =>
  [
    `工作目錄裡有 crew 不能收進 git 的 git repo（裡面有自己的 .git）：${cut([...untracked, ...linked].join('、'), 300)}。git 收它時會照它自己的設定執行指令，在 sandbox 外面，所以它還在的時候，crew 不把工作目錄的修改收進 git（不 commit，也不收起來）。`,
    ...(untracked.length === 0 ? [] : ['不需要的話刪掉；要留著（例如測試用的範例 repo）就把它加進 .gitignore；需要的套件用套件管理工具安裝，不要用 git clone 或 git init 放進工作目錄。']),
    ...(linked.length === 0 ? [] : ['它在 git 裡是 submodule 的位置，裡面的 .git 卻不是 git 建立的（git 建的是一行「gitdir: 」指到主 repo 的 .git/modules），或那個位置（或路上的資料夾）是連結：是你放進去的 repo 或連結，就把它拿掉、留一個空資料夾；是你改了原本的 .git，就改回去，不確定就在 report 寫出來。']),
  ].join('')

/**
 * Why crew runs no git there with a repo the person's worktree prep left
 * where a submodule goes (a `git clone` into its folder): the prep's to fix,
 * not the builder's. crew does not trust it for being the prep's: a Cursor or
 * Codex run there can rewrite the config in its `.git` as well as any.
 */
export const prepNestedSaid = (paths: readonly string[]): string =>
  `worktree 準備指令在 submodule 的位置放了自己的 git repo：${cut(paths.join('、'), 200)}（裡面是 .git 資料夾，不是 git 建 submodule 時寫的那一行「gitdir: 」檔）。這個工作目錄有全端在 Cursor 或 Codex 上跑過，它可以改那個 repo 的設定，crew 的 git 碰到它就會照那個設定執行指令、在 sandbox 外面，所以 crew 不在這個工作目錄替全端 commit、合併或收起修改。要修：準備指令裡不要在 submodule 的位置 git clone，改用 git submodule update --init（git 會把 submodule 的資料放在主 repo 的 .git/modules）；改好之後把那個資料夾清空，再到設定重跑準備指令。`

/** What the builder does with conflicts left, as crew's prep and commit say it. */
export const conflictsSaid = (c: { marked: readonly string[]; bare: readonly string[] }): string =>
  [
    ...(c.marked.length === 0 ? [] : [`這些檔案還有衝突標記（<<<<<<< 或 >>>>>>> 開頭的行）：${cut(c.marked.join('、'), 300)}，把衝突標記改掉（git diff 看得到）。`]),
    ...(c.bare.length === 0
      ? []
      : [`這些檔案有衝突，但沒有標記可以改（二進位檔，或一邊刪除、一邊修改或改名），或還是其中一邊的原樣：${cut(c.bare.join('、'), 300)}。決定留哪個版本、把檔案改成那樣（要刪就刪掉），再在 commit 欄位的訊息裡照上面寫出這些檔案的完整路徑，crew 才當成你處理過了。`]),
  ].join('')

export type Checkout = { ref: string; head: string; changes: string[]; branches: string[] }

/** What changed in the person's checkout since `before`: new changes, and a branch or commit moved. Empty when nothing did. */
export const checkoutMoved = (before: Checkout, after: Checkout): string[] => {
  const was = new Set(before.changes)
  const added = after.changes.filter(line => !was.has(line))
  const name = (c: Checkout) => `${c.ref.replace(/^refs\/heads\//, '') || '（沒有分支）'} ${c.head.slice(0, 7)}`
  const nameOf = (line: string) => (line.split(' ')[0] ?? '').replace(/^refs\/heads\//, '')
  const moved = [...new Set([...after.branches.filter(line => !before.branches.includes(line)), ...before.branches.filter(line => !after.branches.some(a => nameOf(a) === nameOf(line)))].map(nameOf))]
  return [
    ...(added.length > 0 ? [`你的工作目錄多了 ${added.length} 個變更（${cut(added.map(t => t.slice(3)).join('、'), 160)}）`] : []),
    ...(moved.length > 0 ? [`你的分支 ${cut(moved.join('、'), 120)} 動了`] : []),
    ...(before.ref !== after.ref || before.head !== after.head ? [`你的 checkout 從 ${name(before)} 變成 ${name(after)}`] : []),
  ]
}
