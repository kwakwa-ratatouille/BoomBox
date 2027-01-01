// Suivi des imports et des téléchargements : bouton avec anneau dans la barre du haut, page « Téléchargements »
// et avancement sur la page de chaque playlist.
import { html, icon, plural, toast } from './ui.js';
import { state, on, api, setting } from './state.js';
import { isNative } from './native.js';
import { offline } from './offline.js';
import { allMissing, missingOf, findMissing, searchAgain } from './missing.js';

const changed = () => document.dispatchEvent(new Event('activity'));

// ---------- Imports ----------
// Une tâche continue même si l'on quitte la page d'import
const tasks = [];
export function startTask(name, href = null, same = null) {
  const cur = same && tasks.find((x) => x.href === same);
  if (cur) return { set: (patch) => (Object.assign(cur, patch), changed()) };
  const t = { id: `t${Date.now()}${Math.random().toString(36).slice(2, 6)}`, name, href, state: 'run', text: 'En attente', done: 0, total: 0 };
  tasks.unshift(t);
  tasks.splice(30);
  changed();
  return { set: (patch) => (Object.assign(t, patch), changed()) };
}
const running = () => tasks.filter((t) => t.state === 'run');

// Attend la fin d'un import (serveur) en tenant la tâche à jour
export async function followImport(job, task, onStep = () => {}) {
  let lost = 0;
  while (job.status !== 'done') {
    if (job.status === 'error') throw new Error(job.error || 'Import impossible');
    await new Promise((r) => setTimeout(r, 900));
    try {
      job = await api(`/api/import/${job.id}`);
      lost = 0;
    } catch (e) {
      if (++lost > 20) throw new Error('Import interrompu : le serveur ne répond plus');
    }
    task.set({ ...(job.name ? { name: job.name } : {}), done: job.done, total: job.total, text: job.total ? `Recherche des sons, ${job.done} sur ${job.total}` : 'Lecture de la playlist…' });
    onStep(job);
  }
  return job;
}

// ---------- Téléchargements ----------
// Téléphone : offline.js. PC : sons préparés par le serveur (likes et playlists importées).
let pc = null;
let pcIds = null;
const pcTracks = () => {
  const m = new Map(state.library.liked.map((t) => [t.id, t]));
  for (const p of state.library.playlists) if (p.source) for (const t of p.tracks) m.has(t.id) || m.set(t.id, t);
  return m;
};
const slim = (t) => ({ id: t.id, t: t.title, a: (t.artists || []).map((x) => x.name).join(', '), d: Math.round(t.duration || 0) });
let sentKey = '';
function sendPredownload() {
  if (isNative || !setting('predownload', true)) return;
  const all = pcTracks();
  const key = `${all.size}:${[...all.keys()].at(-1)}:${[...all.keys()][0]}`;
  if (key === sentKey || !all.size) return;
  sentKey = key;
  api('/api/predownload', { method: 'POST', body: { ids: [...all.values()].slice(0, 5000).map(slim) } }).then(() => pollPc()).catch(() => (sentKey = ''));
}
// Paramètres : préparation coupée ou relancée
export const resetPredownload = () => ((sentKey = ''), sendPredownload());
let pollT = 0;
async function pollPc() {
  clearTimeout(pollT);
  if (isNative || !setting('predownload', true)) return void (pc = null);
  const watching = location.hash.startsWith('#/activity') || location.hash.startsWith('#/playlist/');
  const r = await api(`/api/predownload${watching ? '?ids=1' : ''}`).catch(() => null);
  if (r) {
    if (r.ids) pcIds = new Set(r.ids);
    pc = r;
    changed();
  }
  pollT = setTimeout(pollPc, document.hidden ? 60e3 : r?.queued ? 4000 : 60e3);
}

// { total, done, left, active, current, why }
export function downloads() {
  if (isNative) return offline.progress();
  if (!pc?.total) return null;
  const left = Math.min(pc.queued, pc.total);
  const t = pc.current && pcTracks().get(pc.current);
  const why = !left ? '' : !pc.running ? (pc.sizeMB > pc.maxMB * 0.88 ? 'La place réservée sur le PC est pleine' : 'En pause') : pc.waiting ? 'En pause pendant que tu écoutes, ça reprendra après' : '';
  return { total: pc.total, done: pc.total - left - (pc.failed || 0), left, failed: pc.failed || 0, active: !!left && pc.running, current: t || null, why };
}
const hasFile = () => (isNative ? (id) => offline.downloaded.has(id) : pcIds && ((id) => pcIds.has(id)));
const wantedIds = () => (isNative ? offline._want : pcTracks());
// Avancement d'une liste ; null si elle n'est pas à télécharger (ou état inconnu)
function listProgress(tracks) {
  const has = hasFile();
  const want = wantedIds();
  if (!has || !want || !tracks.length || !tracks.every((t) => want.has(t.id) || t.local)) return null;
  return { done: tracks.filter((t) => t.local || has(t.id)).length, total: tracks.length };
}

