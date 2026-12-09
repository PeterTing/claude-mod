/** The questions crew keeps for the person, and the answers it takes to them. */

/**
 * The questions kept once one more is asked: at most `most`, the oldest answered ones let go first. One still open is
 * never let go (the flow, a role or a setting waits on its answer, and an answer to a number crew no longer holds goes
 * nowhere), so with more than `most` open the list runs past it.
 */
export const keptQuestions = <Q extends { status: 'open' | 'answered' }>(all: readonly Q[], most: number): Q[] => {
  let over = all.length - most
  return all.filter(q => q.status === 'open' || over-- <= 0)
}

/**
 * Why an answer is not taken for its length, if it is past `most` characters: it is never cut (the points at its end
 * would reach no one, and the reply would still say it was kept), the one who sent it shortens it.
 */
export const answerTooLong = (id: string, answer: string, most: number): string | undefined => {
  const length = [...answer].length
  return length > most ? `${id} 的回答有 ${length} 字，上限 ${most} 字，沒有記下：請精簡後再送。` : undefined
}
