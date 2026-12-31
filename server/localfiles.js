// « Mes fichiers » : les musiques déjà présentes sur le PC (.mp3, .m4a, .flac…), lues dans un ou plusieurs dossiers.
// Chaque fichier devient un titre Boombox (identifiant « lf_xxxxxxxx ») : jouable, likable, ajoutable aux playlists,
// et lisible aussi sur le téléphone quand il passe par ce PC. Rien n'est envoyé sur Internet.
// Aussi : « Télécharger » un son ou une playlist dans le dossier Musique\Boombox du PC.
import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import crypto from 'node:crypto';
import { fileURLToPath } from 'node:url';
import { parseFile } from 'music-metadata';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const CONF = path.join(ROOT, 'data', 'local.json');
const EXT = /\.(mp3|m4a|aac|flac|wav|ogg|opus|wma)$/i;
const MUSIC = path.join(os.homedir(), 'Music');

let conf = { folders: [MUSIC] };
try {
  conf = { ...conf, ...JSON.parse(fs.readFileSync(CONF, 'utf8')) };
} catch {}
const save = () => {
  fs.mkdirSync(path.dirname(CONF), { recursive: true });
  fs.writeFileSync(CONF, JSON.stringify(conf, null, 2));
};

const byId = new Map(); // id → { file, track }
let scanning = null;
let scannedAt = 0;

export const isLocalId = (id) => /^lf_[0-9a-f]{8}$/.test(String(id));
const idOf = (file) => 'lf_' + crypto.createHash('sha1').update(file.toLowerCase()).digest('hex').slice(0, 8);

function walk(dir, out, depth = 0) {
  if (depth > 8 || out.length > 20000) return;
  let entries = [];
  try {
    entries = fs.readdirSync(dir, { withFileTypes: true });
  } catch {
    return;
  }
  for (const e of entries) {
    if (e.name.startsWith('.')) continue;
    const p = path.join(dir, e.name);
    if (e.isDirectory() && samePath(p, downloadRoot())) continue; // nos propres téléchargements (déjà dans l'appli)
    if (e.isDirectory()) walk(p, out, depth + 1);
    else if (EXT.test(e.name)) out.push(p);
  }
}

// Titre / artiste devinés depuis le nom du fichier (« Artiste - Titre.mp3 ») quand les étiquettes sont vides
function fromName(file) {
  const base = path.basename(file).replace(EXT, '').replace(/_/g, ' ').trim();
  const m = base.match(/^(?:\d{1,3}[\s.-]+)?(.+?)\s+-\s+(.+)$/);
  return m ? { artist: m[1].trim(), title: m[2].trim() } : { artist: '', title: base };
}

async function readTrack(file) {
  const id = idOf(file);
  const guess = fromName(file);
  let meta = null;
  try {
    meta = await parseFile(file, { duration: true });
  } catch {}
  const c = meta?.common || {};
  const artists = (c.artists?.length ? c.artists : c.artist ? [c.artist] : guess.artist ? [guess.artist] : ['Artiste inconnu']).map((name) => ({ name }));
  return {
    id,
    title: c.title || guess.title,
    artists,
    album: c.album ? { name: c.album } : null,
    duration: Math.round(meta?.format?.duration || 0),
    thumb: c.picture?.length ? `/api/local/cover/${id}` : null,
    local: true,
    addedAt: Math.round(fs.statSync(file).mtimeMs),
  };
}

export async function scan(force = false) {
  if (scanning) return scanning;
  if (!force && byId.size && Date.now() - scannedAt < 10 * 60e3) return [...byId.values()].map((x) => x.track);
  scanning = (async () => {
    const files = [];
    for (const f of conf.folders) if (fs.existsSync(f)) walk(f, files);
    const keep = new Set();
    for (const file of files) {
      const id = idOf(file);
      keep.add(id);
      if (!byId.has(id)) byId.set(id, { file, track: await readTrack(file) });
    }
    for (const id of [...byId.keys()]) if (!keep.has(id)) byId.delete(id);
    scannedAt = Date.now();
    index = null; // étiquettes lues : titres et artistes exacts pour ownCopy
    return [...byId.values()].map((x) => x.track).sort((a, b) => b.addedAt - a.addedAt);
  })().finally(() => (scanning = null));
  return scanning;
}

