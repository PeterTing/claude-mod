/**
 * Whether a press, a submit or a pick landed on crew's own pane: drawn by this
 * plugin, as it is loaded (`$.plugin.name`, from plugin.json), in the pane
 * crew opens. By the loaded name, not the word "crew": a copy of crew under
 * another name (a test copy, say) draws its pane under that name, and its
 * presses would otherwise pass by crew's hooks, so the band's buttons
 * (改在這裡跑, 知道了) and a follower's 重開網頁, which only these hooks do,
 * would do nothing.
 */
export function ownPane($: any, e: { plugin?: unknown; requestId?: unknown }, pane: string): boolean {
  return e.plugin === $.plugin.name && e.requestId === pane
}
