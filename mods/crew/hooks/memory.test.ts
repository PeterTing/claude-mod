import { describe, expect, test } from 'claude-code/testing'

import {
  addMemory,
  estimateTokens,
  idsIn,
  leaks,
  nextMemoryId,
  packMemories,
  parseMemories,
  redact,
  searchMemories,
  serializeMemories,
  tokensOf,
  unreadLines,
} from './memory'
import type { MemoryEntry } from './memory'
import { resultsOf } from './runs'

const entry = (over: Partial<MemoryEntry> & Pick<MemoryEntry, 'id' | 'text'>): MemoryEntry => ({
  type: 'MEM',
  refs: [],
  roles: [],
  source: 'pm',
  t: 1,
  ...over,
})

describe('idsIn', () => {
  test('finds board, test case and memory ids in text', () => {
    expect(idsIn('AC-007 要改，見 DEC-002 和 SMK-012；PRD-001 不動')).toEqual(['AC-007', 'DEC-002', 'SMK-012', 'PRD-001'])
  })

  test('finds each id once and ignores words that only look close', () => {
    expect(idsIn('AC-7 與 AC-7、utf-8 和 covid-19')).toEqual(['AC-7'])
  })

  test('takes the prefixes a schema may define, with underscores', () => {
    expect(idsIn('見 SB_PRD-012 和 SMK-3')).toEqual(['SB_PRD-012', 'SMK-3'])
  })
})

describe('tokensOf', () => {
  test('splits Chinese into pairs of characters', () => {
    expect(tokensOf('待辦清單')).toEqual(['待辦', '辦清', '清單'])
  })

  test('keeps a lone Chinese character', () => {
    expect(tokensOf('刪')).toEqual(['刪'])
  })

  test('splits English into lower-case words and keeps ids whole', () => {
    expect(tokensOf('Login with OAuth, see AC-012')).toEqual(['login', 'with', 'oauth', 'see', 'AC-012'])
  })

  test('handles mixed text', () => {
    expect(tokensOf('匯出 CSV 檔')).toEqual(['匯出', 'csv', '檔'])
  })
})

