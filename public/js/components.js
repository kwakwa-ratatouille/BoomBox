// Composants réutilisables : pochettes, listes de titres, cartes, menus contextuels des titres.
import { html, raw, esc, icon, fmtTime, fmtAgo, artistNames, artistLinks, contextMenu, toast, promptText, isMobile, plural, modal } from './ui.js';
import { state, api, bus, isLiked, toggleLike, likeMany, unlikeMany, createPlaylist, addToPlaylist, removeFromPlaylist, movePlaylistItem, toggleBan, setting, toggleFollow, isFollowing, replaceInPlaylist } from './state.js';
import { player, ctl, startAt } from './player.js';
import { sync } from './sync.js';
import * as twinsMod from './twins.js';
import { lastMixes } from './dailymix.js';
import { sendToFriend } from './views-social.js';

// Registre des listes affichées (pour retrouver un titre depuis le DOM).
export const lists = new Map();
let seq = 0;
export function registerList(tracks, context, extra = {}) {
  const id = 'l' + ++seq;
  lists.set(id, { tracks, context, ...extra });
  return id;
}

// ---------- Pochettes ----------
// Demande la taille d'image adaptée à l'affichage (évite de charger des images 544 px pour une miniature de 40 px).
// Clé de la pochette gardée sur le téléphone (même calcul que offline.js)
const sizedSmall = (u) => (/googleusercontent\.com|ggpht\.com/.test(u) ? u.replace(/=w\d+-h\d+/, '=w226-h226').replace(/=s\d+/, '=s226') : /i\.ytimg\.com/.test(u) ? u.replace(/\/(hq|sd|maxres)default\.jpg/, '/mqdefault.jpg') : u);

export function sized(url, px = 300) {
  if (!url || url.startsWith('data:')) return url;
  if (/googleusercontent\.com|ggpht\.com/.test(url)) return url.replace(/=w\d+-h\d+/, `=w${px}-h${px}`).replace(/=s\d+/, `=s${px}`);
  if (/i\.ytimg\.com/.test(url) && px <= 160) return url.replace(/\/(hq|sd|maxres)default\.jpg/, '/mqdefault.jpg');
  return url;
}

export function cover(item, cls = '', px = 300) {
  if (item?.thumb) return html`<div class="cover ${cls}"><img src="${(px <= 300 && window.__bbCoverSrc?.(sizedSmall(item.thumb))) || sized(item.thumb, px)}" alt="" loading="lazy" decoding="async" referrerpolicy="no-referrer"></div>`;
  return html`<div class="cover ${cls}">${icon('music')}</div>`;
}

export function playlistCover(p, cls = '', px = 300) {
  if (p.cover) return html`<div class="cover ${cls}"><img src="${p.cover}" alt="" loading="lazy" decoding="async"></div>`;
  // Image par défaut : les pochettes des premiers titres en 2×2 (pochettes différentes, dans l'ordre de la playlist).
  // 2 ou 3 pochettes : on les répète en damier ; une seule : elle prend toute la place.
  const thumbs = [...new Set((p.tracks || []).map((t) => t.thumb).filter(Boolean))].slice(0, 4);
  if (thumbs.length >= 2) {
    const [a, b, c] = thumbs;
    const grid = thumbs.length === 4 ? thumbs : thumbs.length === 3 ? [a, b, c, a] : [a, b, b, a];
    return raw(`<div class="cover mosaic ${esc(cls)}">${grid.map((u) => `<img src="${esc(sized(u, Math.ceil(px / 2)))}" alt="" loading="lazy" decoding="async" referrerpolicy="no-referrer">`).join('')}</div>`);
  }
  if (thumbs.length) return cover({ thumb: thumbs[0] }, cls, px);
  return html`<div class="cover ${cls}"><img src="/assets/cover-default.png" alt=""></div>`;
}

export const likedCover = (cls = '') => html`<div class="cover liked ${cls}"><img src="/assets/cover-liked.png" alt=""></div>`;

// ---------- Liste de titres ----------
// playlistId : permet « Retirer de cette playlist » ; reorder : autorise le glisser-déposer pour réordonner.
// plays : affiche le nombre de lectures (pages d'artiste) à la place de l'album
export function trackList(tracks, { context, album = true, added = false, playlistId = null, reorder = false, coverArt = true, numbered = true, plays = false, virtual = true, counts = null } = {}) {
  if (plays) album = true;
  // « Ne plus proposer » : le son disparaît partout, sauf dans tes playlists et tes likes où il reste visible (grisé)
  const banned = new Set(setting('banned', []));
  const mine = playlistId || context?.type === 'liked' || context?.type === 'playlist';
  if (banned.size && !mine) tracks = tracks.filter((t) => !banned.has(t.id));
  const listId = registerList(tracks, context, { playlistId, reorder });
  const cls = `${album ? '' : 'no-album'} ${added ? '' : 'no-date'}`;
  const o = { album, added, playlistId, coverArt, numbered, plays, counts }; // counts : nombre d’écoutes par son (playlist « Ton top »)
  // Longue liste : sons regroupés par paquets de 100. Seuls les paquets proches de l'écran sont dessinés : la suite
  // arrive en descendant, et les paquets loin au-dessus ou en dessous sont vidés (leur hauteur est gardée, rien ne
  // saute) puis redessinés quand on y revient. Les grosses playlists restent fluides jusqu'en bas.
  const long = tracks.length > CHUNK + 40;
  // Liste virtuelle (comme Spotify) : seuls les sons visibles à l'écran (+ une petite marge) existent dans la page,
  // quelle que soit la taille de la playlist. Au-dessus et en dessous : des lignes fantômes à la bonne hauteur.
  if (long && virtual) {
    virtLists.set(listId, { tracks, o, rs: 0, re: VFIRST });
    watchVirtual();
    return html`<div class="tracks ${cls}" data-list-wrap="${listId}">
      <div class="track-head">
        <span class="t-num">#</span><span>Titre</span>
        ${album ? html`<span>${plays ? 'Lectures' : 'Album'}</span>` : ''}
        ${added ? html`<span class="h-date">Date d’ajout</span>` : ''}
        <span class="r">${icon('clock', 16)}</span>
      </div>
      ${raw(`<div class="tl-virt" data-virt="${listId}" data-n="${tracks.length}"><div class="tl-chunk tl-sp" data-empty="1" style="height:0"></div><div class="tl-win">${virtRows(listId, 0, VFIRST)}</div><div class="tl-chunk tl-sp" data-empty="1" style="height:calc(var(--row-h, 56px) * ${tracks.length - VFIRST})"></div></div>`)}
    </div>`;
  }
  if (long) {
    chunkLists.set(listId, { tracks, o, next: CHUNK });
    watchChunks();
  }
  const rows = long ? raw(chunkHtml(listId, 0)) : tracks.map((t, i) => trackRow(t, i, listId, o));
  return html`<div class="tracks ${cls}" data-list-wrap="${listId}">
    <div class="track-head">
      <span class="t-num">#</span><span>Titre</span>
      ${album ? html`<span>${plays ? 'Lectures' : 'Album'}</span>` : ''}
      ${added ? html`<span class="h-date">Date d’ajout</span>` : ''}
      <span class="r">${icon('clock', 16)}</span>
    </div>
    ${rows}${long ? raw(`<div class="tl-more" data-more="${listId}"></div>`) : ''}
  </div>`;
}

// ---------- Liste virtuelle ----------
const VFIRST = 40; // sons dessinés à l'ouverture (avant de connaître la hauteur exacte d'une ligne)
const VBUF = 12; // marge de sons dessinés au-dessus et en dessous de l'écran
const virtLists = new Map();
const virtRows = (listId, from, to) => {
  const p = virtLists.get(listId);
  return p.tracks.slice(from, to).map((t, i) => String(trackRow(t, from + i, listId, p.o))).join('');
};
let virtWatched = false;
function watchVirtual() {
  if (virtWatched) return;
  virtWatched = true;
  let raf = 0;
  let lastY = new WeakMap();
  let settle = 0;
  const run = () => {
    raf = 0;
    const H = innerHeight;
    for (const v of document.querySelectorAll('.tl-virt')) {
      const p = virtLists.get(v.dataset.virt);
      if (!p) continue;
      const win = v.children[1];
      const n = p.tracks.length;
      // Hauteur réelle d'une ligne, mesurée une fois sur les sons affichés
      if (!p.rowH) {
        const rows = win.children;
        if (rows.length < 2) continue;
        p.rowH = (rows[rows.length - 1].getBoundingClientRect().bottom - rows[0].getBoundingClientRect().top) / rows.length;
        if (!(p.rowH > 20)) { p.rowH = 0; continue; }
        v.style.setProperty('--row-h', `${p.rowH}px`);
      }
      const top = v.getBoundingClientRect().top;
      // Défilement très rapide (barre tirée, gros coup de molette) : on ne dessine rien pendant le mouvement,
      // les lignes fantômes s'affichent ; les sons arrivent dès que ça ralentit
      const prev = lastY.get(v);
      lastY.set(v, top);
      if (prev != null && Math.abs(top - prev) > H * 1.5) {
        clearTimeout(settle);
        settle = setTimeout(schedule, 90);
        continue;
      }
      const vs = Math.max(0, Math.floor(-top / p.rowH));
      const ve = Math.min(n, Math.ceil((H - top) / p.rowH));
      if (ve <= 0 || vs >= n) continue; // liste hors de l'écran
      if (vs >= p.rs && ve <= p.re) continue; // déjà dessinés : rien à faire
      const rs = Math.max(0, vs - VBUF);
      const re = Math.min(n, ve + VBUF);
      v.children[0].style.height = `${rs * p.rowH}px`;
      v.children[2].style.height = `${(n - re) * p.rowH}px`;
      win.innerHTML = virtRows(v.dataset.virt, rs, re);
      p.rs = rs;
      p.re = re;
      refreshTrackMarks(true);
      if (sel.idx.size && sel.list === v.dataset.virt) selPaint();
      v.dispatchEvent(new CustomEvent('tracks:more', { bubbles: true }));
    }
  };
  const schedule = () => {
    if (raf) return;
    raf = requestAnimationFrame(run);
    setTimeout(() => raf && (cancelAnimationFrame(raf), run()), 150); // filet si l'image suivante tarde
  };
  document.addEventListener('scroll', schedule, { capture: true, passive: true });
  addEventListener('resize', schedule);
  new MutationObserver(schedule).observe(document.getElementById('view') || document.body, { childList: true });
  setTimeout(schedule, 50);
  setTimeout(schedule, 400);
}

