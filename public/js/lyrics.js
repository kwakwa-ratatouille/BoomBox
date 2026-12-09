// Paroles (synchronisées si possible) : le serveur interroge plusieurs sources, voir server/lyrics.js.
import { api, on, getMyLyrics, saveMyLyrics } from './state.js';
import { promptText, toast } from './ui.js';
import { player, ctl } from './player.js';
import { esc, artistNames, icon, fmtTime } from './ui.js';
import { keepAwake } from './awake.js';
import { sync } from './sync.js';

// Ce qui joue, ici ou sur l'appareil piloté (paroles synchronisées sur le PC pendant que le téléphone joue)
const now = () => {
  if (!player.remoteSender) return { track: player.track, time: player.time(), paused: player.paused };
  const v = sync.view();
  return { track: v.track, time: v.position || 0, paused: v.paused !== false };
};

const cache = new Map();

export function getLyrics(track) {
  if (!track) return Promise.resolve(null);
  if (!cache.has(track.id)) {
    const title = track.title.replace(/\s*[\(\[](official|clip|lyrics?|audio|video|visuali[sz]er|paroles)[^\)\]]*[\)\]]/gi, '').trim();
    const qs = new URLSearchParams({ videoId: track.id, title, artist: track.artists?.[0]?.name || artistNames(track) });
    if (track.album?.name) qs.set('album', track.album.name);
    if (track.duration) qs.set('duration', String(Math.round(track.duration)));
    // Paroles ajoutées à la main d'abord, sinon les sources en ligne
    cache.set(track.id, getMyLyrics(track.id).then((mine) => {
      if (mine?.text) return parse(/\[\d+:\d+/.test(mine.text) ? { synced: mine.text, plain: mine.text, source: 'ajoutées par toi', mine: true } : { plain: mine.text, source: 'ajoutées par toi', mine: true });
      return api(`/api/lyrics?${qs}`).then(parse);
    }).catch(() => null));
  }
  return cache.get(track.id);
}

function parse(data) {
  if (!data) return null;
  if (data.synced) {
    const lines = [];
    for (const l of data.synced.split('\n')) {
      // Ligne répétée dans le son : elle peut porter plusieurs horaires ([00:13.44][00:58.00]Paroles), une entrée par horaire
      const m = l.trim().match(/^((?:\[\d+:\d+(?:[.:]\d+)?\]\s*)+)(.*)$/);
      if (!m) continue;
      const text = m[2].trim() || '♪';
      for (const [, min, sec, frac] of m[1].matchAll(/\[(\d+):(\d+)(?:[.:](\d+))?\]/g)) {
        lines.push({ t: Number(min) * 60 + Number(`${sec}.${frac || 0}`), text });
      }
    }
    lines.sort((a, b) => a.t - b.t);
    if (lines.length) return { synced: true, lines, source: data.source, mine: !!data.mine };
  }
  if (data.plain) return { synced: false, lines: data.plain.split('\n').map((text) => ({ text: text || ' ' })), source: data.source, mine: !!data.mine };
  if (data.instrumental) return { synced: false, lines: [{ text: '♪ Instrumental ♪' }], source: data.source };
  return null;
}

