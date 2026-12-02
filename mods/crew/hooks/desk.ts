/**
 * crew's page in the desktop app's own browser (the Browser pane beside the
 * session) when a press on crew's pane comes from the desktop app: the person
 * asked for it there rather than in another browser (2026-11-26).
 *
 * It goes through the app's own browser tools (`Claude_Browser`) and shows the
 * pane with the app's view tools (`ccd_view`), each by `$.mcp.call` on the
 * engine's own connection. Where any of it is not there (a terminal, an app
 * without them, a call refused, failed or slow), the caller opens the page the
 * way it did before: `deskTab` answers `undefined`, `deskOpen` and `deskFront`
 * false.
 *
 * The page's link carries its one-time key: it goes to the app's browser as a
 * tool's argument, never on a command line. Why a call gave nothing goes to
 * Claude Code's debug log alone.
 */

import { syslog } from './syslog'

/** The app's browser and view servers, as their tools are named. */
const BROWSER = 'Claude_Browser'
const VIEW = 'ccd_view'

/** How long one of the app's tools may take before crew opens the page the other way. */
const DESK_MS = 5_000

/** The text of a tool's result; nothing for an error or a result of another shape. */
export function textOf(r: unknown): string | undefined {
  const x = r as { isError?: unknown; content?: unknown } | null
  if (x === null || typeof x !== 'object' || x.isError === true || !Array.isArray(x.content)) return undefined
  return x.content
    .filter((c: any) => c?.type === 'text' && typeof c.text === 'string')
    .map((c: any) => c.text as string)
    .join('\n')
}

/** The JSON object a browser tool answers with, ahead of the line of prose it adds after it. */
export function jsonOf(text: string | undefined): any {
  if (text === undefined) return undefined
  const start = text.indexOf('{')
  const end = text.lastIndexOf('}')
  if (start < 0 || end < start) return undefined
  try {
    const v = JSON.parse(text.slice(start, end + 1))
    return v !== null && typeof v === 'object' ? v : undefined
  } catch {
    return undefined
  }
}

/** crew's tab among the app browser's tabs, by its origin on this port: the one in front first; '' for none. */
export function tabOf(seen: any, port: number): string {
  const tabs: any[] = Array.isArray(seen?.tabs) ? seen.tabs : []
  const mine = tabs.filter(t => typeof t?.tabId === 'string' && t.origin === `http://127.0.0.1:${port}`)
  return (mine.find(t => t.isActive === true) ?? mine[0])?.tabId ?? ''
}

/** One of the app's tools, its text; nothing when it is not there, fails or takes too long. */
async function call($: any, server: string, tool: string, args?: Record<string, unknown>): Promise<string | undefined> {
  let why = 'no answer in time'
  try {
    const slow = $.clock.sleep(DESK_MS).then(() => undefined)
    const r = await Promise.race([$.mcp.call(server, tool, args), slow])
    const text = textOf(r)
    if (text !== undefined) return text
    if (r !== undefined) why = 'an error or a result of another shape'
  } catch (err) {
    why = String(err).slice(0, 160)
  }
  syslog($, `crew: the desktop app's ${server} ${tool} gave nothing (${why}): the page opens the way it did before`, { to: 'debug' })
  return undefined
}

/** The pane shown beside the session, as the app's view tools show it (a session no window shows is left as it is). */
async function show($: any): Promise<void> {
  await call($, VIEW, 'show_pane', { pane: 'preview' })
}

/** crew's tab in the desktop app's browser: its id, '' when the browser answers with none, `undefined` when it does not answer. */
export async function deskTab($: any, port: number): Promise<string | undefined> {
  const seen = jsonOf(await call($, BROWSER, 'tabs_context'))
  if (seen === undefined || !Array.isArray(seen.tabs)) return undefined
  return tabOf(seen, port)
}

/** crew's tab brought to the front of the desktop app's browser, and the pane shown. */
export async function deskFront($: any, tab: string): Promise<boolean> {
  if ((await call($, BROWSER, 'tabs_select', { tabId: tab })) === undefined) return false
  await show($)
  return true
}

/** The page in a new tab of the desktop app's browser, and the pane shown. */
export async function deskOpen($: any, url: string): Promise<boolean> {
  const opened = jsonOf(await call($, BROWSER, 'preview_start', { url }))
  if (opened === undefined || opened.navOk === false) return false
  await show($)
  return true
}