const CHUNK = 30; // petits paquets : chaque ajout pendant le défilement coûte peu
const chunkLists = new Map();
let chunksWatched = false;
const chunkRows = (listId, from) => {
  const p = chunkLists.get(listId);
  return p.tracks.slice(from, from + CHUNK).map((t, i) => String(trackRow(t, from + i, listId, p.o))).join('');
};
const chunkHtml = (listId, from) => `<div class="tl-chunk" data-list="${listId}" data-from="${from}">${chunkRows(listId, from)}</div>`;
// À chaque défilement : ajoute le paquet suivant si la fin approche, vide ceux qui sont loin, redessine ceux qui reviennent
function updateChunks() {
  const H = Math.max(innerHeight, 700);
  let changed = new Set();
  // Toute la liste est posée d'un coup (emplacements vides à leur hauteur) : la barre de défilement a sa taille
  // définitive dès l'ouverture, elle ne saute plus quand la suite arrivait en descendant
  for (const el of document.querySelectorAll('.tl-more')) {
    const p = chunkLists.get(el.dataset.more);
    if (!p || p.next >= p.tracks.length) { el.remove(); continue; }
    const w = el.closest('[data-list-wrap]');
    if (w) { fillList(w); changed.add(w); }
  }
  // 1) On mesure tout d'abord (lecture), 2) puis on modifie (écriture) : mélanger les deux forçait le navigateur à
  // recalculer la page à chaque paquet. Les paquets proches (2 écrans au-dessus, 4 en dessous) sont dessinés ;
  // un paquet dessiné le reste : le vider puis le redessiner en revenant dessus faisait saccader.
  const chunks = [...document.querySelectorAll('.tl-chunk[data-empty]')].filter((ch) => chunkLists.has(ch.dataset.list));
  const rects = chunks.map((ch) => ch.getBoundingClientRect());
  chunks.forEach((ch, i) => {
    const r = rects[i];
    const near = r.bottom > -H * 2 && r.top < H * 4;
    if (near) {
      ch.innerHTML = chunkRows(ch.dataset.list, Number(ch.dataset.from));
      ch.style.height = '';
      delete ch.dataset.empty;
      changed.add(ch.closest('[data-list-wrap]'));
    }
  });
  if (chunks.length) idleFill();
  if (!changed.size) return;
  refreshTrackMarks(true);
  for (const w of changed) w?.dispatchEvent(new CustomEvent('tracks:more', { bubbles: true }));
}
// Temps morts : on dessine un paquet de plus (le plus proche de l'écran), sans gêner le défilement en cours
let idleQueued = false;
function idleFill() {
  if (idleQueued) return;
  idleQueued = true;
  const run = (dl) => {
    idleQueued = false;
    const empty = [...document.querySelectorAll('.tl-chunk[data-empty]')].filter((ch) => chunkLists.has(ch.dataset.list));
    if (!empty.length) return;
    const mid = innerHeight / 2;
    const best = empty.map((ch) => { const r = ch.getBoundingClientRect(); return { ch, d: Math.min(Math.abs(r.top - mid), Math.abs(r.bottom - mid)) }; }).sort((a, b) => a.d - b.d)[0].ch;
    if (dl && dl.timeRemaining && dl.timeRemaining() < 8) return idleFill();
    best.innerHTML = chunkRows(best.dataset.list, Number(best.dataset.from));
    best.style.height = '';
    delete best.dataset.empty;
    refreshTrackMarks(true);
    best.closest('[data-list-wrap]')?.dispatchEvent(new CustomEvent('tracks:more', { bubbles: true }));
    if (empty.length > 1) idleFill();
  };
  if (window.requestIdleCallback) requestIdleCallback(run, { timeout: 2000 });
  else setTimeout(run, 120);
}
function watchChunks() {
  if (chunksWatched) return;
  chunksWatched = true;
  // Suivi image par image du défilement (au lieu d'une vérification toutes les 80 ms, qui laissait des trous)
  let timer = 0;
  const tick = () => ((timer = 0), updateChunks());
  const soon = () => {
    if (timer) return;
    timer = requestAnimationFrame(tick);
    setTimeout(() => timer && (cancelAnimationFrame(timer), tick()), 150); // filet si l'image suivante tarde
  };
  document.addEventListener('scroll', soon, { capture: true, passive: true });
  // Nouvelle page affichée : on vérifie aussi tout de suite
  new MutationObserver(soon).observe(document.getElementById('view') || document.body, { childList: true, subtree: false });
  setTimeout(tick, 300);
}

// Barre de défilement à glisser sur les longues listes (playlists, titres likés…) : un gros curseur sur une ligne
// verticale à droite. On l'attrape avec le pouce et la liste suit ; une bulle montre le numéro du son.
// Les paquets pas encore dessinés sont posés vides à leur hauteur (remplis en arrivant à l'écran) pour que tout
// le défilement soit possible d'un coup.
const scroller = (el) => {
  for (let n = el?.parentElement; n && n !== document.body; n = n.parentElement) {
    const o = getComputedStyle(n).overflowY;
    if ((o === 'auto' || o === 'scroll') && n.scrollHeight > n.clientHeight) return n;
  }
  return document.scrollingElement;
};
// Une longue liste, ou une page faite de plusieurs listes (ex. tous les sons d'un artiste, album par album)
const longList = () => {
  const wraps = [...document.querySelectorAll('[data-list-wrap]')];
  return wraps.find((w) => w.querySelectorAll('.track').length >= 30) || (wraps.length > 2 && document.querySelectorAll('.track').length >= 30 ? wraps[0] : null);
};
function fillList(wrap) {
  const more = wrap.querySelector('.tl-more');
  const p = more && chunkLists.get(more.dataset.more);
  if (!p) return;
  // Hauteur réelle d'une ligne (mesurée sur les sons déjà affichés) : les emplacements vides ont la bonne taille
  const rows = wrap.querySelectorAll('.tl-chunk:not([data-empty]) .track');
  const rowH = rows.length > 1 ? (rows[rows.length - 1].getBoundingClientRect().bottom - rows[0].getBoundingClientRect().top) / rows.length : 56;
  if (rowH) wrap.style.setProperty('--row-h', `${rowH}px`);
  let html = '';
  for (; p.next < p.tracks.length; p.next += CHUNK) html += `<div class="tl-chunk" data-list="${more.dataset.more}" data-from="${p.next}" data-empty="1" style="height:${(Math.min(CHUNK, p.tracks.length - p.next) * (rowH || 56)).toFixed(1)}px"></div>`;
  more.insertAdjacentHTML('beforebegin', html);
  more.remove();
}
// Le curseur suit toute la page (la liste en occupe presque toute la hauteur) : 0 en haut, 1 en bas
const maxScroll = (sc) => Math.max(1, sc.scrollHeight - sc.clientHeight);
let rail = null;
function updateRail() {
  const wrap = longList();
  if (!wrap) return rail?.classList.remove('show');
  if (!rail) {
    rail = document.createElement('div');
    rail.className = 'list-rail';
    rail.innerHTML = '<div class="rail-thumb" role="scrollbar" aria-label="Faire défiler la liste"><span class="rail-tip"></span></div>';
    document.body.appendChild(rail);
    const thumb = rail.firstElementChild;
    thumb.addEventListener('pointerdown', (e) => {
      e.preventDefault();
      const w = longList();
      if (!w) return;
      fillList(w);
      const sc = scroller(w);
      thumb.setPointerCapture(e.pointerId);
      rail.classList.add('drag');
      const move = (ev) => {
        const r = rail.getBoundingClientRect();
        const k = Math.max(0, Math.min(1, (ev.clientY - r.top - thumb.offsetHeight / 2) / (r.height - thumb.offsetHeight)));
        sc.scrollTop = k * maxScroll(sc);
        clearTimeout(rail._fill);
        rail._fill = setTimeout(updateChunks, 60); // sons dessinés à l'endroit où on s'arrête
        place(k, w);
      };
      const up = () => {
        rail.classList.remove('drag');
        thumb.removeEventListener('pointermove', move);
        setTimeout(updateChunks, 30);
        hideSoon();
      };
      thumb.addEventListener('pointermove', move);
      thumb.addEventListener('pointerup', up, { once: true });
      thumb.addEventListener('pointercancel', up, { once: true });
      move(e);
    });
  }
  const sc = scroller(wrap);
  place(Math.min(1, sc.scrollTop / maxScroll(sc)), wrap);
  // PC (souris) : la barre de défilement normale de la page suffit (deux barres côte à côte sinon) ; le repère
  // « 94 / 278 » reste pour le doigt (téléphone, tablette)
  if (matchMedia('(pointer: fine)').matches) return;
  rail.classList.add('show');
  hideSoon();
}
function place(k, wrap) {
  const thumb = rail.firstElementChild;
  thumb.style.transform = `translateY(${k * (rail.clientHeight - thumb.offsetHeight)}px)`;
  const vp = virtLists.get(wrap.dataset.listWrap);
  const total = chunkLists.get(wrap.dataset.listWrap)?.tracks.length || vp?.tracks.length || wrap.querySelectorAll('.track').length;
  // Numéro du son au milieu de l'écran (d'après le paquet qui s'y trouve, même pas encore dessiné)
  const sc = scroller(wrap);
  const mid = sc.getBoundingClientRect().top + sc.clientHeight / 2;
  let at = Math.round(k * total);
  const vEl = vp && wrap.querySelector('.tl-virt');
  const ch = !vEl && [...wrap.querySelectorAll('.tl-chunk[data-from]')].find((c) => { const r = c.getBoundingClientRect(); return r.top <= mid && r.bottom >= mid; });
  if (vEl && vp.rowH) at = Math.floor((mid - vEl.getBoundingClientRect().top) / vp.rowH) + 1;
  else if (ch) {
    const r = ch.getBoundingClientRect();
    const count = Math.min(CHUNK, total - Number(ch.dataset.from));
    at = Number(ch.dataset.from) + Math.floor(((mid - r.top) / r.height) * count) + 1;
  }
  thumb.firstElementChild.textContent = total >= 30 ? `${Math.max(1, Math.min(total, at || 1))} / ${total}` : '';
}
function hideSoon() {
  clearTimeout(rail._hide);
  rail._hide = setTimeout(() => !rail.classList.contains('drag') && rail.classList.remove('show'), 2500);
}
{
  let t = 0;
  const soon = () => t || (t = setTimeout(() => ((t = 0), rail?.classList.contains('drag') || updateRail()), 100));
  document.addEventListener('scroll', soon, { capture: true, passive: true });
  addEventListener('hashchange', () => rail?.classList.remove('show'));
}

