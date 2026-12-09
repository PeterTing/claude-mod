import { describe, expect, test } from 'claude-code/testing'

import { appNextWords, appTakenWords, carriedAppIn, carriedAppOf, carriedLine, carriedProposalOf, carriedQuestion, withoutAppUnset } from './appcarry'
import { APP_NONE } from './flow'
import { APP_YES } from './live'
import { commandText, QUESTION_MAX } from './register'

/**
 * How QA starts the app, as another copy of crew kept it for a repo: what
 * comes over with its record, kept apart from this copy's own settings, and
 * how crew shows it to the person before anything runs it.
 */

const ROOT = '/repo'
const FROM = '用 --plugin-dir 載入的那一份'
const OTHER = {
  [`start:${ROOT}`]: { argv: ['python3', 'app.py'] },
  [`stop:${ROOT}`]: { argv: ['pkill', '-f', 'app.py'] },
  [`url:${ROOT}`]: { url: 'http://127.0.0.1:4310' },
  [`accounts:${ROOT}`]: { path: 'seed/users.json' },
  'start:/elsewhere': { argv: ['npm', 'run', 'dev'] },
  'url:/elsewhere': { url: 'http://localhost:3000' },
}

describe('what comes over of the app', () => {
  test('takes the other copy’s start, stop, URL and test accounts file of this repo, and nothing of another repo', () => {
    expect(carriedAppOf(OTHER, ROOT, new Set(), FROM, 7)).toEqual({ from: FROM, at: 7, start: ['python3', 'app.py'], stop: ['pkill', '-f', 'app.py'], url: 'http://127.0.0.1:4310', accounts: 'seed/users.json' })
    expect(carriedAppOf(OTHER, '/elsewhere', new Set(), FROM, 7)).toEqual({ from: FROM, at: 7, start: ['npm', 'run', 'dev'], url: 'http://localhost:3000' })
    expect(carriedAppOf(OTHER, '/nowhere', new Set(), FROM, 7)).toBeUndefined()
    // Read back as it was kept.
    const c = carriedAppOf(OTHER, ROOT, new Set(), FROM, 7)
    expect(carriedAppIn(JSON.parse(JSON.stringify(c)))).toEqual(c)
    expect(carriedAppIn({ ...c, start: 'python3 app.py' })).toBeUndefined()
    expect(carriedAppIn('x')).toBeUndefined()
  })

  test('brings nothing when this copy has any app setting of its own, or one carried already', () => {
    for (const k of ['start', 'stop', 'url', 'accounts', 'appCarried']) expect(carriedAppOf(OTHER, ROOT, new Set([`${k}:${ROOT}`]), FROM, 7)).toBeUndefined()
    // Another repo's setting of this copy's is no reason.
    expect(carriedAppOf(OTHER, ROOT, new Set(['start:/elsewhere']), FROM, 7)).toBeDefined()
  })

  test('brings nothing without a start command of words and a URL', () => {
    const url = { [`url:${ROOT}`]: { url: 'http://127.0.0.1:4310' } }
    expect(carriedAppOf({ ...url, [`start:${ROOT}`]: 'python3 app.py' }, ROOT, new Set(), FROM, 7)).toBeUndefined()
    expect(carriedAppOf({ ...url, [`start:${ROOT}`]: { argv: [] } }, ROOT, new Set(), FROM, 7)).toBeUndefined()
    expect(carriedAppOf({ [`start:${ROOT}`]: { argv: ['python3', 'app.py'] } }, ROOT, new Set(), FROM, 7)).toBeUndefined()
    expect(carriedAppOf({ [`start:${ROOT}`]: { argv: ['python3', 'app.py'] }, [`url:${ROOT}`]: { url: '' } }, ROOT, new Set(), FROM, 7)).toBeUndefined()
  })
})

