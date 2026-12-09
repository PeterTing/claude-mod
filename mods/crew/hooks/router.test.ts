import { describe, expect, test } from 'claude-code/testing'

import { autoPick, cursorLabel, floorOf, hardTier, isMove, jobRole, ladderOf, pickSaid, routeFor, tierFor, tunedRoute } from './router'

describe('tierFor', () => {
  test('sizes a PRD split by how long the PRD is', () => {
    expect(tierFor({ kind: 'split_prd', size: 400 })).toBe('M')
    expect(tierFor({ kind: 'split_prd', size: 2_500 })).toBe('L')
    expect(tierFor({ kind: 'split_prd', size: 9_000 })).toBe('XL')
  })

  test('sizes test case writing by how many criteria there are', () => {
    expect(tierFor({ kind: 'write_tests', size: 6 })).toBe('S')
    expect(tierFor({ kind: 'write_tests', size: 20 })).toBe('M')
    expect(tierFor({ kind: 'write_tests', size: 45 })).toBe('L')
  })

  test('raises a task that touches a risky area', () => {
    expect(tierFor({ kind: 'write_tests', size: 6, text: '金流 webhook 驗簽' })).toBe('M')
    expect(tierFor({ kind: 'split_prd', size: 400, text: 'database migration for billing' })).toBe('L')
    expect(tierFor({ kind: 'split_prd', size: 9_000, text: 'auth' })).toBe('XL')
  })

  test('raises one tier for every two failures', () => {
    expect(tierFor({ kind: 'write_tests', size: 6, failures: 1 })).toBe('S')
    expect(tierFor({ kind: 'write_tests', size: 6, failures: 2 })).toBe('M')
    expect(tierFor({ kind: 'write_tests', size: 6, failures: 4 })).toBe('L')
  })

  test('treats short confirmations as small', () => {
    expect(tierFor({ kind: 'confirm_gaps', size: 2 })).toBe('S')
    expect(tierFor({ kind: 'confirm_gaps', size: 12 })).toBe('M')
  })
})