// Téléphone et tablette : le nom de l'artiste n'est pas un lien (on l'ouvrait en voulant lancer le son)
const TOUCH = matchMedia('(pointer: coarse)').matches || isMobile();
function trackRow(t, i, listId, o) {
  const playing = player.track?.id === t.id;
  const playIcon = raw(String(icon('play', 16)).replace('class="ic"', 'class="ic play-i"'));
  const dl = window.__bbOffline?.has(t.id);
  return html`<div class="track ${playing ? 'playing' : ''} ${dl ? 'dl' : ''} ${setting('banned', []).includes(t.id) ? 'banned' : ''}" data-list="${listId}" data-i="${i}" data-id="${t.id}" draggable="true">
    <div class="t-num"><span>${o.numbered ? i + 1 : ''}</span>${playIcon}<div class="eq"><i></i><i></i><i></i></div></div>
    <div class="t-main">
      ${o.coverArt ? cover(t, '', 96) : ''}
      <div class="t-text">
        <span class="t-title">${dl ? html`<span class="dl-dot" title="Téléchargé">${icon('import', 12)}</span>` : ''}${t.title}</span>
        <span class="t-artists">${o.plays && (t.playsSpotify || t.plays) ? html`<span class="t-plays-m">${t.playsSpotify ? t.playsSpotify.toLocaleString('fr-FR') : t.plays} lectures • </span>` : ''}${t.video ? html`<span class="tag">CLIP</span>` : ''}${o.counts?.[t.id] ? html`<span class="t-count">${o.counts[t.id]} écoute${o.counts[t.id] > 1 ? 's' : ''}</span> • ` : ''}${TOUCH ? artistNames(t) || 'Artiste inconnu' : artistLinks(t)}</span>
      </div>
    </div>
    ${o.plays ? html`<span class="t-album t-plays" title="${t.playsSpotify ? 'Écoutes sur Spotify' : t.plays ? 'Lectures sur YouTube Music (arrondi)' : ''}">${t.playsSpotify ? t.playsSpotify.toLocaleString('fr-FR') : t.plays || ''}</span>` : o.album ? html`<span class="t-album">${t.album?.id ? html`<a class="link" href="#/album/${t.album.id}">${t.album.name}</a>` : t.album?.name || ''}</span>` : ''}
    ${o.added ? html`<span class="t-date">${fmtAgo(t.addedAt)}</span>` : ''}
    <div class="t-end">
      ${o.playlistId ? '' : html`<button class="t-add" data-act="add" aria-label="Ajouter à une playlist" title="Ajouter à une playlist">${icon('addCircle')}</button>`}
      <button class="t-like ${isLiked(t.id) ? 'on' : ''}" data-act="like" aria-label="Liker">${icon(isLiked(t.id) ? 'heartFill' : 'heart')}</button>
      <span class="t-dur">${t.duration ? fmtTime(t.duration) : ''}</span>
      <button class="t-more" data-act="more" aria-label="Plus d'options">${icon('more')}</button>
    </div>
  </div>`;
}

// Met à jour l'indicateur « en cours » et les cœurs sans tout re-rendre (rapide même sur 2 000 titres).
let markedId = null;
let markedLikes = -1;
let markedDom = null;
export function refreshTrackMarks(force = false) {
  const id = player.track?.id;
  document.body.classList.toggle('paused', player.paused);
  const view = document.getElementById('view');
  const domChanged = markedDom !== view.firstElementChild;
  markedDom = view.firstElementChild;
  if (id !== markedId || domChanged || force) {
    document.querySelectorAll('.track.playing').forEach((el) => el.dataset.id !== id && el.classList.remove('playing'));
    if (id) document.querySelectorAll(`.track[data-id="${CSS.escape(id)}"]`).forEach((el) => el.classList.add('playing'));
    markedId = id;
  }
  if (state.libVersion === markedLikes && !domChanged && !force) return;
  markedLikes = state.libVersion;
  document.querySelectorAll('.track[data-id]').forEach((el) => {
    const like = el.querySelector('.t-like');
    if (like) {
      const on = isLiked(el.dataset.id);
      if (like.classList.contains('on') !== on) {
        like.classList.toggle('on', on);
        like.innerHTML = String(icon(on ? 'heartFill' : 'heart'));
      }
    }
  });
}

// ---------- Sélection de plusieurs sons (PC) ----------
// Ctrl+clic : ajoute / retire un son de la sélection ; Maj+clic : toute la plage depuis le dernier son choisi.
// Une barre en bas propose alors : ajouter à une playlist, à la file, aux likés. Clic droit sur un son sélectionné :
// le menu vaut pour toute la sélection. Un clic normal ou Échap annule.
const sel = { list: null, idx: new Set(), anchor: null, bar: null };
function selPaint() {
  document.querySelectorAll('.track.sel').forEach((r) => r.classList.remove('sel'));
  if (!sel.idx.size) return sel.bar?.remove(), (sel.bar = null);
  document.querySelectorAll(`.track[data-list="${sel.list}"]`).forEach((r) => sel.idx.has(Number(r.dataset.i)) && r.classList.add('sel'));
  if (!sel.bar) {
    sel.bar = document.createElement('div');
    sel.bar.className = 'sel-bar';
    document.body.appendChild(sel.bar);
    sel.bar.addEventListener('click', (e) => {
      const b = e.target.closest('[data-sel]');
      if (!b) return;
      const tracks = selTracks();
      const a = b.dataset.sel;
      if (a === 'pl') {
        const r = b.getBoundingClientRect();
        openPlaylistPicker(tracks, { x: r.left, y: r.top - 340 });
      } else if (a === 'queue') (ctl.addToQueue(tracks), selClear());
      else if (a === 'like') likeMany(tracks).then((n) => toast(n ? `${plural(n, 'titre')} ajouté${n > 1 ? 's' : ''} aux Titres likés` : 'Déjà dans tes Titres likés'), selClear());
      else if (a === 'unlike') unlikeMany(tracks).then((n) => toast(n ? `${plural(n, 'titre')} retiré${n > 1 ? 's' : ''} des Titres likés` : 'Aucun de ces titres n’est liké'), selClear());
      else selClear();
    });
  }
  sel.bar.innerHTML = String(html`<b>${plural(sel.idx.size, 'son')} sélectionné${sel.idx.size > 1 ? 's' : ''}</b>
    <button class="btn white sm" data-sel="pl">${icon('plus', 16)} Ajouter à une playlist</button><button class="btn ghost sm" data-sel="queue">${icon('addQueue', 16)} File d'attente</button><button class="btn ghost sm" data-sel="like">${icon('heart', 16)} Liker</button>${selTracks().some((t) => isLiked(t.id)) ? html`<button class="btn ghost sm" data-sel="unlike">${icon('heartFill', 16)} Retirer des likes</button>` : ''}<button class="icon-btn" data-sel="x" title="Annuler la sélection (Échap)">${icon('close', 18)}</button>`);
}
const selTracks = () => [...sel.idx].sort((a, b) => a - b).map((i) => lists.get(sel.list)?.tracks[i]).filter(Boolean);
function selClear() {
  sel.idx.clear();
  sel.anchor = null;
  selPaint();
}
function selClick(info, e) {
  const lid = info.row.dataset.list;
  if (sel.list !== lid) (sel.list = lid), sel.idx.clear();
  if (e.shiftKey && sel.anchor != null) {
    const [a, b] = [Math.min(sel.anchor, info.i), Math.max(sel.anchor, info.i)];
    for (let i = a; i <= b; i++) sel.idx.add(i);
  } else {
    sel.idx.has(info.i) ? sel.idx.delete(info.i) : sel.idx.add(info.i);
    sel.anchor = info.i;
  }
  selPaint();
}
document.addEventListener('keydown', (e) => e.key === 'Escape' && sel.idx.size && selClear());
// Maj+clic : pas de sélection de texte sur la page pendant qu'on choisit des sons
document.addEventListener('mousedown', (e) => (e.shiftKey || e.ctrlKey || e.metaKey) && e.target.closest?.('.track') && e.preventDefault());
bus.addEventListener?.('route', () => sel.idx.size && selClear());
window.addEventListener('hashchange', () => sel.idx.size && selClear());

function rowInfo(el) {
  const row = el.closest('.track');
  if (!row) return null;
  const l = lists.get(row.dataset.list);
  if (!l) return null;
  const i = Number(row.dataset.i);
  return { row, list: l, i, track: l.tracks[i] };
}

function playRow(info) {
  ctl.playList(info.list.tracks, info.i, info.list.context);
}