describe('redact', () => {
  test('masks values that look like keys, tokens and passwords', () => {
    expect(redact('用 sk-ant-api03-abcdefghijklmnopqrstuvwxyz 呼叫')).toBe('用 [已遮罩] 呼叫')
    expect(redact('ghp_abcdefghijklmnopqrstuvwxyz0123456789 推')).toBe('[已遮罩] 推')
    expect(redact('AKIAABCDEFGHIJKLMNOP')).toBe('[已遮罩]')
    expect(redact('sk_live_abcdef1234567890 收款')).toBe('[已遮罩] 收款')
    expect(redact('password: hunter2 之後')).toBe('password: [已遮罩] 之後')
    expect(redact('密碼＝abc123')).toBe('密碼＝[已遮罩]')
    expect(redact('密碼是 hunter2xyz')).toBe('密碼是 [已遮罩]')
    expect(redact('API_KEY=xyz123abc')).toBe('API_KEY=[已遮罩]')
    expect(redact('token="s3cr3t-value"')).toBe('token="[已遮罩]"')
  })

  test('masks GitHub, Slack and Google keys', () => {
    expect(redact('github_pat_11ABCDEFG0123456789_abcdefghij')).toBe('[已遮罩]')
    expect(redact('xoxb-1234567890-abcdefghij')).toBe('[已遮罩]')
    expect(redact('AIzaSyA1234567890abcdefghijklmnopqrstu')).toBe('[已遮罩]')
  })

  test('masks secrets in JSON, URLs and headers', () => {
    expect(redact('{"password": "hunter2xyz", "user": "amy"}')).toBe('{"password": "[已遮罩]", "user": "amy"}')
    expect(redact('postgres://admin:S3cretPass@db:5432/app')).toBe('postgres://admin:[已遮罩]@db:5432/app')
    expect(redact('Authorization: Bearer abc.def-ghi_123456')).toBe('Authorization: Bearer [已遮罩]')
    expect(redact('https://hooks.slack.com/services/T000/B000/XXXXXXXX')).toBe('https://hooks.slack.com/services/[已遮罩]')
  })

  test('masks each kind of assigned secret', () => {
    for (const key of ['passwd', 'pwd', 'secret', 'access_key', 'client_secret', 'ACCESS-KEY']) {
      expect(redact(`${key}: abc12345`)).toBe(`${key}: [已遮罩]`)
    }
    expect(redact('密鑰為 abc12345')).toBe('密鑰為 [已遮罩]')
    expect(redact('權杖：abc12345')).toBe('權杖：[已遮罩]')
  })

  test('masks dotted keys whatever surrounds them, and leaves a placeholder alone', () => {
    expect(redact('<pre>SG.AbCdEfGhIjKlMnOpQrStUv.WxYz0123456789AbCdEfGh</pre>')).toBe('<pre>[已遮罩]</pre>')
    expect(redact('mapbox sk.eyJ1IjoiZXhhbXBsZSJ9.AbCdEfGhIjKl')).toBe('mapbox [已遮罩]')
    expect(redact('vault hvs.CAESIAbCdEfGhIjKlMnOpQrSt')).toBe('vault [已遮罩]')
    expect(redact('doppler dp.st.dev.AbCdEf0123456789AbCdEf')).toBe('doppler [已遮罩]')
    // A password stuck to a dotted key is masked too.
    expect(redact('hvs.abcdefghijklmnopqrst_password=Hunter2024')).not.toMatch(/Hunter2024/)
    expect(redact('dp.st.config.production_api_key=Hunter2024')).not.toMatch(/Hunter2024/)
    expect(redact('SG.aaaaaaaaaaaaaaaa.bbbbbbbbbbbbbbbb_token=Hunter2024')).not.toMatch(/Hunter2024/)
    expect(redact('<p>密碼：********</p>')).toBe('<p>密碼：********</p>')
    // A digit over and over is a weak password, not a placeholder.
    expect(redact('password: 111111')).toBe('password: [已遮罩]')
    expect(redact('密碼：######')).toBe('密碼：[已遮罩]')
  })

  test('reads a long run of a scheme\'s letters once', () => {
    const long = 'a.'.repeat(100_000)
    const t = Date.now()
    expect(redact(long)).toBe(long)
    expect(Date.now() - t).toBeLessThan(1_000)
    expect(redact('x.https://u:p4ss@h.com')).toBe('x.https://u:[已遮罩]@h.com')
    // A run that starts with no letter is read from its start, as before.
    expect(redact('see .postgres://admin:Hunter2024@db')).toBe('see .postgres://admin:[已遮罩]@db')
    expect(redact('opt -Dpostgres://admin:Hunter2024@db')).toBe('opt -Dpostgres://admin:[已遮罩]@db')
  })

  test('masks private keys and JWTs, even a key cut before its end line', () => {
    expect(redact('-----BEGIN PRIVATE KEY-----\nMIIE\n-----END PRIVATE KEY-----')).toBe('[已遮罩]')
    expect(redact('前 -----BEGIN RSA PRIVATE KEY-----\nMIIEpAIBAAKCAQEA\nabc')).toBe('前 [已遮罩]')
    expect(redact('token eyJhbGciOiJIUzI1NiJ9.eyJzdWIiOiIxIn0.abc')).toBe('token [已遮罩]')
  })

  test('a begin line with no key after it (a test’s id naming one) masks no more than itself: the output after it stays', () => {
    const out = [
      'tests/test_ai_prompts.py::TestProblems::test_a_bare_value_in_a_well_known_key_format_is_refused[-----BEGIN PRIVATE KEY-----] PASSED [ 40%]',
      'tests/test_ai_prompts.py::TestProblems::test_a_bare_value_in_a_well_known_key_format_is_refused[-----BEGIN RSA PRIVATE KEY-----] FAILED [ 60%]',
      'tests/test_ai_prompts.py::TestProblems::test_after_the_keys PASSED [ 80%]',
      'FAILED tests/test_ai_prompts.py::TestProblems::test_a_bare_value_in_a_well_known_key_format_is_refused[-----BEGIN RSA PRIVATE KEY-----]',
      '========================= 1 failed, 4 passed in 2.31s =========================',
    ].join('\n')
    const got = redact(out)
    expect(got.split('\n')).toHaveLength(5)
    expect(got).toContain('test_after_the_keys PASSED [ 80%]')
    expect(got).toContain('] FAILED [ 60%]')
    expect(got).toContain('1 failed, 4 passed in 2.31s')
    expect(got).not.toContain('BEGIN PRIVATE KEY')
    // On its own line, the lines after it are not a key's body either.
    const own = redact('-----BEGIN PRIVATE KEY-----\ntests/test_x.py::test_y PASSED\n===== 1 passed in 0.1s =====')
    expect(own).toBe('[已遮罩]\ntests/test_x.py::test_y PASSED\n===== 1 passed in 0.1s =====')
    // Its end line far after it, with output between that is no key's body: the output stays.
    const far = redact(`[-----BEGIN PRIVATE KEY-----] PASSED [ 10%]\n${'tests/a.py::t PASSED [ 50%]\n'.repeat(3)}[-----END PRIVATE KEY-----] PASSED`)
    expect(far.split('tests/a.py::t PASSED [ 50%]')).toHaveLength(4)
  })

  test('a key is masked however its lines are written around it: joined in code, quoted, prefixed in a log, cut short, past 12000 characters', () => {
    const B64 = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/'
    let seed = 7
    const line = (n = 64): string => Array.from({ length: n }, () => B64[Math.floor(((seed = (seed * 1103515245 + 12345) & 0x7fffffff) / 0x80000000) * 64)]).join('')
    const lines = Array.from({ length: 12 }, () => line())
    const B = '-----BEGIN PRIVATE KEY-----'
    const E = '-----END PRIVATE KEY-----'
    // A key's last line is short: within an end line's block it is masked too, whatever comes before it on the line.
    const TAIL = 'Zq3xQ9wK=='
    const kept = (out: string, of: string[] = lines): string[] => [...of.filter(l => out.includes(l.slice(8, 32))), ...(out.includes(TAIL) ? [TAIL] : [])]
    const shapes: Record<string, string> = {
      js: [`const KEY = '${B}\\n' +`, ...lines.map(l => `  '${l}\\n' +`), `  '${TAIL}\\n' +`, `  '${E}\\n'`].join('\n'),
      jsCut: [`const KEY = '${B}\\n' +`, ...lines.slice(0, 6).map(l => `  '${l}\\n' +`)].join('\n'),
      python: ['KEY = (', `    "${B}\\n"`, ...lines.map(l => `    "${l}\\n"`), `    "${E}\\n"`, ')'].join('\n'),
      quote: [`> ${B}`, ...lines.map(l => `> ${l}`), `> ${TAIL}`, `> ${E}`].join('\n'),
      log: [`[2026-11-27 10:00:00] ${B}`, ...lines.map(l => `[2026-11-27 10:00:00] ${l}`), `[2026-11-27 10:00:00] ${TAIL}`, `[2026-11-27 10:00:00] ${E}`].join('\n'),
      compose: [`api-1  | ${B}`, ...lines.map(l => `api-1  | ${l}`), `api-1  | ${E}`].join('\n'),
      html: `<pre>${B}<br>${lines.join('<br>')}<br>${E}</pre>`,
      cutStamped: [`2026-11-27T10:00:00Z ${B}`, ...lines.slice(0, 6).map(l => `2026-11-27T10:00:00Z ${l}`)].join('\n'),
      cutPytest: [`E       AssertionError: '${B}\\n'`, ...lines.slice(0, 6).map(l => `E         '${l}\\n'`)].join('\n'),
      cutCr: [B, ...lines.slice(0, 6)].join('\r'),
      cutBlanks: [B, '', '', ...lines.slice(0, 6)].join('\n'),
      cutComment: [B.replace('PRIVATE', 'ENCRYPTED PRIVATE'), 'Comment: "a test key"', '', ...lines.slice(0, 6)].join('\n'),
    }
    for (const [name, text] of Object.entries(shapes)) expect([name, kept(redact(text))]).toEqual([name, []])
    // Past 12000 characters, its end line too far to look for: every line is masked still.
    const long = Array.from({ length: 220 }, () => line())
    expect(kept(redact([B, ...long, E].join('\n')), long)).toEqual([])
    expect(kept(redact(JSON.stringify({ k: [B, ...long, E].join('\n') })), long)).toEqual([])
    // Lines parted by a carriage return alone, its short last line too.
    expect(redact([B, ...lines.slice(0, 3), 'Zq3x'].join('\r'))).toBe('[已遮罩]')
    // A word after a lone begin line is no key's first line.
    expect(redact(`${B}\nsomeverylongidentifiername\nmore`)).toBe(`[已遮罩]\nsomeverylongidentifiername\nmore`)
    // What follows a key cut short stays, on a line of its own as it was (output is read line by line).
    expect(redact(`${B}\n${lines.slice(0, 3).join('\n')}\n${lines[3]?.slice(0, 30)} (truncated)`)).toBe('[已遮罩]\n (truncated)')
    expect(redact(`${B}\n${lines.slice(0, 3).join('\n')}\nthe output goes on`)).toBe('[已遮罩]\nthe output goes on')
    // Its own end line past 12000 characters goes with it.
    expect(redact([B, ...long, E].join('\n'))).toBe('[已遮罩]')
    expect(redact(JSON.stringify({ k: [B, ...long, E].join('\n') }))).toBe('{"k":"[已遮罩]"}')
  })

  test('a key with no end line is masked though a prefix starts each line, or other lines come between its own', () => {
    const B64 = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/'
    let seed = 11
    const line = (n = 64): string => Array.from({ length: n }, () => B64[Math.floor(((seed = (seed * 1103515245 + 12345) & 0x7fffffff) / 0x80000000) * 64)]).join('')
    const lines = Array.from({ length: 12 }, () => line())
    const last = line(20)
    const B = '-----BEGIN RSA PRIVATE KEY-----'
    const kept = (out: string): string[] => [...lines.filter(l => out.includes(l.slice(8, 32))), ...(out.includes(last.slice(4, 16)) ? [last] : [])]
    // How each line is written: the begin line's prefix, and the prefix of the lines after it.
    const prefixes: Record<string, [(s: string) => string, (s: string) => string]> = {
      quote: [s => `> ${s}`, s => `> ${s}`],
      iso: [s => `2026-11-27T10:00:00.123Z ${s}`, s => `2026-11-27T10:00:00.123Z ${s}`],
      stamp: [s => `[2026-11-27 10:00:00] ${s}`, s => `[2026-11-27 10:00:00] ${s}`],
      compose: [s => `api-1  | ${s}`, s => `api-1  | ${s}`],
      pytest: [s => `E       ${s}`, s => `E       ${s}`],
      js: [s => `const KEY = '${s}\\n' +`, s => `  '${s}\\n' +`],
      python: [s => `KEY = ("${s}\\n"`, s => `       "${s}\\n"`],
      java: [s => `String k = "${s}\\n"`, s => `    + "${s}\\n"`],
      jest: [s => `  17 | const k = '${s}\\n' +`, s => `  18 |   '${s}\\n' +`],
    }
    for (const [name, [begin, rest]] of Object.entries(prefixes)) {
      // An encrypted key's headers and blank line, then its lines; and a key whose last line is cut short.
      const encrypted = [begin(B), rest('Proc-Type: 4,ENCRYPTED'), rest('DEK-Info: AES-128-CBC,0123456789ABCDEF0123456789ABCDEF'), rest(''), ...lines.slice(0, 8).map(rest)].join('\n')
      expect([name, kept(redact(encrypted))]).toEqual([name, []])
      expect([name, kept(redact([begin(B), ...lines.slice(0, 4).map(rest), rest(last)].join('\n')))]).toEqual([name, []])
      // A blank line right after the begin line, its prefix alone on it (a code frame's line number is no prefix of the begin line's shape).
      if (name !== 'jest') expect([name, kept(redact([begin(B), rest(''), ...lines.slice(0, 4).map(rest)].join('\n')))]).toEqual([name, []])
    }
    // An encrypted key's headers parted by blank lines: each header starts the count of blank lines again.
    expect(kept(redact([B, '', '', 'Proc-Type: 4,ENCRYPTED', '', 'DEK-Info: AES-128-CBC,0123456789ABCDEF', '', ...lines.slice(0, 4)].join('\n')))).toEqual([])
    // Other output between its lines: a line of another program's log, a diff's hunk, a comment in code, a few blank lines.
    for (const between of ['[2026-11-27 10:00:01] INFO worker 2 started', '@@ -10,4 +10,4 @@', '// the second half', '\n\n', '\n\n\n']) {
      expect([between, kept(redact([B, ...lines.slice(0, 6), between, ...lines.slice(6)].join('\n')))]).toEqual([between, []])
    }
    // What is no key stays: output after a key cut short, and a line between two keys.
    expect(redact([B, ...lines.slice(0, 3), 'INFO done', 'PASSED', 'all good here'].join('\n'))).toBe('[已遮罩]\nINFO done\nPASSED\nall good here')
    expect(redact([B, ...lines.slice(0, 3), B, ...lines.slice(3, 6), '-----END RSA PRIVATE KEY-----', 'PASSED'].join('\n'))).toBe('[已遮罩]\nPASSED')
    expect(redact([B, ...lines.slice(0, 3), 'a log line', B, ...lines.slice(3, 6), '-----END RSA PRIVATE KEY-----'].join('\n'))).toBe('[已遮罩]\na log line\n[已遮罩]')
    // Several lines of other output between its lines, once a key is sure: two programs' logs, another service of compose.
    expect(kept(redact([B, ...lines.slice(0, 4), '[w2] GET /health 200', '[w3] GET /health 200', '[w4] GET /health 200', ...lines.slice(4)].join('\n')))).toEqual([])
    const compose = [`api-1  | ${B}`, ...lines.slice(0, 3).map(l => `api-1  | ${l}`), 'db-1   | LOG:  checkpoint starting', 'db-1   | LOG:  checkpoint complete', ...lines.slice(3).map(l => `api-1  | ${l}`)]
    expect(kept(redact(compose.join('\n')))).toEqual([])
    // A certificate after a key cut short is public: it stays.
    const cert = [lines[10] ?? '', lines[11] ?? '']
    expect(redact([B, ...lines.slice(0, 3), '-----BEGIN CERTIFICATE-----', ...cert, '-----END CERTIFICATE-----'].join('\n'))).toBe(`[已遮罩]\n-----BEGIN CERTIFICATE-----\n${cert.join('\n')}\n-----END CERTIFICATE-----`)
  })

  test('around a lone begin line, ordinary output stays and test results read the same: headers named in tests, lists, code, stack lines', () => {
    const B = '-----BEGIN PRIVATE KEY-----'
    const E = '-----END PRIVATE KEY-----'
    const only = (text: string): string => text.replace(B, '[已遮罩]')
    const ids = Array.from({ length: 20 }, (_, i) => `TC-${String(i + 1).padStart(3, '0')}`)
    const same = (out: string): void => expect(Object.fromEntries(resultsOf(redact(out), ids, 'TC-'))).toEqual(Object.fromEntries(resultsOf(out, ids, 'TC-')))
    // A project that tests its own PEM reader: ids and names hold an encrypted key's headers, a failure among them.
    const pytest = [
      `tests/test_pem.py::test_tc_011_begin[${B}] PASSED [ 20%]`,
      'tests/test_pem.py::test_tc_012_header[Proc-Type: 4,ENCRYPTED] FAILED [ 40%]',
      'tests/test_pem.py::test_tc_013_header[DEK-Info: AES-128-CBC,00FF] PASSED [ 60%]',
      'tests/test_pem.py::test_tc_014_comment[Comment: none] FAILED [ 80%]',
      `tests/test_pem.py::test_tc_015_end[${E}] PASSED [100%]`,
    ].join('\n')
    // An end line alone is no secret: it stays as it is.
    expect(redact(pytest)).toBe(only(pytest))
    same(pytest)
    const gradle = [`PemTest > TC-011 reads ${B} PASSED`, 'PemTest > TC-012 reads the Proc-Type: header FAILED', 'PemTest > TC-013 keeps a Comment: line PASSED', 'PemTest > TC-014 reads a plain block PASSED'].join('\n')
    expect(redact(gradle)).toBe(only(gradle))
    same(gradle)
    // Notes in Chinese, code, and a stack after blank lines: nothing past the begin line is a key's.
    for (const text of [
      [`1. \`${B}\` 那一行要先檢查`, '2. 加測試', '3. 改名', '4. src/main/java/com/Example/PemReader.java 也要改'].join('\n'),
      [`${B} 後面沒有 END 時會吃掉後面整段。`, '建議改成一行一行看。', '也要補測試。', '相關檔案：', 'src/hooks/PemMask/maskKeys.ts'].join('\n'),
      [`if (s.startsWith('${B}')) {`, '  return x', '}', 'parsePrivateKeyHeaderLine2', 'Done'].join('\n'),
      [`PemTest > reads ${B} PASSED`, '', '', '', '    at com/Example/security/PemReader.read(PemReader.java:40)', 'BUILD SUCCESSFUL in 4s'].join('\n'),
      [`${B} 後面那一行，`, '這裡的 Comment: 欄位要保留，不要當成金鑰。', '其他照舊。'].join('\n'),
      [`${B} 註記`, '建議改成一行一行看。', 'src/hooks/PemMask/maskKeys.ts'].join('\n'),
    ]) expect(redact(text)).toBe(only(text))
  })

  test('past a key with no end line, a test’s result stays on its own line and reads the same, and the output after the key stays', () => {
    const B = '-----BEGIN PRIVATE KEY-----'
    const E = '-----END PRIVATE KEY-----'
    // Fake base64, as a test that prints a key fixture would.
    const k = ['MIIEvQIBADANBgkqhkiG9w0BAQEFAASCBKcwggSjAgEAAoIBAQC7fakeTESTonly', 'xYz0123456789+/abcdefghijklmnopqrstuvwxyzABCDEFGHIJKLfakeTEST01']
    const ids = ['TC-016', 'TC-017', 'TC-021', 'TC-022', 'TC-023', 'TC-031', 'TC-032']
    const results = (text: string): Record<string, string> => Object.fromEntries(resultsOf(text, ids, 'TC-'))
    // pytest -v -s: a test prints a key and fails, the next one passes. The failure is never read as the next line's pass.
    for (const run of [
      [`tests/test_pem.py::test_tc_021_no_end ${B}`, ...k, 'FAILED', 'tests/test_pem.py::test_tc_022_plain PASSED', 'tests/test_pem.py::test_tc_023_other PASSED'],
      [`test_pem.py::test_tc_021_no_end ${B}`, ...k, 'FAILED', 'test_pem.py::test_tc_022_plain PASSED'],
      [`tests/test_pem.py::test_tc_021_no_end ${B}`, k[0] ?? '', `${k[1]?.slice(0, 30)}FAILED`, 'tests/test_pem.py::test_tc_022_plain PASSED'],
      [`tests/test_pem.py::test_tc_021_no_end ${B}`, ...k, 'FAILED', 'tests/Sub2/test_x.py::test_tc_022_plain PASSED'],
      [`tests/test_pem.py::test_tc_021_load ${B}`, ...k, 'loaded', 'PASSED', 'tests/test_pem.py::test_tc_022 PASSED', `tests/test_pem.py::test_tc_023[${k[1]}] FAILED`],
      // A whole key, its begin line on one test's line and a result after its end line.
      [`tests/test_pem.py::test_tc_031_block ${B}`, ...k, `${E} PASSED`, 'tests/test_pem.py::test_tc_032 FAILED'],
    ]) {
      const text = run.join('\n')
      const out = redact(text)
      expect(out).not.toContain(k[0]?.slice(0, 32))
      expect([text, results(out)]).toEqual([text, results(text)])
    }
    // The status alone on its line after the key stays.
    expect(redact([`tests/test_pem.py::test_tc_021_no_end ${B}`, ...k, 'FAILED', 'tests/test_pem.py::test_tc_022_plain PASSED'].join('\n'))).toBe(
      ['tests/test_pem.py::test_tc_021_no_end [已遮罩]', 'FAILED', 'tests/test_pem.py::test_tc_022_plain PASSED'].join('\n'),
    )
    // Past the key, other output stays: a word alone, a path with capitals and `/` lines on (only a line surely a key's goes on with it).
    for (const after of [
      ['INFO handled', 'Done', 'INFO more', '    at load (src/lib/PemParser/loadKey.ts:3:1)', 'INFO end'],
      // Past two lines of output, a request's id 32 long is no key's (only one 40 long with digits would be).
      ['INFO handled', 'INFO more', 'INFO request id=Q7xY2mN4pL8vR3tK9wB6zC1dF5gH0jS2 ok', 'INFO end'],
      ['PASSED', 'tests/test_tc_016.py::test_x PASSED'],
      // A path or a test's id right after the key is no key's last line cut short.
      ['tests/test_pem.py::test_tc_022_plain PASSED'],
      ['src/lib/PemParser/loadKey.ts:3:1 failed'],
      // A word a line of output starts with, a label or not.
      ['Caused by: java.io.IOException: bad key'],
      ['Traceback (most recent call last):'],
      ['Received: "x"'],
      // A name a `:` follows: what a library prints on a key it cannot read (Go's `x509:`, Python's `IOError:`).
      ['x509: failed to parse private key'],
      ['asn1: structure error: tags don\'t match'],
      ['crypto/x509: unsupported key'],
      ['IOError: bad key'],
      ['JSONDecodeError: Expecting value'],
      ['OpenSSL: error:0909006C'],
      ['crypto/rsa: verification error'],
      ['encoding/pem: no PEM data found'],
      ['Ed25519: bad private key length'],
      ['X509Error: bad certificate'],
      ['--- FAIL: TestTC016Parse', '    pem_test.go:12: unexpected', '    pem_test.go:13: unexpected', '    github.com/Example/pemkit2/internal/PemReader_test.go:40', '--- PASS: TestTC017Plain'],
    ]) expect(redact([B, ...k, ...after].join('\n'))).toBe(['[已遮罩]', ...after].join('\n'))
    // A path or a name is no key's line, however long, nor a label after a key cut short (`Error:`).
    const stack = ['    Error: key parse failed', '      at parseKey (src/lib/PemParser/parseKey.ts:12:5)', '      at readAll (src/lib/PemParser/readAll.ts:40:3)', '', 'Tests: 1 failed, 4 passed']
    expect(redact([B, ...k, ...stack].join('\n'))).toBe(['[已遮罩]', ...stack].join('\n'))
    for (const text of [
      `${B}\nsrc/Services/PemReader/PemReaderTests.cs failed\nnext line text`,
      `${B}\n PASS src/components/LoginForm/LoginForm.test.tsx\n PASS src/components/SignupForm/SignupForm.test.tsx\nTests: 2 passed`,
      // Between a begin line and an end line in two tests' names, a long path is no key's block.
      `test('parses ${B} lines') ok\n  at src/features/AccountSettings/components/ProfileFormHeader.tsx:12\ntest('stops at ${E}') ok`,
    ]) expect(redact(text)).toBe(text.replace(B, '[已遮罩]'))
  })

  test('a key’s lines parted by other output, a lone \\r or a log’s separator are masked to its short last line, and results read the same', () => {
    const B = '-----BEGIN PRIVATE KEY-----'
    const E = '-----END PRIVATE KEY-----'
    // Fake base64.
    const body = Array.from({ length: 6 }, (_, i) => `MIIEvQIBADANBgkqhkiG9w0BAQEFAASCBKcwggSjAgEAAoIBAQC7fakeTEST0${i}xx`)
    const tails = ['Zq3xR8mT2vK9pL4wN7bC', 'Zq3xR8mT2vK9pL4wN7bC5dF1gH6jS0', 'Zq3xR8mT2vK9pL4wN7bC5dF1gH6jS0aE3uY8iO2']
    const left = (out: string, tail: string): string[] => [...body.map(l => l.slice(8, 32)), tail].filter(s => out.includes(s))
    // Workers writing to one log: two or three of their lines between the key's.
    for (const gap of [1, 2, 3]) for (const tail of tails) {
      const noise = (i: number): string[] => [`INFO worker-2 handled request ${i}`, `DEBUG worker-3 cache hit ${i}`, `INFO worker-2 done ${i}`].slice(0, gap)
      const out = redact([B, ...body.flatMap((l, i) => [l, ...noise(i)]), tail, 'INFO worker-2 exiting'].join('\n'))
      expect([gap, tail.length, left(out, tail)]).toEqual([gap, tail.length, []])
      expect(out).toContain('INFO worker-2 exiting')
    }
    // The same with a time stamp before every line.
    const ts = (i: number): string => `2026-11-27 10:00:0${i} `
    for (const tail of tails) {
      const out = redact([ts(0) + B, ...body.flatMap((l, i) => [ts(i) + l, `${ts(i)}INFO other worker line`, `${ts(i)}INFO and another`]), ts(7) + tail].join('\n'))
      expect([tail.length, left(out, tail)]).toEqual([tail.length, []])
    }
    // A compose log's separator lines (its prefix and `====`) between the key's and its short last line.
    const pre = 'api-1  | '
    const compose = redact([pre + B, ...body.map(l => pre + l), `${pre}====`, `${pre}====`, pre + (tails[0] ?? ''), `${pre}INFO next`].join('\n'))
    expect(left(compose, tails[0] ?? '')).toEqual([])
    expect(compose).toContain(`${pre}INFO next`)
    // The same lines between an encrypted key's headers and its body: blank ones, and the key is masked whole.
    const headed = redact([`${pre}-----BEGIN RSA PRIVATE KEY-----`, `${pre}Proc-Type: 4,ENCRYPTED`, `${pre}DEK-Info: AES-128-CBC,0123456789ABCDEF`, `${pre}====`, `${pre}====`, ...body.map(l => pre + l), pre + (tails[0] ?? '')].join('\n'))
    expect(left(headed, tails[0] ?? '')).toEqual([])
    expect(headed).not.toContain('0123456789ABCDEF')
    // A piece of the last line, shorter than a run of key, before a `:`.
    const piece = body[1]?.slice(0, 12) ?? ''
    expect(redact(`${B}\n${body.slice(0, 3).join('\n')}\n${piece}: truncated\nnext line`)).toBe('[已遮罩]\n: truncated\nnext line')
    // A test's result after a lone \r (a progress line) reads as before: lines are read up to a \n.
    const ids = ['TC-021', 'TC-022', 'TC-023']
    const results = (text: string): Record<string, string> => Object.fromEntries(resultsOf(text, ids, 'TC-'))
    for (const text of [
      `${['tests/test_pem.py::test_tc_021_load ' + B, ...body.slice(0, 3)].join('\n')}\rtests/test_pem.py::test_tc_022 PASSED\ntests/test_pem.py::test_tc_023 FAILED`,
      `${['tests/test_pem.py::test_tc_021 ' + B, ...body, E].join('\n')}\rtests/test_pem.py::test_tc_022 PASSED`,
      // A lone \r inside the key, before its end line: what follows still goes to a line of its own.
      `${['tests/test_pem.py::test_tc_021 ' + B, ...body].join('\n')}\r${E} PASSED\ntests/test_pem.py::test_tc_022 FAILED`,
      ['tests/test_pem.py::test_tc_021_load ' + B, ...body.slice(0, 3), 'tests/test_pem.py::test_tc_022 PASSED'].join('\r\n'),
    ]) expect([text, results(redact(text))]).toEqual([text, results(text)])
    // Code a mask ends in: the `\n'` written after the end line is no line of its own.
    const js = [`const KEY = '${B}\\n' +`, ...body.map(l => `  '${l}\\n' +`), `  '${E}\\n'`, 'export default KEY'].join('\n')
    expect(redact(js)).toBe(`const KEY = '[已遮罩]\\n'\nexport default KEY`)
  })

  test('an encrypted key with no end line in a log whose time stamp widens after its headers is masked whole', () => {
    const RB = '-----BEGIN RSA PRIVATE KEY-----'
    const body = Array.from({ length: 8 }, (_, i) => `MIIEvQIBADANBgkqhkiG9w0BAQEFAASCBKcwggSjAgEAAoIBAQC7fakeTEST0${i}xx`)
    const ts = (h: number): string => `[${h}:59:59] `
    // Prefix-only lines between the headers and the body, the hour gone from one digit to two.
    for (const n of [1, 2, 3]) {
      const text = [`${ts(9)}${RB}`, `${ts(9)}Proc-Type: 4,ENCRYPTED`, `${ts(9)}DEK-Info: AES-128-CBC,0123456789ABCDEF0123456789ABCDEF`, ...Array<string>(n).fill(ts(10)), ...body.map(l => `${ts(10)}${l}`)].join('\n')
      const out = redact(text)
      expect([n, body.filter(l => out.includes(l.slice(8, 40)))]).toEqual([n, []])
      expect(out).not.toContain('0123456789ABCDEF0123456789ABCDEF')
    }
  })

  test('Go’s test results stay: `--- PASS:` names a test, not a password', () => {
    expect(redact('--- PASS: TestTC001Add (0.00s)')).toBe('--- PASS: TestTC001Add (0.00s)')
    expect(redact('    --- PASS: TestLogin/TC-002_login (0.00s)')).toBe('    --- PASS: TestLogin/TC-002_login (0.00s)')
    expect(redact('DB_PASS=hunter22')).toBe('DB_PASS=[已遮罩]')
    expect(redact('PASS: s3cret99')).toBe('PASS: [已遮罩]')
  })

  test('a key is masked whole, its lines real or written as \\n, with headers, on one line, or cut short', () => {
    const body = ['MIIEvQIBADANBgkqhkiG9w0BAQEFAASCBKcwggSjAgEAAoIBAQC7', 'xYz0123456789+/abcdefghijklmnopqrstuvwxyzABCDEFGHIJKL', '8A==']
    const KEY = 'MIIEvQIBADANBgkqhkiG9w0BAQEFAASC'
    // Lines as they are (what follows its end line stays on a line of its own), and as JSON writes them.
    expect(redact(`前 -----BEGIN PRIVATE KEY-----\n${body.join('\n')}\n-----END PRIVATE KEY----- 後`)).toBe('前 [已遮罩]\n 後')
    expect(redact(`{"pem": "-----BEGIN PRIVATE KEY-----\\n${body.join('\\n')}\\n-----END PRIVATE KEY-----\\n", "x": 1}`)).toBe('{"pem": "[已遮罩]\\n", "x": 1}')
    expect(redact(JSON.stringify({ t: `-----BEGIN PRIVATE KEY-----\n${body.join('\n')}\n-----END PRIVATE KEY-----`, from: 'pm' }))).not.toContain(KEY)
    // An encrypted key's headers, and a key on one line.
    expect(redact(`-----BEGIN RSA PRIVATE KEY-----\nProc-Type: 4,ENCRYPTED\nDEK-Info: AES-128-CBC,0123456789ABCDEF\n\n${body.join('\n')}\n-----END RSA PRIVATE KEY-----`)).toBe('[已遮罩]')
    expect(redact(`k=-----BEGIN PRIVATE KEY----- ${body.join(' ')} -----END PRIVATE KEY----- ok`)).toBe('k=[已遮罩] ok')
    // Cut short: at the end of the text, with crew's 「…」, before JSON's quote, or a line of words after it.
    expect(redact(`-----BEGIN PRIVATE KEY-----\n${body[0]}\n${body[1]?.slice(0, 20)}`)).toBe('[已遮罩]')
    expect(redact(`-----BEGIN PRIVATE KEY-----\n${body[0]}\n${body[1]?.slice(0, 20)}…`)).toBe('[已遮罩]…')
    expect(redact(`{"o": "-----BEGIN PRIVATE KEY-----\\n${body[0]}\\n${body[1]?.slice(0, 20)}"}`)).toBe('{"o": "[已遮罩]"}')
    expect(redact(`-----BEGIN PRIVATE KEY-----\n${body[0]}\n${body[1]}\nthe output goes on here`)).toBe('[已遮罩]\nthe output goes on here')
    expect(redact(`-----BEGIN PRIVATE KEY----- ${body[0]} ${body[1]}`)).toBe('[已遮罩]')
    // Cut short after the headers of an encrypted key, its blank line and lines real or ending in Windows' \r\n.
    expect(redact(`-----BEGIN RSA PRIVATE KEY-----\nProc-Type: 4,ENCRYPTED\nDEK-Info: AES-128-CBC,0123456789ABCDEF\n\n${body[0]}\n${body[1]?.slice(0, 20)}`)).toBe('[已遮罩]')
    expect(redact(`-----BEGIN PRIVATE KEY-----\r\n${body[0]}\r\n${body[1]?.slice(0, 20)}\r\nnext line here`)).toBe('[已遮罩]\r\nnext line here')
    // A key on one line inside brackets, cut short.
    expect(redact(`[-----BEGIN PRIVATE KEY----- ${body[0]}] PASSED`)).toBe('[[已遮罩]] PASSED')
  })

  test('leaves ordinary text alone, including rules about passwords', () => {
    expect(redact('登入用 Google OAuth，token 有效期 1 小時')).toBe('登入用 Google OAuth，token 有效期 1 小時')
    expect(redact('密碼：至少 8 個字元')).toBe('密碼：至少 8 個字元')
    expect(redact('token: JWT 格式')).toBe('token: JWT 格式')
    expect(redact('金鑰：放在 Secret Manager')).toBe('金鑰：放在 Secret Manager')
    expect(redact('password: required')).toBe('password: required')
  })

  test('keeps a JSON line valid', () => {
    const line = redact(JSON.stringify({ t: 1, text: 'password=hunter2x', from: 'pm' }))
    expect((JSON.parse(line) as { from: string }).from).toBe('pm')
  })

  test('masks an OAuth response, a key inside a longer name and a quoted key with a prefix', () => {
    expect(redact('{"access_token":"ya29.a0AfH6SMBx1234abcd","refresh_token":"1//0gAbCdEf123456","token_type":"Bearer"}')).toBe(
      '{"access_token":"[已遮罩]","refresh_token":"[已遮罩]","token_type":"Bearer"}',
    )
    expect(redact('{"accessToken":"abc123def456ghi"}')).toBe('{"accessToken":"[已遮罩]"}')
    expect(redact('{"id_token":"abc.123.def456"}')).toBe('{"id_token":"[已遮罩]"}')
    expect(redact('"userPassword":"Hunter2024!"')).toBe('"userPassword":"[已遮罩]"')
    expect(redact('dbPassword: "Hunter2024"')).toBe('dbPassword: "[已遮罩]"')
    expect(redact("accessToken: 'abc123def456'")).toBe("accessToken: '[已遮罩]'")
    expect(redact('authToken=abc123def456')).toBe('authToken=[已遮罩]')
    expect(redact('PGPASSWORD=Hunter2024')).toBe('PGPASSWORD=[已遮罩]')
  })

  test('masks a framework\'s secret key, a private key and the other key names a settings file prints', () => {
    for (const key of ['SECRET_KEY', 'SECRET_KEY_BASE', 'DJANGO_SECRET_KEY', 'RAILS_MASTER_KEY', 'APP_KEY', 'ENCRYPTION_KEY', 'SIGNING_KEY', 'secretKey']) {
      expect(redact(`${key}=django-insecure-abc123xyz`)).toBe(`${key}=[已遮罩]`)
    }
    expect(redact('PRIVATE_KEY=0x4c0883a69102937d6231471b5dbb6204fe512961708279f2')).toBe('PRIVATE_KEY=[已遮罩]')
    expect(redact('private_key: RSA-2048')).toBe('private_key: [已遮罩]')
  })

  test('masks a connection string with no account, a Token header and more kinds of keys', () => {
    expect(redact('redis://:pw12345@cache:6379/0')).toBe('redis://:[已遮罩]@cache:6379/0')
    expect(redact('rediss://:Hunter2024@cache:6380')).toBe('rediss://:[已遮罩]@cache:6380')
    expect(redact('Authorization: Token 0123456789abcdef0123')).toBe('Authorization: Token [已遮罩]')
    for (const key of [
      'whsec_AbCdEf0123456789AbCd',
      'rk_live_AbCdEf0123456789',
      'npm_AbCdEfGhIjKlMnOpQrStUvWxYz0123456789',
      'glpat-' + 'AbCdEf0123456789_xyZ',
      'xapp-1-A0123456789-abcdef',
      'hf_AbCdEfGhIjKlMnOpQrStUvWxYz0123456789',
      'sbp_' + '0123456789abcdef0123456789abcdef01234567',
      'ASIAABCDEFGHIJKLMNOP',
    ]) {
      expect(redact(`用 ${key} 呼叫`)).toBe('用 [已遮罩] 呼叫')
    }
  })

  test('leaves alone a key name in code, a word after it, a path, a commit and an image', () => {
    const plain = [
      'accessToken: string',
      'nextPageToken: undefined',
      'refreshToken: props.refreshToken',
      '{"confirmPassword":"確認密碼","newPassword":"新密碼"}',
      'maxTokens: 4096',
      'total_tokens=1234567',
      'tokenizer: "cl100k_base"',
      'primary_key: user_id',
      'Authorization: token required',
      '密碼：至少 8 個字元',
      'secret key: required',
      'private key: RSA-2048',
      '加密金鑰長度 256',
      'spin: 1234567',
      'npm_config_registry=https://registry.npmjs.org/',
      '--- PASS: TestLogin (0.00s)',
      'src/auth/accessToken.ts:42:7 and src/secret_key.py',
      'commit 45e06f9b3c1d2e4f5a6b7c8d9e0f1a2b3c4d5e6f',
      'merged 3e88fcf into main',
      '<img src="data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==">',
      'The password field must not be empty.',
    ]
    for (const text of plain) {
      expect(redact(text)).toBe(text)
      expect(leaks(text)).toBe(false)
    }
  })

  test('masks a password of letters alone after a Chinese key, whatever stands before the key', () => {
    // Only a key of Latin letters is read as part of a longer name (`accessToken`): `DB密碼` is the key 密碼 after a word.
    const said: [string, string][] = [
      ['DB密碼：postgres', 'DB密碼：[已遮罩]'],
      ['root密碼是 changeme', 'root密碼是 [已遮罩]'],
      ['admin密碼: letmein', 'admin密碼: [已遮罩]'],
      ['QA密碼：password', 'QA密碼：[已遮罩]'],
      ['MySQL密碼為 secretpass', 'MySQL密碼為 [已遮罩]'],
      ['請用 DB密碼：postgres 登入', '請用 DB密碼：[已遮罩] 登入'],
      ['root口令：changeme', 'root口令：[已遮罩]'],
      ['DB密码=postgres', 'DB密码=[已遮罩]'],
      ['密碼：postgres', '密碼：[已遮罩]'],
      ['資料庫密碼：postgres', '資料庫密碼：[已遮罩]'],
    ]
    for (const [text, masked] of said) {
      expect(redact(text)).toBe(masked)
      expect(leaks(text)).toBe(true)
    }
    for (const text of ['accessToken: string', '密碼：至少 8 個字元', 'DB密碼：required', 'nextPageToken: undefined']) {
      expect(redact(text)).toBe(text)
      expect(leaks(text)).toBe(false)
    }
  })

  test('leaves alone what code writes after a key inside a longer name: a toggle, a route, a colour, a value read from another, a call', () => {
    const code = [
      // A login screen's own script.
      'showPassword = !showPassword',
      'this.showPassword=!this.showPassword',
      '@click="showPassword = !showPassword"',
      'hasToken = !!user.auth_token',
      'forgotPassword: "/auth/forgot-password"',
      'resetPassword: "/auth/reset-password/:token"',
      'iconToken: "./img/lock-icon.svg"',
      'apiToken: "/api/v1/token"',
      '"colorToken": "#0055ff"',
      'colorToken: #0055ff',
      'accessToken = response.data.access_token',
      'accessToken: user?.access_token',
      'nextToken = res2.data.next_token',
      'firstToken = rows[0].access_token',
      'call(accessToken = response.data.access_token)',
      'apiToken = process.env.API_TOKEN',
      'resetToken = crypto.randomBytes(32).toString("hex")',
      'apiToken: z.string().min(1)',
      'sessionToken = sessionStorage.getItem(TOKEN_KEY)',
      'colorToken: "var(--token-color)"',
      'colorToken: "--token-color"',
      'spaceToken: "--space-4"',
      'PGPASSWORD=$DB_PASSWORD',
      'PGPASSWORD=${DB_PASSWORD}',
      '<PasswordField showPassword={!showPassword} accessToken={session.access_token} />',
      '"primaryToken":"rgb(0,85,255)"',
      'gradientToken: "linear-gradient(90deg,#0055ff,#00aaff)"',
      'appSecret = "{{APP_SECRET}}"',
      '"authToken": "{{ auth_token }}"',
      '"x_api_key": "<your-key>"',
      'strongPassword = /^(?=.*[A-Z])(?=.*\\d).{8,}$/',
      // Words of a screen under a quoted key: more than one word, or Chinese.
      '"invalidPassword": "密碼至少 8 個字元"',
      '"weakPassword": "Password must be at least 8 characters"',
      '"shadowToken": "0 1px 2px rgba(0,0,0,.2)"',
      // As before.
      'accessToken: string',
      'const [showPassword, setShowPassword] = useState(false)',
      'setPassword(e.target.value)',
      'type={showPassword ? "text" : "password"}',
      'isTokenValid = checkToken(token)',
      'hasPassword = Boolean(user.passwordHash)',
    ]
    for (const text of code) {
      expect(redact(text)).toBe(text)
      expect(leaks(text)).toBe(false)
    }
  })

  test('still masks a secret after a key inside a longer name, one that only starts like code with it', () => {
    const secrets: [string, string][] = [
      ['PGPASSWORD=hunter2hunter2', 'PGPASSWORD=[已遮罩]'],
      ['DB_PASSWORD=hunter2hunter2', 'DB_PASSWORD=[已遮罩]'],
      ['dbPassword: "Tr0ub4dor&3xyz"', 'dbPassword: "[已遮罩]"'],
      ['accessToken: "eyJhbGciOiJIUzI1NiJ9.e30.abc123def456"', 'accessToken: "[已遮罩]"'],
      ['"userPassword":"Hunter2024!"', '"userPassword":"[已遮罩]"'],
      ['{"access_token":"ya29.a0AfH6SMBx1234abcd"}', '{"access_token":"[已遮罩]"}'],
      // `!` before what is no name.
      ['dbPassword=!Secret1', 'dbPassword=[已遮罩]'],
      ['dbPassword: "!Tr0ub4dor"', 'dbPassword: "[已遮罩]"'],
      // A `/` or a `#` before what is no route and no colour.
      ['dbPassword=/Tr0ub4dor&3', 'dbPassword=[已遮罩]'],
      ['dbPassword: "/x9Kq2mZ"', 'dbPassword: "[已遮罩]"'],
      ['"colorToken": "#c0ffee1"', '"colorToken": "[已遮罩]"'],
      ['apiToken=#0055ffaa11', 'apiToken=[已遮罩]'],
      // `$`, `--`, `{{…}}` and `<…>` around what is no name.
      ['dbPassword=$ecret12', 'dbPassword=[已遮罩]'],
      ['dbPassword=--Tr0ub4dor', 'dbPassword=[已遮罩]'],
      ['"authToken": "{{Tr0ub4dor&3}}"', '"authToken": "[已遮罩]"'],
      ['"x_api_key": "<Tr0ub4dor3>"', '"x_api_key": "[已遮罩]"'],
      // Dots between what are no names: a name and a number as people make a password, digits among letters.
      ['adminPassword=peter.ting88', 'adminPassword=[已遮罩]'],
      ['{"id_token":"abc.123.def456"}', '{"id_token":"[已遮罩]"}'],
      ['authToken=abc123def456', 'authToken=[已遮罩]'],
      ['userToken = token_1234', 'userToken = [已遮罩]'],
      ['userPassword=$uperman', 'userPassword=[已遮罩]'],
      // A bracket after what is no name, braces around what is none.
      ['dbPassword: "Tr0ub4dor(3)"', 'dbPassword: "[已遮罩]"'],
      ['dbPassword={Tr0ub4dor3}', 'dbPassword=[已遮罩]'],
      // In quotes a value is text: no name negated, no chain of names, no call of a script's.
      ['adminPassword: "!changeme"', 'adminPassword: "[已遮罩]"'],
      ['adminPassword: "peter.ting_x"', 'adminPassword: "[已遮罩]"'],
      ['"userPassword":"get_Secret()"', '"userPassword":"[已遮罩]"'],
    ]
    for (const [text, masked] of secrets) {
      expect(redact(text)).toBe(masked)
      expect(leaks(text)).toBe(true)
    }
  })

  test('masks what follows a key that stands alone as it always did, code or not', () => {
    const alone: [string, string][] = [
      ['password = !visible', 'password = [已遮罩]'],
      ['token: "#0055ff"', 'token: "[已遮罩]"'],
      ['password: "/auth/forgot-password"', 'password: "[已遮罩]"'],
      ['token = response.data.access_token', 'token = [已遮罩]'],
      ['{"token": "#0055ff"}', '{"token": "[已遮罩]"}'],
    ]
    for (const [text, masked] of alone) {
      expect(redact(text)).toBe(masked)
      expect(leaks(text)).toBe(true)
    }
  })

  test('a client secret key standing alone is read as a key of its own: a value that looks like code is masked as it was before', () => {
    const alone: [string, string][] = [
      ['clientSecret=!Changeme', 'clientSecret=[已遮罩]'],
      ['clientSecret: Hunter2.Hunter', 'clientSecret: [已遮罩]'],
      ['CLIENTSECRET=pass.word_x', 'CLIENTSECRET=[已遮罩]'],
      ['clientSecret=Pa(ss)w0rd!', 'clientSecret=[已遮罩]'],
      ['client_secret=Tr0ub4dor3xyz', 'client_secret=[已遮罩]'],
      ['client-secret: Tr0ub4dor3xyz', 'client-secret: [已遮罩]'],
    ]
    for (const [text, masked] of alone) {
      expect(redact(text)).toBe(masked)
      expect(leaks(text)).toBe(true)
    }
    // Inside a longer name it is read as any key there is: code after it stays.
    for (const code of ['myClientSecret = !myClientSecret', 'showClientSecret = !showClientSecret']) {
      expect(redact(code)).toBe(code)
      expect(leaks(code)).toBe(false)
    }
  })

  test('reads a long value after a key inside a longer name once', () => {
    for (const long of [`accessToken=${'a.b_'.repeat(100_000)}`, `accessToken=${'!'.repeat(400_000)}`, `accessToken=${'/a-'.repeat(130_000)}`, `"x_token": "${'a) '.repeat(130_000)}"`, `"x_token": "${'))))'.repeat(100_000)}"`]) {
      const t = Date.now()
      redact(long)
      expect(Date.now() - t).toBeLessThan(2_000)
    }
  })

  test('reads a long run of letters and digits once, with the new key names', () => {
    const long = 'aB3'.repeat(150_000)
    const t = Date.now()
    expect(redact(long)).toBe(long)
    expect(Date.now() - t).toBeLessThan(2_000)
  })
})

