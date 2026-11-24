// Start values. Tune here only.
export const LIMITS = {
  question: 500,
  digestBytes: 6000,
  historyTurns: 6,
  turnChars: 1500,
  maxTokens: 400,
  windowMs: 10 * 60 * 1000,
  chatPerWindow: 20,
  analyzePerWindow: 5,
  dailyCeiling: 400,
};

export const ALLOWED_ORIGINS = ['https://bvinsonrez.github.io', 'http://localhost:8000', 'http://127.0.0.1:8000'];
export const TABS = ['ticketing', 'fnb', 'groups', 'fan360', 'profile', 'segments', 'recs'];