// ---------- Bouton (barre du haut) ----------
function paintButton() {
  const b = document.getElementById('btn-activity');
  if (!b) return;
  const run = running();
  const d = downloads();
  const show = run.length || d?.active;
  b.classList.toggle('hidden', !show);
  if (!show) return;
  const [done, total] = run.length ? [run.reduce((s, t) => s + (t.done || 0), 0), run.reduce((s, t) => s + (t.total || 0), 0)] : [d.done, d.total];
  b.style.setProperty('--p', total ? Math.min(1, done / total) : 0);
  b.title = run.length ? `Import en cours${total ? `, ${done} sur ${total}` : ''}` : `Téléchargement, ${d.done} sons sur ${d.total}`;
  b.setAttribute('aria-label', b.title);
}

// ---------- Page d'une playlist ----------
export async function paintPlaylist(box, p) {
  if (!box || !p) return;
  const pr = listProgress(p.tracks);
  const miss = p.source || p.syncMissing?.length ? await missingOf(p) : [];
  if (!box.isConnected) return;
  const out = String(html`${pr && pr.done < pr.total ? html`<a class="pl-prog" href="#/activity"><span>${pr.done} sur ${pr.total} ${isNative ? 'sur le téléphone' : 'prêts sur le PC'}</span><div class="progress-bar"><div style="width:${(pr.done / pr.total) * 100}%"></div></div></a>` : ''}${miss.length ? html`<button class="pl-miss" type="button">${icon('search', 16)} ${plural(miss.length, 'son introuvable')}<b>Retrouver</b></button>` : ''}`);
  if (box._html === out) return;
  box._html = out;
  box.innerHTML = out;
  const btn = box.querySelector('.pl-miss');
  if (btn) btn.onclick = () => (location.hash = `#/activity?playlist=${p.id}`);
}

// ---------- Page « Téléchargements » ----------
const bar = (done, total) => html`<div class="progress-bar"><div style="width:${total ? Math.min(100, (done / total) * 100) : 0}%"></div></div>`;