// ---------- Sélecteur « Ajouter à une playlist » ----------
// Comme Spotify : la liste de tes playlists avec une coche là où le son est déjà ; un clic ajoute ou retire,
// le panneau reste ouvert pour en cocher plusieurs d'un coup. Fonctionne aussi pour plusieurs titres à la fois.
let picker = null;
export function openPlaylistPicker(tracks, at = null) {
  const arr = [].concat(tracks).filter((t) => t?.id);
  if (!arr.length) return;
  picker?.close();
  const el = document.createElement('div');
  el.className = 'pl-picker';
  el.innerHTML = String(html`<div class="pp-head"><b>${arr.length === 1 ? 'Ajouter à une playlist' : `Ajouter ${plural(arr.length, 'titre')}`}</b><button class="icon-btn" data-pp="close" aria-label="Fermer">${icon('close', 20)}</button></div>
    ${arr.length === 1 ? html`<div class="pp-track">${cover(arr[0], '', 96)}<div class="t-text"><span class="t-title">${arr[0].title}</span><span class="t-artists muted">${(arr[0].artists || []).map((a) => a.name).join(', ')}</span></div></div>` : ''}
    <div class="pp-search"><input placeholder="Rechercher une playlist" autocomplete="off"></div>
    <button class="pp-row pp-new" data-pp="new"><span class="pp-cov">${icon('plus', 22)}</span><span class="pp-name">Nouvelle playlist</span></button>
    <div class="pp-list"></div>
    <div class="pp-foot"><button class="btn white" data-pp="close">OK</button></div>`);
  // Fond (transparent) derrière la fenêtre : un appui à côté la ferme, sur téléphone comme sur PC
  const bd = document.createElement('div');
  bd.className = 'pp-backdrop';
  bd.addEventListener('pointerdown', (e) => (e.preventDefault(), e.stopPropagation(), close()));
  document.body.appendChild(bd);
  document.body.appendChild(el);
  const ids = arr.map((t) => t.id);
  let q = '';
  const forced = new Map(); // coche voulue en attendant la synchro : clé playlist (ou 'liked') → 'all' / 'none'
  const pick = (key, real) => {
    if (!forced.has(key)) return real;
    if (forced.get(key) === real) forced.delete(key);
    return forced.get(key) || real;
  };
  const stateOf = (p) => {
    const have = new Set(p.tracks.filter((t) => !t._deleted).map((t) => t.id));
    const n = ids.filter((id) => have.has(id)).length;
    return pick(p.id, n === ids.length ? 'all' : n ? 'some' : 'none');
  };
  const likedState = () => {
    const n = ids.filter((id) => isLiked(id)).length;
    return pick('liked', n === ids.length ? 'all' : n ? 'some' : 'none');
  };
  const mark = (s) => `<span class="pp-mark ${s}">${s === 'all' ? icon('check', 16) : s === 'some' ? '–' : ''}</span>`;
  // Dossiers : une ligne qui se déroule pour ajouter aux playlists qu'il contient (déroulés pendant une recherche)
  const openFolders = new Set();
  const plRow = (p, nested) => `<button class="pp-row ${nested ? 'nested' : ''}" data-pl="${p.id}">${String(playlistCover(p, '', 96))}<span class="pp-name">${esc(p.name)}<small>${plural(p.tracks.length, 'titre')}</small></span>${mark(stateOf(p))}</button>`;
  const draw = () => {
    const match = (p) => !q || p.name.toLowerCase().includes(q);
    const folders = state.library.folders || [];
    const known = new Set(folders.map((f) => f.id));
    const rows = [];
    if (!q || 'titres likés'.includes(q)) rows.push(`<button class="pp-row" data-liked="1">${String(likedCover())}<span class="pp-name">Titres likés</span>${mark(likedState())}</button>`);
    for (const f of folders) {
      const inside = state.library.playlists.filter((p) => p.folderId === f.id && match(p));
      if (q && !inside.length) continue;
      const open = openFolders.has(f.id) || !!q;
      const n = inside.filter((p) => stateOf(p) !== 'none').length;
      rows.push(`<button class="pp-row pp-folder ${open ? 'open' : ''}" data-folder="${f.id}"><span class="pp-cov">${icon('folder', 22)}</span><span class="pp-name">${esc(f.name)}<small>Dossier · ${plural(inside.length, 'playlist')}${n ? ` · déjà dans ${n}` : ''}</small></span><span class="pp-chev">${icon('down', 18)}</span></button>`);
      if (open) inside.forEach((p) => rows.push(plRow(p, true)));
    }
    state.library.playlists.filter((p) => (!p.folderId || !known.has(p.folderId)) && match(p)).forEach((p) => rows.push(plRow(p, false)));
    el.querySelector('.pp-list').innerHTML = rows.join('') || '<p class="muted" style="padding:12px">Aucune playlist</p>';
  };
  draw();
  const busy = new Set();
  el.addEventListener('click', async (e) => {
    const b = e.target.closest('button');
    if (!b) return;
    if (b.dataset.pp === 'close') return close();
    if (b.dataset.pp === 'new') {
      const name = await promptText('Nouvelle playlist', { value: arr.length === 1 ? arr[0].title : '', label: 'Créer' });
      if (name && name !== 'Annuler') {
        const p = await createPlaylist(name, arr);
        toast(`Ajouté à ${p.name}`);
      }
      return;
    }
    if (b.dataset.folder) {
      const id = b.dataset.folder;
      openFolders.has(id) ? openFolders.delete(id) : openFolders.add(id);
      return draw();
    }
    const key = b.dataset.pl || 'liked';
    if (busy.has(key)) return;
    busy.add(key);
    b.classList.add('busy');
    const was = b.dataset.liked ? likedState() : stateOf(state.library.playlists.find((x) => x.id === b.dataset.pl) || { tracks: [] });
    forced.set(key, was === 'all' ? 'none' : 'all');
    draw();
    try {
      if (b.dataset.liked) {
        if (was === 'all') for (const t of arr) await toggleLike(t);
        else await likeMany(arr);
      } else {
        const p = state.library.playlists.find((x) => x.id === b.dataset.pl);
        if (p && was === 'all') {
          for (const t of arr) await removeFromPlaylist(p.id, t);
        } else if (p) {
          await addToPlaylist(p.id, arr, { quiet: true });
          toast(`Ajouté à ${p.name}`);
        }
      }
    } catch (err) {
      forced.delete(key);
      draw();
      throw err;
    } finally {
      busy.delete(key);
      b.classList.remove('busy');
    }
  });
  el.querySelector('.pp-search input').addEventListener('input', (e) => ((q = e.target.value.toLowerCase().trim()), draw()));
  // Position : près du bouton cliqué (ou au centre sur téléphone)
  const r = el.getBoundingClientRect();
  if (at && innerWidth > 640) {
    el.style.left = Math.max(8, Math.min(innerWidth - r.width - 8, at.x - r.width / 2)) + 'px';
    el.style.top = Math.max(8, Math.min(innerHeight - r.height - 8, at.y - r.height - 12)) + 'px';
  } else el.classList.add('centered');
  const onLib = () => el.isConnected && draw();
  bus.addEventListener('library', onLib);
  const onDown = (e) => !el.contains(e.target) && !e.target.closest('.modal-backdrop, .modal, #modal-root') && close();
  const onKey = (e) => e.key === 'Escape' && close();
  setTimeout(() => document.addEventListener('pointerdown', onDown, true), 0);
  document.addEventListener('keydown', onKey);
  function close() {
    bus.removeEventListener('library', onLib);
    document.removeEventListener('pointerdown', onDown, true);
    document.removeEventListener('keydown', onKey);
    el.remove();
    bd.remove();
    picker = null;
  }
  picker = { close };
  // Pas de focus auto sur écran tactile : ça ouvrirait le clavier de l'iPhone par-dessus la liste
  if (!matchMedia('(pointer: coarse)').matches) setTimeout(() => el.querySelector('.pp-search input')?.focus({ preventScroll: true }), 50);
}

// ---------- Menu contextuel d'un titre ----------
export function playlistSubmenu(tracks) {
  const arr = [].concat(tracks);
  return () => [
    {
      label: 'Nouvelle playlist',
      icon: 'plus',
      action: async () => {
        const name = await promptText('Nouvelle playlist', { value: arr.length === 1 ? arr[0].title : '', label: 'Créer' });
        if (name) {
          const p = await createPlaylist(name, arr);
          toast(`Ajouté à ${p.name}`);
        }
      },
    },
    { sep: true },
    ...state.library.playlists.map((p) => ({ label: p.name, action: () => addToPlaylist(p.id, arr) })),
  ];
}

