/**
 * A question the person is to answer now: open, and not one the brain holds
 * while it looks into a problem of crew's own (brainhold.ts). The person is not
 * shown, reminded of or waited on for one the brain holds; the roles still see
 * it as open, so they do not ask it again.
 */
export const personOpen = (q: { status: string; brain?: unknown }): boolean => q.status === 'open' && q.brain === undefined
