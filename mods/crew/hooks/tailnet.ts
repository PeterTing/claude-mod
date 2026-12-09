/**
 * This Mac on the tailnet, as Tailscale's own command says: where the command
 * is, how long it may take, and why other devices cannot reach crew's page
 * when they cannot. Moved out of register.tsx as it was (that file is near
 * the 1 MiB a hooks file may be).
 */
import { redact } from './memory'
import { cut } from './prd'
import { squeeze } from './register'
import { maskNet, tailnetSelf, tailnetWhy, type TailnetSelf } from './web'

/** Where Tailscale's command is on a Mac: the app's own, or Homebrew's. */
const TAILSCALE_CLIS = ['/Applications/Tailscale.app/Contents/MacOS/Tailscale', '/opt/homebrew/bin/tailscale', '/usr/local/bin/tailscale']
/** Each place as the person knows it. */
const TAILSCALE_NAMES: Record<string, string> = {
  '/Applications/Tailscale.app/Contents/MacOS/Tailscale': 'Tailscale App',
  '/opt/homebrew/bin/tailscale': 'Homebrew 的 tailscale',
  '/usr/local/bin/tailscale': '/usr/local/bin 的 tailscale',
}
export const NO_TAILNET = 'Tailscale 沒有連線。打開 Tailscale 後，這裡會出現連結。'
/** What follows a reason: the link comes by itself once Tailscale answers. */
export const NO_TAILNET_HINT = 'crew 每分鐘再看一次，好了這裡會自己出現連結。'
/** A reason and the hint after it, one sentence ended before the next starts. */
const hinted = (why: string): string => `${why}${/[。！？]$/.test(why) ? '' : '。'}${NO_TAILNET_HINT}`
/** How long Tailscale's command may take: a busy Mac starts it slowly. */
const TAILSCALE_WAIT_MS = 10_000
/** The first look, made while the page waits to start: as short as before, the minute's look after it takes the longer wait. */
export const TAILSCALE_FIRST_WAIT_MS = 5_000

/** This Mac on the tailnet, as Tailscale's own command says: its address, name and account; or why other devices cannot reach the page, with what went wrong. */
export async function tailnetProbe($: any, waitMs = TAILSCALE_WAIT_MS): Promise<{ self: TailnetSelf; cli: string } | { why: string }> {
  // The first reason a place gave, kept while the next is tried: the person sees what went wrong, not only that it did.
  let why: string | undefined
  for (const cli of TAILSCALE_CLIS) {
    const name = TAILSCALE_NAMES[cli] ?? cli
    // Not here: the next place. Whether it is, the file says; an error's words are no sure sign.
    // A link to a version since removed (Homebrew) leads nowhere: not installed there either.
    const st = await $.fs.stat(cli).catch(() => undefined)
    if (st?.kind !== 'file') continue
    let r: { exitCode: number; stdout: string; stderr?: string }
    try {
      r = await $.process.run([cli, 'status', '--json'], { timeoutMs: waitMs })
    } catch (err) {
      // There but not answering (too slow, not allowed): a reason.
      why ??= `Tailscale 的指令（${name}）沒有回應：「${cut(squeeze(maskNet(redact(String(err)))), 120)}」`
      continue
    }
    if (r.exitCode !== 0) {
      const line = cut(squeeze(maskNet(redact(String(r.stderr ?? '').split('\n').find(l => l.trim() !== '') ?? ''))), 120)
      why ??= `Tailscale 的指令（${name}）回了錯誤（代碼 ${r.exitCode}）${line === '' ? '' : `：「${line}」`}`
      continue
    }
    let status: unknown
    try {
      status = JSON.parse(String(r.stdout))
    } catch {
      why ??= `Tailscale 的指令（${name}）的回應讀不懂。`
      continue
    }
    const self = tailnetSelf(status)
    if (self !== undefined) return { self, cli }
    return { why: hinted(tailnetWhy(status)) }
  }
  return { why: why === undefined ? '這台電腦沒有裝 Tailscale，其他裝置連不到這個網頁。' : hinted(why) }
}