describe('nextMemoryId', () => {
  test('numbers after the highest id of that type in use', () => {
    expect(nextMemoryId('DEC', ['DEC-001', 'DEC-004', 'MEM-009'])).toBe('DEC-005')
    expect(nextMemoryId('PREF', [])).toBe('PREF-001')
  })
})

describe('addMemory', () => {
  const ctx = { t: 100, taken: [] as string[] }

  test('adds an entry with the ids its text mentions as refs', () => {
    const r = addMemory([], { type: 'DEC', text: 'AC-003 只支援 Google 登入', source: 'pm' }, ctx)
    expect(r.ok).toBe(true)
    if (!r.ok) return
    expect(r.entry).toEqual({ id: 'DEC-001', type: 'DEC', text: 'AC-003 只支援 Google 登入', refs: ['AC-003'], roles: [], source: 'pm', t: 100 })
    expect(r.list).toEqual([r.entry])
  })

  test('numbers after ids used elsewhere, such as the board’s decisions', () => {
    const r = addMemory([], { type: 'DEC', text: '不做匯出', source: 'pm' }, { t: 1, taken: ['DEC-002'] })
    expect(r.ok && r.entry.id).toBe('DEC-003')
  })

  test('merges given refs with mentioned ones, once each', () => {
    const r = addMemory([], { type: 'MEM', text: 'AC-001 用 UTC', refs: ['PRD-001', 'AC-001'], source: 'qa' }, ctx)
    expect(r.ok && r.entry.refs).toEqual(['PRD-001', 'AC-001'])
  })

  test('keeps at most eight refs, so one memory does not match every message', () => {
    const refs = Array.from({ length: 12 }, (_, i) => `AC-${String(i + 1).padStart(3, '0')}`)
    const r = addMemory([], { type: 'MEM', text: '對應表', refs, source: 'pm' }, ctx)
    expect(r.ok && r.entry.refs).toEqual(refs.slice(0, 8))
  })

  test('masks secrets before saving', () => {
    const r = addMemory([], { type: 'MEM', text: '測試帳號 password=abc123', source: 'qa' }, ctx)
    expect(r.ok && r.entry.text).toBe('測試帳號 password=[已遮罩]')
  })

  test('cuts text past 300 characters and says so', () => {
    const r = addMemory([], { type: 'MEM', text: '字'.repeat(320), source: 'pm' }, ctx)
    expect(r.ok && r.entry.text.length).toBe(300)
    expect(r.ok && r.note).toBe('內容超過 300 字，已截斷。')
  })

  test('refuses empty text', () => {
    expect(addMemory([], { type: 'MEM', text: '  ', source: 'pm' }, ctx)).toEqual({ ok: false, error: '記憶內容是空白的。' })
  })

  test('returns the existing entry instead of saving the same thing twice', () => {
    const first = addMemory([], { type: 'LES', text: '日期要寫時區', source: 'qa' }, ctx)
    if (!first.ok) throw new Error('first save failed')
    const again = addMemory(first.list, { type: 'LES', text: ' 日期要寫時區 ', source: 'pm' }, { t: 200, taken: [] })
    expect(again.ok && again.entry.id).toBe('LES-001')
    expect(again.ok && again.list.length).toBe(1)
    expect(again.ok && again.note).toBe('已經有同樣的記憶 LES-001。')
  })

  test('marks the entry it supersedes', () => {
    const first = addMemory([], { type: 'DEC', text: '只做 Google 登入', source: 'pm' }, ctx)
    if (!first.ok) throw new Error('first save failed')
    const next = addMemory(first.list, { type: 'DEC', text: '改成 Google 和 Email 登入', source: 'person', supersedes: 'DEC-001' }, { t: 200, taken: [] })
    expect(next.ok).toBe(true)
    if (!next.ok) return
    expect(next.list.map(m => [m.id, m.supersededBy, m.supersedes])).toEqual([
      ['DEC-001', 'DEC-002', undefined],
      ['DEC-002', undefined, 'DEC-001'],
    ])
  })

  test('refuses to supersede an entry that is missing or already superseded', () => {
    expect(addMemory([], { type: 'DEC', text: 'x', source: 'pm', supersedes: 'DEC-009' }, ctx)).toEqual({ ok: false, error: '找不到要取代的記憶 DEC-009。' })
    const list = [entry({ id: 'DEC-001', text: 'a', supersededBy: 'DEC-002' }), entry({ id: 'DEC-002', text: 'b', supersedes: 'DEC-001' })]
    expect(addMemory(list, { type: 'DEC', text: 'c', source: 'pm', supersedes: 'DEC-001' }, ctx)).toEqual({ ok: false, error: 'DEC-001 已經被 DEC-002 取代，請取代 DEC-002。' })
  })

  test('keeps an id given to it, such as a decision the board already numbered', () => {
    const r = addMemory([], { id: 'DEC-004', type: 'DEC', text: 'AC-009 移出範圍', source: 'pm' }, ctx)
    expect(r.ok && r.entry.id).toBe('DEC-004')
  })

  test('keeps a decision the board numbered under its own id, even with words already saved', () => {
    const list = [entry({ id: 'DEC-001', type: 'DEC', text: 'AC-009 移出範圍' })]
    const r = addMemory(list, { id: 'DEC-002', type: 'DEC', text: 'AC-009 移出範圍', source: 'pm' }, ctx)
    expect(r.ok && r.entry.id).toBe('DEC-002')
    expect(r.ok && r.list).toHaveLength(2)
  })

  test('refuses an id already in use', () => {
    const list = [entry({ id: 'DEC-004', type: 'DEC', text: 'a' })]
    expect(addMemory(list, { id: 'DEC-004', type: 'DEC', text: 'b', source: 'pm' }, ctx)).toEqual({ ok: false, error: 'DEC-004 已經用過了。' })
  })

  test('keeps the roles it applies to', () => {
    const r = addMemory([], { type: 'LES', text: '先跑 lint', roles: ['qa'], source: 'qa' }, ctx)
    expect(r.ok && r.entry.roles).toEqual(['qa'])
  })
})

