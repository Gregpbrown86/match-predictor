// Call a tie when neither side leads it by more than this. -1 means never: every
// game gets a win or loss pick, and close ones can still appear in the Likely ties
// tab. backtest.mjs prints what other margins would do. In past games 0.08 was about
// 0.3% better in Serie A and La Liga, and worse in the Premier League.
export const TIE_MARGIN = -1;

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
