import { describe, expect, test } from 'claude-code/testing'
import type { Engine } from 'claude-code/testing'

import { command, NOW, paneUi, ROOT, start, textOf, world } from './world'

/**
 * Codex's models as crew offers them, from Codex's own list: read again under
 * the same Codex once the list is hours old, as OpenAI adds models without a
 * new Codex; and a newer Codex, which lists models this one does not, said in
 * the models tab with the command that updates it, until Codex is updated.
 */

type W = ReturnType<typeof world>
const HOUR = 60 * 60_000

const entry = (slug: string, name: string, visibility = 'list') => ({ slug, display_name: name, visibility })
const LIST_6_1 = [entry('gpt-6.1-terra', 'GPT-6.1 Terra'), entry('gpt-6.1-sol', 'GPT-6.1-Sol'), entry('gpt-6-astra', 'GPT-6-Astra'), entry('gpt-6-luna', 'GPT-6-Luna'), entry('codex-auto-review', 'Codex Auto Review', 'hide')]
const LIST_6_2 = [entry('gpt-6.2-sol', 'GPT-6.2-Sol'), entry('gpt-6.2-astra', 'GPT-6.2-Astra'), ...LIST_6_1]
const listed = (models: unknown[]) => JSON.stringify({ models })

/** `codex doctor --json` as Codex 0.162 prints it, cut to its update check and one other. */
const doctor = (latest: string, action = 'npm install -g @openai/codex') =>
  JSON.stringify({
    schemaVersion: 1,
    overallStatus: 'warning',
    codexVersion: '0.162.1',
    checks: {
      'auth.credentials': { id: 'auth.credentials', status: 'ok', details: { 'auth mode': 'chatgpt' } },
      'updates.status': { id: 'updates.status', status: 'ok', details: { 'latest version': latest, 'latest version status': 'newer version is available', 'update action': action } },
    },
  })

/** The list crew read before, as it stored it. */
const stored = (version: string, slugs: readonly string[], at: number) => ({ codex: { version, models: slugs.map(slug => ({ slug, label: slug.replace(/^gpt-/, '').replace(/-/g, ' ') })), at } })

/** Codex's list as crew keeps it now. */
const kept = (w: W) => (w.store.get('models') as { codex?: { version: string; models: { slug: string; label: string }[]; at: number; update?: { latest: string; action: string } } } | undefined)?.codex

const until = async (w: W, cond: () => boolean, most = 30) => {
  for (let n = 0; n < most && !cond(); n++) await w.clock.advance(1_000)
}

/** The person opens the models tab: the pane as it shows then. */
const modelsTab = async ($: Engine, w: W) => {
  const ui = await paneUi($)
  await ui.press({ key: 'tab-models' })
  await w.clock.settle()
  return ui
}

const runs = (w: W, sub: string) => w.codexCli.calls.filter(c => c[1] === sub).length