export const localPath = (id) => byId.get(id)?.file || null;
export const folders = () => conf.folders;
export function setFolders(list) {
  conf.folders = [...new Set((list || []).map((f) => String(f).trim()).filter(Boolean))].slice(0, 10);
  save();
  byId.clear();
  index = null;
  return scan(true);
}

// Pochette intégrée au fichier (ou rien → l'appli met l'icône par défaut)
export async function cover(id) {
  const file = localPath(id);
  if (!file) return null;
  try {
    const m = await parseFile(file, { duration: false });
    const pic = m.common.picture?.[0];
    return pic ? { data: Buffer.from(pic.data), type: pic.format || 'image/jpeg' } : null;
  } catch {
    return null;
  }
}

// ---------- Téléchargement dans Musique\Boombox ----------
const clean = (s) => String(s || '').replace(/[<>:"/\\|?*\x00-\x1f]/g, '').replace(/\s+/g, ' ').trim().slice(0, 120) || 'Sans titre';
const samePath = (a, b) => path.resolve(a).toLowerCase() === path.resolve(b).toLowerCase();
// Dossier choisi dans les réglages, sinon Musique\Boombox
export const DEFAULT_DOWNLOADS = path.join(MUSIC, 'Boombox');
export const downloadRoot = () => conf.downloadDir || DEFAULT_DOWNLOADS;
export const downloadDir = (sub) => path.join(downloadRoot(), ...(sub ? [clean(sub)] : []));
// Nouveau dossier de téléchargement (vide : retour à Musique\Boombox). Les fichiers déjà téléchargés restent où ils sont.
export function setDownloadRoot(dir) {
  const d = String(dir || '').trim().replace(/^"|"$/g, '');
  if (d && !path.isAbsolute(d)) throw new Error('Mets le chemin complet du dossier (ex. D:\\Musique)');
  if (d) fs.mkdirSync(d, { recursive: true });
  conf.downloadDir = d && !samePath(d, DEFAULT_DOWNLOADS) ? path.resolve(d) : undefined;
  save();
  index = null;
  return downloadRoot();
}

// tracks : [{ id, title, artists }] ; getFile(id) → chemin du fichier audio (cache yt-dlp)
export async function downloadTracks(tracks, sub, getFile) {
  const dir = downloadDir(sub);
  fs.mkdirSync(dir, { recursive: true });
  let ok = 0;
  const failed = [];
  for (const t of tracks) {
    if (isLocalId(t.id)) continue; // déjà sur le PC
    try {
      // Déjà quelque part sur le PC : copié, pas retéléchargé
      rememberMeta(t.id, { title: t.title, artist: (t.artists || []).map((a) => a.name).join(', '), duration: t.duration || 0 });
      const src = (await ownCopy(t.id).catch(() => null)) || (await getFile(t.id));
      const name = `${clean((t.artists || []).map((a) => a.name).join(', '))} - ${clean(t.title)}${path.extname(src) || '.m4a'}`;
      const dest = path.join(dir, name);
      if (!samePath(src, dest)) fs.copyFileSync(src, dest);
      links[t.id] = dest;
      ok++;
    } catch {
      failed.push(t.title);
    }
  }
  if (ok) {
    saveLinks();
    index = null;
  }
  return { dir, ok, failed };
}

// ---------- Son d'une playlist déjà présent sur le PC ----------
// Avant de télécharger un son, on regarde s'il est dans les dossiers lus ou dans les téléchargements :
// 1. fichier téléchargé par Boombox (identifiant connu) ; 2. même titre, même artiste et même durée.
const LINKS = path.join(ROOT, 'data', 'downloads.json'); // id → fichier, ou false : ne plus utiliser de fichier du PC
let links = {};
try {
  links = JSON.parse(fs.readFileSync(LINKS, 'utf8'));
} catch {}
const saveLinks = () => {
  fs.mkdirSync(path.dirname(LINKS), { recursive: true });
  fs.writeFileSync(LINKS, JSON.stringify(links));
};
const metas = new Map(); // id → { title, artist, duration } envoyés par le lecteur
const bad = new Set(); // fichiers illisibles : plus essayés jusqu'au redémarrage
const flat = (s) => String(s || '').toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '').replace(/[^\p{L}\p{N}]+/gu, '');
// « (feat. X) » et « (Official Audio) » ignorés ; « (Remix) », « (Live) »… gardés : ce n'est pas le même son
const titleKey = (s) => flat(String(s || '')
  .replace(/[([]\s*(feat|ft|featuring|with|avec)\b[^)\]]*[)\]]/gi, ' ')
  .replace(/[([]\s*(official|officiel|lyrics?|paroles|audio|clip|music video|m\/?v)\b[^)\]]*[)\]]/gi, ' ')
  .replace(/\s(feat|ft)\.?\s.*$/i, ' '));