describe('routeFor', () => {
  test('maps each tier to its model, effort and context limit', () => {
    expect(routeFor('qa', 'S')).toEqual({ tier: 'S', model: 'sonnet', label: 'Sonnet 5.5', effort: 'medium', limit: 60_000 })
    expect(routeFor('qa', 'M')).toMatchObject({ model: 'sonnet', effort: 'high', limit: 100_000 })
    expect(routeFor('qa', 'L')).toMatchObject({ model: 'opus', effort: 'high', limit: 160_000 })
    expect(routeFor('qa', 'XL')).toMatchObject({ model: 'opus', effort: 'xhigh', limit: 256_000 })
  })

  test('keeps each role at or above its floor', () => {
    expect(routeFor('pm', 'S')).toMatchObject({ label: 'Sonnet 5.5', effort: 'high' })
    expect(routeFor('fullstack', 'S')).toMatchObject({ label: 'Sonnet 5.5', effort: 'high' })
    expect(routeFor('techlead', 'S')).toMatchObject({ label: 'Sonnet 5.5', effort: 'high' })
    expect(routeFor('techlead', 'XL')).toMatchObject({ label: 'Opus 5.5', effort: 'xhigh' })
  })

  test('each job climbs the ladder the 2026-12-02 evaluation gave it', () => {
    // Specs, test cases and plans: Sonnet, hard ones Opus.
    expect(routeFor('pm', 'L')).toMatchObject({ label: 'Opus 5.5' })
    expect(routeFor('techlead', 'M')).toMatchObject({ label: 'Sonnet 5.5' })
    // Screens: Fable, hard ones Opus.
    expect(routeFor('uiux', 'S')).toMatchObject({ label: 'Fable 5.2', effort: 'medium' })
    expect(routeFor('uiux', 'L')).toMatchObject({ label: 'Fable 5.2', effort: 'high' })
    // Code on Claude (Cursor did not pass it, or is off): Sonnet, hard ones Fable.
    expect(routeFor('fullstack', 'M')).toMatchObject({ label: 'Sonnet 5.5', effort: 'high' })
    expect(routeFor('fullstack', 'L')).toMatchObject({ label: 'Fable 5.2', effort: 'high' })
    // The tech lead's code review: Sonnet, hard ones Fable; marked as a review.
    expect(routeFor('review', 'S')).toEqual({ tier: 'S', model: 'sonnet', label: 'Sonnet 5.5', effort: 'high', limit: 60_000, review: true })
    expect(routeFor('review', 'L')).toMatchObject({ label: 'Fable 5.2', review: true })
    expect(jobRole('review')).toBe('techlead')
    expect(jobRole('uiux')).toBe('uiux')
  })

  test('a task that touches money, permissions or security is at the least hard', () => {
    expect(hardTier('S', '退款流程的金流 webhook')).toBe('L')
    expect(hardTier('M', 'auth middleware')).toBe('L')
    expect(hardTier('XL', 'auth')).toBe('XL')
    expect(hardTier('S', '首頁的標題')).toBe('S')
    // Words, not letters: an author's name, a stack trace, a log line in a handler or a blog's info card is no risk.
    expect(hardTier('S', 'show the author on each post')).toBe('S')
    expect(hardTier('S', 'print the stack trace')).toBe('S')
    expect(hardTier('S', 'add a debug log in the handler')).toBe('S')
    expect(hardTier('S', 'BlogInfo card')).toBe('S')
    expect(hardTier('S', 'OAuth callback')).toBe('L')
    expect(hardTier('M', 'fix the race in the queue')).toBe('L')
    // How a task names money, sign-in and secrets: in words, and in the code it names (camelCase, snake_case, paths).
    const named = ['重設密碼流程', '錢包提款', '登入後跳轉', 'refund', 'checkout', 'OAuth2 login', 'only authenticated users', 'Unauthorized 回 401', 'hooks/useAuth.ts', 'AuthService', 'auth_token', 'PaymentService.refund()', 'billingAddress', 'webhookHandler', 'runMigrations', 'migration_001.sql', 'resetPassword', 'API_KEY', 'use2FA']
    expect(named.filter(text => hardTier('M', text) !== 'L')).toEqual([])
  })

  test('every word on the list makes a task hard, in Chinese and as code names it; words that only hold its letters do not', () => {
    // Each sample holds one word of the list, so dropping that word turns its row red.
    const zh: [string, string][] = [
      ['金流', '串接金流'],
      ['付款', '付款頁'],
      ['支付', '行動支付'],
      ['退款', '退款申請'],
      ['遷移', '資料遷移'],
      ['權限', '管理員權限'],
      ['資安', '資安檢查'],
      ['個資', '個資遮罩'],
      ['並行', '並行下載'],
      ['退費', '退費規則'],
      ['結帳', '結帳頁'],
      ['錢包', '錢包餘額'],
      ['提款', '提款紀錄'],
      ['儲值', '儲值卡'],
      ['授權', '授權碼'],
      ['登入', '登入頁'],
      ['密碼', '密碼規則'],
      ['金鑰', '金鑰輪替'],
      ['憑證', '憑證更新'],
      ['加密', '加密欄位'],
      ['身分驗證', '身分驗證流程'],
      ['身份驗證', '身份驗證流程'],
      ['驗證碼', '簡訊驗證碼'],
    ]
    const en: [string, string][] = [
      ['payment', 'PaymentForm'],
      ['payments', 'payments page'],
      ['billing', 'billing_page'],
      ['webhook', 'stripeWebhooks'],
      ['migration', 'run_migrations'],
      ['auth', 'auth'],
      ['oauth', 'oauthCallback'],
      ['unauthorized', 'show unauthorized'],
      ['authn', 'authn layer'],
      ['authz', 'authz_rules'],
      ['authentication', 'authentication'],
      ['authenticate', 'authenticateUser'],
      ['authorization', 'authorization header'],
      ['authorize', 'authorize_request'],
      ['security', 'securityHeaders'],
      ['concurrency', 'concurrency_limit'],
      ['race condition', 'fix a race condition'],
      ['races', 'two races'],
      ['refunds', 'list refunds'],
      ['refunded', 'refunded orders'],
      ['checkout', 'checkoutPage'],
      ['wallet', 'wallet_id'],
      ['withdraw', 'withdrawButton'],
      ['withdrawal', 'withdrawals'],
      ['withdrawn', 'withdrawn bids'],
      ['migrate', 'migrated_rows'],
      ['login', 'loginForm'],
      ['sign in', 'signIn'],
      ['password', 'password_hint'],
      ['passwd', 'passwd file'],
      ['secret', 'clientSecret'],
      ['credentials', 'credentials page'],
      ['api key', 'apiKey'],
      ['api keys', 'API_KEYS'],
      ['jwt', 'jwtToken'],
      ['2fa', '2fa page'],
      ['mfa', 'mfa_enabled'],
      ['otp', 'otpCode'],
      ['pii', 'pii fields'],
      ['permission', 'userPermissions'],
      ['privacy', 'privacy policy'],
      ['encrypt', 'encryptField'],
      ['decrypt', 'decrypts'],
      ['encryption', 'encryption_at_rest'],
      ['encrypted', 'encrypted notes'],
      ['csrf', 'csrfToken'],
      ['xss', 'xss filter'],
      ['concurrent', 'concurrent uploads'],
      ['concurrently', 'run concurrently'],
    ]
    expect([...zh, ...en].filter(([, text]) => hardTier('M', text) !== 'L')).toEqual([])
    // Letters of a word inside another are no risk.
    for (const text of ['authorName', 'keyboard', 'paginate', 'embrace']) expect([text, hardTier('S', text)]).toEqual([text, 'S'])
  })

  test('splits a PRD harder on the words crew always looked for, not on the sign-in nearly every PRD has', () => {
    expect(tierFor({ kind: 'split_prd', size: 400, text: '會員登入後可以改密碼' })).toBe('M')
    expect(tierFor({ kind: 'split_prd', size: 400, text: 'list each post with its author' })).toBe('M')
    expect(tierFor({ kind: 'split_prd', size: 400, text: 'checkout with Stripe payments' })).toBe('L')
    expect(tierFor({ kind: 'split_prd', size: 400, text: '串接 OAuth 登入' })).toBe('L')
  })

  test('keeps the tier’s context limit when a floor raises the model', () => {
    expect(routeFor('pm', 'S').limit).toBe(60_000)
    expect(routeFor('techlead', 'S').limit).toBe(60_000)
  })

  test('escalates past XL to the ladder’s last step at xhigh', () => {
    // Code and review that Fable did not pass get a fresh look from Opus; specs and tests that Opus did not, from Fable.
    expect(routeFor('fullstack', 'XL', { beyond: true })).toMatchObject({ model: 'opus', label: 'Opus 5.5', effort: 'xhigh', limit: 256_000, beyond: true })
    expect(routeFor('review', 'XL', { beyond: true })).toMatchObject({ label: 'Opus 5.5', beyond: true, review: true })
    expect(routeFor('pm', 'XL', { beyond: true })).toMatchObject({ label: 'Fable 5.2', beyond: true })
    // An ordinary task that failed again climbs to its ladder's hard step, at 難's effort.
    expect(routeFor('fullstack', 'M', { beyond: true })).toMatchObject({ model: 'fable', effort: 'high', limit: 160_000, beyond: true })
    expect(routeFor('review', 'S', { beyond: true })).toMatchObject({ label: 'Fable 5.2', beyond: true, review: true })
  })
})