export function trackMenu(track, x, y, { playlistId, index } = {}) {
  const artists = (track.artists || []).filter((a) => a.id);
  const onPc = !window.Capacitor?.isNativePlatform?.() && /^(localhost|127\.0\.0\.1)$/.test(location.hostname);
  // Menu court et clair : l'essentiel en haut, le reste rangé dans « Plus »
  contextMenu(x, y, [
    { label: 'Ajouter à une playlist…', icon: 'plus', action: () => openPlaylistPicker(track, { x, y: y + 40 }) },
    { label: isLiked(track.id) ? 'Retirer des Titres likés' : 'Ajouter aux Titres likés', icon: isLiked(track.id) ? 'heartFill' : 'heart', action: () => toggleLike(track) },
    { label: sync.jam ? 'Ajouter à la file de la party' : "Ajouter à la file d'attente", icon: 'addQueue', action: () => ctl.addToQueue(track) },
    playlistId && { label: 'Retirer de cette playlist', icon: 'trash', action: () => removeFromPlaylist(playlistId, track) },
    !track.local && { label: playlistId ? 'Remplacer par une autre version…' : 'Autres versions…', icon: 'sync', action: () => chooseVersion(track, { playlistId, index }) },
    { sep: true },
    !track.local && { label: 'Regarder le clip', icon: 'video', action: () => openClip(track) },
    artists.length === 1 && { label: "Aller à l'artiste", icon: 'person', action: () => (location.hash = `#/artist/${artists[0].id}`) },
    artists.length > 1 && { label: "Aller à l'artiste", icon: 'person', submenu: artists.map((a) => ({ label: a.name, action: () => (location.hash = `#/artist/${a.id}`) })) },
    track.album?.id && { label: "Aller à l'album", icon: 'library', action: () => (location.hash = `#/album/${track.album.id}`) },
    { label: 'Envoyer à un ami…', icon: 'send', action: () => sendToFriend({ tracks: [track] }, { x, y }) },
    { label: 'Plus', icon: 'more', submenu: () => [
      { label: 'Lire ensuite', icon: 'playNext', action: () => ctl.playNext(track) },
      { label: 'Lancer la radio du titre', icon: 'radio', action: () => ctl.playRadio(track) },
      twinsMod.otherVersion(track.id) && (() => {
        const other = twinsMod.otherVersion(track.id);
        const cur = twinsMod.playId(track.id);
        const toSc = !/^sc_/.test(cur);
        return { label: toSc ? 'Écouter la version SoundCloud' : 'Écouter la version YouTube', icon: 'radio', action: async () => {
          await twinsMod.setAudioPick(track.id, cur === track.id ? other : track.id);
          toast(toSc ? 'Ce son sera joué depuis SoundCloud (dès la prochaine écoute)' : 'Ce son sera joué depuis YouTube (dès la prochaine écoute)');
        } };
      })(),
      setting('banned', []).includes(track.id)
        ? { label: 'Proposer à nouveau ce titre', icon: 'check', action: () => toggleBan(track) }
        : { label: 'Ne plus proposer ce titre', icon: 'close', action: async () => { await toggleBan(track); if (player.track?.id === track.id && !player.remoteSender) player.next(); } },
      onPc && !track.local && { label: 'Télécharger sur le PC', icon: 'import', action: () => import('./views-local.js').then((m) => m.downloadToPc([track])) },
      window.Capacitor?.isNativePlatform?.() && !track.local && { label: window.__bbOfflineKept?.(track.id) ? 'Retirer du téléphone' : 'Télécharger sur le téléphone', icon: window.__bbOfflineKept?.(track.id) ? 'trash' : 'import', action: () => import('./offline.js').then((m) => m.offline.toggleTrack(track)) },
      !track.local && { label: 'Son bizarre ? Le retélécharger', icon: 'sync', action: () => redownloadTrack(track) },
      !track.local && { label: 'Copier le lien YouTube', icon: 'link', action: () => navigator.clipboard?.writeText(`https://music.youtube.com/watch?v=${track.id}`).then(() => toast('Lien copié')) },
    ] },
  ]);
}

// Son abîmé ou mauvaise version (bruits, clip au lieu du son, copie SoundCloud…) : le fichier gardé est supprimé et
// le son repris à la source ; sur téléphone, l'autre version utilisée à la place de l'originale est écartée
async function redownloadTrack(track) {
  const id = twinsMod.playId(track.id);
  try {
    if (window.Capacitor?.isNativePlatform?.()) {
      const { localApi } = await import('./native.js');
      await (await localApi()).media.redownload(id);
    } else await api(`/api/audio-cache/${encodeURIComponent(id)}`, { method: 'DELETE' });
  } catch (e) {
    return toast(`Impossible : ${e.message}`);
  }
  if (player.track?.id === track.id && player.engine?.name === 'audio' && !player.remoteSender) {
    player.buffering = true;
    player.engine.load(track.id, player.time(), !player.paused, true);
  }
  toast('Son retéléchargé depuis la source', { timeout: 4000 });
}

// « Regarder le clip » (comme « Passer à la vidéo » sur Spotify) : le clip officiel du son en grand ;
// la musique se met en pause pendant le clip et reprend à la fermeture
export async function openClip(track) {
  const ov = document.createElement('div');
  ov.className = 'clip-ov';
  ov.innerHTML = `<div class="clip-box"><div class="clip-head"><div class="ellipsis"><b>${esc(track.title)}</b><span>${esc((track.artists || []).map((a) => a.name).join(', '))}</span></div><button class="icon-btn" aria-label="Fermer">${icon('close')}</button></div><div class="clip-frame"><div class="loading"><div class="spinner"></div></div></div></div>`;
  document.body.appendChild(ov);
  const wasPlaying = !player.paused && !player.remoteSender;
  if (wasPlaying) ctl.pause();
  const close = () => {
    ov.remove();
    if (wasPlaying) ctl.play();
  };
  ov.querySelector('.clip-head button').onclick = close;
  ov.addEventListener('click', (e) => e.target === ov && close());
  // Clip officiel : recherche « titre artiste » parmi les vidéos ; sinon la version du son
  let vid = track.video ? track.id : null;
  if (!vid) {
    const r = await api(`/api/search?q=${encodeURIComponent(`${track.title} ${track.artists?.[0]?.name || ''}`)}&type=video`).catch(() => null);
    vid = r?.items?.[0]?.id || track.id;
  }
  if (!ov.isConnected) return;
  ov.querySelector('.clip-frame').innerHTML = `<iframe src="https://www.youtube-nocookie.com/embed/${encodeURIComponent(vid)}?autoplay=1&playsinline=1&rel=0&modestbranding=1" allow="autoplay; encrypted-media; fullscreen; picture-in-picture" allowfullscreen title="Clip"></iframe>`;
}

// ---------- Cartes ----------
export function card(item, { sub, href, play, isNew } = {}) {
  const round = item.type === 'artist';
  const link = href || hrefOf(item);
  const p = play ?? playKeyOf(item);
  const ck = item.id && !item.coverHtml ? `${item.type || 'song'}:${item.id}` : '';
  if (ck) cardItems.set(ck, item);
  return html`<div class="card" data-href="${link}" data-ck="${ck}">
    ${isNew ? html`<span class="new-dot">NOUVEAU</span>` : ''}
    ${item.coverHtml || cover(item, round ? 'round' : '')}
    ${p ? html`<button class="card-play" data-play="${p}" aria-label="Lire">${icon('play')}</button>` : ''}
    <div class="card-title">${item.title || item.name}</div>
    <div class="card-sub">${sub ?? subOf(item)}</div>
  </div>`;
}

// ---------- Clic droit sur une carte (album, single, EP, playlist, artiste, titre) ----------
const cardItems = new Map();
// Élément hors carte (ex. « Meilleur résultat » de la recherche) qui a le même menu : renvoie sa clé data-ck
export function registerCard(item) {
  if (!item?.id) return '';
  const ck = `${item.type || 'song'}:${item.id}`;
  cardItems.set(ck, item);
  return ck;
}
const tracksCache = new Map();
async function cardTracks(item) {
  const k = `${item.type}:${item.id}`;
  if (!tracksCache.has(k)) {
    const p = item.type === 'album' ? api(`/api/album/${item.id}`).then((a) => a.tracks)
      : item.type === 'playlist' ? api(`/api/ytplaylist/${item.id}`).then((a) => a.tracks)
      : api(`/api/artist/${item.id}`).then((a) => a.topTracks);
    tracksCache.set(k, p.catch((e) => (tracksCache.delete(k), Promise.reject(e))));
  }
  const list = await tracksCache.get(k);
  if (!list?.length) throw new Error('aucun titre');
  return list;
}
const copyLink = (url) => navigator.clipboard?.writeText(url).then(() => toast('Lien copié'));
export function cardMenu(item, x, y) {
  if (item.type !== 'album' && item.type !== 'playlist' && item.type !== 'artist') {
    const t = trackCards.get(item.id) || item;
    return t?.id ? trackMenu(t, x, y) : null;
  }
  const name = item.title || item.name;
  const ctx = { type: item.type === 'playlist' ? 'ytplaylist' : item.type, id: item.id, name };
  // Les actions qui ont besoin des titres les chargent au moment du clic
  const withTracks = (fn) => async () => {
    try {
      await fn(await cardTracks(item));
    } catch (e) {
      toast(`Impossible : ${e.message}`);
    }
  };
  const onPc = !window.Capacitor?.isNativePlatform?.() && /^(localhost|127\.0\.0\.1)$/.test(location.hostname);
  const artists = (item.artists || []).filter((a) => a.id);
  const isAlbum = item.type === 'album';
  const single = isAlbum && /single/i.test(item.kind || '');
  const ep = isAlbum && /\bep\b/i.test(item.kind || '');
  const kindLabel = item.type === 'artist' ? 'l’artiste' : item.type === 'playlist' ? 'la playlist' : single ? 'le single' : ep ? 'l’EP' : 'l’album';
  const following = item.type === 'artist' && isFollowing(item.id);
  const link = item.type === 'artist' ? `https://music.youtube.com/channel/${item.id}`
    : item.type === 'playlist' ? `https://music.youtube.com/playlist?list=${String(item.id).replace(/^VL/, '')}`
    : `https://music.youtube.com/browse/${item.id}`;
  contextMenu(x, y, [
    { label: item.type === 'artist' ? 'Lire les titres populaires' : 'Lire', icon: 'play', action: withTracks((t) => ctl.playList(t, 0, ctx)) },
    !single && { label: 'Lecture aléatoire', icon: 'shuffle', action: withTracks((t) => { if (!player.shuffle) ctl.toggleShuffle(); ctl.playList(t, Math.floor(Math.random() * t.length), ctx); }) },
    { label: sync.jam ? 'Ajouter à la file de la party' : "Ajouter à la file d'attente", icon: 'addQueue', action: withTracks((t) => ctl.addToQueue(t)) },
    { label: 'Lire ensuite', icon: 'playNext', action: withTracks((t) => ctl.playNext(t)) },
    item.type !== 'artist' && { label: 'Ajouter à une playlist…', icon: 'plus', action: withTracks((t) => openPlaylistPicker(t, { x, y: y + 40 })) },
    single && { label: 'Ajouter aux Titres likés', icon: 'heart', action: withTracks(async (t) => { const n = await likeMany(t); toast(n ? 'Ajouté aux Titres likés' : 'Déjà dans tes Titres likés'); }) },
    isAlbum && !single && { label: 'Liker tous les titres', icon: 'heart', action: withTracks(async (t) => { const n = await likeMany(t); toast(n ? `${plural(n, 'titre')} ajouté${n > 1 ? 's' : ''} aux Titres likés` : 'Tous les titres sont déjà likés'); }) },
    item.type === 'artist' && { label: following ? 'Ne plus suivre' : 'Suivre', icon: following ? 'check' : 'person', action: () => toggleFollow({ id: item.id, name, thumb: item.thumb || null }) },
    (single || item.type === 'artist') && { label: single ? 'Lancer la radio du titre' : 'Lancer la radio de l’artiste', icon: 'radio', action: withTracks((t) => ctl.playRadio(t[0])) },
    !single && item.type !== 'artist' && { label: item.type === 'playlist' ? 'Enregistrer dans ma bibliothèque' : 'Enregistrer comme playlist', icon: 'library', action: withTracks(async (t) => {
      const desc = isAlbum ? `${item.kind || 'Album'} de ${(item.artists || []).map((a) => a.name).join(', ')}${item.year ? ' (' + item.year + ')' : ''}` : '';
      const p = await createPlaylist(name, t, desc);
      toast('Enregistré dans ta bibliothèque', { action: 'Voir', onAction: () => (location.hash = `#/playlist/${p.id}`) });
    }) },
    { sep: true },
    { label: `Ouvrir ${kindLabel}`, icon: item.type === 'artist' ? 'person' : 'library', action: () => (location.hash = hrefOf(item)) },
    artists.length === 1 && { label: "Aller à l'artiste", icon: 'person', action: () => (location.hash = `#/artist/${artists[0].id}`) },
    artists.length > 1 && { label: "Aller à l'artiste", icon: 'person', submenu: artists.map((a) => ({ label: a.name, action: () => (location.hash = `#/artist/${a.id}`) })) },
    item.type !== 'artist' && { label: 'Envoyer à un ami…', icon: 'send', action: withTracks((t) => sendToFriend({ tracks: t }, { x, y })) },
    { label: 'Plus', icon: 'more', submenu: () => [
      onPc && item.type !== 'artist' && { label: 'Télécharger sur le PC', icon: 'import', action: withTracks((t) => import('./views-local.js').then((m) => m.downloadToPc(t, name))) },
      { label: 'Copier le lien YouTube Music', icon: 'link', action: () => copyLink(link) },
    ].filter(Boolean) },
  ].filter(Boolean));
}