describe('searchMemories', () => {
  const list: MemoryEntry[] = [
    entry({ id: 'DEC-001', type: 'DEC', text: '登入只支援 Google OAuth', refs: ['AC-003'], t: 10 }),
    entry({ id: 'MEM-001', text: '待辦清單最多 500 筆，超過要分頁', refs: ['AC-010'], t: 20 }),
    entry({ id: 'LES-001', type: 'LES', text: '日期欄位要寫時區，QA 才測得出跨日問題', roles: ['qa'], t: 30 }),
    entry({ id: 'DEC-002', type: 'DEC', text: '匯出 CSV 移出範圍', refs: ['PRD-004'], t: 40 }),
    entry({ id: 'DEC-003', type: 'DEC', text: '舊的登入決定', refs: ['AC-003'], supersededBy: 'DEC-001', t: 5 }),
    entry({ id: 'PREF-001', type: 'PREF', text: '金額一律用新台幣', source: 'person', t: 50 }),
  ]

  test('finds memories that reference an id the message mentions', () => {
    const hits = searchMemories(list, { text: '請確認 AC-003 的 test case' })
    expect(hits[0]).toMatchObject({ entry: { id: 'DEC-001' }, why: 'link' })
  })

  test('finds memories about the feature a mentioned criterion belongs to', () => {
    const hits = searchMemories(list, { text: 'AC-021 是不是還要做', related: { 'AC-021': ['PRD-004'] } })
    expect(hits[0]).toMatchObject({ entry: { id: 'DEC-002' }, why: 'link' })
  })

  test('finds memories by words when no id matches', () => {
    const hits = searchMemories(list, { text: '清單超過幾筆要分頁？' })
    expect(hits[0]).toMatchObject({ entry: { id: 'MEM-001' }, why: 'match' })
  })

  test('leaves out superseded memories', () => {
    const ids = searchMemories(list, { text: 'AC-003 登入' }).map(h => h.entry.id)
    expect(ids.includes('DEC-003')).toBe(false)
  })

  test('leaves out memories for other roles', () => {
    expect(searchMemories(list, { text: '日期 時區', role: 'pm' }).map(h => h.entry.id).includes('LES-001')).toBe(false)
    expect(searchMemories(list, { text: '日期 時區', role: 'qa' })[0]).toMatchObject({ entry: { id: 'LES-001' } })
  })

  test('leaves out memories already given', () => {
    const ids = searchMemories(list, { text: 'AC-003', exclude: new Set(['DEC-001']) }).map(h => h.entry.id)
    expect(ids.includes('DEC-001')).toBe(false)
  })

  test('needs more than one shared word to count a match', () => {
    // "登入" alone appears in a memory; one shared pair is too weak to be related.
    expect(searchMemories(list, { text: '登入' }).filter(h => h.why === 'match')).toEqual([])
  })

  test('counts one specific English term as enough to match', () => {
    const hits = searchMemories([entry({ id: 'DEC-009', type: 'DEC', text: '篩選存在 localStorage' })], { text: 'localStorage 的決定' })
    expect(hits[0]).toMatchObject({ entry: { id: 'DEC-009' }, why: 'match' })
    expect(searchMemories([entry({ id: 'MEM-009', text: 'see the api docs' })], { text: 'api 呢' })).toEqual([])
  })

  test('adds the person’s preferences after the related memories', () => {
    const hits = searchMemories(list, { text: '清單超過幾筆要分頁？' })
    expect(hits.map(h => [h.entry.id, h.why])).toEqual([
      ['MEM-001', 'match'],
      ['PREF-001', 'pref'],
    ])
  })

  test('ranks a direct link above a word match', () => {
    const hits = searchMemories(list, { text: '清單分頁和 AC-003 登入' })
    expect(hits[0]?.entry.id).toBe('DEC-001')
  })

  test('finds a memory by its own id', () => {
    expect(searchMemories(list, { text: '照 DEC-002 做' })[0]).toMatchObject({ entry: { id: 'DEC-002' }, why: 'link' })
  })

  test('returns nothing for an empty store', () => {
    expect(searchMemories([], { text: 'AC-001' })).toEqual([])
  })
})