const artistKeys = (s) => String(s || '').split(/\s*[,;/&]\s*|\s+(?:feat|ft|x)\.?\s+/i).map(flat).filter(Boolean);
const sameArtist = (a, b) => a.some((x) => b.some((y) => x === y || (Math.min(x.length, y.length) >= 4 && (x.includes(y) || y.includes(x)))));

let index = null; // titre → fichiers
let indexedAt = 0;
function fileIndex() {
  if (index && Date.now() - indexedAt < 5 * 60e3) return index;
  const files = [];
  for (const f of new Set([downloadRoot(), ...conf.folders])) if (fs.existsSync(f)) walk(f, files);
  index = new Map();
  for (const file of new Set(files)) {
    const t = byId.get(idOf(file))?.track;
    const g = t ? { title: t.title, artist: t.artists.map((a) => a.name).join(', ') } : fromName(file);
    const k = titleKey(g.title);
    if (!k) continue;
    if (!index.has(k)) index.set(k, []);
    index.get(k).push({ file, artists: artistKeys(g.artist), duration: t?.duration || 0 });
  }
  indexedAt = Date.now();
  if (Date.now() - scannedAt > 10 * 60e3) scan().catch(() => {}); // étiquettes des nouveaux fichiers, en arrière-plan
  return index;
}

export function rememberMeta(id, meta) {
  if (!meta?.title) return;
  metas.delete(id);
  metas.set(id, meta);
  if (metas.size > 5000) metas.delete(metas.keys().next().value);
}
// Chemin du fichier du PC à lire pour ce son, ou null. ok(file) : formats acceptés par l'appareil qui écoute
export async function ownCopy(id, ok = () => true) {
  const usable = (f) => !!f && !bad.has(f) && !/\.wma$/i.test(f) && ok(f) && fs.existsSync(f);
  if (links[id] === false) return null;
  if (usable(links[id])) return links[id];
  const m = metas.get(id);
  if (!m) return null;
  const artists = artistKeys(m.artist);
  for (const c of fileIndex().get(titleKey(m.title)) || []) {
    if (!usable(c.file) || !sameArtist(artists, c.artists)) continue;
    if (!c.duration) c.duration = Math.round((await parseFile(c.file, { duration: true }).catch(() => null))?.format?.duration || 0);
    if (m.duration && c.duration && Math.abs(m.duration - c.duration) > 4) continue; // version longue, live, clip…
    return c.file;
  }
  return null;
}
// Fichier abîmé (nouvel essai du lecteur) : ignoré jusqu'au redémarrage
export async function skipCopy(id) {
  const f = await ownCopy(id);
  if (f) bad.add(f);
}
// « Retélécharger ce son » : la version en ligne est voulue, le fichier du PC n'est plus utilisé pour ce son
export function unlinkCopy(id) {
  links[id] = false;
  saveLinks();
}