// Rend les paroles dans `el` et les synchronise avec la lecture. Retourne une fonction de nettoyage.
export function mountLyrics(el, track) {
  let alive = true;
  let lyr = null;
  let lastIdx = -1;
  let userScroll = 0;
  el.innerHTML = '<div class="loading"><div class="spinner"></div></div>';
  const scroller = el.closest('.kara-lyrics, .fp-lyrics, .np-lyrics, .rp-body, .view, #rightpanel, #fullplayer') || el;
  const onScroll = () => {
    userScroll = Date.now();
    el.querySelector('.lyr-resync')?.classList.remove('hidden');
  };
  scroller.addEventListener('wheel', onScroll, { passive: true });
  scroller.addEventListener('touchmove', onScroll, { passive: true });

  // Ajouter ou modifier les paroles de ce son à la main
  const edit = async () => {
    const cur = await getMyLyrics(track.id);
    const text = await promptText(`Paroles de « ${track.title} »`, {
      value: cur?.text || '',
      multiline: true,
      label: 'Enregistrer',
      placeholder: 'Colle les paroles ici (une ligne par ligne chantée).\nAstuce : au format LRC ([01:23.45] ligne), elles défilent avec le son.',
      hint: 'Laisse vide puis Enregistrer pour supprimer tes paroles et revenir à la recherche automatique.',
    });
    if (text == null) return;
    try {
      await saveMyLyrics(track.id, text);
    } catch (e) {
      return toast(e.message);
    }
    cache.delete(track.id);
    toast(text.trim() ? 'Paroles enregistrées' : 'Paroles supprimées');
    load();
  };
  const load = () => getLyrics(track).then((l) => {
    if (!alive) return;
    lyr = l;
    lastIdx = -1;
    if (!l) {
      el.innerHTML = '<p class="muted" style="padding:24px 0">Pas de paroles trouvées pour ce titre.</p><button class="outline-btn lyr-add" type="button">Ajouter les paroles</button>';
      el.querySelector('.lyr-add').onclick = (e) => (e.stopPropagation(), edit());
      return;
    }
    el.innerHTML = `<div class="lyrics-source">${l.source ? `Paroles : ${esc(l.source)}${l.synced ? '' : ' · non synchronisées'}` : ''}<button class="lyr-share" type="button">Partager des paroles</button><button class="lyr-share lyr-edit" type="button">${l.mine ? 'Modifier' : 'Corriger'}</button></div>`
      + `<div class="lyrics ${l.synced ? '' : 'plain'}">${l.lines.map((x, i) => `<p data-i="${i}">${esc(x.text)}</p>`).join('')}</div>`
      + (l.synced ? '<button class="lyr-resync hidden" type="button">↻ Revenir au son</button>' : '');
    el.querySelector('.lyr-share').onclick = (e) => (e.stopPropagation(), pickLyricLines(track, l));
    el.querySelector('.lyr-edit').onclick = (e) => (e.stopPropagation(), edit());
    if (l.synced) {
      // Paroles déplacées à la main : un bouton les recale sur le passage en cours du son
      el.querySelector('.lyr-resync').onclick = (e) => {
        e.stopPropagation();
        userScroll = 0;
        e.currentTarget.classList.add('hidden');
        const cur = el.querySelector('.lyrics p.now') || el.querySelector('.lyrics p');
        cur && center(cur, true);
      };
      el.querySelector('.lyrics').onclick = (e) => {
        const p = e.target.closest('p');
        if (p) ctl.seek(l.lines[p.dataset.i].t);
      };
    }
    tick();
  });
  load();

  // Recentre la ligne en cours en faisant défiler SEULEMENT le cadre des paroles (avant : toute la page bougeait
  // avec, ce qui faisait sauter le lecteur plein écran sur téléphone). Doux, et seulement si la ligne sort du milieu.
  // Cadre qui défile vraiment : le premier parent qui a une barre de défilement (le panneau Paroles, le lecteur…)
  const scrollBox = () => {
    for (let n = el; n && n !== document.body; n = n.parentElement) {
      const o = getComputedStyle(n).overflowY;
      if ((o === 'auto' || o === 'scroll') && n.scrollHeight > n.clientHeight + 4) return n;
    }
    return scroller;
  };
  function center(line, force = false) {
    const box = scrollBox();
    if (!box || box === document.scrollingElement) return;
    const b = box.getBoundingClientRect();
    const r = line.getBoundingClientRect();
    const mid = b.top + b.height / 2;
    if (!force && Math.abs(r.top + r.height / 2 - mid) < b.height * 0.08) return;
    if (box._centering && Date.now() - box._centering < 450) return; // défilement doux déjà en route
    box._centering = Date.now();
    box.scrollTo({ top: box.scrollTop + (r.top + r.height / 2 - mid), behavior: 'smooth' });
  }
  function tick() {
    const n = now();
    if (!alive || !lyr?.synced || n.track?.id !== track.id) return;
    const t = n.time + 0.25;
    let idx = -1;
    for (let i = 0; i < lyr.lines.length; i++) if (lyr.lines[i].t <= t) idx = i;
    if (idx !== lastIdx) {
      lastIdx = idx;
      el.querySelectorAll('.lyrics p').forEach((p, i) => {
        p.classList.toggle('past', i < idx);
        p.classList.toggle('now', i === idx);
      });
    }
    // La ligne en cours reste au milieu, même si le cadre a été redessiné ou remis en haut (son joué sur un autre
    // appareil, panneau de droite) : vérifié à chaque instant, pas seulement au changement de ligne
    const cur = el.querySelector('.lyrics p.now');
    if (cur && Date.now() - userScroll > 3000 && !n.paused) {
      center(cur);
      el.querySelector('.lyr-resync')?.classList.add('hidden');
    }
  }
  // Paroles à l'écran pendant que le son joue : l'appareil ne se met pas en veille
  const awakeKey = {};
  const iv = setInterval(() => {
    tick();
    const n = now();
    keepAwake(awakeKey, alive && !n.paused && n.track?.id === track.id && el.isConnected && el.getClientRects().length > 0);
  }, 200);
  return () => {
    alive = false;
    clearInterval(iv);
    keepAwake(awakeKey, false);
    scroller.removeEventListener('wheel', onScroll);
    scroller.removeEventListener('touchmove', onScroll);
  };
}

