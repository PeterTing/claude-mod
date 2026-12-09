import { describe, expect, test } from 'claude-code/testing'

import { prepNestedSaid } from './gitsaid'

describe('a repo the worktree prep left where a submodule goes', () => {
  test('crew says a run on Cursor or Codex could have changed it: the full-stack runs on either', () => {
    const said = prepNestedSaid(['vendor/lib'])
    expect(said).toMatch(/worktree 準備指令在 submodule 的位置放了自己的 git repo：vendor\/lib（/)
    expect(said).toMatch(/這個工作目錄有全端在 Cursor 或 Codex 上跑過，它可以改那個 repo 的設定，crew 的 git 碰到它就會照那個設定執行指令/)
    // Not Codex alone: with the Codex module off, the person has never run it.
    expect(said).not.toMatch(/在 Codex 上跑過/)
    expect(said).toMatch(/要修：準備指令裡不要在 submodule 的位置 git clone，改用 git submodule update --init/)
  })
})
