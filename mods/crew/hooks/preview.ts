/**
 * The preview's controls (the demo pane): each says what the real control
 * would do, and does nothing. Moved out of register.tsx as it was (that file
 * is near the 1 MiB a hooks file may be).
 */
import { atom, update } from 'claude-code'
import { METHOD_LABEL } from './board'
import { ROLE_NAMES, type Snapshot } from './model'
import { toast, viewMoves } from './register'
import { codexLabel, labelOf } from './router'
import type { Actions } from './views'

/** Whether a reset waits to be confirmed, the same as register.tsx's (the scan reads an atom only where it is made). */
const confirming = atom({ plugin: 'crew', key: 'confirming' } as const, false)

/** The preview's controls: each says what it will do, and does nothing. */
export function previewActions($: any, snap: Snapshot): Actions {
  const would = (what: string) => toast($, `設計稿：實際會${what}`)
  const asked = (id: string) => snap.decisions.find(d => d.id === id)
  return {
    ...viewMoves($),
    viewRun: (role, run) => (run.live === true ? would(`把左邊的主畫面換成${ROLE_NAMES[role]}正在跑的對話`) : viewMoves($).viewRun(role, run)),
    backToMain: () => would('回到主對話'),
    pick: path => toast($, `設計稿：選了 ${path}`),
    start: path => would(path === undefined ? '用選好的 PRD 開始，PM 先把它拆成功能和驗收條件' : `用 ${path} 開始`),
    notNow: () => would('關上面板，這次不啟動 crew'),
    resume: () => would('從停下的地方接續'),
    recheck: feature => would(`再請 QA 在 app 裡實際操作 ${feature}`),
    carry: () => would('把另一份 crew 的進度接過來'),
    skipCarry: () => would('不接另一份 crew 的進度'),
    answer: id => {
      const d = asked(id)
      would(`把回答交給 ${d === undefined || d.from === 'crew' || d.from === 'brain' ? 'crew' : ROLE_NAMES[d.from]}`)
    },
    approve: id => would(asked(id)?.kind === 'design' ? `核准 ${asked(id)?.design ?? id}` : '執行大腦的建議，記成一條決定'),
    reject: (id, reason) => would(asked(id)?.kind === 'design' ? `把 ${asked(id)?.design ?? id} 退回給 UI/UX，原因：${reason ?? ''}` : '不執行大腦的建議'),
    viewDesign: id => (id === null ? undefined : would(`在面板顯示 ${id} 的內容`)),
    ask: role => would(`把問題交給 ${ROLE_NAMES[role]}`),
    rotate: role => would(`在 ${ROLE_NAMES[role]} 閒置後換新對話，帶記憶重開`),
    testCommand: text => {
      const m = /^(add|remove|set)\s+(\d+\s*)?([\s\S]*)$/.exec(text.trim())
      const n = (m?.[2] ?? '').trim()
      return would(m === null ? `把測試指令設成 ${text}` : m[1] === 'add' ? `加一條測試指令 ${n} ${m[3] ?? ''}`.replace(/\s+/g, ' ') : m[1] === 'remove' ? `刪掉第 ${n} 條測試指令` : `把第 ${n} 條測試指令改成 ${m[3] ?? ''}`)
    },
    foundTest: (key, run) => {
      const r = snap.settings?.found?.rows.find(x => x.key === key)
      return would(key.startsWith('brain:') ? `拿掉大腦換上的 ${r?.cmd ?? key}` : `${run ? '恢復跑' : '不跑'} crew 找到的 ${r?.dir ?? key} 這條`)
    },
    setupCommand: text => would(`把 worktree 準備指令設成 ${text}`),
    startCommand: text => would(`把 app 的啟動指令設成 ${text}`),
    stopCommand: text => would(`把關掉 app 的指令設成 ${text}`),
    appUrl: text => would(`把 app 網址設成 ${text}`),
    noApp: on => would(on ? '記下這個專案沒有 app' : '改回做完的功能要 QA 截圖'),
    staging: text => would(`staging ${text}`),
    testAccounts: text => would(`把測試帳號的檔案設成 ${text}`),
    verifyMethod: (tc, method) => would(`把 ${tc} 改成用「${METHOD_LABEL[method]}」驗證`),
    setupRun: () => would('在 crew 的分支試跑 worktree 準備指令'),
    pinMemory: id => would(`把 ${id} 固定附上給每個全端`),
    unpinMemory: id => would(`${id} 不再固定附上給每個全端`),
    runTests: () => would('在全端的工作目錄跑測試'),
    tuning: mode => would(mode === 'auto' ? '改成大腦自己處置' : '改成大腦先問你'),
    usageGuard: on => would(on ? '打開 Claude 用量保護' : '關掉 Claude 用量保護'),
    usageWarn: () => would('換提醒的門檻'),
    usagePause: kind => would(`換 ${kind === 'five_hour' ? '5 小時' : '7 天'}上限的暫停門檻`),
    usageGoOn: () => would('這次照常做，到這次重置為止不再暫停'),
    agents: n => would(n === 1 ? '改成一次做一件任務' : `改成最多 ${n} 個 agent 同時做任務`),
    openOnLoad: open => would(open ? '在 Claude Code 開啟時打開這個面板' : '在 Claude Code 開啟時不打開這個面板'),
    selfPublish: on => would(on ? '讓 crew 自己更新待你決定頁' : '改請大腦發佈待你決定頁'),
    reset: sure => {
      if (!sure) return void update($, confirming, () => true)
      void update($, confirming, () => false)
      would('重設這個 session 的流程和角色')
    },
    consolidate: () => would('整理今天的記憶'),
    recall: q => would(`找出和「${q}」有關的記憶`),
    remember: text => would(`記下偏好：${text}`),
    takeover: on => would(on ? '讓大腦接手這個 repo：從現在起，之後每個 session 也從你的第一句話起由大腦主導' : '不再讓大腦接手這個 repo'),
    confirmDraft: () => would('用這份 PRD 草稿開始，PM 先把它拆成功能和驗收條件'),
    reviewInPane: () => would('改在面板和網頁一件一件決定：設計稿核准或退回、問題直接回答'),
    reviewOnPage: () => would('改回在待你決定頁決定：用現在的看板和問題重做這一頁'),
    readPage: () => would('請大腦讀待你決定頁上的留言，把你在頁面上的決定轉給 crew'),
    closeApp: () => would('關掉留給你驗收的 app'),
    reopenFix: id => would(`把大腦處理的 ${id} 交回給你決定`),
    accept: (feature, verdict) => would(verdict === 'passed' ? `記下你通過了 ${feature}` : verdict === 'mine' ? `把 ${feature} 拉回待你驗收` : `把你要改的地方交給 Tech lead，排在還沒開工的任務前面改 ${feature}`),
    roleMode: (role, mode) => would(mode === 'auto' ? `讓 ${ROLE_NAMES[role]} 照系統預設：大腦挑引擎，每件工作從下限開始往上升` : `讓 ${ROLE_NAMES[role]} 固定用你選的模型，不升級，大腦也不換`),
    roleFloor: (role, engine, pick) => would(`把 ${ROLE_NAMES[role]} 在 ${engine === 'codex' ? 'Codex' : 'Claude'} 上的下限改成 ${pick.model === undefined ? `effort ${pick.effort ?? ''}` : engine === 'codex' ? codexLabel(pick.model) : labelOf(pick.model)}，難的工作從這裡往上`),
    roleEngine: (role, engine) =>
      would(engine === 'cursor' ? `讓 ${ROLE_NAMES[role]} 每件工作先用 Cursor，沒過改用 Claude` : engine === 'agy' ? `讓 ${ROLE_NAMES[role]} 每件工作先用 Antigravity，沒過改用 Claude` : `讓 ${ROLE_NAMES[role]} 預設用 ${engine === 'codex' ? 'Codex' : 'Claude'}`),
    roleFixed: (role, change) => would(`讓 ${ROLE_NAMES[role]} 固定用 ${change.engine === undefined ? change.model ?? `effort ${change.effort ?? ''}` : change.engine === 'codex' ? 'Codex' : change.engine === 'agy' ? 'Antigravity' : 'Claude'}`),
    roleLimit: (role, limit) => would(limit === 'tier' ? `讓 ${ROLE_NAMES[role]} 的輪替門檻依任務大小` : `把 ${ROLE_NAMES[role]} 的輪替門檻固定在 ${Math.round(limit / 1000)}K`),
    askBeforeSwitch: ask => would(ask ? '讓大腦換模型前先問你' : '讓大腦自己換模型，事後記成決定'),
    modelAnswer: (id, yes) => {
      const a = snap.modelAsks?.find(x => x.id === id)
      would(a === undefined ? `處理 ${id}` : `照「${yes ? a.yes : a.no}」處理 ${id}`)
    },
    checkCodex: () => would('重新檢查這台電腦的 Codex：找不找得到 codex 指令、有沒有登入'),
    codexModule: on => would(on ? '打開 Codex 模組：角色可以選 Codex' : '停用 Codex 模組：沒有角色用 Codex，Codex 的設定留著'),
    checkCursor: () => would('重新檢查 crew 的 Cursor：找不找得到 cursor-agent、有沒有登入'),
    cursorModule: on => would(on ? '使用 Cursor：先用 Cursor 的角色（預設是全端）每件工作先用 Cursor，沒過改用 Claude' : '停用 Cursor：沒有工作交給 Cursor'),
    checkAgy: () => would('重新檢查 crew 的 Antigravity：找不找得到 agy 指令、有沒有登入、可以用哪些模型'),
    agyModule: on => would(on ? '使用 Antigravity：全端的工作在 Cursor 不能用或在 Cursor 上做過時改用 Antigravity，設成先用 Antigravity 或固定 Antigravity 模型的角色工作先在 Antigravity 上做，沒過改用 Claude' : '停用 Antigravity：沒有工作交給 Antigravity，角色的設定留著'),
    openWeb: () => would('在瀏覽器打開 crew 的網頁'),
    tailnet: open => would(open ? '用 tailscale serve 把網頁開放給你 tailnet 裡、用你的帳號登入的裝置' : '停掉 tailscale serve，網頁只限這台電腦'),
    pairDevice: () => would('顯示一組配對碼（例如 482-913），10 分鐘內在手機輸入'),
    unpairDevice: id => would(`移除 ${snap.web?.tailnet?.devices.find(d => d.id === id)?.name ?? id}，它要再配對一次才連得到`),
    webOnStart: open => would(open ? '讓 crew 啟動時自動打開網頁' : '讓 crew 啟動時不打開網頁'),
  }
}
