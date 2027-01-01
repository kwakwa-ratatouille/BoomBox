import { isLocalId, localPath, ownCopy, isAlac, rememberMeta, skipCopy, unlinkCopy } from './localfiles.js';
import { isLocal } from './relay.js';
import { isScId, scUrl, setScBin, scResolve, scFind } from './soundcloud.js';
import { alternatives, search, videoMeta } from './yt.js';
// Lecture audio directe via yt-dlp (optionnel). Permet la lecture écran éteint sur téléphone
// et les contrôles sur l'écran de verrouillage. Sans yt-dlp, l'app utilise le lecteur YouTube intégré.
import { execFile, execFileSync, spawn } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { Readable } from 'node:stream';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
// Node qui fait tourner ce serveur (celui fourni par l'installateur Windows n'est pas dans le PATH)
const JS_RUNTIME = `node:${process.execPath}`;
// Windows : yt-dlp lance lui-même Node (déchiffrage YouTube). Lancé « sans console » (windowsHide), ce Node-là ouvrait
// SA PROPRE fenêtre noire une fraction de seconde (gênant en jeu plein écran). Quand le serveur a déjà une console
// (cachée, lancé par l'icône près de l'horloge), yt-dlp la partage : plus aucune fenêtre. Sinon, on cache comme avant.
export const HIDE = process.platform !== 'win32' || !process.stdout.isTTY;

function findYtDlp() {
  const local = path.join(ROOT, 'bin', process.platform === 'win32' ? 'yt-dlp.exe' : 'yt-dlp');
  if (fs.existsSync(local)) return local;
  try {
    execFileSync('yt-dlp', ['--version'], { stdio: 'ignore', windowsHide: true });
    return 'yt-dlp';
  } catch {}
  // Installé avec winget mais pas encore dans le PATH de ce processus
  if (process.platform === 'win32' && process.env.LOCALAPPDATA) {
    const base = path.join(process.env.LOCALAPPDATA, 'Microsoft', 'WinGet');
    const link = path.join(base, 'Links', 'yt-dlp.exe');
    if (fs.existsSync(link)) return link;
    try {
      const pkgs = path.join(base, 'Packages');
      const dir = fs.readdirSync(pkgs).find((d) => /^yt-dlp\.yt-dlp/i.test(d));
      if (dir && fs.existsSync(path.join(pkgs, dir, 'yt-dlp.exe'))) return path.join(pkgs, dir, 'yt-dlp.exe');
    } catch {}
  }
  return null;
}

export const ytDlpPath = findYtDlp();
setScBin(ytDlpPath); // recherche SoundCloud des titres bloqués

const urlCache = new Map(); // videoId -> { url, exp }
const pending = new Map();

function resolveUrl(id, low = false) {
  const key = low ? `${id}|low` : id;
  const hit = urlCache.get(key);
  if (hit && hit.exp > Date.now()) return Promise.resolve(hit.url);
  if (pending.has(key)) return pending.get(key);
  const p = new Promise((resolve, reject) => {
    execFile(
      ytDlpPath,
      // --js-runtimes : yt-dlp utilise ce même Node pour déchiffrer les liens YouTube
      ['--js-runtimes', JS_RUNTIME, '-f', low ? 'worstaudio[ext=m4a]/bestaudio[ext=m4a]/bestaudio' : 'bestaudio[ext=m4a]/bestaudio', '-g', '--no-playlist', '--no-warnings', `https://www.youtube.com/watch?v=${id}`],
      { timeout: 30e3, windowsHide: HIDE },
      (err, stdout) => {
        pending.delete(key);
        const url = stdout?.trim().split('\n')[0];
        if (err || !url) return reject(err || new Error('URL audio introuvable'));
        urlCache.set(key, { url, exp: Date.now() + 4 * 3600e3 });
        resolve(url);
      },
    );
  });
  pending.set(key, p);
  return p;
}

