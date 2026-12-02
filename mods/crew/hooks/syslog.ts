/**
 * crew's own system messages: never in the person's conversation. Each goes to
 * Claude Code's debug log; one that says something went wrong also goes to
 * the brain (in its half-hourly digest), once per kind every few hours, for the
 * brain to look into rather than the person.
 */

let sink: ((text: string, now: boolean) => void) | undefined
const seen = new Map<string, number>()

/** How long one kind of message is told to the brain once. */
export const SYSLOG_QUIET_MS = 6 * 3_600_000

/** Words of a message that says something went wrong. */
const WRONG = /could not|did not|does not|cannot|can't|failed|stopped|error|refused|missing|not run|is gone|is over|was not|no longer|still running/i

/** For tests, where one process runs many loads: no message told yet, and nobody to tell, as a reload starts with. */
export function forgetSyslog(): void {
  seen.clear()
  sink = undefined
}

/** Where the brain hears crew's system messages: set once crew is loaded. */
export function setSyslogSink(f: (text: string, now: boolean) => void): void {
  sink = f
}

/** The kind of a message, for telling it once: numbers and long hex left out. */
export const syslogKind = (text: string): string => text.replace(/[0-9a-f]{7,40}/gi, '#').replace(/\d+/g, '#').slice(0, 240)

/** The brain's words on one: whether it goes to the brain, and what it says. */
export const syslogSaid = (text: string, brain = false): string | undefined =>
  brain || WRONG.test(text) ? `crew 的系統訊息（只給你，不會出現在使用者的對話裡）：${text.slice(0, 1200)}\n這是 crew 自己的問題，不要原樣轉給使用者：查出原因，能修就修；要使用者本人做的事（登入、付款、產品決定）才告訴他；是 crew 的 bug，寫成 bug 報告告訴他一句。` : undefined

/**
 * A line of crew's: the debug log, and the brain once per kind when it says something went wrong; `to: 'debug'`, the debug log
 * alone; `to: 'brain'`, the brain too whatever its words (one in Chinese, which the words above do not read); `now`, at the
 * brain's next turn rather than in its half-hourly digest, which a reload meanwhile loses.
 */
export function syslog($: any, text: string, o?: { to?: 'debug' | 'brain'; now?: boolean }): void {
  try {
    void Promise.resolve($.ui.log(text, { to: 'debug' })).catch(() => undefined)
  } catch {
    // crew was unloaded meanwhile: there is nobody to tell.
  }
  if (o?.to === 'debug' || sink === undefined) return
  const said = syslogSaid(text, o?.to === 'brain')
  if (said === undefined) return
  const key = syslogKind(text)
  const now = Date.now()
  if ((seen.get(key) ?? 0) > now - SYSLOG_QUIET_MS) return
  seen.set(key, now)
  if (seen.size > 500) {
    const first = seen.keys().next().value
    if (first !== undefined) seen.delete(first)
  }
  sink(said, o?.now === true)
}
