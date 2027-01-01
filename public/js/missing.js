// Sons introuvables des playlists importées. Un son retrouvé (à la main, par « Rechercher à nouveau », ou ajouté
// normalement à une playlist) est mis dans TOUTES les playlists où il manquait, et retenu pour les prochains imports.
import { state, on, api, addToPlaylist, updatePlaylist, getReports, setting, saveSettings, missKey, cleanTrack } from './state.js';
import { toast, plural } from './ui.js';
import { sameSong, isRemix, normTitle } from './twins.js';

export const cleanLabel = (m) => String(m || '').replace(/ — introuvable sur YouTube$/, '').trim();
export function parseLabel(label) {
  const i = label.indexOf(' - ');
  return i > 0 ? { artist: label.slice(0, i).trim(), title: label.slice(i + 3).trim(), label } : { artist: '', title: label.trim(), label };
}

// Anciens imports : la liste des introuvables n'existe que dans leur rapport (le plus récent fait foi)
let oldReports = null;
const fromReports = () =>
  (oldReports ||= getReports(80).then((reps) => {
    const m = new Map();
    for (const r of reps) if (r.type === 'import' && r.playlistId && !m.has(r.playlistId)) m.set(r.playlistId, (r.missing || []).map(cleanLabel));
    return m;
  }).catch(() => ((oldReports = null), new Map())));

// Même son que le titre introuvable ? Exigeant : même titre (sans accents ni « feat. »), même artiste, pas un remix
function matches(label, t) {
  const w = parseLabel(label);
  if (!w.artist || normTitle(w.title) !== normTitle(t.title)) return false;
  const want = { title: w.title, artists: w.artist.split(/,|&/).map((name) => ({ name: name.trim() })) };
  return !isRemix(t, w.title) && !isRemix(want, t.title) && sameSong(t, want);
}

export async function missingOf(p, old = null) {
  const list = Array.isArray(p.syncMissing) ? p.syncMissing : (old || (await fromReports())).get(p.id) || [];
  return [...new Set(list.map(cleanLabel))].filter((l) => l && !p.tracks.some((t) => matches(l, t)));
}

// [{ key, label, playlists }] : chaque son introuvable une seule fois, avec les playlists où il manque
export async function allMissing() {
  const old = state.library.playlists.some((p) => p.source && !Array.isArray(p.syncMissing)) ? await fromReports() : new Map();
  const out = new Map();
  for (const p of state.library.playlists)
    for (const label of await missingOf(p, old)) {
      const key = missKey(label);
      if (!out.has(key)) out.set(key, { key, label, playlists: [] });
      const e = out.get(key);
      if (!e.playlists.includes(p)) e.playlists.push(p);
    }
  return [...out.values()].sort((a, b) => b.playlists.length - a.playlists.length || a.label.localeCompare(b.label));
}

// found : [{ key, track }]. Renvoie les playlists complétées.
async function putEverywhere(found, { skip = null } = {}) {
  const byKey = new Map(found.map((f) => [f.key, f.track]));
  const old = await fromReports();
  const done = [];
  for (const p of state.library.playlists) {
    const list = [...new Set((Array.isArray(p.syncMissing) ? p.syncMissing : old.get(p.id) || []).map(cleanLabel))];
    const hit = list.filter((l) => byKey.has(missKey(l)));
    if (!hit.length) continue;
    if (p.id !== skip) {
      await addToPlaylist(p.id, hit.map((l) => byKey.get(missKey(l))), { quiet: true, heal: false });
      done.push(p);
    }
    await updatePlaylist(p.id, { syncMissing: list.filter((l) => !byKey.has(missKey(l))) });
  }
  const known = { ...setting('foundTracks', {}) };
  for (const [k, t] of byKey) known[k] = cleanTrack(t);
  await saveSettings({ foundTracks: Object.fromEntries(Object.entries(known).slice(-500)) });
  document.dispatchEvent(new Event('activity'));
  return done;
}

// Choix à la main du bon son pour un titre introuvable
export async function findMissing(m) {
  const w = parseLabel(m.label);
  const { chooseVersion } = await import('./components.js');
  await chooseVersion({ id: null, title: w.title, artists: w.artist ? [{ name: w.artist }] : [] }, {
    heading: 'Retrouver ce son',
    intro: m.label,
    onPick: async (t) => {
      const pls = await putEverywhere([{ key: m.key, track: t }]);
      toast(pls.length > 1 ? `« ${t.title} » ajouté aux ${pls.length} playlists où il manquait` : `« ${t.title} » ajouté à « ${pls[0]?.name || 'ta playlist'} »`, { timeout: 5000 });
    },
  });
}

// Nouvelle recherche automatique : YouTube Music, puis SoundCloud. Renvoie { found: [{ key, track, label }], still: [label] }
export async function searchAgain(labels, say = () => {}) {
  const items = labels.map((l) => parseLabel(cleanLabel(l)));
  say('Recherche sur YouTube Music…');
  const job = await api('/api/match', { method: 'POST', body: { items: items.map(({ artist, title }) => ({ artist, title })), kind: 'track', retry: true } });
  let j;
  do {
    await new Promise((res) => setTimeout(res, 1000));
    j = await api(`/api/import/${job.id}`);
    if (j.status === 'error') throw new Error(j.error || 'Recherche impossible');
    say(`YouTube Music : ${j.done} / ${j.total}…`, j.done, j.total);
  } while (j.status !== 'done');
  const found = [];
  const rest = [];
  items.forEach((it, i) => (j.results[i] ? found.push({ key: missKey(it.label), label: it.label, track: j.results[i] }) : rest.push(it)));
  const still = [];
  for (const [k, it] of rest.entries()) {
    say(`SoundCloud : ${k + 1} / ${rest.length}…`, k, rest.length);
    const list = await api(`/api/soundcloud/search?q=${encodeURIComponent(`${it.artist} ${it.title}`.trim())}`).catch(() => []);
    const want = { title: it.title, artists: it.artist ? [{ name: it.artist }] : [] };
    const hit = (Array.isArray(list) ? list : []).find((t) => (it.artist ? sameSong(t, want) : String(t.title).toLowerCase().includes(it.title.toLowerCase())) && !isRemix(t, it.title));
    if (hit) found.push({ key: missKey(it.label), label: it.label, track: hit });
    else still.push(it.label);
  }
  const playlists = found.length ? await putEverywhere(found) : [];
  return { found, still, playlists };
}

// Son ajouté normalement à une playlist : s'il manquait ailleurs, il y est mis aussi
export function startHealing() {
  on('added', async ({ playlistId, tracks }) => {
    try {
      const miss = await allMissing();
      // La playlist où l'on vient d'ajouter a déjà le son : elle peut ne plus figurer dans la liste, mais les autres oui
      const byTitle = new Map();
      for (const t of tracks) {
        const k = normTitle(t.title);
        byTitle.set(k, [...(byTitle.get(k) || []), t]);
      }
      const found = [];
      for (const m of miss) {
        const t = (byTitle.get(normTitle(parseLabel(m.label).title)) || []).find((x) => matches(m.label, x));
        if (t) found.push({ key: m.key, track: t });
      }
      if (!found.length) return;
      const pls = await putEverywhere(found, { skip: playlistId });
      if (pls.length) toast(found.length === 1 ? `« ${found[0].track.title} » manquait aussi dans ${plural(pls.length, 'autre playlist')}, il y a été ajouté` : `${plural(found.length, 'son')} qui manquaient ailleurs ajoutés à ${plural(pls.length, 'autre playlist')}`, { timeout: 6000 });
    } catch (e) {
      console.warn('[introuvables]', e.message);
    }
  });
}