describe('climbing past a tier', () => {
  test('work on Codex never climbs past its tier, as before crew’s evaluation', () => {
    const codex = { engine: 'codex' as const }
    expect(autoPick('fullstack', 'XL', {}, codex, { beyond: true })).toEqual(autoPick('fullstack', 'XL', {}, codex))
    expect(autoPick('review', 'L', {}, codex, { beyond: true })).toEqual(autoPick('review', 'L', {}, codex))
    // A model the brain set on Codex holds there all the same.
    expect(autoPick('fullstack', 'XL', {}, { ...codex, model: 'gpt-6.1-sol', effort: 'max' }, { beyond: true })).toEqual(autoPick('fullstack', 'XL', {}, { ...codex, model: 'gpt-6.1-sol', effort: 'max' }))
    // On Claude the same work climbs.
    expect(autoPick('fullstack', 'XL', {}, undefined, { beyond: true })).toMatchObject({ engine: 'claude', label: 'Opus 5.5', effort: 'xhigh' })
    expect(autoPick('review', 'M', {}, undefined, { beyond: true })).toMatchObject({ engine: 'claude', label: 'Fable 5.2', effort: 'high' })
  })

  test('the pane says a climb past the tier only for the work that takes it: the full-stack’s sent back twice, a review asked again', () => {
    expect(ladderOf('pm', 'claude')).toBe('易–中 Sonnet 5.5・high · 難 Opus 5.5・high · 極難 xhigh')
    expect(ladderOf('fullstack', 'claude')).toBe('易–中 Sonnet 5.5・high · 難 Fable 5.2・high · 極難 xhigh · 退回兩次後 易–中 Fable 5.2・high、難–極難 Opus 5.5・xhigh')
    expect(ladderOf('review', 'claude')).toBe('易–中 Sonnet 5.5・high · 難 Fable 5.2・high · 極難 xhigh · 沒送結論時 易–中 Fable 5.2・high、難–極難 Opus 5.5・xhigh')
    expect(ladderOf('fullstack', 'codex')).not.toMatch(/退回|沒送結論|再失敗/)
  })

  test('a climb past the table moves the role off any other model, Opus after Fable for hard work included', () => {
    const at = (model: string, effort: string) => ({ engine: 'claude' as const, model, effort })
    // Hard work's step past Fable is Opus, which crew ranks below it: it still moves the role.
    expect(isMove(at('opus', 'xhigh'), { model: 'fable', effort: 'high' })).toBe(true)
    expect(isMove(at('fable', 'high'), { model: 'sonnet', effort: 'high' })).toBe(true)
    // The same model moves only to a higher effort; an older generation stands where its family's newest does.
    expect(isMove(at('fable', 'xhigh'), { model: 'fable', effort: 'high' })).toBe(true)
    expect(isMove(at('fable', 'high'), { model: 'fable', effort: 'xhigh' })).toBe(false)
    expect(isMove(at('fable', 'high'), { model: 'claude-fable-5-1', effort: 'high' })).toBe(false)
    expect(isMove(at('opus', 'xhigh'), { model: 'claude-opus-5-5', effort: 'xhigh' })).toBe(false)
  })
})