/** The other copy's settings of ROOT with one of them in place of its own (`undefined` takes it out). */
const otherWith = (k: 'start' | 'stop' | 'url' | 'accounts', v: unknown) => {
  const rest: Record<string, unknown> = Object.fromEntries(Object.entries(OTHER).filter(([key]) => key !== `${k}:${ROOT}`))
  return v === undefined ? rest : { ...rest, [`${k}:${ROOT}`]: k === 'url' ? { url: v } : k === 'accounts' ? { path: v } : { argv: v } }
}
/** Each the longest app_setup takes: commands of 400 characters as the person reads them, a URL and a test accounts path of 200. */
const LONGEST = {
  start: ['node', 'x'.repeat(395)],
  stop: ['pkill', 'y'.repeat(394)],
  url: `http://localhost:3000/${'a'.repeat(178)}`,
  accounts: `seed/${'b'.repeat(190)}.json`,
}

describe('what does not fit the rules app_setup takes QA’s settings under is not brought over', () => {
  test('a command longer than 400 characters as the person reads it, the start or the stop command', () => {
    expect(commandText(LONGEST.start)).toHaveLength(400)
    expect(commandText(LONGEST.stop)).toHaveLength(400)
    expect(carriedAppOf(otherWith('start', LONGEST.start), ROOT, new Set(), FROM, 7)?.start).toEqual(LONGEST.start)
    expect(carriedAppOf(otherWith('stop', LONGEST.stop), ROOT, new Set(), FROM, 7)?.stop).toEqual(LONGEST.stop)
    expect(carriedAppOf(otherWith('start', ['node', 'x'.repeat(396)]), ROOT, new Set(), FROM, 7)).toBeUndefined()
    expect(carriedAppOf(otherWith('stop', ['pkill', 'y'.repeat(395)]), ROOT, new Set(), FROM, 7)).toBeUndefined()
    // Counted as the person reads it: the quotes around a word with a space count too (400 without them, 402 with).
    expect(carriedAppOf(otherWith('start', ['node', `${'x'.repeat(197)} ${'x'.repeat(197)}`]), ROOT, new Set(), FROM, 7)).toBeUndefined()
  })

  test('a line break or another control character in a command, the URL or the test accounts path', () => {
    expect(carriedAppOf(otherWith('start', ['python3', 'app.py\nrm -rf ~']), ROOT, new Set(), FROM, 7)).toBeUndefined()
    expect(carriedAppOf(otherWith('start', ['python3', 'app.py\r']), ROOT, new Set(), FROM, 7)).toBeUndefined()
    expect(carriedAppOf(otherWith('stop', ['pkill', '-f', 'app.py\u2028x']), ROOT, new Set(), FROM, 7)).toBeUndefined()
    expect(carriedAppOf(otherWith('start', ['python3', 'app\u0007.py']), ROOT, new Set(), FROM, 7)).toBeUndefined()
    expect(carriedAppOf(otherWith('url', 'http://127.0.0.1:4310/\n'), ROOT, new Set(), FROM, 7)).toBeUndefined()
    expect(carriedAppOf(otherWith('accounts', 'seed/users\t.json'), ROOT, new Set(), FROM, 7)).toBeUndefined()
  })

  test('a command the settings would not write back word for word', () => {
    expect(carriedAppOf(otherWith('start', ['python3', `it's "x"`]), ROOT, new Set(), FROM, 7)).toBeUndefined()
    expect(carriedAppOf(otherWith('start', ['npm', 'run', 'dev;', 'rm']), ROOT, new Set(), FROM, 7)).toBeUndefined()
  })

  test('a URL not on this computer, or longer than 200 characters', () => {
    expect(carriedAppOf(otherWith('url', 'https://app.example.com'), ROOT, new Set(), FROM, 7)).toBeUndefined()
    expect(carriedAppOf(otherWith('url', 'http://192.168.0.5:3000'), ROOT, new Set(), FROM, 7)).toBeUndefined()
    expect(carriedAppOf(otherWith('url', LONGEST.url), ROOT, new Set(), FROM, 7)?.url).toBe(LONGEST.url)
    expect(carriedAppOf(otherWith('url', `${LONGEST.url}a`), ROOT, new Set(), FROM, 7)).toBeUndefined()
  })

  test('a test accounts path app_setup would refuse, or longer than 200 characters', () => {
    for (const path of ['/etc/passwd', '~/users.json', '../users.json', 'seed//users.json', '.env', 'config/.env.test', `${LONGEST.accounts}x`])
      expect(carriedAppOf(otherWith('accounts', path), ROOT, new Set(), FROM, 7)).toBeUndefined()
    expect(carriedAppOf(otherWith('accounts', LONGEST.accounts), ROOT, new Set(), FROM, 7)?.accounts).toBe(LONGEST.accounts)
  })

  test('read back, what this copy kept is held to the same rules', () => {
    const c = carriedAppOf(OTHER, ROOT, new Set(), FROM, 7)
    expect(carriedAppIn(c)).toEqual(c)
    expect(carriedAppIn({ ...c, start: ['python3', 'app.py\nx'] })).toBeUndefined()
    expect(carriedAppIn({ ...c, stop: ['pkill', 'y'.repeat(395)] })).toBeUndefined()
    expect(carriedAppIn({ ...c, url: 'https://app.example.com' })).toBeUndefined()
    expect(carriedAppIn({ ...c, accounts: '.env' })).toBeUndefined()
  })
})