describe('preferences', () => {
  test('come with every search, beyond the limit of related memories', () => {
    const many = Array.from({ length: 9 }, (_, i) => entry({ id: `MEM-${String(i + 1).padStart(3, '0')}`, text: `驗收條件第 ${i} 條要寫清楚` }))
    const pref = entry({ id: 'PREF-001', type: 'PREF', text: '回覆用繁體中文', source: 'person', t: 0 })
    const hits = searchMemories([...many, pref], { text: '為每一條驗收條件寫清楚 test case', limit: 8 })
    expect(hits.filter(h => h.why === 'match')).toHaveLength(8)
    expect(hits.at(-1)).toMatchObject({ entry: { id: 'PREF-001' }, why: 'pref' })
  })

  test('are packed first when the budget is tight', () => {
    const hits = [
      { entry: entry({ id: 'MEM-001', text: '字'.repeat(60) }), score: 9, why: 'match' as const },
      { entry: entry({ id: 'PREF-001', type: 'PREF', text: '用新台幣', source: 'person' }), score: 0, why: 'pref' as const },
    ]
    expect(packMemories(hits, 40).ids).toEqual(['PREF-001'])
    expect(packMemories(hits, 400).ids).toEqual(['MEM-001', 'PREF-001'])
  })
})

describe('limits', () => {
  test('takes five preferences at most, the latest first', () => {
    const prefs = Array.from({ length: 7 }, (_, i) => entry({ id: `PREF-00${i + 1}`, type: 'PREF', text: `偏好 ${i}`, source: 'person', t: i }))
    const hits = searchMemories(prefs, { text: '無關' })
    expect(hits.map(h => h.entry.id)).toEqual(['PREF-007', 'PREF-006', 'PREF-005', 'PREF-004', 'PREF-003'])
  })

  test('an empty store serializes to nothing', () => {
    expect(serializeMemories([])).toBe('')
  })
})

