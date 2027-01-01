// Couleur de la barre d'écoute et du lecteur, comme sur Spotify : la teinte qui domine la pochette (pas la moyenne,
// qui donne du marron), assez foncée pour que le texte blanc reste lisible ; gris neutre si la pochette est grise.
export const NEUTRAL = 'rgb(83, 83, 83)';
const lin = (v) => ((v /= 255) <= 0.04045 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4);
const lum = (c) => 0.2126 * lin(c[0]) + 0.7152 * lin(c[1]) + 0.0722 * lin(c[2]);

// d : pixels RGBA d'une petite version de la pochette
export function pickColor(d) {
  const bins = Array.from({ length: 24 }, () => [0, 0, 0, 0]);
  let chroma = 0;
  const n = d.length / 4;
  for (let i = 0; i < d.length; i += 4) {
    const [r, g, b] = [d[i], d[i + 1], d[i + 2]];
    const max = Math.max(r, g, b);
    const c = max - Math.min(r, g, b);
    if (c < 24) continue; // gris, noir, blanc
    const h = max === r ? ((g - b) / c + 6) % 6 : max === g ? (b - r) / c + 2 : (r - g) / c + 4;
    const w = (c / 255) ** 2; // les couleurs vives comptent plus
    chroma += c / 255;
    const k = bins[Math.floor(h * 4) % 24];
    k[0] += r * w; k[1] += g * w; k[2] += b * w; k[3] += w;
  }
  if (chroma / n < 0.035) return NEUTRAL;
  // Teinte la plus présente, avec ses deux voisines (un dégradé ne doit pas être coupé en deux)
  let best = null;
  for (let i = 0; i < 24; i++) {
    const s = [0, 1, 2, 3].map((j) => bins[i][j] + 0.5 * (bins[(i + 1) % 24][j] + bins[(i + 23) % 24][j]));
    if (!best || s[3] > best[3]) best = s;
  }
  let c = best.slice(0, 3).map((v) => v / best[3]);
  // Plus franche : on s'éloigne du gris
  const max = Math.max(...c);
  const min = Math.min(...c);
  const sat = Math.min(0.9, ((max - min) / max) * 1.45);
  c = c.map((v) => max * (1 - sat * ((max - v) / (max - min || 1))));
  // Ni trop claire (texte blanc illisible) ni trop sombre (barre noire)
  for (let i = 0; i < 60 && lum(c) > 0.09; i++) c = c.map((v) => v * 0.96);
  for (let i = 0; i < 60 && lum(c) < 0.03 && Math.max(...c) < 200; i++) c = c.map((v) => v * 1.05);
  return `rgb(${c.map((v) => Math.round(Math.min(255, v))).join(', ')})`;
}