// Fichier audio complet (pour l'analyse de l'automix, et plus tard l'écoute hors ligne) : téléchargé par yt-dlp,
// qui contourne le bridage de vitesse de YouTube, puis gardé en cache (4 Go max, les moins écoutés récemment sont supprimés).
const AUDIO_DIR = path.join(ROOT, 'cache', 'audio');
const CACHE_MAX = 4 * 1024 ** 3;
const cacheSize = () => { try { return fs.readdirSync(AUDIO_DIR).filter((f) => f.endsWith('.m4a')).reduce((s, f) => s + fs.statSync(path.join(AUDIO_DIR, f)).size, 0); } catch { return 0; } };
let lastStream = 0; // dernière lecture : le pré-téléchargement se met en pause pendant l'écoute active
const downloads = new Map();
// Vidéo bloquée sans compte (« Sign in to confirm your age », réservée aux membres, indisponible ici…)
const NEEDS_ACCOUNT = /confirm your age|age-restricted|inappropriate for some users|Sign in to confirm|members-only|not available in your country|Video unavailable/i;
// Contrôle anti-robot de YouTube : il vise la connexion (souvent mobile ou partagée), pas ce son. Insister ne sert à rien.
const BOT_CHECK = /not a bot|Sign in to confirm you/i;
const blockedSongs = new Map(); // id -> date du refus : le lecteur le demande pour ne pas réessayer
export const streamBlocked = (id) => Date.now() - (blockedSongs.get(id) || 0) < 60e3;
// Même son pris sur SoundCloud, rangé sous l'id d'origine
async function soundcloudCopy(id, meta = {}) {
  const fallback = meta.title ? meta : await videoMeta(id).catch(() => null);
  const found = fallback?.title && (await scFind(ytDlpPath, fallback.title, fallback.artist || '', fallback.duration || 0));
  if (!found?.id) throw new Error('aucune version SoundCloud');
  const f = await download(found.id, { noAlt: true });
  const file = path.join(AUDIO_DIR, `${id}.m4a`);
  fs.copyFileSync(f, file);
  console.log(`[lecture] ${id} refusé par YouTube (anti-robot) : version SoundCloud ${found.id}`);
  return file;
}
// Fichier déjà sur le PC (« Mes fichiers », téléchargements), lu à la place d'un nouveau téléchargement.
// Téléphone relié au PC : seulement les formats qu'il sait lire.
const ownFor = (req, id) => ownCopy(id, isLocal(req) ? undefined : (f) => /\.(m4a|mp3)$/i.test(f)).catch(() => null);
const sendOwn = (res, file) => res.sendFile(file, { dotfiles: 'allow' });
const metaOf = (q) => ({ title: q.t && String(q.t), artist: q.a && String(q.a), duration: Number(q.d) || 0 });
// « Retélécharger ce son » : le fichier gardé est oublié, la prochaine écoute le reprend chez YouTube
export function forget(id) {
  if (!/^[\w-]{1,64}$/.test(id)) return false;
  fs.rmSync(path.join(AUDIO_DIR, `${id}.m4a`), { force: true });
  unlinkCopy(id);
  return true;
}
// Son SoundCloud illisible (réservé aux abonnés Go+, retiré…) : le même son sur YouTube Music
const cleanT = (s) => String(s || '').toLowerCase().normalize('NFD').replace(/[̀-ͯ]/g, '').replace(/\(.*?\)|\[.*?\]/g, ' ').replace(/[^a-z0-9]+/g, ' ').trim();
async function ytForSc(id) {
  const m = await scResolve(scUrl(id)).catch(() => null);
  if (!m?.title) return null;
  const t = cleanT(m.title);
  const artist = m.artists?.[0]?.name || '';
  const { items } = await search(`${artist} ${m.title}`, 'song').catch(() => ({ items: [] }));
  return (items || []).find((x) => x.id && /^[\w-]{11}$/.test(x.id) && (cleanT(x.title) === t || cleanT(x.title).includes(t) || t.includes(cleanT(x.title))) && (!m.duration || !x.duration || Math.abs(x.duration - m.duration) < 15))?.id || null;
}
export function download(id, { noAlt = false } = {}) {
  const file = path.join(AUDIO_DIR, `${id}.m4a`);
  if (fs.existsSync(file)) return Promise.resolve(file);
  if (downloads.has(id)) return downloads.get(id);
  if (!noAlt && isScId(id)) {
    // Hiérarchie : 1. le même son sur YouTube Music (version officielle, meilleure qualité) ; 2. SoundCloud
    const p = (async () => {
      const y = await ytForSc(id).catch(() => null);
      if (y) {
        const f = await download(y, { noAlt: true }).catch(() => null);
        if (f) {
          fs.copyFileSync(f, file);
          return file;
        }
      }
      return rawDownload(id);
    })();
    downloads.set(id, p);
    p.finally(() => downloads.delete(id)).catch(() => {});
    return p;
  }
  if (!noAlt && !isScId(id)) {
    const p = rawDownload(id).catch(async (err) => {
      if (!NEEDS_ACCOUNT.test(String(err?.message || err))) throw err;
      // Même son mis en ligne ailleurs : on le télécharge et on le range sous l'id d'origine
      for (const alt of await alternatives(id).catch(() => [])) {
        try {
          const f = await download(alt, { noAlt: true });
          fs.copyFileSync(f, file);
          console.log(`[lecture] ${id} bloqué par YouTube (compte exigé) : version ${alt} utilisée`);
          return file;
        } catch {}
      }
      throw err;
    });
    downloads.set(id, p);
    p.finally(() => downloads.delete(id)).catch(() => {});
    return p;
  }
  return rawDownload(id);
}
// Suppression qui ne plante jamais : sous Windows, un fichier encore ouvert (antivirus, lecture) est verrouillé (EBUSY)
const rmQuiet = (f) => {
  try {
    fs.rmSync(f, { force: true });
  } catch {}
};
function rawDownload(id) {
  const file = path.join(AUDIO_DIR, `${id}.m4a`);
  fs.mkdirSync(AUDIO_DIR, { recursive: true });
  const p = new Promise((resolve, reject) => {
    // Téléchargé sous un nom temporaire, renommé seulement une fois complet
    const tmp = file + '.dl';
    rmQuiet(tmp);
    execFile(ytDlpPath, ['--js-runtimes', JS_RUNTIME, '-f', 'bestaudio[ext=m4a]/bestaudio', '-o', tmp, '--no-part', '--no-playlist', '--no-warnings', '--quiet', isScId(id) ? scUrl(id) : `https://www.youtube.com/watch?v=${id}`], { timeout: 150e3, windowsHide: HIDE }, (err) => {
      downloads.delete(id);
      if (err || !fs.existsSync(tmp) || !fs.statSync(tmp).size) {
        rmQuiet(tmp);
        return reject(err || new Error('téléchargement impossible'));
      }
      try {
        fs.renameSync(tmp, file);
      } catch (e) {
        return reject(e); // fichier encore verrouillé par Windows : le son sera retéléchargé à la prochaine écoute
      }
      try {
        pruneAudioCache();
      } catch {}
      resolve(file);
    });
  });
  downloads.set(id, p);
  return p;
}
function pruneAudioCache() {
  const files = fs.readdirSync(AUDIO_DIR).filter((f) => f.endsWith('.m4a')).map((f) => ({ f, ...fs.statSync(path.join(AUDIO_DIR, f)) })).sort((a, b) => a.mtimeMs - b.mtimeMs);
  let total = files.reduce((s, x) => s + x.size, 0);
  for (const x of files) {
    if (total < CACHE_MAX) break;
    fs.rmSync(path.join(AUDIO_DIR, x.f), { force: true });
    total -= x.size;
  }
}
export async function audioFileHandler(req, res) {
  const { id } = req.params;
  if (isLocalId(id)) return localPath(id) ? res.sendFile(localPath(id)) : res.status(404).end();
  if (/^[\w-]{11}$/.test(id) && !fs.existsSync(path.join(AUDIO_DIR, `${id}.m4a`))) {
    rememberMeta(id, metaOf(req.query));
    // Le téléphone enregistre ce fichier en .m4a : seulement ce format
    const own = isLocal(req) ? await ownFor(req, id) : await ownCopy(id, (f) => /\.m4a$/i.test(f)).catch(() => null);
    if (own && (isLocal(req) || !(await isAlac(own)))) return sendOwn(res, own);
  }
  // Son SoundCloud : téléchargé une fois (quelques secondes) puis lu depuis le disque
  if (isScId(id) && ytDlpPath) {
    try {
      return res.sendFile(await download(id), { headers: { 'content-type': 'audio/mp4' } });
    } catch (e) {
      return res.status(502).json({ error: e.message });
    }
  }
  if (!ytDlpPath) return res.status(501).json({ error: 'yt-dlp non installé' });
  if (!/^[\w-]{11}$/.test(id)) return res.status(400).end();
  try {
    res.sendFile(await download(id));
  } catch (e) {
    if (!res.headersSent) res.status(502).json({ error: e.message });
  }
}