export function hrefOf(item) {
  switch (item.type) {
    case 'artist': return `#/artist/${item.id}`;
    case 'album': return `#/album/${item.id}`;
    case 'playlist': return `#/ytplaylist/${item.id}`;
    case 'local': return `#/playlist/${item.id}`;
    default: return item.album?.id ? `#/album/${item.album.id}` : '';
  }
}

function playKeyOf(item) {
  switch (item.type) {
    case 'artist': return `artist:${item.id}`;
    case 'album': return `album:${item.id}`;
    case 'playlist': return `ytplaylist:${item.id}`;
    case 'local': return `local:${item.id}`;
    case 'song':
    case 'video':
    case undefined: return item.id ? `track:${item.id}` : '';
    default: return '';
  }
}

function subOf(item) {
  switch (item.type) {
    case 'artist': return 'Artiste';
    case 'album': return [item.year, item.kind, (item.artists || []).map((a) => a.name).join(', ')].filter(Boolean).join(' • ');
    case 'playlist': return `Playlist${item.author ? ' • ' + item.author : ''}`;
    default: return (item.artists || []).map((a) => a.name).join(', ');
  }
}

// Registre des titres individuels affichés en carte (pour les lire).
const trackCards = new Map();
export function rememberTracks(tracks) {
  tracks.forEach((t) => trackCards.set(t.id, t));
}

export async function playKey(key) {
  const [kind, ...rest] = key.split(':');
  const id = rest.join(':');
  try {
    if (kind === 'track') {
      const t = trackCards.get(id);
      if (t) return ctl.playRadio(t);
    }
    if (kind === 'liked') return ctl.playList(state.library.liked, startAt(state.library.liked), { type: 'liked', name: 'Titres likés' });
    // Playlist de saison (Noël, Halloween…) : les titres trouvés pour son nom, en aléatoire
    if (kind === 'season') {
      toast(`« ${id} »…`);
      const r = await api(`/api/search?type=song&q=${encodeURIComponent(id)}`);
      const tracks = (r?.items || []).map(({ type: _t, ...t }) => t);
      if (!tracks.length) return toast('Rien trouvé pour cette playlist');
      rememberTracks(tracks);
      return ctl.playList(tracks, Math.floor(Math.random() * tracks.length), { type: 'search', name: id });
    }
    if (kind === 'daily') {
      const m = lastMixes.find((x) => x.id === id);
      if (m) return ctl.playList(m.tracks, startAt(m.tracks), { type: 'daily', id: m.id, name: m.name });
    }
    if (kind === 'local') {
      const p = state.library.playlists.find((x) => x.id === id);
      if (!p?.tracks.length) return toast('Playlist vide');
      return ctl.playList(p.tracks, startAt(p.tracks), { type: 'playlist', id, name: p.name });
    }
    if (kind === 'album') {
      const a = await api(`/api/album/${id}`);
      return ctl.playList(a.tracks, startAt(a.tracks), { type: 'album', id, name: a.title });
    }
    if (kind === 'ytplaylist') {
      const p = await api(`/api/ytplaylist/${id}`);
      return ctl.playList(p.tracks, startAt(p.tracks), { type: 'ytplaylist', id, name: p.title });
    }
    if (kind === 'artist') {
      const a = await api(`/api/artist/${id}`);
      if (!a.topTracks.length) return toast('Aucun titre trouvé');
      return ctl.playList(a.topTracks, startAt(a.topTracks), { type: 'artist', id, name: a.name });
    }
    if (kind === 'mix') {
      const t = trackCards.get(id);
      if (t) return ctl.playRadio(t);
    }
  } catch (e) {
    toast('Lecture impossible : ' + e.message);
  }
}