describe('estimateTokens', () => {
  test('counts Chinese characters more heavily than English letters', () => {
    expect(estimateTokens('')).toBe(0)
    expect(estimateTokens('一二三四五六七八九十')).toBe(12)
    expect(estimateTokens('hello world, this is text')).toBe(8)
  })
})

describe('packMemories', () => {
  const hits = [
    { entry: entry({ id: 'DEC-001', type: 'DEC', text: '登入只支援 Google', source: 'person Q-01' }), score: 9, why: 'link' as const },
    { entry: entry({ id: 'MEM-001', text: '清單最多 500 筆', source: 'pm' }), score: 3, why: 'match' as const },
  ]

  test('writes one line per memory with its type and source', () => {
    const pack = packMemories(hits)
    expect(pack.text).toBe('- DEC-001（決定・person Q-01）：登入只支援 Google\n- MEM-001（事實・pm）：清單最多 500 筆')
    expect(pack.ids).toEqual(['DEC-001', 'MEM-001'])
    expect(pack.tokens).toBe(estimateTokens(pack.text))
  })

  test('stops before the budget runs out', () => {
    const pack = packMemories(hits, 25)
    expect(pack.ids).toEqual(['DEC-001'])
  })

  test('is empty with nothing to pack', () => {
    expect(packMemories([])).toEqual({ text: '', ids: [], tokens: 0 })
  })
})