// Prépare à l'avance l'URL audio d'un titre (le suivant dans la file) pour un démarrage instantané.
export function prefetchHandler(req, res) {
  const { id } = req.params;
  // Le titre suivant est aussi téléchargé en entier en arrière-plan : il démarrera instantanément depuis le disque
  if (/^[\w-]{11}$/.test(id)) {
    rememberMeta(id, metaOf(req.query));
    ownCopy(id).catch(() => null).then((own) => !own && ytDlpPath && resolveUrl(id).then(() => download(id))).catch(() => {});
  }
  res.status(204).end();
}

export async function streamHandler(req, res) {
  const { id } = req.params;
  lastStream = Date.now();
  // Fichier de « Mes fichiers » (musique déjà sur le PC) : lu directement
  if (isLocalId(id)) return localPath(id) ? res.sendFile(localPath(id)) : res.status(404).end();
  if (!/^[\w-]{11}$/.test(id)) return res.status(400).end();
  const meta = metaOf(req.query);
  rememberMeta(id, meta);
  // Déjà téléchargé (analyse automix, écoute précédente) : lecture immédiate depuis le disque
  const local = path.join(AUDIO_DIR, `${id}.m4a`);
  // Nouvel essai après une erreur de lecture : la copie du disque est peut-être abîmée, on la supprime
  if (req.query.fresh && fs.existsSync(local)) fs.rmSync(local, { force: true });
  if (fs.existsSync(local)) {
    fs.utimes(local, new Date(), new Date(), () => {}); // « récemment utilisé » pour le nettoyage du cache
    return res.sendFile(local, { headers: { 'content-type': 'audio/mp4' } });
  }
  // Déjà sur le PC (téléchargé par Boombox, ou musique perso) : lu tel quel, rien à télécharger
  if (req.query.fresh) await skipCopy(id).catch(() => {});
  else {
    const own = await ownFor(req, id);
    if (own) return sendOwn(res, own);
  }
  if (!ytDlpPath) return res.status(501).json({ error: 'yt-dlp non installé' });
  // Nouvel essai demandé par le lecteur après une coupure : on repart d'un lien YouTube neuf
  if (req.query.fresh) urlCache.delete(id);
  const low = req.query.q === 'low';
  if (low && req.query.fresh) urlCache.delete(`${id}|low`);
  // Dernier recours : téléchargement complet par yt-dlp puis lecture depuis le disque
  const fromDisk = async () => res.sendFile(await download(id), { headers: { 'content-type': 'audio/mp4' } });
  try {
    let url, upstream;
    const headers = {};
    if (req.headers.range) headers.range = req.headers.range;
    try {
      url = await resolveUrl(id, low);
      upstream = await fetch(url, { headers });
      if (upstream.status === 403 || upstream.status >= 500) {
        urlCache.delete(id);
        url = await resolveUrl(id, low);
        upstream = await fetch(url, { headers });
      }
    } catch (e) {
      if (BOT_CHECK.test(String(e?.message || e))) {
        // Pas de téléchargement YouTube : il serait refusé pareil, après plusieurs secondes d'attente en plus
        // Attente limitée : la copie continue en arrière-plan et servira à la prochaine écoute
        const copy = await Promise.race([soundcloudCopy(id, meta).catch(() => null), new Promise((r) => setTimeout(() => r(null), 8000))]);
        if (copy) return res.sendFile(copy, { headers: { 'content-type': 'audio/mp4' } });
        blockedSongs.set(id, Date.now());
        return res.status(502).json({ error: 'YouTube refuse cette connexion' });
      }
      console.warn(`[lecture] ${id} : lien audio indisponible (${e.message?.split('\n')[0]}), téléchargement complet`);
      return await fromDisk();
    }
    if (!upstream.ok) {
      console.warn(`[lecture] ${id} : YouTube répond ${upstream.status}, téléchargement complet`);
      urlCache.delete(id);
      return await fromDisk();
    }
    res.status(upstream.status);
    for (const h of ['content-type', 'content-length', 'content-range', 'accept-ranges']) {
      const v = upstream.headers.get(h);
      if (v) res.setHeader(h, v);
    }
    if (!upstream.body) return res.end();
    const body = Readable.fromWeb(upstream.body);
    // Coupure réseau pendant la lecture : on ferme proprement au lieu de faire planter le serveur
    body.on('error', () => res.destroy());
    res.on('error', () => body.destroy());
    req.on('close', () => body.destroy());
    body.pipe(res);
  } catch (e) {
    console.warn(`[lecture] ${id} : illisible (${e.message?.split('\n')[0]})`);
    if (!res.headersSent) res.status(502).json({ error: e.message });
  }
}