describe('the question on what came over', () => {
  test('each the longest app_setup takes, the question holds the commands, the URL, the file and what each press does whole, the features waiting cut short instead', () => {
    const c = carriedAppOf({ [`start:${ROOT}`]: { argv: LONGEST.start }, [`stop:${ROOT}`]: { argv: LONGEST.stop }, [`url:${ROOT}`]: { url: LONGEST.url }, [`accounts:${ROOT}`]: { path: LONGEST.accounts } }, ROOT, new Set(), FROM, 7)
    expect(c).toBeDefined()
    const features = Array.from({ length: 8 }, (_, i) => `PRD-00${i + 1} ${'功能名稱'.repeat(8)}`).join('、')
    for (const q of [carriedQuestion(carriedProposalOf(c!), features), carriedQuestion(carriedProposalOf(c!), '', features)]) {
      expect([...q].length).toBeLessThanOrEqual(QUESTION_MAX)
      expect(q).toContain(`啟動指令**：\`${commandText(LONGEST.start)}\``)
      expect(q).toContain(`關掉 app 的指令**：\`${commandText(LONGEST.stop)}\``)
      expect(q).toContain(`app 網址**：\`${LONGEST.url}\``)
      expect(q).toContain(`測試帳號檔**：\`${LONGEST.accounts}\``)
      expect(q).toContain(`- 按［${APP_YES}］`)
      expect(q).toContain('- 按［改設定］')
      expect(q).toContain(`［${APP_NONE}］`)
      // The list of features is what was cut short, and it says so.
      expect(q).toMatch(/PRD-001 [^。]*…。/)
      expect(q).not.toContain('PRD-008')
    }
  })


  test('the question says where the settings came from and masks what looks like a secret', () => {
    const key = `sk-ant-api03-${'a'.repeat(40)}`
    const p = carriedProposalOf({ from: FROM, at: 7, start: ['env', `API_KEY=${key}`, 'python3', 'app.py'], url: 'http://127.0.0.1:4310', accounts: 'seed/users.json' })
    expect(p.carried).toEqual({ from: FROM, at: 7 })
    expect(p.found.start).toBe(`另一份 crew（${FROM}）存的設定`)
    const q = carriedQuestion(p, 'PRD-001 方案選擇頁')
    expect(q).toMatch(/^\*\*QA 要開 app 截圖了：用另一份 crew 帶過來的設定可以嗎？\*\*/)
    expect(q).toMatch(/現在等著截圖的：PRD-001 方案選擇頁。/)
    expect(q).toMatch(/你接過來的進度原本在另一份 crew（用 --plugin-dir 載入的那一份）/)
    expect(q).toMatch(/啟動指令\*\*：`env API_KEY=[\s\S]*python3 app\.py`/)
    expect(q).toMatch(/app 網址\*\*：`http:\/\/127\.0\.0\.1:4310`/)
    expect(q).toMatch(/測試帳號檔\*\*：`seed\/users\.json`/)
    expect(q).not.toContain(key)
    expect(q).not.toMatch(/QA 從 repo 找到/)
    // No stop command: no line for one.
    expect(q).not.toMatch(/關掉 app 的指令\*\*/)
    // The way for a project with no app is there (its words are noapp.ts's).
    expect(q).toMatch(/［這個專案沒有 app］/)
    // A stop command, and no test accounts file.
    const s = carriedQuestion(carriedProposalOf({ from: FROM, at: 7, start: ['docker', 'compose', 'up', '-d'], stop: ['docker', 'compose', 'down'], url: 'http://localhost:3000' }), '')
    expect(s).toMatch(/關掉 app 的指令\*\*：`docker compose down`/)
    expect(s).toMatch(/測試帳號檔\*\*：沒有設/)
    expect(s).toMatch(/還有關掉 app 的指令，都存好之後 QA 才開始/)
    expect(s).not.toMatch(/現在等著截圖的/)
  })

  test('with features waiting on the person, the question says the card’s ［開 app］ needs them', () => {
    const q = carriedQuestion(carriedProposalOf({ from: FROM, at: 7, start: ['python3', 'app.py'], url: 'http://127.0.0.1:4310' }), '', 'PRD-002 首頁問候語')
    expect(q).toMatch(/^\*\*要開 app 給你驗收：用另一份 crew 帶過來的設定可以嗎？\*\*/)
    expect(q).toMatch(/有功能在等你驗收：PRD-002 首頁問候語。卡片上的［開 app］/)
    expect(q).toMatch(/等你驗收的卡片上就會有［開 app］/)
    expect(q).not.toMatch(/現在等著截圖的/)
  })

  test('the line as it comes over masks what looks like a secret', () => {
    const key = `sk-ant-api03-${'b'.repeat(40)}`
    const line = carriedLine({ from: FROM, at: 7, start: ['env', `TOKEN=${key}`, 'python3', 'app.py'], url: 'http://127.0.0.1:4310' })
    expect(line).toMatch(/^✓ 開 app 的設定也帶過來了（啟動指令 env TOKEN=.*python3 app\.py、網址 http:\/\/127\.0\.0\.1:4310）：還沒用過。第一次要開 app 之前，crew 會在「待你決定」給你看一次，你按了才用$/)
    expect(line).not.toContain(key)
  })

  test('the answer’s words name the copy only for a carried proposal', () => {
    expect(appTakenWords({ carried: { from: FROM, at: 7 } })).toBe('已照另一份 crew 帶過來的設定設好 app')
    expect(appTakenWords({})).toBe('已照 QA 的建議設定 app')
    expect(appTakenWords(undefined)).toBe('已照 QA 的建議設定 app')
  })

  test('what comes next, as the answer to the press says it: the cards’ ［開 app］ only on the question with features waiting for the person', () => {
    const c = carriedProposalOf({ from: FROM, at: 7, start: ['python3', 'app.py'], url: 'http://127.0.0.1:4310' })
    const atAccept = carriedQuestion(c, '', 'PRD-002 首頁問候語')
    expect(appNextWords(atAccept, c)).toBe('等你驗收的卡片上現在可以按［開 app］，crew 會照這些設定把 app 開起來給你看。要改的話在「設定」分頁。')
    const qa = 'QA 接著一個一個功能開 app、實際操作並截圖，才交給你驗收；要改的話在「設定」分頁。'
    expect(appNextWords(carriedQuestion(c, 'PRD-001 方案選擇頁'), c)).toBe(qa)
    // QA's own proposal: as before, whatever its words.
    expect(appNextWords(atAccept, {})).toBe(qa)
  })

  test('only the app’s two names leave what is unset', () => {
    // The names as setupNow gives them (register.tsx): change them there, and here too.
    expect(withoutAppUnset(['測試指令', 'app 的啟動指令', 'app 網址'])).toEqual(['測試指令'])
    expect(withoutAppUnset(['app 網址'])).toEqual([])
    expect(withoutAppUnset(['測試指令'])).toEqual(['測試指令'])
  })
})
