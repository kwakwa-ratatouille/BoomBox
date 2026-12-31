// Titres comparables entre deux fiches du même son (fichiers du PC, sons gardés sur le téléphone)
export const flat = (s) => String(s || '').toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '').replace(/[^\p{L}\p{N}]+/gu, '');
// « (feat. X) » et « (Official Audio) » ignorés ; « (Remix) », « (Live) »… gardés : ce n'est pas le même son
export const titleKey = (s) => flat(String(s || '')
  .replace(/[([]\s*(feat|ft|featuring|with|avec)\b[^)\]]*[)\]]/gi, ' ')
  .replace(/[([]\s*(official|officiel|lyrics?|paroles|audio|clip|music video|m\/?v)\b[^)\]]*[)\]]/gi, ' ')
  .replace(/\s(feat|ft)\.?\s.*$/i, ' '));