// ---------- Pré-téléchargement des titres likés ----------
// Les likes (les plus récents d'abord) sont téléchargés en arrière-plan, un par un, quand le PC ne lit rien :
// lecture instantanée ensuite, et beaucoup moins de requêtes à YouTube. On s'arrête avant de remplir le cache
// (90 % de 4 Go) pour garder de la place aux écoutes du moment.
const pre = { queue: [], done: 0, failed: 0, running: false, current: null, own: new Set() };
// Extrait de quelques secondes d'un son, découpé par ffmpeg : depuis le fichier du disque s'il existe, sinon
// directement dans le flux YouTube (ffmpeg saute au bon endroit, sans télécharger tout le son). Sortie AAC (ADTS).
export async function clipHandler(req, res) {
  const { id } = req.params;
  const start = Math.max(0, Number(req.query.start) || 0);
  const dur = Math.min(40, Math.max(1, Number(req.query.dur) || 10));
  if (!/^[\w-]{11}$/.test(id)) return res.status(400).end();
  const local = path.join(AUDIO_DIR, `${id}.m4a`);
  let input = fs.existsSync(local) ? local : await ownCopy(id).catch(() => null);
  if (!input) {
    try {
      input = await resolveUrl(id);
    } catch {
      return res.status(502).end();
    }
  }
  const ff = spawn('ffmpeg', ['-hide_banner', '-loglevel', 'error', '-ss', String(start), '-t', String(dur), '-i', input, '-vn', '-c:a', 'aac', '-b:a', '160k', '-f', 'adts', 'pipe:1'], { windowsHide: true });
  res.setHeader('content-type', 'audio/aac');
  ff.stdout.pipe(res);
  ff.on('error', () => res.headersSent ? res.end() : res.status(501).end());
  req.on('close', () => ff.kill('SIGKILL'));
}

