// Son partagé depuis TikTok, YouTube, Spotify, Deezer, Shazam… (bouton « Partager » → Boombox, ou lien collé dans la
// recherche) : le son est retrouvé, puis un panneau propose de le liker, de le mettre dans une playlist ou de l'écouter.
import { html, icon, toast, artistNames } from './ui.js';
import { api, isLiked, toggleLike } from './state.js';
import { ctl } from './player.js';
import { cover, openPlaylistPicker, chooseVersion, rememberTracks } from './components.js';
import { canIdentify, identifySong } from './identify.js';

const LINK = /https?:\/\/[^\s"'<>]+/i;
const SITES = /tiktok\.com|youtu\.?be|spotify\.(com|link)|deezer\.com|dzr\.page|soundcloud\.com|music\.apple\.com|instagram\.com/i;
// Lien vers un seul son (les liens de playlist, d'album ou de profil gardent leur propre page)
export function soundLink(text) {
  const url = String(text || '').match(LINK)?.[0];
  if (!url || !SITES.test(url) || /\/(playlist|album|user|artist|sets|channel)\b|[?&]list=(?!RD)/i.test(url.replace(/[?&]v=[\w-]{11}.*$/, ''))) return null;
  return url;
}

let token = 0;
// input : un lien, ou du texte « titre artiste »
export async function openShared(input) {
  const my = ++token;
  document.querySelectorAll('.idf-sheet').forEach((x) => x.remove());
  const box = document.createElement('div');
  box.className = 'idf-sheet shr-sheet';
  document.body.appendChild(box);
  const close = () => box.remove();
  const alive = () => my === token && box.isConnected;
  const put = (inner) => {
    box.innerHTML = String(html`<div class="idf-card" role="dialog" aria-modal="true" aria-label="Son partagé"><button class="icon-btn shr-x" aria-label="Fermer">${icon('close')}</button>${inner}</div>`);
    box.querySelector('.shr-x').onclick = close;
  };
  box.addEventListener('click', (e) => e.target === box && close());

  const show = (t) => {
    rememberTracks([t]);
    put(html`<div class="shr-song">${cover(t, '', 200)}<div><b>${t.title}</b><span class="muted">${artistNames(t)}</span></div></div>
      <button class="btn primary shr-big" data-s="like">${icon(isLiked(t.id) ? 'heartFill' : 'heart', 20)} ${isLiked(t.id) ? 'Déjà dans tes Titres likés' : 'Ajouter aux Titres likés'}</button>
      <button class="btn white shr-big" data-s="pick">${icon('plus', 20)} Choisir une playlist</button>
      <div class="shr-more"><button class="btn ghost sm" data-s="play">${icon('play', 16)} Écouter</button><button class="btn ghost sm" data-s="other">Pas le bon son ?</button></div>`);
    box.querySelector('.idf-card').onclick = async (e) => {
      const a = e.target.closest('[data-s]')?.dataset.s;
      if (!a) return;
      if (a === 'like') {
        if (!isLiked(t.id)) {
          e.target.closest('button').disabled = true;
          try {
            await toggleLike(t);
          } catch (er) {
            return toast(er.message);
          }
          toast(`« ${t.title} » ajouté aux Titres likés`);
        }
        return close();
      }
      if (a === 'pick') return close(), openPlaylistPicker(t);
      if (a === 'play') return ctl.playTrack(t);
      if (a === 'other') {
        close();
        chooseVersion({ id: null, title: t.title, artists: t.artists }, { heading: 'Choisir le bon son', onPick: (x) => void openShared(x) });
      }
    };
  };
  if (input?.id) return show(input);

  put(html`<div class="shr-wait"><div class="spinner"></div><span class="muted">Recherche du son…</span></div>`);
  let err = '';
  let t = null;
  try {
    t = await api('/api/resolve', { method: 'POST', body: { input } });
  } catch (e) {
    err = e.message;
  }
  if (!alive()) return;
  if (t?.id) return show(t);
  put(html`<b>Son non reconnu</b><p class="muted">${err || 'Rien trouvé pour ce lien.'}</p>
    <form class="row-flex"><input class="input" placeholder="Titre et artiste" autocomplete="off" style="flex:1"><button class="btn primary">Chercher</button></form>
    ${canIdentify() ? html`<button class="btn ghost sm" id="shr-idf" style="margin-top:12px">Le faire écouter au téléphone</button>` : ''}`);
  box.querySelector('form').onsubmit = (e) => {
    e.preventDefault();
    const v = box.querySelector('input').value.trim();
    if (v) openShared(v);
  };
  const idf = box.querySelector('#shr-idf');
  if (idf) idf.onclick = () => (close(), identifySong());
}