// ---------- Gestion des événements (délégation globale) ----------
let suppressClick = 0;
export function setupDelegation() {
  // Petite animation sur les cœurs au clic
  document.addEventListener('click', (e) => {
    const heart = e.target.closest('.like-btn, .t-like');
    if (!heart) return;
    heart.classList.remove('pop');
    void heart.offsetWidth;
    heart.classList.add('pop');
    setTimeout(() => heart.classList.remove('pop'), 450);
  }, true);
  document.addEventListener('click', (e) => {
    // Le clic qui suit un glissement ou un appui long ne doit pas lancer le titre
    if (Date.now() - suppressClick < 450 && e.target.closest('.track')) return;
    const playBtn = e.target.closest('[data-play]');
    if (playBtn) {
      e.stopPropagation();
      e.preventDefault();
      return playKey(playBtn.dataset.play);
    }
    // Bouton ⋯ d'un élément à menu (« Meilleur résultat ») : même menu que le clic droit
    const cm = e.target.closest('[data-cardmenu]');
    if (cm && cardItems.has(cm.dataset.cardmenu)) {
      e.stopPropagation();
      const r = cm.getBoundingClientRect();
      return cardMenu(cardItems.get(cm.dataset.cardmenu), r.left - 200, r.bottom);
    }
    const act = e.target.closest('[data-act]');
    const info = rowInfo(e.target);
    if (act && info) {
      e.stopPropagation();
      if (act.dataset.act === 'like') return toggleLike(info.track);
      if (act.dataset.act === 'add') {
        const r = act.getBoundingClientRect();
        return openPlaylistPicker(info.track, { x: r.left, y: r.top });
      }
      if (act.dataset.act === 'more') {
        const r = act.getBoundingClientRect();
        return trackMenu(info.track, r.left - 180, r.bottom, { playlistId: info.list.playlistId, index: info.i });
      }
    }
    // Un clic sur un titre le lance (comme YouTube Music) ; les liens artiste/album restent cliquables.
    if (info && !e.target.closest('a')) {
      // PC : Ctrl (ou Cmd) / Maj + clic = sélection de plusieurs sons, sans lancer la lecture
      if ((e.ctrlKey || e.metaKey || e.shiftKey) && matchMedia('(pointer: fine)').matches) return (e.preventDefault(), selClick(info, e));
      if (sel.idx.size) selClear();
      return playRow(info);
    }
    const cardEl = e.target.closest('[data-href]');
    if (cardEl && !e.target.closest('a,button')) {
      if (cardEl.dataset.href) location.hash = cardEl.dataset.href;
      else if (cardEl.querySelector('[data-play]')) playKey(cardEl.querySelector('[data-play]').dataset.play);
    }
  });


  document.addEventListener('contextmenu', (e) => {
    const info = rowInfo(e.target);
    if (!info) {
      // Clic droit sur la carte d'une de mes playlists (profil, accueil, bibliothèque…) : même menu que dans la liste
      const pid = e.target.closest('.card[data-href^="#/playlist/"], .quick-item[data-href^="#/playlist/"]')?.dataset.href.split('/')[2];
      const p = pid && state.library.playlists.find((x) => x.id === pid);
      // Autres cartes : album, single, EP, playlist YouTube, artiste, titre
      const ck = !p && e.target.closest('.card[data-ck], .top-result[data-ck]')?.dataset.ck;
      if (ck && cardItems.has(ck)) {
        e.preventDefault();
        return cardMenu(cardItems.get(ck), e.clientX, e.clientY);
      }
      if (!p) return;
      e.preventDefault();
      import('./views.js').then((v) => v.playlistMenu(p, e.clientX, e.clientY));
      return;
    }
    e.preventDefault();
    // Clic droit sur un son de la sélection : actions pour tous les sons sélectionnés
    if (sel.idx.size > 1 && sel.list === info.row.dataset.list && sel.idx.has(info.i)) {
      const tracks = selTracks();
      return contextMenu(e.clientX, e.clientY, [
        { label: `Ajouter ${plural(tracks.length, 'son')} à une playlist…`, icon: 'plus', action: () => openPlaylistPicker(tracks, { x: e.clientX, y: e.clientY + 40 }) },
        { label: "Ajouter à la file d'attente", icon: 'addQueue', action: () => (ctl.addToQueue(tracks), selClear()) },
        { label: 'Ajouter aux Titres likés', icon: 'heart', action: () => likeMany(tracks).then(() => selClear()) },
        ...(tracks.some((t) => isLiked(t.id)) ? [{ label: 'Retirer des Titres likés', icon: 'heartFill', danger: true, action: () => unlikeMany(tracks).then((n) => (toast(`${plural(n, 'titre')} retiré${n > 1 ? 's' : ''} des Titres likés`), selClear())) }] : []),
        ...(info.list.playlistId ? [{ label: 'Retirer de cette playlist', icon: 'trash', danger: true, action: async () => { for (const t of tracks) await removeFromPlaylist(info.list.playlistId, t).catch(() => {}); selClear(); } }] : []),
        { sep: true },
        { label: 'Annuler la sélection', icon: 'close', action: selClear },
      ]);
    }
    trackMenu(info.track, e.clientX, e.clientY, { playlistId: info.list.playlistId, index: info.i });
  });

  // Téléphone (comme Spotify) : glisser un titre vers la droite = l'ajouter à la file d'attente ;
  // vers la gauche = panneau « Ajouter à une playlist » ; appui long = menu du titre (panneau en bas).
  let sw = null;
  // Son d'une ligne : liste de sons, ou ligne de la file d'attente (« Suivant dans la file », panneau File d'attente)
  // Dans la file d'attente, glisser à droite retire le son (il y est déjà) ; ailleurs, il l'ajoute à la file
  const inQueue = (row) => row?.dataset?.qjump != null;
  const swipeLabels = (row) => inQueue(row)
    ? `<span class="sb-q sb-del">${icon('trash', 22)}<b>Retirer de la file</b></span><span class="sb-a"><b>Ajouter à une playlist</b>${icon('plus', 22)}</span>`
    : `<span class="sb-q">${icon('addQueue', 22)}<b>File d'attente</b></span><span class="sb-a"><b>Ajouter à une playlist</b>${icon('plus', 22)}</span>`;
  const swipeRight = (row, track) => (inQueue(row) ? (ctl.removeUpcoming(Number(row.dataset.qjump)), toast(`« ${track.title} » retiré de la file`)) : ctl.addToQueue(track));
  const swipeTrack = (row) => rowInfo(row)?.track || (row.dataset.qjump != null ? player.upcoming?.()[Number(row.dataset.qjump)] : null);
  document.addEventListener('touchstart', (e) => {
    const row = e.target.closest('.track, .q-item[data-qjump]');
    if (!row || e.touches.length > 1 || e.target.closest('.q-grip')) return;
    sw = { row, x: e.touches[0].clientX, y: e.touches[0].clientY, dx: 0, locked: null };
    sw.long = setTimeout(() => {
      if (!sw || sw.locked) return;
      const info = rowInfo(row);
      sw = null;
      suppressClick = Date.now();
      navigator.vibrate?.(12);
      if (info) trackMenu(info.track, 0, 0, { playlistId: info.list.playlistId, index: info.i });
    }, 550);
  }, { passive: true });
  document.addEventListener('touchmove', (e) => {
    if (!sw) return;
    const dx = e.touches[0].clientX - sw.x;
    const dy = e.touches[0].clientY - sw.y;
    if (!sw.locked && (Math.abs(dx) > 10 || Math.abs(dy) > 10)) {
      sw.locked = Math.abs(dx) > Math.abs(dy) * 1.3 ? 'h' : 'v';
      clearTimeout(sw.long);
    }
    if (sw.locked !== 'h') return;
    // Résistance au-delà du seuil (comme Spotify) : la ligne suit le doigt puis freine
    const soft = (v) => (Math.abs(v) <= 70 ? v : Math.sign(v) * (70 + (Math.abs(v) - 70) * 0.35));
    sw.dx = Math.max(-150, Math.min(150, dx));
    sw.row.classList.add('swiping');
    sw.row.style.transform = `translateX(${soft(sw.dx)}px)`;
    sw.row.dataset.swipe = sw.dx > 70 ? 'queue' : sw.dx < -70 ? 'add' : sw.dx > 0 ? 'queue-hint' : 'add-hint';
    // Fond révélé sous le titre (comme Spotify) : icône + action, qui s'allume quand on a glissé assez loin
    if (!sw.bg) {
      const host = sw.row.parentElement;
      if (getComputedStyle(host).position === 'static') host.style.position = 'relative';
      sw.bg = document.createElement('div');
      sw.bg.className = 'swipe-bg';
      sw.bg.style.cssText = `top:${sw.row.offsetTop}px;left:${sw.row.offsetLeft}px;width:${sw.row.offsetWidth}px;height:${sw.row.offsetHeight}px`;
      sw.bg.innerHTML = swipeLabels(sw.row);
      sw.row.before(sw.bg);
    }
    sw.bg.dataset.dir = sw.dx > 0 ? 'right' : 'left';
    sw.bg.classList.toggle('armed', Math.abs(sw.dx) > 70);
    if (Math.abs(sw.dx) > 70 && !sw.buzzed) (sw.buzzed = true), navigator.vibrate?.(8);
    if (Math.abs(sw.dx) <= 70) sw.buzzed = false;
  }, { passive: true });
  const endSwipe = () => {
    if (!sw) return;
    clearTimeout(sw.long);
    const { row, dx, locked, bg } = sw;
    sw = null;
    if (bg) (bg.classList.add('out'), setTimeout(() => bg.remove(), 260));
    if (locked !== 'h') return;
    suppressClick = Date.now();
    // Retour en place : petit rebond si l'action est validée
    row.style.transition = Math.abs(dx) > 70 ? 'transform 0.38s cubic-bezier(0.3, 1.45, 0.5, 1)' : 'transform 0.22s ease';
    row.style.transform = '';
    if (Math.abs(dx) > 70) (row.classList.add('swiped'), setTimeout(() => row.classList.remove('swiped'), 600));
    setTimeout(() => {
      row.style.transition = '';
      row.classList.remove('swiping');
      delete row.dataset.swipe;
    }, 400);
    const track = swipeTrack(row);
    if (!track) return;
    if (dx > 70) {
      swipeRight(row, track);
      navigator.vibrate?.(15);
    } else if (dx < -70) openPlaylistPicker(track);
  };
  document.addEventListener('touchend', endSwipe, { passive: true });
  document.addEventListener('touchcancel', endSwipe, { passive: true });

  // PC : même geste au pavé tactile (glissement horizontal à deux doigts sur un son). La ligne suit le geste ;
  // quand le geste s'arrête, l'action est validée si on a glissé assez loin.
  let wsw = null;
  document.addEventListener('wheel', (e) => {
    const row = e.target.closest('.track, .q-item[data-qjump]');
    if (!row || Math.abs(e.deltaX) <= Math.abs(e.deltaY) || e.ctrlKey) return;
    e.preventDefault();
    if (!wsw || wsw.row !== row) {
      if (wsw) clearTimeout(wsw.t);
      sw = null;
      wsw = { row, dx: 0 };
      row.classList.add('swiping');
      const host = row.parentElement;
      if (getComputedStyle(host).position === 'static') host.style.position = 'relative';
      wsw.bg = document.createElement('div');
      wsw.bg.className = 'swipe-bg';
      wsw.bg.style.cssText = `top:${row.offsetTop}px;left:${row.offsetLeft}px;width:${row.offsetWidth}px;height:${row.offsetHeight}px`;
      wsw.bg.innerHTML = swipeLabels(row);
      row.before(wsw.bg);
    }
    // deltaX positif = doigts vers la gauche : la ligne part à gauche (ajout à une playlist)
    wsw.dx = Math.max(-150, Math.min(150, wsw.dx - e.deltaX));
    const v = Math.abs(wsw.dx) <= 70 ? wsw.dx : Math.sign(wsw.dx) * (70 + (Math.abs(wsw.dx) - 70) * 0.35);
    row.style.transform = `translateX(${v}px)`;
    wsw.bg.dataset.dir = wsw.dx > 0 ? 'right' : 'left';
    wsw.bg.classList.toggle('armed', Math.abs(wsw.dx) > 70);
    clearTimeout(wsw.t);
    wsw.t = setTimeout(() => {
      const { row: r, dx, bg } = wsw;
      wsw = null;
      bg.classList.add('out');
      setTimeout(() => bg.remove(), 260);
      r.style.transition = Math.abs(dx) > 70 ? 'transform 0.38s cubic-bezier(0.3, 1.45, 0.5, 1)' : 'transform 0.22s ease';
      r.style.transform = '';
      if (Math.abs(dx) > 70) (r.classList.add('swiped'), setTimeout(() => r.classList.remove('swiped'), 600));
      setTimeout(() => ((r.style.transition = ''), r.classList.remove('swiping')), 400);
      const track = Math.abs(dx) > 70 && swipeTrack(r);
      if (!track) return;
      if (dx > 0) swipeRight(r, track);
      else openPlaylistPicker(track, { x: r.getBoundingClientRect().left + 200, y: r.getBoundingClientRect().top });
    }, 180);
  }, { passive: false });

  // Glisser-déposer : vers une playlist de la barre latérale, ou réordonner une playlist.
  let dragInfo = null;
  // Après un swipe dans la file d'attente, le relâchement ne doit pas sauter à ce son
  window.addEventListener('click', (e) => {
    if (Date.now() - suppressClick < 450 && e.target.closest('.q-item')) (e.stopPropagation(), e.preventDefault());
  }, true);
  // PC : clic-glisser horizontal sur un son = même swipe qu'au doigt (droite : file d'attente, gauche : playlist).
  // Un glissement plutôt vertical garde le glisser-déposer (réordonner une playlist).
  let md = null;
  const msBg = (row) => {
    const host = row.parentElement;
    if (getComputedStyle(host).position === 'static') host.style.position = 'relative';
    const bg = document.createElement('div');
    bg.className = 'swipe-bg';
    bg.style.cssText = `top:${row.offsetTop}px;left:${row.offsetLeft}px;width:${row.offsetWidth}px;height:${row.offsetHeight}px`;
    bg.innerHTML = swipeLabels(row);
    row.before(bg);
    return bg;
  };
  const msStart = () => {
    md.on = true;
    md.row.classList.add('swiping');
    md.bg = msBg(md.row);
    document.body.style.userSelect = 'none';
  };
  document.addEventListener('mousedown', (e) => {
    if (e.button !== 0 || e.target.closest('button, a, input, .mix-sep')) return;
    const row = e.target.closest('.track, .q-item[data-qjump]');
    md = row ? { row, x: e.clientX, y: e.clientY, dx: 0, on: false } : null;
  });
  document.addEventListener('mousemove', (e) => {
    if (!md) return;
    const dx = e.clientX - md.x;
    const dy = e.clientY - md.y;
    if (!md.on) {
      if (Math.abs(dx) < 8) return;
      if (Math.abs(dy) > Math.abs(dx)) return (md = null);
      msStart();
    }
    md.dx = Math.max(-150, Math.min(150, dx));
    const v = Math.abs(md.dx) <= 70 ? md.dx : Math.sign(md.dx) * (70 + (Math.abs(md.dx) - 70) * 0.35);
    md.row.style.transform = `translateX(${v}px)`;
    md.bg.dataset.dir = md.dx > 0 ? 'right' : 'left';
    md.bg.classList.toggle('armed', Math.abs(md.dx) > 70);
  });
  document.addEventListener('mouseup', () => {
    if (!md) return;
    const { row, dx, on, bg } = md;
    md = null;
    if (!on) return;
    document.body.style.userSelect = '';
    suppressClick = Date.now(); // pas de lecture du son au relâchement
    bg.classList.add('out');
    setTimeout(() => bg.remove(), 260);
    row.style.transition = Math.abs(dx) > 70 ? 'transform 0.38s cubic-bezier(0.3, 1.45, 0.5, 1)' : 'transform 0.22s ease';
    row.style.transform = '';
    if (Math.abs(dx) > 70) (row.classList.add('swiped'), setTimeout(() => row.classList.remove('swiped'), 600));
    setTimeout(() => ((row.style.transition = ''), row.classList.remove('swiping')), 400);
    const track = Math.abs(dx) > 70 && swipeTrack(row);
    if (!track) return;
    if (dx > 0) swipeRight(row, track);
    else openPlaylistPicker(track, { x: row.getBoundingClientRect().left + 200, y: row.getBoundingClientRect().top });
  });

  document.addEventListener('dragstart', (e) => {
    // Glissement horizontal : c'est un swipe, pas un glisser-déposer
    if (md && Math.abs(e.clientX - md.x) >= Math.abs(e.clientY - md.y)) {
      e.preventDefault();
      if (!md.on) msStart();
      return;
    }
    const info = rowInfo(e.target);
    if (!info) return;
    dragInfo = info;
    e.dataTransfer.effectAllowed = 'copyMove';
    e.dataTransfer.setData('text/plain', info.track.title);
  });
  document.addEventListener('dragend', () => {
    dragInfo = null;
    document.querySelectorAll('.drop,.drag-over').forEach((x) => x.classList.remove('drop', 'drag-over'));
  });
  document.addEventListener('dragover', (e) => {
    if (!dragInfo) return;
    const target = e.target.closest('.lib-item[data-pl], .track');
    document.querySelectorAll('.drop,.drag-over').forEach((x) => x !== target && x.classList.remove('drop', 'drag-over'));
    if (!target) return;
    if (target.classList.contains('lib-item')) {
      e.preventDefault();
      target.classList.add('drop');
    } else if (dragInfo.list.reorder && target.dataset.list === dragInfo.row.dataset.list) {
      e.preventDefault();
      target.classList.add('drag-over');
    }
  });
  document.addEventListener('drop', async (e) => {
    if (!dragInfo) return;
    const info = dragInfo;
    dragInfo = null;
    const pl = e.target.closest('.lib-item[data-pl]');
    if (pl) {
      e.preventDefault();
      pl.classList.remove('drop');
      if (pl.dataset.pl === 'liked') {
        if (!isLiked(info.track.id)) toggleLike(info.track);
      } else addToPlaylist(pl.dataset.pl, [info.track]);
      return;
    }
    const row = e.target.closest('.track');
    if (row && info.list.reorder && row.dataset.list === info.row.dataset.list) {
      e.preventDefault();
      const to = Number(row.dataset.i);
      if (to === info.i) return;
      await movePlaylistItem(info.list.playlistId, info.i, to);
    }
  });
}