export async function activityPage(el, params, ctx) {
  const only = params?.playlist || null;
  let miss = null;
  let retry = '';
  el.innerHTML = String(html`<div class="page act-page"><h1>Téléchargements</h1><div id="ac-top"></div><div id="ac-miss"></div><div id="ac-pls"></div>
    <p class="act-links"><a class="outline-btn" href="#/import">Importer une playlist</a><a class="outline-btn" href="#/reports">Rapports d'import</a></p></div>`);
  const put = (sel, v) => {
    const box = el.querySelector(sel);
    const s = String(v);
    if (box && box._html !== s) ((box._html = s), (box.innerHTML = s));
  };
  const draw = () => {
    if (!ctx.alive()) return;
    const d = downloads();
    put('#ac-top', html`
      ${d?.total ? html`<div class="act-sum"><div class="act-n"><b>${d.done.toLocaleString('fr-FR')}</b> sur ${plural(d.total, 'son')} ${isNative ? 'sur le téléphone' : 'prêts sur le PC'}</div>${bar(d.done, d.total)}
        <div class="muted ellipsis">${!d.left ? (d.failed ? `${plural(d.failed, 'son')} en échec, nouvel essai au prochain démarrage` : 'Tout est téléchargé') : d.why || (d.current ? `En cours : ${d.current.title}, ${(d.current.artists || []).map((a) => a.name).join(', ')}` : 'Téléchargement en cours…')}</div></div>`
      : html`<p class="muted">${isNative ? 'Rien à télécharger pour l’instant. Like un son ou importe une playlist.' : setting('predownload', true) ? 'Rien en cours.' : 'La préparation des sons sur le PC est coupée dans les Paramètres.'}</p>`}
      ${tasks.length ? html`<section class="section"><div class="section-head"><h2>Imports</h2></div>${tasks.map((t) => html`<div class="batch-row"><b class="ellipsis">${t.href ? html`<a class="link" href="${t.href}">${t.name}</a>` : t.name}</b><span class="${t.state === 'err' ? 'act-err' : 'muted'}">${t.text}</span>${t.state === 'run' ? bar(t.done, t.total) : ''}</div>`)}</section>` : ''}`);
    const list = (miss || []).filter((m) => !only || m.playlists.some((p) => p.id === only));
    const pl = only && state.library.playlists.find((p) => p.id === only);
    put('#ac-miss', list.length ? html`<section class="section"><div class="section-head"><h2>${pl ? `Introuvables dans « ${pl.name} »` : 'Sons introuvables'}</h2>${only ? html`<a href="#/activity">Tout voir</a>` : html`<span class="muted">${list.length}</span>`}</div>
      <p class="muted">Choisis le bon son une fois, il sera mis dans toutes les playlists où il manque.</p>
      <button class="btn ghost" id="ac-retry" ${retry ? 'disabled' : ''}>${retry || 'Tout rechercher à nouveau'}</button>
      <div class="act-miss">${list.slice(0, 300).map((m) => html`<div class="act-row"><div class="act-txt"><span class="ellipsis">${m.label}</span><small class="muted ellipsis">${m.playlists.length > 1 ? `Manque dans ${m.playlists.length} playlists` : m.playlists[0].name}</small></div><button class="btn white sm" data-find="${m.key}">Chercher</button></div>`)}</div></section>` : '');
    const rows = [{ name: 'Titres likés', href: '#/liked', tracks: state.library.liked }, ...state.library.playlists.map((p) => ({ name: p.name, href: `#/playlist/${p.id}`, tracks: p.tracks }))]
      .map((r) => ({ ...r, pr: listProgress(r.tracks) })).filter((r) => r.pr)
      .sort((a, b) => (a.pr.done === a.pr.total) - (b.pr.done === b.pr.total));
    put('#ac-pls', rows.length && !only ? html`<section class="section"><div class="section-head"><h2>Par playlist</h2></div>${rows.map((r) => html`<a class="batch-row" href="${r.href}"><b class="ellipsis">${r.name}</b><span class="muted">${r.pr.done === r.pr.total ? 'Complète' : `${r.pr.done} sur ${r.pr.total}`}</span>${r.pr.done < r.pr.total ? bar(r.pr.done, r.pr.total) : ''}</a>`)}</section>` : '');
  };
  const reload = async () => ((miss = await allMissing()), draw());
  el.onclick = async (e) => {
    const f = e.target.closest('[data-find]');
    if (f) {
      await findMissing(miss.find((m) => m.key === f.dataset.find));
      return reload();
    }
    if (e.target.closest('#ac-retry') && !retry) {
      const labels = miss.filter((m) => !only || m.playlists.some((p) => p.id === only)).map((m) => m.label);
      retry = 'Recherche…';
      draw();
      try {
        const r = await searchAgain(labels, (t) => ((retry = t), draw()));
        toast(r.found.length ? `${plural(r.found.length, 'son retrouvé')} et ajouté${r.found.length > 1 ? 's' : ''} à ${plural(r.playlists.length, 'playlist')}` : 'Toujours introuvables, cherche-les à la main', { timeout: 6000 });
      } catch (er) {
        toast(er.message);
      }
      retry = '';
      reload();
    }
  };
  let t = 0;
  const onAct = () => t || (t = setTimeout(() => {
    t = 0;
    if (!ctx.alive()) return document.removeEventListener('activity', onAct);
    draw();
  }, 400));
  document.addEventListener('activity', onAct);
  draw();
  reload();
  pollPc();
  return { onLibrary: reload };
}

export function startActivity() {
  let t = 0;
  document.addEventListener('activity', () => t || (t = setTimeout(() => {
    t = 0;
    paintButton();
    const box = document.getElementById('pl-state');
    if (box) paintPlaylist(box, state.library.playlists.find((p) => p.id === box.dataset.id));
  }, 400)));
  if (!isNative) {
    let s = 0;
    const later = (ms) => (clearTimeout(s), (s = setTimeout(sendPredownload, ms)));
    on('library', () => later(20e3));
    later(15e3);
    addEventListener('hashchange', () => /^#\/(activity|playlist\/)/.test(location.hash) && pollPc());
  }
}