describe('parseMemories and serializeMemories', () => {
  test('round-trip one entry per line and skip lines that do not parse', () => {
    const list = [entry({ id: 'MEM-001', text: 'a' }), entry({ id: 'DEC-001', type: 'DEC', text: 'b', supersedes: 'DEC-000' })]
    const text = serializeMemories(list)
    expect(text.split('\n').filter(Boolean).length).toBe(2)
    expect(parseMemories(`${text}not json\n{"id":1}\n`)).toEqual(list)
  })
})

describe('unreadLines', () => {
  const good = JSON.stringify(entry({ id: 'MEM-001', text: 'a' }))
  test('keeps a line that does not parse and an entry of a kind this crew does not know, as written', () => {
    const broken = '{"id":"DEC-004","type":"DEC","text":"只做月'
    const newer = JSON.stringify({ ...entry({ id: 'DEC-005', text: 'b' }), type: 'RULE' })
    expect(unreadLines(`${good}\n${broken}\n\n${newer}\n`)).toEqual([broken, newer])
  })

  test('leaves out git’s conflict markers, so a merge’s markers are not written back', () => {
    const text = ['<<<<<<< HEAD', good, '||||||| base', '=======', good.replace('MEM-001', 'MEM-002'), '>>>>>>> other', ''].join('\n')
    expect(unreadLines(text)).toEqual([])
  })

  test('writes them back after the entries', () => {
    const list = [entry({ id: 'MEM-001', text: 'a' })]
    expect(serializeMemories(list, ['oops'])).toBe(`${good}\noops\n`)
    expect(serializeMemories([], ['oops'])).toBe('oops\n')
    expect(serializeMemories(list, [])).toBe(`${good}\n`)
  })
})