describe('a route the brain tuned', () => {
  test('takes the model, effort and threshold the brain set for the role, and nothing else', () => {
    const base = routeFor('fullstack', 'S')
    expect(tunedRoute(base, undefined)).toEqual(base)
    expect(tunedRoute(base, { model: 'opus', effort: 'xhigh' })).toEqual({ ...base, model: 'opus', label: 'Opus 5.5', effort: 'xhigh' })
    expect(tunedRoute(base, { limit: 80_000 })).toEqual({ ...base, limit: 80_000 })
  })

  test('gives way to the step up a task that failed again takes', () => {
    const beyond = routeFor('fullstack', 'XL', { beyond: true })
    expect(tunedRoute(beyond, { model: 'sonnet', effort: 'high' })).toEqual(beyond)
  })

  test('never goes below the role’s floor', () => {
    expect(floorOf('fullstack', { model: 'haiku' })).toBe('Sonnet 5.5・high')
    expect(floorOf('fullstack', { effort: 'medium' })).toBe('Sonnet 5.5・high')
    expect(floorOf('techlead', { model: 'haiku' })).toBe('Sonnet 5.5・high')
    expect(floorOf('techlead', { model: 'sonnet', effort: 'high' })).toBeUndefined()
    expect(floorOf('qa', { model: 'sonnet', effort: 'medium' })).toBeUndefined()
    expect(floorOf('fullstack', { limit: 80_000 })).toBeUndefined()
  })
})

describe('Cursor’s models', () => {
  test('said by name, with no effort: Cursor takes none from crew', () => {
    expect(cursorLabel('composer-2.5')).toBe('Composer 2.5')
    expect(cursorLabel('something-new')).toBe('something-new')
    expect(pickSaid('cursor', { model: 'composer-2.5', effort: 'high' })).toBe('Composer 2.5')
  })
})

describe('a role set to 先用 Cursor, where Cursor does not take the work', () => {
  test('the routing table’s step is Claude’s, as for a role on Claude: never Codex', () => {
    expect(autoPick('qa', 'M', {}, undefined, { engine: 'cursor' })).toEqual(autoPick('qa', 'M', {}, undefined))
    expect(autoPick('qa', 'M', {}, undefined, { engine: 'cursor' }).engine).toBe('claude')
    // Work that failed again climbs on Claude all the same.
    expect(autoPick('fullstack', 'M', {}, undefined, { engine: 'cursor', beyond: true })).toEqual(autoPick('fullstack', 'M', {}, undefined, { beyond: true }))
    expect(autoPick('fullstack', 'M', {}, undefined, { engine: 'cursor', beyond: true })).toMatchObject({ engine: 'claude', label: 'Fable 5.2' })
  })
})