// ---------- Autres versions d'un son ----------
// Toutes les versions trouvées : titres YouTube Music (dont les feat. et remix), vidéos YouTube (clips, live…) et
// SoundCloud. Dans une playlist, on remplace le son par celle choisie (ex. l'import a pris la version sans le feat.) ;
// ailleurs, on écoute la version choisie. La recherche du haut se modifie pour chercher autre chose.
export async function chooseVersion(track, { playlistId = null, index = null, heading = null, intro = null, onPick = null } = {}) {
  const first = (track.artists || [])[0]?.name || '';
  const base = String(track.title || '').replace(/\s*[\(\[](?:official|clip|lyrics?|audio|video|visuali[sz]er|paroles)[^\)\]]*[\)\]]/gi, '').trim();
  let q = `${base} ${first}`.trim();
  const q0 = q;
  const kind = { song: 'Titre', video: 'Vidéo', sc: 'SoundCloud' };
  const search = async (query) => {
    const [r, sc] = await Promise.all([
      api(`/api/search?q=${encodeURIComponent(query)}`).catch(() => ({})),
      api(`/api/soundcloud/search?q=${encodeURIComponent(query)}`).catch(() => []),
    ]);
    const seen = new Set([track.id]);
    const out = [];
    const add = (list, k) => (list || []).forEach(({ type: _t, ...t }) => t?.id && !seen.has(t.id) && (seen.add(t.id), out.push({ ...t, _k: k })));
    add(r.songs, 'song');
    add(r.videos, 'video');
    add(Array.isArray(sc) ? sc : sc?.items, 'sc');
    // Seulement les versions de CE son (titre qui le contient) ; les autres sons de l'artiste ne sont montrés que
    // si rien ne correspond (recherche modifiée à la main, par exemple)
    const norm = (x) => String(x || '').toLowerCase().normalize('NFD').replace(/[̀-ͯ]/g, '').replace(/\(.*?\)|\[.*?\]/g, ' ').replace(/[^a-z0-9]+/g, ' ').trim();
    const want = norm(query === q0 ? base : query.split(' ').slice(0, 3).join(' '));
    const same = out.filter((t) => { const n = norm(t.title); return want && (n.includes(want) || want.includes(n)); });
    return (same.length ? same : out).slice(0, 40);
  };
  const row = (t, i) => html`<button class="ver-row" data-i="${i}">${cover(t, '', 96)}<span class="ver-txt"><b class="ellipsis">${t.title}</b><span class="muted ellipsis">${(t.artists || []).map((a) => a.name).join(', ')}${t.duration ? ` · ${fmtTime(t.duration)}` : ''}</span></span><span class="ver-tag ${t._k}">${kind[t._k]}</span></button>`;
  let list = [];
  await modal({
    title: heading || (playlistId ? 'Remplacer par une autre version' : 'Autres versions'),
    wide: true,
    body: String(html`<p class="muted" style="margin:0 0 10px">${intro ? html`Introuvable à l’import, <b>${intro}</b>` : html`Version actuelle : <b>${track.title}</b> · ${(track.artists || []).map((a) => a.name).join(', ')}`}</p>
      <div class="search-box" style="max-width:none;margin-bottom:10px">${icon('search')}<input id="ver-q" value="${q}" autocomplete="off" placeholder="Titre, artiste, « feat », « live »…"></div>
      <div id="ver-list" class="ver-list"><p class="muted">Recherche des versions…</p></div>`),
    actions: [{ label: 'Fermer' }],
    onMount: (w, close) => {
      w.querySelector('.modal')?.classList.add('add-modal'); // même mise en page plein écran que « Ajouter des sons »
      const box = w.querySelector('#ver-list');
      const load = async () => {
        box.innerHTML = '<p class="muted">Recherche des versions…</p>';
        const query = q;
        const r = await search(query);
        if (query !== q) return;
        list = r;
        box.innerHTML = list.length ? String(html`${list.map(row)}`) : '<p class="muted">Aucune autre version trouvée. Essaie d’autres mots.</p>';
      };
      let timer = null;
      w.querySelector('#ver-q').addEventListener('input', (e) => {
        q = e.target.value.trim();
        clearTimeout(timer);
        if (q) timer = setTimeout(load, 400);
      });
      box.addEventListener('click', async (e) => {
        const b = e.target.closest('.ver-row');
        if (!b) return;
        const { _k, ...t } = list[Number(b.dataset.i)];
        rememberTracks([t]);
        if (onPick) {
          try {
            await onPick(t);
          } catch (err) {
            return toast(err.message);
          }
        } else if (playlistId) {
          try {
            await replaceInPlaylist(playlistId, track, t);
            toast(`Remplacé par « ${t.title} »`);
          } catch (err) {
            return toast(err.message);
          }
        } else ctl.playTrack(t);
        close(null);
      });
      load();
    },
  });
}