// list : identifiants, ou { id, t, a, d } (titre, artiste, durée) pour reconnaître les sons déjà sur le PC
export function predownload(list) {
  for (const x of list) if (x?.id) rememberMeta(String(x.id), metaOf(x));
  const ids = list.map((x) => String(x?.id || x));
  const have = new Set(fs.existsSync(AUDIO_DIR) ? fs.readdirSync(AUDIO_DIR).map((f) => f.replace(/\.m4a$/, '')) : []);
  pre.queue = ids.filter((id) => /^[\w-]{11}$/.test(id) && !have.has(id));
  pre.total = ids.length;
  pre.done = pre.failed = 0; // nouvelle liste : sinon les sons déjà faits étaient comptés deux fois
  pre.cached = ids.length - pre.queue.length;
  if (!pre.running && ytDlpPath) runPre();
  return predownloadStatus();
}
export const predownloadStatus = () => ({ queued: pre.queue.length, total: pre.total || 0, cached: (pre.cached || 0) + pre.done, failed: pre.failed, sizeMB: Math.round(cacheSize() / 1048576), maxMB: Math.round(CACHE_MAX / 1048576), running: pre.running && !pre.resting, current: pre.current || null, waiting: pre.running && Date.now() - lastStream < 20e3 });
// Sons déjà dans le cache du PC (avancement par playlist)
export const cachedIds = () => (fs.existsSync(AUDIO_DIR) ? fs.readdirSync(AUDIO_DIR).filter((f) => /^[\w-]{11}\.m4a$/.test(f)).map((f) => f.slice(0, 11)) : []).concat([...pre.own]);
async function runPre() {
  let bad = 0;
  pre.running = true;
  while (pre.queue.length) {
    if (Date.now() - lastStream < 20e3) {
      await new Promise((r) => setTimeout(r, 15e3)); // une écoute est en cours : on laisse la bande passante
      continue;
    }
    if (cacheSize() > CACHE_MAX * 0.9) break;
    const id = pre.queue.shift();
    try {
      if (await ownCopy(id).catch(() => null)) {
        pre.done++;
        pre.own.add(id); // déjà dans « Mes fichiers » ou les téléchargements
        continue;
      }
      pre.current = id;
      await download(id);
      pre.done++;
      bad = 0;
    } catch {
      pre.failed++;
      bad++;
    }
    pre.current = null;
    // Plusieurs échecs de suite : YouTube bloque sans doute la connexion. Insister prolonge le blocage, on attend 15 min
    if (bad >= 3) {
      bad = 0;
      pre.resting = true;
      await new Promise((r) => setTimeout(r, 15 * 60e3));
      pre.resting = false;
    }
    await new Promise((r) => setTimeout(r, 4000)); // doucement, pour ne pas se faire bloquer par YouTube
  }
  pre.running = false;
}