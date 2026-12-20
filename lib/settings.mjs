// Call a tie when neither side leads it by more than this. Chosen from the
// trade-off table in backtest.mjs: more ties called means a little less accuracy.
export const tieMargin = (hasOdds, league = 'epl') => (!hasOdds ? 0.06 : league === 'epl' ? 0.1 : 0.08);

// A football game goes in the Likely ties tab from this chance of a tie. In past
// games those tied more often than average in every league (see backtest.mjs).
export const LIKELY_TIE = 0.28;

// How sure a pick is, from the probability behind it. With only two possible
// results a coin toss is 50%, so the bars are higher.
export function band(p, choice, twoWay = false) {
  if (choice === 1) return 'Close call';
  const [strong, moderate] = twoWay ? [0.7, 0.58] : [0.6, 0.48];
  return p[choice] >= strong ? 'Strong' : p[choice] >= moderate ? 'Moderate' : 'Close call';
}
