// Grand récap de l'année (« Boombox Wrap ») : fond quasi noir avec du grain, halos colorés flous, une seule couleur de
// texte par écran, grosses typos larges, beaucoup de statistiques et des écrans interactifs (paquet de cartes à ouvrir,
// cartes d'artistes à retourner, carrousel final à partager). Les récaps semaine / mois gardent l'ancien affichage.
import { html, icon, plural, toast } from './ui.js';
import { state, createPlaylist } from './state.js';
import { ctl } from './player.js';
import { loadImg, shareFile, copyImage } from './story.js';
import { canonId } from './twins.js';
import { canRecordVideo } from './views-wrapped.js';

const fmtN = (n) => Math.round(n || 0).toLocaleString('fr-FR');
const esc = (s) => String(s ?? '').replace(/[<>&"]/g, (c) => ({ '<': '&lt;', '>': '&gt;', '&': '&amp;', '"': '&quot;' })[c]);
const names = (t) => (t?.artists || []).map((a) => a.name).filter(Boolean).join(', ');
const MONTHS = ['janvier', 'février', 'mars', 'avril', 'mai', 'juin', 'juillet', 'août', 'septembre', 'octobre', 'novembre', 'décembre'];
const DAYS = ['lundi', 'mardi', 'mercredi', 'jeudi', 'vendredi', 'samedi', 'dimanche'];

// Couleurs de texte (une par écran) et jeux de couleurs des halos
const INK = { lav: '#aaa7ff', lime: '#d6f57f', salmon: '#f6a48f', ice: '#c9f7f5', white: '#ffffff' };
const AURA = {
  violet: ['#5b3df5', '#9ff3f5', '#6f9e2c', '#f7d58b'],
  prism: ['#ef5a3c', '#5f9a2a', '#7d7cf5', '#9ff3f5'],
  ember: ['#e9553d', '#4f8f2a', '#6b6cf0', '#f7c46b'],
  night: ['#4b2bd6', '#7d7cf5', '#2a1a6e', '#9ff3f5'],
};

// ---------- Données : la suite des écrans ----------
export function buildSlides(s, range, { persona }) {
  const x = s.extra || {};
  const year = new Date(range.since || Date.now()).getFullYear();
  const me = state.profile?.name || '';
  const a = s.topArtists || [];
  const t = s.topTracks || [];
  const al = (s.topAlbums || []).filter((z) => z.album?.name);
  const t1 = t[0];
  const favHour = s.hours.indexOf(Math.max(...s.hours));
  const favDay = DAYS[s.weekdays.indexOf(Math.max(...s.weekdays))];
  const m = s.minutes || 0;
  const level = m >= 60000 ? 'Légendaire' : m >= 30000 ? 'Phénoménal' : m >= 12000 ? 'Impressionnant' : m >= 4000 ? 'Solide' : m >= 1000 ? 'Belle année' : 'Un bon début';
  const hourTxt = (h) => `${h} h`;
  const moment = favHour >= 22 || favHour < 5 ? 'au cœur de la nuit' : favHour < 11 ? 'au réveil' : favHour < 14 ? 'à l’heure du déj' : favHour < 18 ? 'l’après-midi' : 'en soirée';
  // Playlists classées par écoutes de leurs titres pendant l'année
  const counts = x.trackCounts || {};
  const pls = (state.library?.playlists || [])
    .map((p) => ({ p, n: (p.tracks || []).reduce((sum, tr) => sum + (counts[canonId(tr.id) || tr.id] || 0), 0) }))
    .filter((z) => z.n > 0)
    .sort((p, q) => q.n - p.n);
  const plCovers = (p) => [...new Set((p.tracks || []).map((tr) => tr.thumb).filter(Boolean))].slice(0, 4);
  const firstDate = x.first ? new Date(x.first.ts) : null;
  // Cartes de fin : 5 modèles, couleurs et titres tirés au hasard à chaque ouverture (jamais deux fois la même story)
  const pickR = (l) => l[Math.floor(Math.random() * l.length)];
  const sums = () => {
    const looks = [[INK.salmon, AURA.ember], [INK.lav, AURA.violet], [INK.lime, AURA.prism], [INK.ice, AURA.night], [INK.lav, AURA.prism], [INK.lime, AURA.violet]].sort(() => Math.random() - 0.5);
    const list = [
      { v: 'music', title: pickR(['Ton année en musique', `Ton ${year} en musique`, 'Ta bande-son de l’année']), img: a[0]?.thumb, lists: [['Top artistes', a.slice(0, 5).map((z) => z.artist.name)], ['Top titres', t.slice(0, 5).map((z) => z.track.title)]], bigs: [["Minutes d'écoute", fmtN(m), 76], ['Profil', persona.name, 46]] },
      { v: 'best', title: pickR([`Ton année ${year}`, 'Tes coups de cœur', 'Le meilleur de ton année']), imgs: [a[0]?.thumb, t1?.track.thumb, al[0]?.thumb].filter(Boolean), rows: [['Artiste préféré', a[0]?.artist.name, a[0] ? plural(a[0].count, 'écoute') : ''], ['Titre préféré', t1?.track.title, t1 ? plural(t1.count, 'écoute') : ''], ['Album préféré', al[0]?.album.name, al[0] ? `${fmtN(al[0].seconds / 60)} minutes` : '']].filter((z) => z[1]) },
      { v: 'me', title: me ? pickR([`L'année de ${me}`, `${me} en ${year}`]) : 'Ton profil', img: state.profile?.photo || null, emoji: persona.emoji, rows: [['Profil d’auditeur', persona.name], ['Créneau préféré', s.hours.some(Boolean) ? `Le ${favDay} vers ${favHour} h` : '—'], ['Jours d’écoute', fmtN(x.activeDays || 0)], ['Nouveaux artistes', fmtN(s.discoveries?.length || 0)]] },
      al.length > 1 && { v: 'tops', title: pickR(['Tes tops de l’année', `Tes tops ${year}`]), imgs: a.slice(0, 3).map((z) => z.thumb).filter(Boolean), lists: [['Top artistes', a.slice(0, 5).map((z) => z.artist.name)], ['Top albums', al.slice(0, 5).map((z) => z.album.name)]], bigs: [['Écoutes', fmtN(s.plays), 60], ['Titres différents', fmtN(s.uniqueTracks), 60]] },
      { v: 'numbers', title: pickR(['Ton année en chiffres', `${year} en chiffres`]), img: t1?.track.thumb, rows: [['Minutes', fmtN(m)], ['Écoutes', fmtN(s.plays)], ['Artistes', fmtN(s.uniqueArtists)], ['Titres', fmtN(s.uniqueTracks)], ['Jours d’écoute', fmtN(x.activeDays || 0)], ['Plus longue série', plural(s.bestStreak || 0, 'jour')]] },
    ].filter(Boolean);
    // L'ordre change aussi, sauf la première carte qui reste un résumé complet (musique ou tops)
    const head = list.filter((z) => z.v === 'music' || z.v === 'tops');
    const first = pickR(head);
    const rest = list.filter((z) => z !== first).sort(() => Math.random() - 0.5);
    return [first, ...rest].map((z, k) => ({ ...z, ink: looks[k % looks.length][0], cols: looks[k % looks.length][1] }));
  };
  const slides = [
    { kind: 'text', aura: 'arcs', cols: AURA.violet, ink: INK.lav, big: me ? `${me}, installe-toi bien` : 'Installe-toi bien', sub: `Ton année ${year} en musique commence maintenant.`, dur: 5000 },
    x.first?.track && { kind: 'first', ink: INK.salmon, img: x.first.track.thumb, kicker: 'On rembobine', big: `${firstDate.getDate()} ${MONTHS[firstDate.getMonth()]}`, small: `${String(firstDate.getHours()).padStart(2, '0')}:${String(firstDate.getMinutes()).padStart(2, '0')}`, sub: `Ton tout premier son de l'année : ${x.first.track.title} · ${names(x.first.track)}`, music: x.first.track, dur: 6500 },
    { kind: 'text', aura: 'bands', cols: AURA.prism, ink: INK.lime, big: 'Ton année a été bien remplie', sub: 'On a sorti la calculette.', dur: 4500 },
    { kind: 'number', aura: 'bands', cols: AURA.prism, ink: INK.lime, kicker: level, num: m, unit: 'minutes d’écoute', sub: m >= 1440 ? `soit ${plural(Math.round(m / 1440), 'jour')} de musique non-stop, en ${plural(s.plays, 'écoute')}` : `en ${plural(s.plays, 'écoute')}`, share: true, dur: 6500 },
    x.activeDays > 1 && { kind: 'number', aura: 'arcs', cols: AURA.violet, ink: INK.lav, kicker: 'Fidèle au poste', num: x.activeDays, unit: plural(x.activeDays, 'jour').replace(/^\d+\s/, '') + ' avec de la musique', sub: s.bestStreak > 1 ? `Ta plus longue série : ${plural(s.bestStreak, 'jour')} d'affilée sans couper le son.` : 'Chaque jour compte.', share: true, dur: 5500 },
    t.length > 2 && { kind: 'text', aura: 'bands', cols: AURA.ember, ink: INK.salmon, big: `${fmtN(s.uniqueTracks)} titres ont rythmé ton année`, sub: 'Un seul a pris le dessus. Place au compte à rebours.', dur: 5000 },
    t.length > 8 && { kind: 'wall', covers: [...new Set(t.map((z) => z.track.thumb).filter(Boolean))].slice(0, 35), center: t1?.track.thumb, dur: 4500 },
    ...t.slice(0, 3).map((z, k) => ({ kind: 'hero', ink: k === 0 ? INK.lime : INK.salmon, img: z.track.thumb, rank: k + 1, big: z.track.title, small: names(z.track), sub: k === 0 && x.week > 2 ? `La première semaine, tu l'as lancé ${x.week} fois. Et tu n'as jamais lâché : ${plural(z.count, 'écoute')} au total.` : `${plural(z.count, 'écoute')} · ${fmtN(z.seconds / 60)} minutes`, music: z.track, dur: 6000 })).reverse(),
    t.length > 1 && { kind: 'tracks', aura: 'prism-top', cols: AURA.ember, ink: INK.salmon, big: 'Ton top titres', items: t.slice(0, 5).map((z) => ({ title: z.track.title, sub: names(z.track), img: z.track.thumb, n: z.count })), music: t1?.track, share: true, save: true, dur: 7000 },
    pls.length > 1 && { kind: 'text', aura: 'bands', cols: AURA.prism, ink: INK.lime, big: `Côté playlists, ${plural(pls.length, 'playlist')} ${pls.length > 1 ? 'ont tourné' : 'a tourné'}`, sub: 'Voici celles qui ont le plus chauffé.', dur: 4500 },
    pls.length > 1 && { kind: 'playlists', aura: 'ring', cols: AURA.prism, ink: INK.lime, big: 'Ton top playlists', items: pls.slice(0, 5).map((z) => ({ title: z.p.name, id: z.p.id, covers: plCovers(z.p), n: z.n })), share: true, dur: 7000 },
    al.length > 1 && { kind: 'text', aura: 'glow', cols: AURA.night, ink: INK.lav, big: `Tu as écouté ${fmtN(x.albums || al.length)} albums`, sub: 'Fouillons les bacs pour trouver ton préféré.', stack: al.slice(0, 3).map((z) => z.thumb), dur: 5000 },
    al.length > 1 && { kind: 'albums', aura: 'arcs-side', cols: AURA.violet, ink: INK.lav, big: 'Ton top albums', items: al.slice(0, 5).map((z) => ({ title: z.album.name, sub: z.artist?.name || '', img: z.thumb, n: z.count, min: Math.round(z.seconds / 60) })), share: true, dur: 7000 },
    s.hours.some(Boolean) && { kind: 'text', aura: 'ring', cols: AURA.ember, ink: INK.lime, big: 'Ton créneau musical a été repéré', sub: 'Pile à l’heure, comme toujours.', dur: 4000 },
    s.hours.some(Boolean) && { kind: 'hour', aura: 'glow', cols: AURA.night, ink: INK.lav, kicker: 'Ton créneau préféré', big: `Le ${favDay}, vers ${hourTxt(favHour)}`, sub: `C'est ${moment} que tu montes le plus le son.`, hours: s.hours, fav: favHour, share: true, dur: 6500 },
    a.length > 1 && { kind: 'text', aura: 'glow', cols: AURA.night, ink: INK.lav, big: `Tu as écouté ${fmtN(s.uniqueArtists)} artistes`, sub: 'Tes 5 préférés se cachent dans le paquet.', dur: 4500 },
    a.length > 1 && { kind: 'pack', year, n: Math.min(5, a.length), dur: 0 },
    a.length > 1 && {
      kind: 'deck', year, dur: 0,
      cards: a.slice(0, 5).map((z, k) => {
        const d = x.artists?.[k] || {};
        const share = Math.max(1, Math.round(((z.seconds / 60) / Math.max(1, m)) * 100));
        const fd = d.first ? new Date(d.first) : null;
        return { rank: k + 1, name: z.artist.name, img: z.thumb, front: [['Écoutes', fmtN(z.count)], ['Part de ton année', `${share} %`]], back: [['Première écoute', fd ? `${fd.getDate()} ${MONTHS[fd.getMonth()].slice(0, 4)}.` : '—'], ['Titres écoutés', fmtN(d.tracks || 0)], ['Jours d’écoute', fmtN(d.days || 0)], ['Minutes', fmtN(z.seconds / 60)]], fav: d.fav, music: d.fav || t.find((y) => (y.track.artists || []).some((r) => r.name === z.artist.name))?.track };
      }).reverse(),
    },
    a[0] && { kind: 'card', year, aura: 'glow', cols: AURA.night, ink: INK.lav, kicker: 'Ton artiste n°1', sub: `${fmtN(a[0].seconds / 60)} minutes passées ensemble cette année.`, name: a[0].artist.name, img: a[0].thumb, stats: [['Écoutes', fmtN(a[0].count)], ['Part de ton année', `${Math.max(1, Math.round(((a[0].seconds / 60) / Math.max(1, m)) * 100))} %`]], music: x.artists?.[0]?.fav, share: true, dur: 7000 },
    a.length > 1 && { kind: 'artists', aura: 'glow', cols: AURA.night, ink: INK.lav, big: 'Ton top artistes', items: a.slice(0, 5).map((z) => ({ title: z.artist.name, img: z.thumb, n: z.count })), share: true, dur: 7000 },
    s.discoveries?.length > 0 && { kind: 'gem', aura: 'bands', cols: AURA.prism, ink: INK.lime, big: 'Ta pépite de l’année', item: s.discoveries[0], n: s.discoveries.length, sub: `Découvert cette année, et déjà ${plural(s.discoveries[0].count, 'écoute')}. ${s.discoveries.length > 1 ? `Et ${s.discoveries.length - 1 === 1 ? "un autre nouvel artiste t'a" : `${s.discoveries.length - 1} autres nouveaux artistes t'ont`} tapé dans l'oreille.` : ''}`, dur: 6000 },
    { kind: 'persona', aura: 'rays', cols: AURA.violet, ink: INK.lav, kicker: 'Ton profil d’auditeur', emoji: persona.emoji, big: persona.name, sub: persona.text, share: true, dur: 6500 },
    { kind: 'text', aura: 'arcs', cols: AURA.violet, ink: INK.lav, big: 'Wow, quelle année !', sub: 'À toi de briller maintenant.', dur: 4000 },
    {
      kind: 'final', year, dur: 0, music: t1?.track,
      sums: sums(),
    },
  ].filter(Boolean);
  slides.forEach((sl) => (sl.music ??= t1?.track || null));
  return slides;
}

// ---------- Affichage ----------
const img = (src, cls = '') => (src ? html`<img class="${cls}" src="${src}" alt="" referrerpolicy="no-referrer" loading="eager">` : html`<i class="${cls} w6-noimg"></i>`);
const aura = (sl) => {
  const c = sl.cols || AURA.violet;
  const style = `--c1:${c[0]};--c2:${c[1]};--c3:${c[2]};--c4:${c[3]}`;
  if (!sl.aura) return '';
  if (sl.aura === 'rays') return html`<div class="w6-aura rays" style="${style}">${[...Array(9)].map((_, k) => html`<i style="--r:${k * 40 + 8}deg;--d:${(k % 4) * 0.5}s"></i>`)}</div>`;
  return html`<div class="w6-aura ${sl.aura}" style="${style}"><i class="a1"></i><i class="a2"></i></div>`;
};
const lines = (txt, cls = 'w6-big') => html`<h1 class="${cls}">${String(txt).split(' ').map((w, k) => html`<span class="w6-w" style="--d:${0.08 + k * 0.05}s">${w} </span>`)}</h1>`;

function cardFace(c, year, side) {
  const rows = side === 'back' ? c.back : c.front;
  return html`<div class="w6-face ${side}">
    <div class="w6-tc-band"><b>WRAP ${year}</b><span>ARTISTE N°${c.rank}</span></div>
    ${side === 'front' ? html`<div class="w6-tc-photo">${img(c.img)}</div>` : ''}
    <h2 class="w6-tc-name">${c.name}</h2><hr>
    <div class="w6-tc-stats ${side}">${rows.map(([l, v]) => html`<div><small>${l}</small><b>${v}</b></div>`)}</div>
    ${side === 'back' && c.fav ? html`<div class="w6-tc-fav">${img(c.fav.thumb)}<div><small>Titre préféré</small><b>${c.fav.title}</b></div></div>` : ''}
    <i class="w6-sparkle"></i>
  </div>`;
}

function slideHtml(sl) {
  const st = `--ink:${sl.ink || '#fff'}`;
  let body = '';
  if (sl.kind === 'text') body = html`${sl.stack ? html`<div class="w6-stack">${sl.stack.map((s, k) => html`<div style="--k:${k}">${img(s)}</div>`)}</div>` : ''}${lines(sl.big)}<p class="w6-sub w6-in" style="--d:.6s">${sl.sub}</p>`;
  else if (sl.kind === 'number') body = html`<p class="w6-kick w6-in">${sl.kicker}</p><b class="w6-num" data-count="${sl.num}">0</b><p class="w6-unit w6-in" style="--d:.35s">${sl.unit}</p><p class="w6-sub w6-in" style="--d:.8s">${sl.sub}</p>`;
  else if (sl.kind === 'first') body = html`<div class="w6-cover-bg">${img(sl.img)}</div><div class="w6-bottom"><p class="w6-kick w6-in">${sl.kicker}</p><h1 class="w6-big w6-in" style="--d:.2s">${sl.big}</h1><b class="w6-time w6-in" style="--d:.35s">${sl.small}</b><p class="w6-sub w6-in" style="--d:.6s">${sl.sub}</p></div>`;
  else if (sl.kind === 'wall') body = html`<div class="w6-wall">${sl.covers.map((c, k) => html`<div style="--d:${((k * 37) % 23) / 10}s">${img(c)}</div>`)}</div>${sl.center ? html`<div class="w6-wall-center">${img(sl.center)}</div>` : ''}`;
  else if (sl.kind === 'hero') body = html`<div class="w6-cover-bg dim">${img(sl.img)}</div><div class="w6-bottom"><p class="w6-rank w6-in">N°${sl.rank}</p><h1 class="w6-big w6-in" style="--d:.15s">${sl.big}</h1><p class="w6-art w6-in" style="--d:.3s">${sl.small}</p><p class="w6-sub w6-in" style="--d:.55s">${sl.sub}</p></div>`;
  else if (sl.kind === 'tracks') body = html`<h1 class="w6-title w6-in">${sl.big}</h1><ol class="w6-tracks">${sl.items.map((it, k) => html`<li class="w6-in" style="--d:${0.2 + k * 0.12}s;--w:${100 - k * 9}%"><span>${k + 1}</span>${img(it.img)}<div><b>${it.title}</b><small>${it.sub}</small><em>${plural(it.n, 'écoute')}</em></div></li>`)}</ol>`;
  else if (sl.kind === 'playlists') body = html`<h1 class="w6-title w6-in">${sl.big}</h1><p class="w6-sub w6-in" style="--d:.15s">Appuie sur une playlist pour l'ouvrir.</p><div class="w6-mosaic">${sl.items.slice(0, 3).map((it, k) => html`<a class="w6-pl w6-pop" style="--d:${0.25 + k * 0.15}s;--k:${k}" href="#/playlist/${it.id}" data-nav>${it.covers.map((c) => img(c))}</a>`)}</div><ol class="w6-plist">${sl.items.map((it, k) => html`<li class="w6-in" style="--d:${0.6 + k * 0.1}s"><span>${k + 1}</span>${it.title}</li>`)}</ol>`;
  else if (sl.kind === 'albums') body = html`<h1 class="w6-title w6-in">${sl.big}</h1><div class="w6-collage">${sl.items.map((it, k) => html`<div class="w6-pop" style="--d:${0.15 + k * 0.12}s;--k:${k}">${img(it.img)}</div>`)}</div><ol class="w6-alist">${sl.items.map((it, k) => html`<li class="w6-in" style="--d:${0.7 + k * 0.1}s"><span>${k + 1}</span><div><b>${it.title}</b><small>${it.sub} · ${fmtN(it.min)} min</small></div></li>`)}</ol>`;
  else if (sl.kind === 'hour') {
    const mx = Math.max(...sl.hours, 1);
    body = html`<p class="w6-kick w6-in">${sl.kicker}</p>${lines(sl.big)}<div class="w6-hours">${sl.hours.map((v, h) => html`<i class="${h === sl.fav ? 'on' : ''}" style="--h:${Math.max(4, (v / mx) * 100)}%;--d:${h * 0.03}s"></i>`)}</div><div class="w6-hours-l"><span>0 h</span><span>6 h</span><span>12 h</span><span>18 h</span><span>23 h</span></div><p class="w6-sub w6-in" style="--d:.9s">${sl.sub}</p>`;
  } else if (sl.kind === 'pack') body = html`<div class="w6-pack" data-pack><div class="w6-pack-in"><i class="w6-pack-tear"></i><h2>Ton<br>top<br>artistes</h2><b class="w6-pack-side">BOOMBOX WRAP ${sl.year}</b><small>CARTES À<br>COLLECTIONNER</small><em>N°1–${sl.n}</em></div></div><p class="w6-hint">Appuie ou glisse vers le haut pour ouvrir<br>*crrrac*</p>`;
  else if (sl.kind === 'deck') body = html`<p class="w6-rank w6-deck-n">N°${sl.cards[0].rank}</p><div class="w6-deck">${sl.cards.map((c, k) => html`<div class="w6-tc ${k === 0 ? 'top' : ''}" data-card="${k}" style="--k:${k}"><div class="w6-tc-in">${cardFace(c, sl.year, 'front')}${cardFace(c, sl.year, 'back')}</div></div>`)}</div><p class="w6-hint">Appuie pour retourner la carte<br>Glisse ou touche « Suivant » pour la suivante</p>`;
  else if (sl.kind === 'card') body = html`<p class="w6-title w6-in">${sl.kicker}</p><p class="w6-sub w6-in" style="--d:.15s">${sl.sub}</p><div class="w6-tc solo w6-pop"><div class="w6-tc-in">${cardFace({ rank: 1, name: sl.name, img: sl.img, front: sl.stats }, sl.year, 'front')}</div></div><div class="w6-stars">${[[8, 30], [78, 26], [4, 62], [86, 55], [70, 84], [20, 88], [50, 22]].map(([sx, sy], k) => html`<i style="--k:${k};--x:${sx}%;--y:${sy}%"></i>`)}</div>`;
  else if (sl.kind === 'artists') body = html`<h1 class="w6-title w6-in">${sl.big}</h1><div class="w6-artbox w6-pop"><div class="w6-circles">${sl.items.map((it, k) => html`<div class="c${k}">${img(it.img)}</div>`)}</div><ol>${sl.items.map((it, k) => html`<li class="w6-in" style="--d:${0.5 + k * 0.1}s"><span>${k + 1}</span>${it.title}</li>`)}</ol></div>`;
  else if (sl.kind === 'gem') body = html`<h1 class="w6-title w6-in">${sl.big}</h1><div class="w6-gem w6-pop">${img(sl.item.thumb)}</div><h2 class="w6-big sm w6-in" style="--d:.4s">${sl.item.artist.name}</h2><p class="w6-sub w6-in" style="--d:.6s">${sl.sub}</p>`;
  else if (sl.kind === 'persona') body = html`<p class="w6-kick w6-in">${sl.kicker}</p><div class="w6-emoji w6-pop">${sl.emoji}</div>${lines(sl.big)}<p class="w6-sub w6-in" style="--d:.7s">${sl.sub}</p>`;
  else if (sl.kind === 'final') body = html`<div class="w6-car">${sl.sums.map((c) => html`<div class="w6-sum v-${c.v}" style="--ink:${c.ink};--c1:${c.cols[0]};--c2:${c.cols[1]};--c3:${c.cols[2]};--c4:${c.cols[3]}">${sumHtml(c)}</div>`)}</div><div class="w6-dots">${sl.sums.map((_, k) => html`<i class="${k ? '' : 'on'}"></i>`)}</div><div class="w6-final-btns"><button class="w6-pill" data-x="share">${icon('share', 18)} Partager</button><button class="w6-pill ghost" data-x="save">Créer la playlist</button><button class="w6-pill ghost" data-x="replay">Revoir</button>${canRecordVideo() ? html`<button class="w6-pill ghost" data-x="video">Vidéo story</button>` : ""}</div>`;
  return html`<div class="w6-slide k-${sl.kind}" style="${st}">${aura(sl)}<div class="w6-body">${body}</div></div>`;
}

function sumHtml(c) {
  const band = html`<div class="w6-sum-band"><i class="a1"></i><i class="a2"></i>${c.imgs ? html`<div class="w6-sum-col">${c.imgs.map((s, k) => html`<div style="--k:${k}">${img(s)}</div>`)}</div>` : c.v === 'me' ? html`<div class="w6-sum-me">${c.img ? img(c.img) : html`<span>${c.emoji}</span>`}</div>` : html`<div class="w6-sum-sq">${img(c.img)}</div>`}</div>`;
  let rows;
  if (c.lists) rows = html`<div class="w6-sum-2">${c.lists.map(([l, arr]) => html`<div><small>${l}</small>${arr.map((x, k) => html`<p>${k + 1} ${x}</p>`)}</div>`)}</div><div class="w6-sum-2">${c.bigs.map(([l, v, px]) => html`<div><small>${l}</small><b class="${px > 60 ? 'xl' : 'lg'}">${v}</b></div>`)}</div>`;
  else rows = html`<div class="w6-sum-2 grid">${c.rows.map(([l, v, n]) => html`<div><small>${l}</small><b class="lg">${v}</b>${n ? html`<em>${n}</em>` : ''}</div>`)}</div>`;
  return html`<h3 class="w6-sum-t">${c.title}</h3><div class="w6-sum-card">${band}<div class="w6-sum-body">${rows}<div class="w6-sum-foot"><img src="/assets/logo-symbol.png" alt=""><span>BOOMBOX WRAP</span></div></div></div>`;
}

// ---------- Image à partager (1080×1920) ----------
let grainTile = null;
function grain() {
  if (grainTile) return grainTile;
  const c = document.createElement('canvas');
  c.width = c.height = 180;
  const g = c.getContext('2d');
  const d = g.createImageData(180, 180);
  for (let i = 0; i < d.data.length; i += 4) {
    const v = Math.random() * 255;
    d.data[i] = d.data[i + 1] = d.data[i + 2] = v;
    d.data[i + 3] = 26;
  }
  g.putImageData(d, 0, 0);
  return (grainTile = c);
}
// Halos : peints en petit puis agrandis (flou naturel, marche partout, y compris Safari)
function paintAura(x, W, H, type, cols, oy = 0) {
  const s = document.createElement('canvas');
  s.width = 108;
  s.height = 192;
  const g = s.getContext('2d');
  const w = 108;
  const h = 192;
  g.lineCap = 'round';
  const arcs = (cy, dir) => {
    for (let k = 6; k >= 0; k--) {
      g.strokeStyle = cols[k % 4];
      g.lineWidth = 7;
      g.beginPath();
      g.ellipse(w / 2, cy, 18 + k * 11, 6 + k * 7, 0, dir > 0 ? 0 : Math.PI, dir > 0 ? Math.PI : Math.PI * 2);
      g.stroke();
    }
  };
  if (type === 'arcs' || type === 'arcs-side') {
    arcs(-8, 1);
    arcs(h + 8, -1);
  } else if (type === 'bands' || type === 'prism-top') {
    [[-10, 20, 120, -10], [-10, 205, 120, 160]].forEach(([x0, y0, x1, y1], j) => {
      if (type === 'prism-top' && j) return;
      cols.forEach((c, k) => {
        g.strokeStyle = c;
        g.lineWidth = 9;
        g.beginPath();
        g.moveTo(x0, y0 + k * 9);
        g.bezierCurveTo(30, y0 - 30 + k * 9, 70, y1 + 40 + k * 9, x1, y1 + k * 9);
        g.stroke();
      });
    });
  } else if (type === 'ring') {
    cols.forEach((c, k) => {
      g.strokeStyle = c;
      g.lineWidth = 6;
      g.beginPath();
      g.roundRect(14 - k * 5, 28 - k * 5, w - 28 + k * 10, h - 56 + k * 10, 46);
      g.stroke();
    });
  } else if (type === 'rays') {
    for (let k = 0; k < 9; k++) {
      const an = (k * 40 + 8) * (Math.PI / 180);
      g.strokeStyle = cols[k % 4];
      g.lineWidth = 3;
      g.beginPath();
      g.moveTo(w / 2 + Math.cos(an) * 40, h / 2 + Math.sin(an) * 40);
      g.lineTo(w / 2 + Math.cos(an) * 110, h / 2 + Math.sin(an) * 110);
      g.stroke();
    }
  } else {
    const rg = (cx, cy, r, c) => {
      const gr = g.createRadialGradient(cx, cy, 0, cx, cy, r);
      gr.addColorStop(0, c);
      gr.addColorStop(1, 'transparent');
      g.fillStyle = gr;
      g.fillRect(0, 0, w, h);
    };
    rg(0, 40, 60, cols[0]);
    rg(w, h - 20, 70, cols[1]);
    rg(w * 0.8, h * 0.5, 30, cols[2]);
  }
  x.save();
  x.imageSmoothingEnabled = true;
  x.imageSmoothingQuality = 'high';
  x.globalAlpha = 0.9;
  // Agrandi par paliers (×2) pour un dégradé doux, plus un vrai flou là où le navigateur le permet
  let cur = s;
  while (cur.width * 2 < W) {
    const n = document.createElement('canvas');
    n.width = cur.width * 2;
    n.height = cur.height * 2;
    const nx = n.getContext('2d');
    nx.imageSmoothingEnabled = true;
    nx.imageSmoothingQuality = 'high';
    if ('filter' in nx) nx.filter = 'blur(2px)';
    nx.drawImage(cur, 0, 0, n.width, n.height);
    cur = n;
  }
  x.drawImage(cur, 0, oy, W, H);
  x.restore();
}

export async function slideImage(sl, sumIdx = 0) {
  await document.fonts?.load?.('900 60px Unbounded').catch(() => {});
  const W = 1080;
  const H = 1920;
  const cv = document.createElement('canvas');
  cv.width = W;
  cv.height = H;
  const x = cv.getContext('2d');
  const F = (w, px) => `${w} ${px}px Unbounded, Figtree, system-ui, sans-serif`;
  const B = (w, px) => `${w} ${px}px Figtree, system-ui, sans-serif`;
  x.fillStyle = '#121212';
  x.fillRect(0, 0, W, H);
  const c = sl.kind === 'final' ? sl.sums[sumIdx] : sl;
  const ink = c.ink || '#fff';
  const wrap = (txt, maxW) => {
    const out = [];
    let cur = '';
    for (const w of String(txt).split(' ')) {
      const tryL = cur ? `${cur} ${w}` : w;
      if (x.measureText(tryL).width > maxW && cur) {
        out.push(cur);
        cur = w;
      } else cur = tryL;
    }
    if (cur) out.push(cur);
    return out;
  };
  const center = (txt, y, font, color = ink, maxW = W - 160, lh = 1.12) => {
    x.font = font;
    x.fillStyle = color;
    x.textAlign = 'center';
    const px = parseInt(font.match(/(\d+)px/)[1], 10);
    const ls = wrap(txt, maxW);
    ls.forEach((l, k) => x.fillText(l, W / 2, y + k * px * lh));
    x.textAlign = 'left';
    return y + ls.length * px * lh;
  };
  const one = (txt, maxW) => {
    let t = String(txt || '');
    while (t.length > 1 && x.measureText(t).width > maxW) t = t.slice(0, -2);
    return t === String(txt || '') ? t : `${t.trimEnd()}…`;
  };
  const pic = async (src, px, py, size, round = false) => {
    const im = src ? await loadImg(src).catch(() => null) : null;
    x.save();
    x.beginPath();
    if (round) x.arc(px + size / 2, py + size / 2, size / 2, 0, Math.PI * 2);
    else x.rect(px, py, size, size);
    x.clip();
    if (im) {
      const r = Math.max(size / im.width, size / im.height);
      x.drawImage(im, px + (size - im.width * r) / 2, py + (size - im.height * r) / 2, im.width * r, im.height * r);
    } else {
      x.fillStyle = '#2a2a2a';
      x.fill();
    }
    x.restore();
  };
  if (sl.kind !== 'final') paintAura(x, W, H, c.aura || 'glow', c.cols || AURA.violet);
  const k = sl.kind;
  if (k === 'number') {
    center(c.kicker, 640, F(800, 64));
    x.font = F(900, c.num >= 100000 ? 190 : 230);
    center(fmtN(c.num), 940, x.font);
    let y = center(c.unit, 1100, F(800, 64));
    center(c.sub, y + 60, B(700, 44), ink, W - 200, 1.3);
  } else if (k === 'hour') {
    center(c.kicker, 560, F(800, 56));
    let y = center(c.big, 700, F(900, 96));
    const mx = Math.max(...c.hours, 1);
    const bw = (W - 200) / 24;
    c.hours.forEach((v, h) => {
      const bh = Math.max(10, (v / mx) * 320);
      x.globalAlpha = h === c.fav ? 1 : 0.45;
      x.fillStyle = ink;
      x.fillRect(100 + h * bw + 4, y + 420 - bh, bw - 8, bh);
    });
    x.globalAlpha = 1;
    center(c.sub, y + 540, B(700, 44), ink, W - 200, 1.3);
  } else if (k === 'persona') {
    x.font = '300px serif';
    x.textAlign = 'center';
    x.fillText(c.emoji, W / 2, 820);
    center(c.kicker, 460, F(800, 52));
    const y = center(c.big, 1020, F(900, 104));
    center(c.sub, y + 50, B(700, 44), ink, W - 200, 1.3);
  } else if (k === 'tracks' || k === 'albums') {
    center(c.big, 300, F(900, 92));
    let y = 400;
    for (let i = 0; i < c.items.length; i++) {
      const it = c.items[i];
      const sz = 250 - i * 22;
      x.fillStyle = ink;
      x.font = B(800, 58);
      x.fillText(String(i + 1), 90, y + sz / 2 + 20);
      await pic(it.img, 170, y, sz);
      x.font = F(800, 52);
      x.fillText(one(it.title, W - 260 - sz), 210 + sz, y + sz / 2 - 6);
      x.font = B(700, 40);
      x.fillText(one(k === 'albums' ? `${it.sub} · ${fmtN(it.min)} min` : `${it.sub} · ${plural(it.n, 'écoute')}`, W - 260 - sz), 210 + sz, y + sz / 2 + 50);
      y += sz + 30;
    }
  } else if (k === 'playlists' || k === 'artists') {
    center(c.big, 300, F(900, 92));
    if (k === 'artists') {
      const pos = [[150, 400, 380], [560, 470, 330], [150, 830, 250], [430, 880, 230], [700, 860, 220]];
      for (let i = 0; i < c.items.length; i++) await pic(c.items[i].img, pos[i][0], pos[i][1], pos[i][2], true);
    } else {
      for (let i = 0; i < Math.min(3, c.items.length); i++) {
        const cov = c.items[i].covers;
        const bx = [120, 560, 330][i];
        const by = [420, 470, 760][i];
        for (let j = 0; j < 4; j++) await pic(cov[j % Math.max(1, cov.length)], bx + (j % 2) * 190, by + Math.floor(j / 2) * 190, 190);
      }
    }
    let y = 1260;
    c.items.forEach((it, i) => (y = center(`${i + 1}  ${it.title}`, y, F(800, 64), ink, W - 160) + 26));
  } else if (k === 'card') {
    center(c.kicker, 260, F(900, 76));
    center(c.sub, 360, B(700, 40), ink);
    await paintCard(x, { rank: 1, name: c.name, img: c.img, front: c.stats }, c.year, 150, 480, 780, 1100, pic, one, F);
  } else if (k === 'final') {
    // Carte résumé : titre, bandeau coloré avec images, colonnes de chiffres
    center(c.title, 220, F(900, 80));
    const top = 320;
    x.save();
    x.beginPath();
    x.roundRect(90, top, W - 180, 1450, 36);
    x.clip();
    x.fillStyle = '#1b1b1b';
    x.fillRect(90, top, W - 180, 1450);
    paintAura(x, W, 1500, 'bands', c.cols, top - 60);
    x.fillStyle = 'rgba(18,18,18,0.0)';
    const g = x.createLinearGradient(0, top + 520, 0, top + 720);
    g.addColorStop(0, 'rgba(27,27,27,0)');
    g.addColorStop(1, '#1b1b1b');
    x.fillStyle = g;
    x.fillRect(90, top + 520, W - 180, 1100);
    x.restore();
    if (c.v !== 'me' && !c.imgs) await pic(c.img, W / 2 - 230, top + 70, 460);
    else if (c.imgs) for (let i = 0; i < c.imgs.length; i++) await pic(c.imgs[i], [190, 560, 380][i], top + [90, 60, 280][i], 300);
    else if (c.img) await pic(c.img, W / 2 - 230, top + 70, 460, true);
    else {
      x.font = '300px serif';
      x.textAlign = 'center';
      x.fillText(c.emoji, W / 2, top + 420);
      x.textAlign = 'left';
    }
    let y = top + 720;
    const col = (lx, label, vals, big) => {
      x.fillStyle = 'rgba(255,255,255,0.75)';
      x.font = B(700, 34);
      x.fillText(label, lx, y);
      x.fillStyle = ink;
      vals.forEach((v, i) => {
        x.font = big ? F(900, big) : B(700, 42);
        x.fillText(one(v, 380), lx, y + 64 + i * (big ? big * 1.1 : 56));
      });
    };
    if (c.lists) {
      c.lists.forEach(([l, arr], k) => col(150 + k * 410, l, arr.map((v, i) => `${i + 1} ${v}`)));
      y += 400;
      c.bigs.forEach(([l, v, px], k) => col(150 + k * 410, l, [v], px));
    } else {
      if (c.rows.length > 4) y -= 30;
      c.rows.forEach(([l, v, n], i) => {
        const lx = i % 2 ? 560 : 150;
        if (i && i % 2 === 0) y += c.rows.length > 4 ? 170 : 230;
        col(lx, l, [v], 40);
        if (n) {
          x.font = B(700, 34);
          x.fillText(n, lx, y + 130);
        }
      });
    }
    x.globalAlpha = 0.9;
    x.fillStyle = ink;
    x.font = F(800, 34);
    x.fillText('BOOMBOX WRAP', 150, top + 1390);
    x.globalAlpha = 1;
  } else {
    const y = center(c.big || '', 820, F(900, 96));
    center(c.sub || '', y + 40, B(700, 46), ink, W - 200, 1.3);
  }
  if (k !== 'final') {
    x.globalAlpha = 0.7;
    x.fillStyle = '#fff';
    x.font = F(800, 30);
    x.textAlign = 'center';
    x.fillText('BOOMBOX WRAP', W / 2, H - 90);
    x.textAlign = 'left';
    x.globalAlpha = 1;
  }
  x.fillStyle = x.createPattern(grain(), 'repeat');
  x.fillRect(0, 0, W, H);
  return new Promise((ok) => cv.toBlob(ok, 'image/png'));
}

async function paintCard(x, c, year, cx, cy, cw, ch, pic, one, F) {
  const g = x.createLinearGradient(cx, cy, cx + cw, cy + ch);
  g.addColorStop(0, '#f2cf8a');
  g.addColorStop(0.3, '#a9d6f5');
  g.addColorStop(0.55, '#5b3df5');
  g.addColorStop(0.85, '#6b5cf0');
  g.addColorStop(1, '#cfe89a');
  x.save();
  x.shadowColor = 'rgba(0,0,0,0.5)';
  x.shadowBlur = 50;
  x.fillStyle = g;
  x.beginPath();
  x.roundRect(cx, cy, cw, ch, [cw * 0.35, 36, 36, 36]);
  x.fill();
  x.restore();
  for (let k = 0; k < 140; k++) {
    x.fillStyle = `rgba(255,240,200,${0.25 + ((k * 37) % 50) / 100})`;
    x.fillRect(cx + 30 + ((k * 97) % (cw - 60)), cy + ch * 0.3 + ((k * 61) % (ch * 0.6)), 3, 3);
  }
  const side = 120;
  x.fillStyle = 'rgba(255,255,255,0.25)';
  x.fillRect(cx + cw - side, cy + 30, side - 20, ch - 60);
  x.save();
  x.translate(cx + cw - side / 2 - 18, cy + 60);
  x.rotate(Math.PI / 2);
  x.fillStyle = '#111';
  x.font = F(900, 44);
  x.fillText(`BOOMBOX WRAP ${year}`, 0, 0);
  x.font = F(700, 28);
  x.fillText(`TON ARTISTE N°${c.rank}`, ch * 0.62, -6);
  x.restore();
  const ph = cw - side - 120;
  x.beginPath();
  x.arc(cx + 60 + ph / 2, cy + 60 + ph / 2, ph / 2 + 8, 0, Math.PI * 2);
  x.fillStyle = 'rgba(255,255,255,0.8)';
  x.fill();
  await pic(c.img, cx + 60, cy + 60, ph, true);
  let y = cy + 60 + ph + 150;
  x.fillStyle = '#eef6ff';
  x.font = F(900, 96);
  x.fillText(one(c.name, cw - side - 100), cx + 60, y);
  y += 50;
  x.fillRect(cx + 60, y, cw - side - 110, 3);
  y += 70;
  c.front.forEach(([l, v], i) => {
    const lx = cx + 60 + i * ((cw - side - 100) / 2);
    x.font = F(800, 26);
    x.fillText(l.toUpperCase(), lx, y);
    x.font = F(900, 70);
    x.fillText(v, lx, y + 84);
  });
}

async function exportSlide(sl, sumIdx, name) {
  const blob = await slideImage(sl, sumIdx);
  const url = URL.createObjectURL(blob);
  const mobile = window.Capacitor?.isNativePlatform?.() || /iphone|ipad|android/i.test(navigator.userAgent);
  const ov = document.createElement('div');
  ov.className = 'story-save story-export';
  ov.innerHTML = `<div class="ss-box"><img src="${url}" alt="Aperçu"><div class="se-btns"><button class="btn white" data-x="image">${mobile ? 'Partager l’image' : 'Télécharger l’image'}</button>${!mobile && window.ClipboardItem ? '<button class="btn ghost" data-x="copy">Copier l’image</button>' : ''}<button class="btn ghost" data-x="close">Fermer</button></div></div>`;
  document.body.appendChild(ov);
  const close = () => (ov.remove(), URL.revokeObjectURL(url));
  ov.addEventListener('click', (e) => {
    if (e.target === ov) return close();
    const a = e.target.closest('[data-x]')?.dataset.x;
    if (a === 'close') close();
    if (a === 'image') shareFile(blob, name);
    if (a === 'copy') copyImage(blob);
  });
}

// ---------- La page ----------
// ---------- Vidéo story (1080×1920, ~20 s, avec musique) ----------
// Un best-of du récap : chaque écran clé est peint en image, puis les images défilent vers le haut (même transition
// que dans l'appli) avec un léger zoom, sur ton titre n°1. Enregistrée en MP4 quand le téléphone le permet (Insta).
export async function wrapVideo(slides, sumIdx, onTick, { music = null, ac = null } = {}) {
  const { VIDEO_TYPES, musicBuffer } = await import('./views-wrapped.js');
  const W = 1080;
  const H = 1920;
  const SCENE = 2.6;
  const MOVE = 0.45;
  const want = ['text', 'number', 'tracks', 'card', 'artists', 'hour', 'persona', 'final'];
  const scenes = [];
  for (const k of want) {
    const sl = slides.find((z) => z.kind === k);
    if (sl) scenes.push({ sl, idx: k === 'final' ? sumIdx : 0 });
  }
  const frames = [];
  for (let n = 0; n < scenes.length; n++) {
    onTick?.(n / scenes.length, 'prep');
    const blob = await slideImage(scenes[n].sl, scenes[n].idx);
    frames.push(await createImageBitmap(blob));
  }
  const DUR = scenes.length * SCENE + 1;
  // Son : un extrait du titre (à partir d'un tiers du morceau), fondu au début et à la fin
  let audio = null;
  if (music && ac) {
    try {
      const { buf, clipped } = await musicBuffer(music, ac, null, { start: Math.max(0, (music.duration || 180) * 0.33), dur: DUR + 1 });
      const dest = ac.createMediaStreamDestination();
      const gain = ac.createGain();
      gain.connect(dest);
      audio = { buf, dest, gain, offset: clipped ? 0 : Math.max(0, Math.min(buf.duration * 0.33, buf.duration - DUR - 0.5)) };
    } catch {
      audio = null;
    }
  }
  const cv = document.createElement('canvas');
  cv.width = W;
  cv.height = H;
  const x = cv.getContext('2d');
  const mime = VIDEO_TYPES.find((m) => MediaRecorder.isTypeSupported?.(m));
  if (!mime) throw new Error('format vidéo non pris en charge');
  const stream = cv.captureStream(30);
  const rec = new MediaRecorder(new MediaStream([...stream.getVideoTracks(), ...(audio ? audio.dest.stream.getAudioTracks() : [])]), { mimeType: mime, videoBitsPerSecond: 8e6, audioBitsPerSecond: 192000 });
  const chunks = [];
  rec.ondataavailable = (e) => e.data.size && chunks.push(e.data);
  const ease = (t) => 1 - Math.pow(1 - t, 3);
  const draw = (t) => {
    x.fillStyle = '#121212';
    x.fillRect(0, 0, W, H);
    const n = Math.min(frames.length - 1, Math.floor(t / SCENE));
    const local = t - n * SCENE;
    const paint = (img, dy, zoom) => {
      x.save();
      x.translate(W / 2, H / 2 + dy);
      x.scale(zoom, zoom);
      x.drawImage(img, -W / 2, -H / 2, W, H);
      x.restore();
    };
    const z = 1 + Math.min(1, local / SCENE) * 0.04;
    if (n > 0 && local < MOVE) {
      const e = ease(local / MOVE);
      paint(frames[n - 1], -H * e, 1.04);
      paint(frames[n], H * (1 - e), 1);
    } else paint(frames[n], 0, z);
  };
  draw(0);
  rec.start(250);
  if (audio) {
    const src = ac.createBufferSource();
    src.buffer = audio.buf;
    src.connect(audio.gain);
    const now = ac.currentTime;
    audio.gain.gain.setValueAtTime(0, now);
    audio.gain.gain.linearRampToValueAtTime(1, now + 0.6);
    audio.gain.gain.setValueAtTime(1, now + DUR - 1.2);
    audio.gain.gain.linearRampToValueAtTime(0, now + DUR);
    src.start(now, audio.offset, DUR + 0.2);
  }
  const t0 = performance.now();
  await new Promise((ok) => {
    const step = () => {
      const t = (performance.now() - t0) / 1000;
      if (t >= DUR) return ok();
      draw(Math.min(t, frames.length * SCENE - 0.01));
      onTick?.(t / DUR, 'rec');
      setTimeout(step, 1000 / 30);
    };
    step();
  });
  await new Promise((ok) => ((rec.onstop = ok), rec.stop()));
  frames.forEach((f) => f.close?.());
  return new Blob(chunks, { type: mime.split(';')[0] });
}

export function yearWrap(el, s, range, ctx, helpers) {
  const slides = buildSlides(s, range, helpers);
  const year = new Date(range.since || Date.now()).getFullYear();
  let i = 0;
  let timer = null;
  let paused = false;
  let started = 0;
  let remaining = 0;
  let sound = false;
  let playing = null;
  el.innerHTML = String(html`<div class="w6" tabindex="0">
    <div class="w6-stage">
      <div class="w6-bars">${slides.map(() => html`<span><i></i></span>`)}</div>
      <div class="w6-top"><button class="w6-ic" data-w="close" aria-label="Fermer">${icon('close', 20)}</button><div class="w6-now"></div><button class="w6-ic" data-w="sound" aria-label="Son">${icon('volume', 20)}</button></div>
      <div class="w6-slot"></div>
      <div class="w6-bot"><button class="w6-next" data-w="next"><small>Suivant</small><span>↓</span></button><button class="w6-pill share hidden" data-w="share">${icon('share', 18)} Partager cette story</button><button class="w6-ic pause" data-w="pause" aria-label="Pause">${icon('pause', 18)}</button></div>
    </div>
  </div>`);
  const root = el.querySelector('.w6');
  const stage = root.querySelector('.w6-stage');
  const slot = root.querySelector('.w6-slot');
  const bars = [...root.querySelectorAll('.w6-bars span')];
  const nowEl = root.querySelector('.w6-now');
  const alive = () => ctx.alive() && root.isConnected;
  const schedule = (ms) => {
    clearTimeout(timer);
    started = Date.now();
    remaining = ms;
    if (ms > 0 && i < slides.length - 1) timer = setTimeout(() => alive() && show(i + 1), ms);
  };
  const setPaused = (v) => {
    if (v === paused) return;
    paused = v;
    root.classList.toggle('paused', v);
    root.querySelector('[data-w=pause]').innerHTML = String(icon(v ? 'play' : 'pause', 18));
    if (!slides[i].dur) return;
    if (v) {
      clearTimeout(timer);
      remaining = Math.max(600, remaining - (Date.now() - started));
    } else schedule(remaining);
  };
  const music = (track) => {
    nowEl.innerHTML = track ? String(html`<span class="w6-eq"><i></i><i></i><i></i></span>${track.title} · ${names(track)}`) : '';
    nowEl.classList.toggle('off', !sound);
    if (!sound || !track?.id || playing === track.id) return;
    playing = track.id;
    try {
      ctl.playTrack(track);
    } catch {}
  };
  const counters = () => {
    slot.querySelectorAll('[data-count]').forEach((nEl) => {
      const target = Number(nEl.dataset.count);
      const t0 = Date.now() + 200;
      const step = () => {
        if (!alive()) return;
        const k = Math.max(0, Math.min(1, (Date.now() - t0) / 1700));
        nEl.textContent = fmtN(target * (1 - Math.pow(1 - k, 4)));
        if (k < 1) setTimeout(step, 30);
      };
      step();
    });
  };
  // Paquet : on le déchire puis on passe aux cartes
  const openPack = () => {
    const p = slot.querySelector('[data-pack]');
    if (!p || p.classList.contains('open')) return;
    p.classList.add('open');
    setTimeout(() => alive() && show(i + 1), 900);
  };
  // Cartes : la carte du dessus se retourne au toucher ; « Suivant » ou un glissement la fait partir
  let deckPos = 0;
  const deckNext = () => {
    const sl = slides[i];
    const cards = [...slot.querySelectorAll('.w6-tc[data-card]')];
    const cur = cards[deckPos];
    if (!cur) return show(i + 1);
    cur.classList.add('gone');
    deckPos++;
    if (deckPos >= cards.length) return setTimeout(() => alive() && show(i + 1), 350);
    cards[deckPos].classList.add('top');
    const c = sl.cards[deckPos];
    slot.querySelector('.w6-deck-n').textContent = `N°${c.rank}`;
    music(c.music);
  };
  const show = (n) => {
    const to = Math.max(0, Math.min(slides.length - 1, n));
    const dir = to >= i ? 'up' : 'down';
    const old = slot.firstElementChild;
    if (old && to === i && n !== 0) return;
    i = to;
    const sl = slides[i];
    // Transition verticale : l'écran actuel part vers le haut, le suivant arrive du bas (ou l'inverse en revenant)
    if (old) {
      old.classList.add('leave-' + dir);
      stage.insertBefore(old, slot);
      setTimeout(() => old.remove(), 500);
    }
    slot.innerHTML = String(slideHtml(sl));
    if (old) slot.firstElementChild.classList.add('enter-' + dir);
    deckPos = 0;
    bars.forEach((b, k) => {
      b.className = k < i ? 'done' : k === i ? (sl.dur ? 'now' : 'hold') : '';
      b.querySelector('i').style.animationDuration = (sl.dur || 1000) + 'ms';
    });
    root.querySelector('[data-w=share]').classList.toggle('hidden', !sl.share);
    root.querySelector('.w6-next').classList.toggle('hidden', sl.kind === 'final');
    root.dataset.kind = sl.kind;
    paused = false;
    root.classList.remove('paused');
    root.querySelector('[data-w=pause]').innerHTML = String(icon('pause', 18));
    counters();
    music(sl.kind === 'deck' ? sl.cards[0].music : sl.music);
    if (sl.kind === 'final') {
      const car = slot.querySelector('.w6-car');
      const dots = [...slot.querySelectorAll('.w6-dots i')];
      car.addEventListener('scroll', () => {
        const k = Math.round(car.scrollLeft / Math.max(1, car.clientWidth * 0.82));
        dots.forEach((d, j) => d.classList.toggle('on', j === k));
      }, { passive: true });
    }
    schedule(sl.dur);
  };
  const finalIdx = () => {
    const car = slot.querySelector('.w6-car');
    return car ? Math.min(car.children.length - 1, Math.round(car.scrollLeft / Math.max(1, car.clientWidth * 0.82))) : 0;
  };
  root.addEventListener('click', async (e) => {
    if (held) return (held = false);
    const sl = slides[i];
    const w = e.target.closest('[data-w],[data-x]');
    const act = w?.dataset.w || w?.dataset.x;
    if (e.target.closest('[data-nav]')) return; // lien vers une playlist
    if (act === 'close') return history.back();
    if (act === 'pause') return setPaused(!paused);
    if (act === 'sound') {
      sound = !sound;
      root.querySelector('[data-w=sound]').classList.toggle('on', sound);
      toast(sound ? 'Son activé : la musique suit le récap' : 'Son coupé');
      if (!sound) ctl.pause?.();
      playing = null;
      return music(sl.kind === 'deck' ? sl.cards[deckPos]?.music : sl.music);
    }
    if (act === 'share') {
      setPaused(true);
      return exportSlide(sl, finalIdx(), `boombox-wrap-${year}-${i + 1}.png`);
    }
    if (act === 'save') {
      const pl = await createPlaylist(`Mes titres ${year}`, s.topTracks.map((t) => t.track), `Tes titres les plus écoutés en ${year}, d'après ton Boombox Wrap.`, { playCounts: Object.fromEntries(s.topTracks.filter((t) => t.track?.id).map((t) => [t.track.id, t.count])) });
      return toast('Playlist créée', { action: 'Voir', onAction: () => (location.hash = `#/playlist/${pl.id}`) });
    }
    if (act === 'video') {
      const b = e.target.closest('[data-x="video"]');
      if (b.disabled) return;
      b.disabled = true;
      setPaused(true);
      const music = s.topTracks?.[0]?.track || null;
      const ac = music ? new (window.AudioContext || window.webkitAudioContext)() : null;
      try {
        const vid = await wrapVideo(slides, finalIdx(), (p, ph) => (b.textContent = (ph === 'prep' ? 'Préparation… ' : 'Création… ') + Math.round(p * 100) + ' %'), { music, ac });
        await shareFile(vid, `boombox-wrap-${year}.${vid.type.includes('mp4') ? 'mp4' : 'webm'}`);
      } catch (err) {
        toast(`Vidéo impossible : ${err.message}`);
      } finally {
        ac?.close().catch(() => {});
        b.disabled = false;
        b.textContent = 'Vidéo story';
      }
      return;
    }
    if (act === 'replay') return show(0);
    if (act === 'next') return sl.kind === 'deck' ? deckNext() : sl.kind === 'pack' ? openPack() : show(i + 1);
    if (sl.kind === 'pack' && e.target.closest('[data-pack]')) return openPack();
    if (sl.kind === 'deck') {
      const card = e.target.closest('.w6-tc.top');
      if (card) return card.classList.toggle('flip');
    }
    if (sl.kind === 'final' && e.target.closest('.w6-car, .w6-final-btns')) return;
    if (e.target.closest('.w6-top, .w6-bot')) return;
    // Toucher à gauche = écran précédent, à droite = suivant
    const r = root.querySelector('.w6-stage').getBoundingClientRect();
    if (e.clientX < r.left + r.width * 0.3) show(i - 1);
    else if (sl.kind === 'deck') deckNext();
    else if (sl.kind === 'pack') openPack();
    else show(i + 1);
  });
  // Maintenir = pause ; glisser vers le haut = écran suivant (paquet ouvert / carte suivante)
  let holdT = null;
  let held = false;
  let sy = 0;
  let sx = 0;
  stage.addEventListener('pointerdown', (e) => {
    sy = e.clientY;
    sx = e.clientX;
    if (e.target.closest('.w6-top, .w6-bot, .w6-car')) return;
    holdT = setTimeout(() => {
      held = true;
      setPaused(true);
    }, 300);
  });
  const release = (e) => {
    clearTimeout(holdT);
    if (held && e.type !== 'pointerleave') setTimeout(() => setPaused(false), 0);
    const dy = sy - (e.clientY ?? sy);
    const dx = sx - (e.clientX ?? sx);
    const kind = slides[i].kind;
    if (e.type !== 'pointerup') return;
    if (Math.abs(dy) > 50 && Math.abs(dy) > Math.abs(dx)) {
      held = true; // ce n'est pas un toucher
      if (dy > 0) forward();
      else show(i - 1);
    } else if (Math.abs(dx) > 70 && kind === 'deck') {
      held = true;
      deckNext();
    }
  };
  stage.addEventListener('pointerup', release);
  stage.addEventListener('pointerleave', release);
  const forward = () => { const k = slides[i].kind; k === 'deck' ? deckNext() : k === 'pack' ? openPack() : show(i + 1); };
  // Molette / pavé tactile : un cran = un écran
  let wheelAt = 0;
  root.addEventListener('wheel', (e) => {
    if (e.target.closest('.w6-car') && Math.abs(e.deltaX) > Math.abs(e.deltaY)) return;
    e.preventDefault();
    if (Math.abs(e.deltaY) < 15 || Date.now() - wheelAt < 650) return;
    wheelAt = Date.now();
    if (e.deltaY > 0) forward();
    else show(i - 1);
  }, { passive: false });
  root.addEventListener('keydown', (e) => {
    e.stopPropagation();
    const kind = slides[i].kind;
    if (e.key === 'ArrowRight' || e.key === 'ArrowDown') (e.preventDefault(), forward());
    if (e.key === 'ArrowLeft' || e.key === 'ArrowUp') (e.preventDefault(), show(i - 1));
    if (e.key === ' ') (e.preventDefault(), kind === 'deck' ? slot.querySelector('.w6-tc.top:not(.gone)')?.classList.toggle('flip') : setPaused(!paused));
    if (e.key === 'Escape') history.back();
  });
  root.focus();
  show(0);
  return { cleanup: () => clearTimeout(timer) };
}