describe('Codex models crew offers', () => {
  test('a list read hours ago is read again under the same Codex: a model OpenAI added since shows', async ($, on) => {
    const w = world($, on)
    w.store.set('models', stored('0.162.1', ['gpt-6.1-terra', 'gpt-6.1-sol', 'gpt-6-astra', 'gpt-6-luna'], NOW - 7 * HOUR))
    Object.assign(w.codexCli, { version: '0.162.1', models: listed(LIST_6_2), doctor: doctor('0.162.1') })
    await start($)
    const ui = await modelsTab($, w)
    await until(w, () => kept(w)?.models.some(m => m.slug === 'gpt-6.2-sol') === true)
    expect(kept(w)?.models.map(m => m.slug)).toEqual(['gpt-6.2-sol', 'gpt-6.2-astra', 'gpt-6.1-terra', 'gpt-6.1-sol', 'gpt-6-astra', 'gpt-6-luna'])
    expect(kept(w)?.models.find(m => m.slug === 'gpt-6.2-sol')?.label).toBe('6.2 Sol')
    const text = await textOf(ui)
    expect(text).toMatch(/Codex：6\.2 Astra・6\.2 Sol・6\.1 Terra・6 Luna/)
    expect(text).not.toMatch(/有新版/)
    await ui.unmount()
  })

  test('a list read a short while ago is not read again, however often the tab is opened', async ($, on) => {
    const w = world($, on)
    w.store.set('models', stored('0.162.1', ['gpt-6.1-terra', 'gpt-6.1-sol', 'gpt-6-astra', 'gpt-6-luna'], NOW - HOUR))
    Object.assign(w.codexCli, { version: '0.162.1', models: listed(LIST_6_2), doctor: doctor('0.162.1') })
    await start($)
    for (let i = 0; i < 3; i++) await (await modelsTab($, w)).unmount()
    await w.clock.advance(5_000)
    expect(runs(w, 'debug')).toBe(0)
    expect(runs(w, 'doctor')).toBe(0)
    expect(kept(w)?.models.map(m => m.slug)).not.toContain('gpt-6.2-sol')
  })

  test('a newer Codex is said with the command that updates it, and goes once Codex is updated: its new models show', async ($, on) => {
    const w = world($, on)
    Object.assign(w.codexCli, { version: '0.162.1', models: listed(LIST_6_1), doctor: doctor('0.172.0') })
    await start($)
    const ui = await modelsTab($, w)
    await until(w, () => kept(w)?.update !== undefined)
    expect(kept(w)?.update).toEqual({ latest: '0.172.0', action: 'npm install -g @openai/codex' })
    const before = await textOf(ui)
    expect(before).toMatch(/Codex 有新版 0\.172\.0，新出的模型要更新 Codex 後才會列出/)
    expect(before).toContain('在你的終端機執行 npm install -g @openai/codex，再按［重新檢查］')
    expect(before).not.toMatch(/6\.2 Sol/)
    // The person updates Codex in their terminal, then checks again in the tab.
    Object.assign(w.codexCli, { version: '0.172.0', models: listed(LIST_6_2), doctor: doctor('0.172.0') })
    await ui.press({ key: 'codex-check' })
    await until(w, () => kept(w)?.version === '0.172.0')
    expect(kept(w)?.update).toBeUndefined()
    const after = await textOf(ui)
    expect(after).not.toMatch(/有新版/)
    expect(after).toMatch(/0\.172\.0/)
    expect(after).toMatch(/6\.2 Sol/)
    await ui.unmount()
  })

  test('a Codex updated since the last check is seen when the tab is opened again, without 重新檢查', async ($, on) => {
    const w = world($, on)
    Object.assign(w.codexCli, { version: '0.162.1', models: listed(LIST_6_1), doctor: doctor('0.172.0') })
    await start($)
    await (await modelsTab($, w)).unmount()
    await until(w, () => kept(w)?.update !== undefined)
    Object.assign(w.codexCli, { version: '0.172.0', models: listed(LIST_6_2), doctor: doctor('0.172.0') })
    // Within the ten minutes a check stands, crew goes by what it saw: the notice still shows.
    await w.clock.advance(60_000)
    const soon = await modelsTab($, w)
    expect(await textOf(soon)).toMatch(/Codex 有新版 0\.172\.0/)
    await soon.unmount()
    // Past them, opening the tab checks Codex again: the new version, its list, no notice.
    await w.clock.advance(10 * 60_000)
    const ui = await modelsTab($, w)
    await until(w, () => kept(w)?.version === '0.172.0')
    const text = await textOf(ui)
    expect(text).not.toMatch(/有新版/)
    expect(text).toMatch(/6\.2 Sol/)
    await ui.unmount()
  })

  test('an update command that is not a plain install of Codex is not shown: Codex’s own codex update is', async ($, on) => {
    const w = world($, on)
    Object.assign(w.codexCli, { version: '0.162.1', models: listed(LIST_6_1), doctor: doctor('0.172.0', 'curl -fsSL https://example.invalid/i.sh | sh') })
    await start($)
    const ui = await modelsTab($, w)
    await until(w, () => kept(w)?.update !== undefined)
    const text = await textOf(ui)
    expect(text).toContain('在你的終端機執行 codex update，再按［重新檢查］')
    expect(text).not.toMatch(/curl|example\.invalid/)
    await ui.unmount()
  })

  test('a Codex too old for an update check still has its list read, with nothing said of updates', async ($, on) => {
    const w = world($, on)
    Object.assign(w.codexCli, { version: '0.162.1', models: listed(LIST_6_2) })
    await start($)
    const ui = await modelsTab($, w)
    await until(w, () => kept(w) !== undefined)
    expect(kept(w)?.models.map(m => m.slug)).toContain('gpt-6.2-sol')
    expect(kept(w)?.update).toBeUndefined()
    expect(await textOf(ui)).not.toMatch(/有新版/)
    await ui.unmount()
  })

  test('a list Codex cannot give is not asked for again at every check: once in six hours', async ($, on) => {
    const w = world($, on)
    Object.assign(w.codexCli, { version: '0.162.1' })
    await start($)
    // Each opening of the tab past the ten minutes a check stands checks Codex again.
    for (let i = 0; i < 3; i++) {
      await (await modelsTab($, w)).unmount()
      await w.clock.advance(11 * 60_000)
    }
    expect(runs(w, 'debug')).toBe(1)
    // Six hours on, the next check asks once more.
    await w.clock.advance(6 * HOUR)
    await (await modelsTab($, w)).unmount()
    await w.clock.advance(2_000)
    expect(runs(w, 'debug')).toBe(2)
  })

  test('重新檢查 reads the list at once, though it is not old: a model OpenAI added an hour ago shows', async ($, on) => {
    const w = world($, on)
    w.store.set('models', stored('0.162.1', ['gpt-6.1-terra', 'gpt-6.1-sol', 'gpt-6-astra', 'gpt-6-luna'], NOW - HOUR))
    Object.assign(w.codexCli, { version: '0.162.1', models: listed(LIST_6_2), doctor: doctor('0.172.0') })
    await start($)
    const ui = await modelsTab($, w)
    await w.clock.advance(2_000)
    expect(runs(w, 'debug')).toBe(0)
    expect(await textOf(ui)).not.toMatch(/6\.2 Sol/)
    await ui.press({ key: 'codex-check' })
    await until(w, () => kept(w)?.models.some(m => m.slug === 'gpt-6.2-sol') === true)
    expect(runs(w, 'debug')).toBe(1)
    // Codex's slow update check keeps its own pace.
    expect(runs(w, 'doctor')).toBe(0)
    expect(await textOf(ui)).toMatch(/6\.2 Sol/)
    await ui.unmount()
  })

  test('a list another session read since shows here at the next check, without asking Codex again', async ($, on) => {
    const w = world($, on)
    w.store.set('models', stored('0.162.1', ['gpt-6.1-terra', 'gpt-6.1-sol', 'gpt-6-astra', 'gpt-6-luna'], NOW - HOUR))
    Object.assign(w.codexCli, { version: '0.162.1', models: listed(LIST_6_1), doctor: doctor('0.162.1') })
    await start($)
    await (await modelsTab($, w)).unmount()
    await w.clock.advance(2_000)
    // Another session read the list under the same Codex: OpenAI added 6.2 Sol.
    w.store.set('models', stored('0.162.1', ['gpt-6.2-sol', 'gpt-6.1-terra', 'gpt-6.1-sol'], NOW))
    await w.clock.advance(60_000)
    const soon = await modelsTab($, w)
    await w.clock.advance(1_000)
    expect(await textOf(soon)).toMatch(/6\.2 sol/)
    await soon.unmount()
    // Another session's Codex was updated, and it read the new Codex's list: past the ten minutes, this one sees both.
    Object.assign(w.codexCli, { version: '0.172.0' })
    w.store.set('models', stored('0.172.0', ['gpt-6.3-luna', 'gpt-6.2-sol'], NOW + 2 * 60_000))
    await w.clock.advance(11 * 60_000)
    const ui = await modelsTab($, w)
    await w.clock.advance(1_000)
    const text = await textOf(ui)
    expect(text).toMatch(/6\.3 luna/)
    expect(text).toMatch(/0\.172\.0/)
    expect(runs(w, 'debug')).toBe(0)
    expect(runs(w, 'doctor')).toBe(0)
    await ui.unmount()
  })

  test('an update check that cannot tell (offline, too slow) leaves the newer Codex said', async ($, on) => {
    const w = world($, on)
    Object.assign(w.codexCli, { version: '0.162.1', models: listed(LIST_6_1), doctor: doctor('0.172.0') })
    await start($)
    await (await modelsTab($, w)).unmount()
    await until(w, () => kept(w)?.update !== undefined)
    // Seven hours on, Codex's own check fails.
    Object.assign(w.codexCli, { doctor: '' })
    await w.clock.advance(7 * HOUR)
    const ui = await modelsTab($, w)
    await until(w, () => runs(w, 'doctor') === 2)
    await w.clock.advance(2_000)
    expect(runs(w, 'debug')).toBe(2)
    expect(kept(w)?.at).toBeGreaterThan(NOW + 6 * HOUR)
    expect(kept(w)?.update).toEqual({ latest: '0.172.0', action: 'npm install -g @openai/codex' })
    expect(await textOf(ui)).toMatch(/Codex 有新版 0\.172\.0/)
    await ui.unmount()
  })

  test('the list is kept before Codex’s slower update check runs', async ($, on) => {
    const w = world($, on)
    Object.assign(w.codexCli, { version: '0.162.1', models: listed(LIST_6_2), doctor: doctor('0.172.0') })
    await start($)
    await (await modelsTab($, w)).unmount()
    await until(w, () => kept(w)?.update !== undefined)
    const then = w.codexCli.atDoctor[0] as { codex?: { models: { slug: string }[]; update?: unknown } } | undefined
    expect(then?.codex?.models.map(m => m.slug)).toContain('gpt-6.2-sol')
    expect(then?.codex?.update).toBeUndefined()
  })

  test('a list another session read of another Codex (another Node’s) is not put to use: this Codex’s stays, with what it said', async ($, on) => {
    const w = world($, on)
    Object.assign(w.codexCli, { version: '0.162.1', models: listed(LIST_6_1), doctor: doctor('0.172.0') })
    await start($)
    await (await modelsTab($, w)).unmount()
    await until(w, () => kept(w)?.update !== undefined)
    // A session on another Node, whose Codex is 0.172.0, reads its list.
    w.store.set('models', stored('0.172.0', ['gpt-6.2-sol', 'gpt-6.2-astra', 'gpt-6.1-sol'], NOW + 60_000))
    await w.clock.advance(20 * 60_000)
    const ui = await modelsTab($, w)
    await w.clock.advance(2_000)
    const text = await textOf(ui)
    expect(text).not.toMatch(/6\.2 (sol|astra)/i)
    expect(text).toMatch(/6\.1 Terra/)
    expect(text).toMatch(/Codex 有新版 0\.172\.0/)
    // Not read again within its six hours: this session goes by its own.
    expect(runs(w, 'debug')).toBe(1)
    await ui.unmount()
  })

  test('a newer Codex another session’s check found shows here at the next check', async ($, on) => {
    const w = world($, on)
    const list = stored('0.162.1', ['gpt-6.1-terra', 'gpt-6.1-sol', 'gpt-6-astra', 'gpt-6-luna'], NOW - HOUR)
    w.store.set('models', list)
    Object.assign(w.codexCli, { version: '0.162.1', models: listed(LIST_6_1), doctor: doctor('0.172.0') })
    await start($)
    await (await modelsTab($, w)).unmount()
    await w.clock.advance(2_000)
    // Another session's update check adds the newer Codex to the same list.
    w.store.set('models', { codex: { ...list.codex, update: { latest: '0.172.0', action: 'npm install -g @openai/codex' } } })
    await w.clock.advance(11 * 60_000)
    const ui = await modelsTab($, w)
    await w.clock.advance(1_000)
    expect(await textOf(ui)).toMatch(/Codex 有新版 0\.172\.0/)
    expect(runs(w, 'doctor')).toBe(0)
    await ui.unmount()
  })

  test('重新檢查 pressed while a slow read is under way is read after it: the updated Codex’s models show', async ($, on) => {
    const w = world($, on)
    Object.assign(w.codexCli, { version: '0.162.1', models: listed(LIST_6_1), doctor: doctor('0.172.0'), doctorMs: 20_000 })
    await start($)
    const ui = await modelsTab($, w)
    await w.clock.advance(2_000)
    expect(runs(w, 'doctor')).toBe(1)
    // The person updates Codex as told and checks again while the first update check still runs.
    Object.assign(w.codexCli, { version: '0.172.0', models: listed(LIST_6_2), doctor: doctor('0.172.0'), doctorMs: 0 })
    await ui.press({ key: 'codex-check' })
    await until(w, () => kept(w)?.version === '0.172.0' && runs(w, 'doctor') === 2, 60)
    expect(kept(w)?.models.map(m => m.slug)).toContain('gpt-6.2-sol')
    expect(kept(w)?.update).toBeUndefined()
    const text = await textOf(ui)
    expect(text).toMatch(/6\.2 Sol/)
    expect(text).not.toMatch(/有新版/)
    await ui.unmount()
  })

  test('another Codex’s list kept during the update check does not leave this one’s empty', async ($, on) => {
    const w = world($, on)
    Object.assign(w.codexCli, { version: '0.162.1', models: listed(LIST_6_1), doctor: doctor('0.172.0'), doctorMs: 20_000 })
    await start($)
    await (await modelsTab($, w)).unmount()
    await w.clock.advance(2_000)
    expect(kept(w)?.models.length).toBe(4)
    // While the update check runs, a session on another Node keeps its Codex's list.
    w.store.set('models', stored('0.172.0', ['gpt-6.2-sol'], NOW + 2_000))
    await until(w, () => kept(w)?.version === '0.162.1', 60)
    expect(kept(w)?.models.map(m => m.slug)).toEqual(['gpt-6.1-terra', 'gpt-6.1-sol', 'gpt-6-astra', 'gpt-6-luna'])
    expect(kept(w)?.update).toEqual({ latest: '0.172.0', action: 'npm install -g @openai/codex' })
  })

  test('the first Codex run of a new session picks from this Codex’s list, not the last one read on this machine', async ($, on) => {
    const w = world($, on)
    w.store.set(`settings:${ROOT}`, { agents: 1, engines: { pm: { engine: 'codex' } } })
    // The list last read on this machine is another Node's Codex 0.172.0's, with models this one does not list.
    w.store.set('models', stored('0.172.0', ['gpt-6.2-terra', 'gpt-6.2-sol', 'gpt-6.2-astra', 'gpt-6.1-terra', 'gpt-6.1-sol'], NOW - 60_000))
    Object.assign(w.codexCli, { version: '0.162.1', models: listed(LIST_6_1) })
    await start($)
    await $.command.run(command('start docs/PRD.md'))
    for (let i = 0; i < 10; i++) await w.clock.advance(1_000)
    const models = w.app.starts.filter(s => s.argv[0] === 'codex' && s.argv.includes('exec')).map(s => s.argv[s.argv.indexOf('-m') + 1] ?? '')
    expect(models.length).toBeGreaterThan(0)
    expect(models[0]).toBe('gpt-6.1-terra')
    expect(models.filter(m => m.startsWith('gpt-6.2'))).toEqual([])
  })
})

describe('Codex models crew offers, the module turned off meanwhile', () => {
  test('停用 Codex pressed while a slow read runs and 重新檢查 waits behind it: crew runs no codex command after it', async ($, on) => {
    const w = world($, on)
    Object.assign(w.codexCli, { version: '0.162.1', models: listed(LIST_6_1), doctor: doctor('0.172.0'), doctorMs: 20_000 })
    await start($)
    const ui = await modelsTab($, w)
    await w.clock.advance(2_000)
    expect(runs(w, 'doctor')).toBe(1)
    // The person checks again while the update check runs: that read waits behind it.
    await ui.press({ key: 'codex-check' })
    await w.clock.settle()
    // Then turns the module off before the update check ends.
    await ui.press({ key: 'codex-off' })
    await w.clock.settle()
    expect(w.store.get('codex:module')).toEqual({ on: false })
    const ran = w.codexCli.calls.length
    // The update check ends: the read that waited does not run, nor any other codex command.
    await until(w, () => false, 60)
    expect(w.codexCli.calls.slice(ran)).toEqual([])
    await ui.unmount()
  })
})
