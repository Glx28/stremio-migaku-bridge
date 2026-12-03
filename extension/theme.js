export const TOKENS = Object.freeze({
  bg: '#0A002A',
  surface: '#202047',
  surfaceActive: '#2B2B60',
  surfaceAction: '#493085',
  border: '#281F44',
  borderActive: '#605974',
  violet: '#BD6EFF',
  text: '#FFFFFF',
  muted: '#A6A2BB',
  orange: '#FF8C2A',
  pink: '#FF2878',
  wordBg: '#DFF4FF',
  wordText: '#3C91FF',
});

export function applyTheme(element) {
  const variables = {
    '--mg-bg': TOKENS.bg,
    '--mg-surface': TOKENS.surface,
    '--mg-surface-active': TOKENS.surfaceActive,
    '--mg-surface-action': TOKENS.surfaceAction,
    '--mg-border': TOKENS.border,
    '--mg-border-active': TOKENS.borderActive,
    '--mg-violet': TOKENS.violet,
    '--mg-text': TOKENS.text,
    '--mg-muted': TOKENS.muted,
    '--mg-orange': TOKENS.orange,
    '--mg-pink': TOKENS.pink,
    '--mg-word-bg': TOKENS.wordBg,
    '--mg-word-text': TOKENS.wordText,
    '--mg-gradient': `linear-gradient(180deg, ${TOKENS.orange}, ${TOKENS.pink})`,
  };
  for (const [name, value] of Object.entries(variables)) element.style.setProperty(name, value);
}