// ---------- Paroles en plein écran (façon karaoké) ----------
// Ouvertes par la touche F, le bouton « plein écran » du panneau Paroles ou le menu ⋯ de la barre de lecture.
// Pochette floutée en fond, ligne en cours en grand ; suit les changements de titre ; Échap ou ✕ pour fermer.
let kara = null;
export function openKaraoke() {
  if (kara) return closeKaraoke();
  const ov = document.createElement('div');
  ov.id = 'karaoke';
  ov.innerHTML = `<div class="kara-bg"></div>
    <header class="kara-head"><div class="kara-cover"></div><div class="kara-info"><b></b><span></span></div>
      <button class="icon-btn" data-k="fs" title="Plein écran (écran entier)">${icon('fullscreen', 22)}</button><button class="icon-btn" data-k="close" title="Fermer (Échap)">${icon('close', 24)}</button></header>
    <div class="kara-lyrics"><div class="kara-inner"></div></div>
    <footer class="kara-foot"><span class="kara-cur">0:00</span><div class="kara-bar"><div></div><i class="kara-knob"></i></div><span class="kara-dur">0:00</span>
      <div class="kara-ctrl"><button class="ctrl" data-k="prev">${icon('prev')}</button><button class="play-btn" data-k="toggle">${icon('play')}</button><button class="ctrl" data-k="next">${icon('next')}</button></div></footer>`;
  document.body.appendChild(ov);
  let unmount = null;
  let shownId = null;
  const show = () => {
    const t = now().track;
    if (!ov.isConnected || !t || t.id === shownId) return;
    shownId = t.id;
    const img = (t.thumb || '').replace(/=w\d+-h\d+[^&?/]*/, '=w800-h800-l90-rj');
    // Vraies images (sans « referrer ») : les pochettes YouTube refusent les fonds CSS
    ov.querySelector('.kara-bg').innerHTML = img ? `<img src="${esc(img)}" alt="" referrerpolicy="no-referrer">` : '';
    ov.querySelector('.kara-cover').innerHTML = img ? `<img src="${esc(img)}" alt="" referrerpolicy="no-referrer">` : '';
    ov.querySelector('.kara-info b').textContent = t.title;
    ov.querySelector('.kara-info span').textContent = artistNames(t);
    unmount?.();
    unmount = mountLyrics(ov.querySelector('.kara-inner'), t);
  };
  const durNow = () => (player.remoteSender ? sync.view().duration || 0 : player.shownDuration?.() || player.duration());
  let dragK = null; // position glissée (0..1) pendant qu'on tient la barre
  const tick = () => {
    const d = durNow();
    const c = dragK != null ? dragK * d : now().time;
    ov.querySelector('.kara-cur').textContent = fmtTime(c);
    ov.querySelector('.kara-dur').textContent = fmtTime(d);
    ov.querySelector('.kara-bar').style.setProperty('--v', (d ? Math.min(100, (c / d) * 100) : 0) + '%');
    ov.querySelector('[data-k=toggle]').innerHTML = icon(now().paused ? 'play' : 'pause');
    show();
  };
  ov.addEventListener('click', (e) => {
    const b = e.target.closest('[data-k]');
    if (!b) return;
    const k = b.dataset.k;
    if (k === 'close') return closeKaraoke();
    if (k === 'fs') return document.fullscreenElement ? document.exitFullscreen() : ov.requestFullscreen?.().catch(() => {});
    ctl[k]();
  });
  // Barre d'avance : on la tient et on la glisse au doigt (ou à la souris), comme dans le lecteur en grand ;
  // le son part de là au lâcher. Grande zone tactile, petit rond qui grossit sous le doigt.
  const bar = ov.querySelector('.kara-bar');
  const kAt = (e) => {
    const r = bar.getBoundingClientRect();
    return Math.min(1, Math.max(0, (e.clientX - r.left) / r.width));
  };
  bar.addEventListener('pointerdown', (e) => {
    e.preventDefault();
    bar.setPointerCapture(e.pointerId);
    bar.classList.add('drag');
    dragK = kAt(e);
    tick();
  });
  bar.addEventListener('pointermove', (e) => {
    if (dragK == null) return;
    dragK = kAt(e);
    tick();
  });
  const release = (e) => {
    if (dragK == null) return;
    const k = e.type === 'pointerup' ? kAt(e) : dragK;
    dragK = null;
    bar.classList.remove('drag');
    ctl.seek(k * durNow());
    tick();
  };
  bar.addEventListener('pointerup', release);
  bar.addEventListener('pointercancel', release);
  const onKey = (e) => e.key === 'Escape' && !document.fullscreenElement && closeKaraoke();
  document.addEventListener('keydown', onKey);
  const iv = setInterval(tick, 250);
  on('player:track', show); // (sans effet une fois l'écran fermé)
  tick();
  kara = () => {
    clearInterval(iv);
    unmount?.();
    document.removeEventListener('keydown', onKey);
    if (document.fullscreenElement === ov) document.exitFullscreen().catch(() => {});
    ov.classList.add('closing');
    setTimeout(() => ov.remove(), 200);
  };
}
export function closeKaraoke() {
  kara?.();
  kara = null;
}
// Choix de 1 à 7 lignes de paroles, puis image ou vidéo Story (même DA que le récap, avec le passage du son)
function pickLyricLines(track, l) {
  const lines = l.lines.map((x, i) => ({ ...x, i })).filter((x) => x.text.trim() && x.text.trim() !== '♪');
  const picked = new Set();
  const ov = document.createElement('div');
  ov.className = 'story-save lyr-pick';
  ov.innerHTML = `<div class="ss-box"><h3 style="margin:0 0 4px">Choisis 1 à 7 lignes</h3><p class="muted" style="margin:0 0 10px;font-size:13px">Touche les lignes à mettre dans ta Story</p>
    <div class="lp-list">${lines.map((x) => `<button class="lp-line" data-i="${x.i}">${esc(x.text)}</button>`).join('')}</div>
    <div class="se-btns"><button class="btn primary" data-x="go" disabled>Créer la Story</button><button class="btn ghost" data-x="close">Annuler</button></div></div>`;
  document.body.appendChild(ov);
  const go = ov.querySelector('[data-x=go]');
  ov.addEventListener('click', (e) => {
    if (e.target === ov || e.target.closest('[data-x=close]')) return ov.remove();
    const b = e.target.closest('.lp-line');
    if (b) {
      const i = Number(b.dataset.i);
      if (picked.has(i)) picked.delete(i);
      else if (picked.size < 7) picked.add(i);
      b.classList.toggle('on', picked.has(i));
      go.disabled = !picked.size;
      return;
    }
    if (e.target.closest('[data-x=go]') && picked.size) {
      const idx = [...picked].sort((a, b2) => a - b2);
      const chosen = idx.map((i) => l.lines[i]);
      // Lignes autour (2 avant, 2 après) : elles défilent dans la vidéo, plus pâles
      const from = Math.max(0, idx[0] - 2);
      const to = Math.min(l.lines.length - 1, idx[idx.length - 1] + 2);
      const around = l.lines.slice(from, to + 1).map((x, k) => ({ text: x.text, t: x.t, chosen: idx.includes(from + k) })).filter((x) => x.text.trim());
      ov.remove();
      import('./views-wrapped.js').then((m) => m.shareLyricsStory(track, chosen.map((x) => x.text), l.synced ? chosen[0].t : null, { lines: around, synced: !!l.synced }));
    }
  });
}
