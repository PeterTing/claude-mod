import { describe, expect, test } from 'claude-code/testing'

import { carriedOf, repoKey } from './carry'

/**
 * What another copy of crew kept for a repo, as this copy brings it over: the
 * repo's own keys, and those of each of its PRDs, by the repo's path.
 */

describe('the keys of one repo another copy kept', () => {
  test('the person’s word on staging, and how each feature of each PRD went up there, come over with the rest', () => {
    expect(repoKey('staging:/repo', '/repo')).toBe(true)
    expect(repoKey('staged:/repo:docs/PRD.md', '/repo')).toBe(true)
    expect(repoKey('work:/repo:docs/PRD.md', '/repo')).toBe(true)
    expect(repoKey('state:/repo', '/repo')).toBe(true)
  })

  test('another repo’s, whose path only starts the same, and a PRD key that names no PRD, do not', () => {
    expect(repoKey('staging:/repo2', '/repo')).toBe(false)
    expect(repoKey('staged:/repo2:docs/PRD.md', '/repo')).toBe(false)
    expect(repoKey('staged:/repo:', '/repo')).toBe(false)
    expect(repoKey('designs:/repo:', '/repo')).toBe(false)
    expect(repoKey('live', '/repo')).toBe(false)
  })

  test('what went live from each PRD, and where it went, come over: a feature rolled back is not taken as live, one squashed in is not prepared again', () => {
    expect(repoKey('shipped:/repo:docs/PRD.md', '/repo')).toBe(true)
    expect(repoKey('shipWhere:/repo:docs/PRD.md', '/repo')).toBe(true)
    expect(repoKey('shipped:/repo:', '/repo')).toBe(false)
    expect(repoKey('shipped:/repo2:docs/PRD.md', '/repo')).toBe(false)
    expect(repoKey('shipWhere:/repo2:docs/PRD.md', '/repo')).toBe(false)
  })

  test('a record of what went live this copy already holds is kept, not written over by the other copy’s', () => {
    const data = { 'shipped:/repo:docs/PRD.md': { theirs: true }, 'shipWhere:/repo:docs/PRD.md': { theirs: true }, 'shipped:/repo:docs/B.md': { theirs: true } }
    const carried = carriedOf(data, '/repo', new Set(['shipped:/repo:docs/PRD.md']))
    expect(carried.map(([k]) => k).sort()).toEqual(['shipWhere:/repo:docs/PRD.md', 'shipped:/repo:docs/B.md'])
  })
})
