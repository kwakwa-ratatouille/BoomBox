// Serveur local de Boombox : sert l'interface et fait le lien avec YouTube (recherche, audio, paroles, import).
// La bibliothèque (profils, playlists, likes…) n'est plus ici : elle est dans Firebase et se synchronise
// entre appareils même quand ce serveur est éteint.
import express from 'express';
import http from 'node:http';
import os from 'node:os';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import * as yt from './yt.js';
import { startImport, getJob, spotifyApiToken, startMatch, syncPlaylist } from './importers.js';
import { concertsFor, spotifyLatest, norm, searchSpotifyUsers, spotifyUserProfile } from './spotify-stats.js';
import { autostartStatus, setAutostart } from './autostart.js';
import { streamBlocked, streamHandler, prefetchHandler, audioFileHandler, ytDlpPath, predownload, predownloadStatus, cachedIds, download, clipHandler, forget } from './stream.js';
import * as local from './localfiles.js';
import { execFile } from 'node:child_process';
import { askAi, pickModel, resolveAiResult } from './ai.js';
import { findLyrics, searchByLyrics } from './lyrics.js';
import { discover } from './discover.js';
import { startAutoUpdate, activity } from './pc-update.js';
import { startLog, report } from './report.js';
import { resolveInput } from './resolve.js';
import * as relay from './relay.js';
import { setPresence } from './discord.js';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
let cfg = {};
try {
  cfg = JSON.parse(fs.readFileSync(path.join(ROOT, 'config.json'), 'utf8'));
} catch {}
const PORT = Number(process.env.PORT || cfg.port || 8787);

// Le serveur ne doit jamais s'arrêter à cause d'une erreur réseau ponctuelle (YouTube injoignable, etc.)
startLog(); // PC installé : journal dans cache/boombox.log, joint aux rapports de plantage
process.on('uncaughtException', (e) => (console.error('Erreur inattendue (le serveur continue) :', e.message), report(e.message, 'serveur', e.stack)));
process.on('unhandledRejection', (e) => (console.error('Erreur inattendue (le serveur continue) :', e?.message || e), report(e?.message || String(e), 'serveur:promesse', e?.stack)));

const app = express();
app.use(activity); // dernière écoute : la mise à jour auto du PC attend la fin de la musique
app.use(relay.guard); // requêtes arrivant par le tunnel Internet : clé secrète obligatoire
app.use(express.json({ limit: '15mb' }));
app.use(express.static(path.join(ROOT, 'public'), { extensions: ['html'] }));

const wrap = (fn) => (req, res) =>
  Promise.resolve(fn(req, res)).catch((e) => {
    console.error(req.path, e.message);
    res.status(500).json({ error: e.message || 'Erreur' });
  });

function lanUrls() {
  const out = [];
  for (const list of Object.values(os.networkInterfaces())) {
    for (const i of list || []) if (i.family === 'IPv4' && !i.internal) out.push(`http://${i.address}:${PORT}`);
  }
  return out;
}

app.get('/api/status', (req, res) => res.json({ ytdlp: !!ytDlpPath, lan: lanUrls(), spotifyApi: !!cfg.spotifyClientId, ai: true, aiModel: cfg.geminiModel || null, ...(relay.isLocal(req) ? { publicUrl: relay.publicUrl } : {}) }));
// Relais Internet : l'appli du PC transmet la bibliothèque à laquelle le serveur doit s'annoncer (depuis ce PC seulement)
app.post('/api/relay/config', (req, res) => {
  if (!relay.isLocal(req)) return res.status(403).json({ error: 'Depuis ce PC uniquement' });
  try {
    relay.configure(req.body || {});
    res.json({ ok: true, publicUrl: relay.publicUrl });
  } catch (e) {
    res.status(400).json({ error: e.message });
  }
});

// ---------- YouTube ----------
app.get('/api/search', wrap(async (req, res) => res.json(await yt.search(String(req.query.q || '').slice(0, 200), req.query.type || 'all'))));
app.get('/api/suggest', wrap(async (req, res) => res.json(await yt.suggest(String(req.query.q || '').slice(0, 200)))));
app.get('/api/artist/:id', wrap(async (req, res) => res.json(await yt.artist(req.params.id))));
// Statut Discord « Écoute Boombox » (seulement depuis ce PC, là où Discord est ouvert)
app.post('/api/discord/presence', wrap(async (req, res) => {
  if (!relay.isLocal(req)) return res.status(403).json({ error: 'Depuis ce PC uniquement' });
  res.json(await setPresence(req.body?.title ? req.body : null));
}));
app.get('/api/soundcloud/search', wrap(async (req, res) => res.json(await (await import('./soundcloud.js')).scSearch(String(req.query.q || '')))));
app.get('/api/spotify/users', wrap(async (req, res) => res.json(await searchSpotifyUsers(String(req.query.q || '')))));
app.get('/api/spotify/user/:id', wrap(async (req, res) => res.json(await spotifyUserProfile(req.params.id))));
app.get('/api/new-releases', wrap(async (req, res) => res.json(await yt.newReleases())));
app.get('/api/discography/:id', wrap(async (req, res) => res.json(await yt.discography(req.params.id))));
app.get('/api/album/:id',wrap(async (req, res) => res.json(await yt.album(req.params.id))));
app.get('/api/ytplaylist/:id', wrap(async (req, res) => res.json(await yt.ytPlaylist(req.params.id, 300))));
app.get('/api/radio/:id', wrap(async (req, res) => res.json(await yt.radio(req.params.id))));
app.get('/api/stream/:id', streamHandler);
app.get('/api/stream-blocked/:id', (req, res) => res.json({ blocked: streamBlocked(req.params.id) }));
app.get('/api/clip/:id', clipHandler);
// Connexion Spotify (PC) : la page de retour dépose le code ici, l'appli vient le chercher (une seule fois)
const spotifyCodes = new Map();
app.post('/api/spotify/code', (req, res) => {
  if (!relay.isLocal(req)) return res.status(403).end();
  if (req.body?.state) spotifyCodes.set(String(req.body.state), { ...req.body, at: Date.now() });
  res.json({ ok: true });
});
app.get('/api/spotify/code', (req, res) => {
  if (!relay.isLocal(req)) return res.status(403).end();
  const c = spotifyCodes.get(String(req.query.state || ''));
  if (c) spotifyCodes.delete(String(req.query.state));
  res.json(c && Date.now() - c.at < 10 * 60e3 ? c : {});
});
// « Mes fichiers » : musiques déjà sur le PC
app.get('/api/local', wrap(async (req, res) => res.json({ folders: local.folders(), tracks: await local.scan(!!req.query.refresh) })));
app.post('/api/local/folders', wrap(async (req, res) => {
  if (!relay.isLocal(req)) return res.status(403).json({ error: 'Depuis ce PC uniquement' });
  res.json({ folders: local.folders(), tracks: await local.setFolders(req.body?.folders) });
}));
app.get('/api/local/cover/:id', wrap(async (req, res) => {
  const c = await local.cover(req.params.id);
  if (!c) return res.status(404).end();
  res.set('cache-control', 'max-age=86400').type(c.type).send(c.data);
}));
// Télécharger des sons (ou une playlist) dans Musique\Boombox sur ce PC
app.post('/api/download', wrap(async (req, res) => {
  if (!relay.isLocal(req)) return res.status(403).json({ error: 'Depuis ce PC uniquement' });
  const r = await local.downloadTracks((req.body?.tracks || []).slice(0, 2000), req.body?.name || '', download);
  if (req.body?.open) openPath(r.dir);
  res.json(r);
}));
app.post('/api/download/open', (req, res) => {
  if (!relay.isLocal(req)) return res.status(403).end();
  const dir = local.downloadDir(req.body?.name || '');
  fs.mkdirSync(dir, { recursive: true });
  openPath(dir);
  res.json({ ok: true });
});
// Dossier où vont les téléchargements : lu, choisi dans la fenêtre « Parcourir » de Windows, ou remis par défaut
app.get('/api/download/folder', (req, res) => res.json({ dir: local.downloadRoot(), default: local.DEFAULT_DOWNLOADS }));
app.post('/api/download/folder', wrap(async (req, res) => {
  if (!relay.isLocal(req)) return res.status(403).json({ error: 'Depuis ce PC uniquement' });
  let dir = req.body?.dir;
  if (req.body?.pick) {
    dir = await pickFolder(local.downloadRoot());
    if (!dir) return res.json({ dir: local.downloadRoot(), default: local.DEFAULT_DOWNLOADS, cancelled: true });
  }
  res.json({ dir: local.setDownloadRoot(dir), default: local.DEFAULT_DOWNLOADS });
}));
// Fenêtre Windows « Choisir un dossier », au premier plan ; renvoie le chemin choisi, ou '' si annulé
function pickFolder(start) {
  if (process.platform === 'darwin') {
    const as = 'try\nPOSIX path of (choose folder with prompt "Dossier où Boombox range les sons téléchargés" default location (POSIX file (system attribute "BBX_START")))\non error\nreturn ""\nend try';
    return new Promise((resolve) => execFile('osascript', ['-e', as], { env: { ...process.env, BBX_START: start }, timeout: 10 * 60e3 }, (e, out) => resolve(e ? '' : String(out).trim().replace(/\/$/, ''))));
  }
  const ps = `[Console]::OutputEncoding = [Text.Encoding]::UTF8
Add-Type -AssemblyName System.Windows.Forms
$d = New-Object System.Windows.Forms.FolderBrowserDialog
$d.Description = 'Dossier où Boombox range les sons téléchargés'
$d.ShowNewFolderButton = $true
$d.SelectedPath = $env:BBX_START
$f = New-Object System.Windows.Forms.Form -Property @{ TopMost = $true; ShowInTaskbar = $false }
if ($d.ShowDialog($f) -eq 'OK') { $d.SelectedPath }`;
  return new Promise((resolve) => execFile('powershell.exe', ['-NoProfile', '-STA', '-Command', ps], { env: { ...process.env, BBX_START: start }, windowsHide: true, timeout: 10 * 60e3 }, (e, out) => resolve(e ? '' : String(out).trim())));
}
// Ouvre un dossier ou une adresse avec le programme par défaut (Explorateur / Finder / navigateur)
function openPath(p) {
  if (process.platform === 'darwin') return execFile('open', [p], () => {});
  if (/^https?:/.test(p)) return execFile('rundll32.exe', ['url.dll,FileProtocolHandler', p], () => {});
  execFile('explorer.exe', [p], () => {});
}
// Quitter Boombox (Mac : pas d'icône près de l'horloge) ; le lanceur ne relance pas le serveur après ça
app.post('/api/quit', (req, res) => {
  if (!relay.isLocal(req)) return res.status(403).end();
  fs.mkdirSync(path.join(ROOT, 'cache'), { recursive: true });
  fs.writeFileSync(path.join(ROOT, 'cache', 'quit'), '1');
  res.json({ ok: true });
  setTimeout(() => process.exit(0), 300);
});
app.delete('/api/audio-cache/:id', (req, res) => res.json({ ok: forget(req.params.id) }));
// Ouvre une page Boombox en ligne (connexion Google) dans le navigateur par défaut du PC : depuis la fenêtre d'appli,
// la fenêtre surgissante de Google ne s'ouvrait pas (ou restait cachée derrière)
app.post('/api/open-browser', (req, res) => {
  const url = String(req.body?.url || '');
  if (!relay.isLocal(req) || !/^https:\/\/musikal-b72d1\.(web\.app|firebaseapp\.com)\//.test(url)) return res.status(403).end();
  openPath(url);
  res.json({ ok: true });
});
// Télécommande directe entre appareils par ce PC (même Wi-Fi, ou tunnel avec sa clé) : quelques dizaines de ms au
// lieu de plusieurs secondes par Internet (Firebase reste en secours). Chaque appareil écoute son flux ; l'envoi
// est relayé tel quel aux appareils visés. Texte brut + en-tête CORS : pas de requête préalable du navigateur.
const rcClients = new Map(); // id d'appareil → réponses ouvertes
const rcLocal = new Set(); // flux ouverts par une fenêtre Boombox de ce PC
app.get('/api/rc/stream', (req, res) => {
  const dev = String(req.query.dev || '').slice(0, 80);
  if (!dev) return res.status(400).end();
  res.set({ 'content-type': 'text/event-stream', 'cache-control': 'no-cache', 'access-control-allow-origin': '*', 'x-accel-buffering': 'no' });
  res.flushHeaders();
  res.write(':ok\n\n');
  if (!rcClients.has(dev)) rcClients.set(dev, new Set());
  rcClients.get(dev).add(res);
  if (relay.isLocal(req)) rcLocal.add(res); // fenêtre Boombox de ce PC : reçoit les raccourcis globaux
  const ping = setInterval(() => res.write(':p\n\n'), 20e3);
  req.on('close', () => {
    clearInterval(ping);
    rcClients.get(dev)?.delete(res);
    rcLocal.delete(res);
  });
});
// Raccourcis clavier globaux (scripts\tray.ps1 les écoute même quand Boombox n'est pas au premier plan) :
// transmis aux fenêtres Boombox de ce PC. Réponse : nombre de fenêtres touchées (0 → l'icône gère la lecture en fond)
const HOTKEYS = new Set(['toggle', 'next', 'prev', 'volUp', 'volDown', 'like']);
app.post('/api/hotkey', express.text({ type: '*/*', limit: '1kb' }), (req, res) => {
  if (!relay.isLocal(req)) return res.status(403).end();
  const action = String(req.body || '').trim();
  if (!HOTKEYS.has(action)) return res.status(400).end();
  let n = 0;
  const msg = `data: ${JSON.stringify({ type: 'hotkey', action })}\n\n`;
  for (const r of rcLocal) (r.write(msg), n++);
  res.json({ delivered: n });
});
app.post('/api/rc/send', express.text({ type: '*/*', limit: '200kb' }), (req, res) => {
  res.set('access-control-allow-origin', '*');
  let m = null;
  try {
    m = JSON.parse(req.body || '{}');
  } catch {}
  let n = 0;
  for (const to of [].concat(m?.to || [])) for (const r of rcClients.get(String(to)) || []) (r.write(`data: ${JSON.stringify(m.msg)}\n\n`), n++);
  res.json({ delivered: n });
});
// Lecture en fond (PC) : fenêtre Boombox fermée pendant un son → l'icône près de l'horloge (scripts\tray.ps1) le
// continue, avec la suite de la file ; en rouvrant Boombox, la fenêtre reprend la main au même moment.
// seq change à chaque nouveau son : l'icône sait qu'il faut en ouvrir un autre.
let bg = { seq: 0, playing: false, track: null, position: 0, queue: [] };
const bgOut = () => ({ seq: bg.seq, playing: bg.playing, track: bg.track && { id: bg.track.id, title: bg.track.title, artist: (bg.track.artists || [])[0]?.name || '' }, position: bg.position });
app.get('/api/bg', (req, res) => res.json(bgOut()));
app.post('/api/bg/play', express.text({ type: '*/*', limit: '500kb' }), (req, res) => {
  if (!relay.isLocal(req)) return res.status(403).end();
  try {
    const b = typeof req.body === 'string' ? JSON.parse(req.body) : req.body;
    if (b?.track?.id) bg = { seq: bg.seq + 1, playing: true, track: b.track, position: Number(b.position) || 0, queue: (b.queue || []).filter((t) => t?.id).slice(0, 100), context: b.context || null };
  } catch {}
  res.json(bgOut());
});
app.post('/api/bg/pos', (req, res) => {
  if (!relay.isLocal(req)) return res.status(403).end();
  bg.position = Number(req.query.t) || 0;
  res.json({ ok: true });
});
// L'icône : son terminé → le suivant de la file ; pause / reprise / arrêt depuis son menu
app.post('/api/bg/:act', (req, res) => {
  const act = req.params.act;
  if (!relay.isLocal(req) || !['next', 'pause', 'resume', 'stop'].includes(act)) return res.status(403).end();
  const was = { ...bg };
  if (act === 'next') {
    const t = bg.queue.shift();
    bg = t ? { ...bg, seq: bg.seq + 1, track: t, position: 0, playing: true } : { ...bg, playing: false };
  } else if (act === 'pause') bg.playing = false;
  else if (act === 'resume') bg.playing = !!bg.track;
  else bg = { seq: bg.seq + 1, playing: false, track: null, position: 0, queue: [] };
  // stop : renvoie ce qui jouait (la fenêtre qui reprend la main repart de là)
  res.json(act === 'stop' ? { track: was.track, position: was.position, queue: was.queue, context: was.context, playing: was.playing } : bgOut());
});
// Réglages du PC lus par le lanceur (scripts\open.ps1) : accélération matérielle de la fenêtre Boombox
const PC_CONF = path.join(path.dirname(fileURLToPath(import.meta.url)), '..', 'data', 'pc.json');
const pcConf = () => {
  try {
    return JSON.parse(fs.readFileSync(PC_CONF, 'utf8'));
  } catch {
    return {};
  }
};
app.get('/api/pc-settings', (req, res) => res.json({ hwAccel: pcConf().hwAccel !== false }));
app.post('/api/pc-settings', (req, res) => {
  if (!relay.isLocal(req)) return res.status(403).end();
  const c = { ...pcConf(), hwAccel: req.body?.hwAccel !== false };
  fs.mkdirSync(path.dirname(PC_CONF), { recursive: true });
  fs.writeFileSync(PC_CONF, JSON.stringify(c, null, 2));
  res.json({ hwAccel: c.hwAccel });
});
app.post('/api/prefetch/:id', prefetchHandler);
app.get('/api/audio-file/:id', audioFileHandler);

// Proxy d'images (pochettes) : permet au navigateur d'en lire les pixels pour extraire la couleur dominante.
app.get('/api/img', wrap(async (req, res) => {
  const u = new URL(String(req.query.u || ''));
  if (!/(^|\.)(ytimg\.com|googleusercontent\.com|ggpht\.com|scdn\.co|spotifycdn\.com|dzcdn\.net|sndcdn\.com)$/.test(u.hostname)) return res.status(400).end();
  const r = await fetch(u);
  if (!r.ok) return res.status(r.status).end();
  res.setHeader('content-type', r.headers.get('content-type') || 'image/jpeg');
  res.setHeader('cache-control', 'public, max-age=86400');
  res.end(Buffer.from(await r.arrayBuffer()));
}));

// Paroles : plusieurs sources (lrclib, NetEase, YouTube Music/Musixmatch, lyrics.ovh), voir lyrics.js
app.get('/api/lyrics', wrap(async (req, res) => {
  const { videoId = '', title = '', artist = '', album = '', duration = '' } = req.query;
  res.json(await findLyrics({ videoId: /^[\w-]{11}$/.test(videoId) ? videoId : null, title, artist, album, duration }));
}));

// Accueil : nouveautés et tendances (YouTube Music France) + playlists thématiques (requêtes envoyées par l'appli)
app.post('/api/home', wrap(async (req, res) => {
  const queries = (Array.isArray(req.body.playlists) ? req.body.playlists : []).map(String).slice(0, 6);
  const [ex, ...lists] = await Promise.all([yt.explore().catch(() => ({})), ...queries.map((q) => yt.search(q, 'playlist').then((r) => r.items || []).catch(() => []))]);
  res.json({ ...ex, playlists: Object.fromEntries(queries.map((q, k) => [q, lists[k].slice(0, 12)])) });
}));

// Recherche par paroles : « je me souviens d'une phrase »
app.get('/api/lyrics-search', wrap(async (req, res) => {
  res.json(await searchByLyrics(String(req.query.q || '').slice(0, 200), (q) => yt.search(q)));
}));

// Nouveautés : le client envoie ses artistes suivis (avec les sorties déjà connues) ;
// on renvoie leurs sorties, celles absentes de « known » étant marquées nouvelles.
app.post('/api/releases', wrap(async (req, res) => {
  const follows = (req.body.follows || []).slice(0, 300);
  const out = [];
  const current = {};
  const thumbs = {};
  const moved = {}; // abonnement à un homonyme presque inconnu → le vrai artiste du même nom
  // « 1,18 M auditeurs/mois », « 850 k abonnés » → nombre
  const audience = (s) => {
    const m = String(s || '').replace(/\s/g, '').match(/([\d.,]+)(md|m|k)?/i);
    if (!m) return 0;
    return parseFloat(m[1].replace(',', '.')) * ({ k: 1e3, m: 1e6, md: 1e9 }[String(m[2] || '').toLowerCase()] || 1);
  };
  // Même nom à l'identique, accents compris (« Favé » et « FAVE » sont deux artistes différents)
  const nameKey = (s) => String(s || '').trim().toLowerCase().replace(/\s+/g, ' ');
  const realArtist = async (f, name) => {
    const { items = [] } = await yt.search(name, 'artist').catch(() => ({}));
    const same = items.filter((x) => x.type === 'artist' && nameKey(x.name) === nameKey(name));
    const mine = audience(same.find((x) => x.id === f.id)?.subscribers);
    const best = same.sort((x, y) => audience(y.subscribers) - audience(x.subscribers))[0];
    // Seulement s'il y a un écart énorme : deux vrais artistes du même nom gardent chacun leurs abonnés
    return best && best.id !== f.id && audience(best.subscribers) >= 50e3 && mine * 50 < audience(best.subscribers) ? best : null;
  };
  await Promise.all(
    follows.map(async (f) => {
      try {
        let a = await yt.artist(String(f.id), { light: true });
        // Chaîne sans auditeurs ni titres populaires (ex. un homonyme qui publie des sons IA) : on vérifie le vrai
        if (!a.listeners && !a.topTracks?.length) {
          const real = await realArtist(f, a.name || f.name);
          if (real) {
            moved[f.id] = { id: real.id, name: real.name, thumb: real.thumb || null };
            f = { ...f, id: real.id, known: null };
            a = await yt.artist(real.id, { light: true });
          }
        }
        const releases = [];
        for (const s of a.sections) {
          if (!/album|single|\bep\b/i.test(s.title)) continue;
          for (const it of s.items) if (it.type === 'album' && !releases.some((r) => r.id === it.id)) releases.push(it);
        }
        current[f.id] = releases.map((r) => r.id);
        if (a.thumb) thumbs[f.id] = a.thumb;
        const known = Array.isArray(f.known) ? f.known : current[f.id];
        for (const r of releases) out.push({ ...r, artist: { id: f.id, name: a.name || f.name }, isNew: !known.includes(r.id) });
      } catch (e) {
        console.warn('releases', f.name, e.message);
      }
    }),
  );
  // Spotify : sorties du jour avec leur date exacte (YouTube Music les affiche parfois en retard). Une sortie
  // récente absente de la liste YouTube est retrouvée sur YouTube Music (jouable) ; les autres reçoivent leur date.
  const recent = Date.now() - 45 * 86400e3;
  const queue = follows.slice();
  await Promise.all(Array.from({ length: 6 }, async () => {
    for (let f; (f = queue.shift()); ) {
      let sp = [];
      try {
        sp = await spotifyLatest(String(f.name || ''));
      } catch {
        continue;
      }
      const mine = out.filter((r) => r.artist.id === f.id);
      for (const s of sp) {
        const same = mine.find((r) => norm(r.title) === norm(s.name));
        if (same) {
          same.date ||= s.date;
          continue;
        }
        if (!s.date || Date.parse(s.date) < recent) continue;
        try {
          const { items } = await yt.search(`${f.name} ${s.name}`, 'album');
          const hit = (items || []).find((it) => it.type === 'album' && norm(it.title) === norm(s.name));
          if (!hit || out.some((r) => r.id === hit.id)) continue;
          const known = Array.isArray(f.known) ? f.known : current[f.id] || [];
          (current[f.id] ||= []).push(hit.id);
          out.push({ ...hit, year: s.date.slice(0, 4), date: s.date, kind: s.type === 'single' ? 'Single' : s.type === 'ep' ? 'EP' : hit.kind || 'Album', thumb: hit.thumb || s.cover, artist: { id: f.id, name: f.name }, isNew: !known.includes(hit.id) });
        } catch {}
      }
    }
  }));
  const when = (r) => (r.date ? Date.parse(r.date) : (Number(r.year) || 0) ? Date.UTC(Number(r.year), 0, 1) : 0);
  out.sort((x, y) => (y.isNew - x.isNew) || when(y) - when(x));
  res.json({ moved,  releases: out, newCount: out.filter((r) => r.isNew).length, current, thumbs });
}));

// Clés API Spotify (gratuites, developer.spotify.com) : permettent d'importer les dates d'ajout et les grandes playlists.
// Stockées uniquement sur ce PC, dans config.json.
app.post('/api/config/spotify', wrap(async (req, res) => {
  const clientId = String(req.body.clientId || '').trim();
  const clientSecret = String(req.body.clientSecret || '').trim();
  if (!clientId && !clientSecret) {
    delete cfg.spotifyClientId;
    delete cfg.spotifyClientSecret;
  } else {
    const ok = await spotifyApiToken({ spotifyClientId: clientId, spotifyClientSecret: clientSecret }, true);
    if (!ok) return res.status(400).json({ error: 'Clés refusées par Spotify : vérifie le Client ID et le Client Secret.' });
    Object.assign(cfg, { spotifyClientId: clientId, spotifyClientSecret: clientSecret });
  }
  fs.writeFileSync(path.join(ROOT, 'config.json'), JSON.stringify(cfg, null, 2));
  res.json({ ok: true, spotifyApi: !!cfg.spotifyClientId });
}));

// Assistant IA (Gemini). La clé est stockée uniquement sur ce PC, dans config.json.
app.post('/api/config/gemini', wrap(async (req, res) => {
  const key = String(req.body.key || '').trim();
  if (!key) {
    delete cfg.geminiApiKey;
    delete cfg.geminiModel;
  } else {
    let model;
    try {
      model = await pickModel(key);
    } catch (e) {
      return res.status(400).json({ error: e.message });
    }
    Object.assign(cfg, { geminiApiKey: key, geminiModel: model });
  }
  fs.writeFileSync(path.join(ROOT, 'config.json'), JSON.stringify(cfg, null, 2));
  res.json({ ok: true, ai: !!cfg.geminiApiKey, model: cfg.geminiModel || null });
}));
// Analyses audio de l'automix (tempo, tonalité…), gardées sur ce PC pour ne pas recalculer
const ANALYSIS_FILE = path.join(ROOT, 'cache', 'analysis.json');
let analysis = {};
try {
  analysis = JSON.parse(fs.readFileSync(ANALYSIS_FILE, 'utf8'));
} catch {}
let analysisTimer = null;
app.get('/api/analysis', (req, res) => {
  const out = {};
  for (const id of String(req.query.ids || '').split(',').slice(0, 300)) if (analysis[id]) out[id] = analysis[id];
  res.json(out);
});
app.post('/api/analysis', (req, res) => {
  for (const [id, r] of Object.entries(req.body || {})) if (/^[\w-]{11}$/.test(id) && r && typeof r === 'object') analysis[id] = r;
  clearTimeout(analysisTimer);
  analysisTimer = setTimeout(() => {
    fs.mkdirSync(path.dirname(ANALYSIS_FILE), { recursive: true });
    fs.writeFileSync(ANALYSIS_FILE, JSON.stringify(analysis));
  }, 2000);
  res.json({ ok: true });
});

// Mode soirée : un invité envoie un lien ou un texte, on renvoie le titre jouable correspondant
app.post('/api/resolve', wrap(async (req, res) => {
  const track = await resolveInput(req.body.input);
  if (!track) return res.status(404).json({ error: 'Titre introuvable' });
  res.json(track);
}));
app.post('/api/discover', wrap(async (req, res) => res.json(await discover(req.body || {}))));
// Assistant IA : clé de ce PC si elle existe, sinon le mini-serveur Cloudflare (clé secrète, jeton de l'appli vérifié)
const AI_WORKER = 'https://boombox-ai.boombox-matis.workers.dev';
app.post('/api/ai', wrap(async (req, res) => {
  const { idToken, ...body } = req.body || {};
  if (cfg.geminiApiKey) return res.json(await askAi(cfg, body));
  if (!idToken) throw new Error("L'assistant IA a besoin d'une connexion à Boombox : recharge la page.");
  const r = await fetch(AI_WORKER, { method: 'POST', headers: { 'content-type': 'application/json', authorization: `Bearer ${idToken}` }, body: JSON.stringify(body) });
  const data = await r.json().catch(() => ({}));
  if (!r.ok) return res.status(r.status).json({ error: data.error || `Assistant IA : erreur ${r.status}` });
  res.json(await resolveAiResult(data));
}));

// Import de playlists (Spotify, Deezer, YouTube, texte) : tâche en arrière-plan, le client suit la progression.
app.post('/api/import', (req, res) => {
  const input = String(req.body.input || '');
  if (!input.trim()) return res.status(400).json({ error: 'Rien à importer' });
  res.json(startImport(input, cfg, String(req.body.name || '').slice(0, 100)));
});
app.post('/api/match', (req, res) => {
  const items = Array.isArray(req.body.items) ? req.body.items.slice(0, 5000) : [];
  res.json(startMatch(items, req.body.kind === 'artist' ? 'artist' : 'track', { retry: !!req.body.retry }));
});
// Pré-téléchargement des titres likés (lecture instantanée, moins de requêtes à YouTube)
app.get('/api/predownload', (req, res) => res.json({ ...predownloadStatus(), ...(req.query.ids ? { ids: cachedIds() } : {}) }));
app.post('/api/predownload', (req, res) => res.json(predownload((Array.isArray(req.body.ids) ? req.body.ids : []).slice(0, 5000))));
// Lancement automatique avec Windows (Paramètres)
app.get('/api/autostart', (req, res) => res.json(autostartStatus()));
app.post('/api/autostart', async (req, res) => {
  try {
    res.json(await setAutostart(!!req.body.on, !!req.body.openWindow));
  } catch (e) {
    res.status(500).json({ error: e.message });
  }
});
// Concerts à venir des artistes suivis (données Spotify)
app.post('/api/concerts', (req, res) => {
  const names = (Array.isArray(req.body.names) ? req.body.names : []).map(String).slice(0, 500);
  res.json(concertsFor(names));
});
app.post('/api/sync', async (req, res) => {
  const url = String(req.body.url || '');
  if (!/^https?:\/\//.test(url)) return res.status(400).json({ error: 'Lien de playlist manquant' });
  try {
    res.json(await syncPlaylist({ url, seen: Array.isArray(req.body.seen) ? req.body.seen : null, have: Array.isArray(req.body.have) ? req.body.have.slice(0, 5000) : [] }, cfg));
  } catch (e) {
    res.status(502).json({ error: e.message });
  }
});
app.get('/api/import/:job', (req, res) => {
  const j = getJob(req.params.job);
  if (!j) return res.status(404).end();
  res.json(j);
});

app.use('/api', (req, res) => res.status(404).json({ error: 'Route inconnue' }));
app.get(/.*/, (req, res) => res.sendFile(path.join(ROOT, 'public', 'index.html')));

const server = http.createServer(app);
// Boombox déjà lancé (icône près de l'horloge + démarrage avec Windows) : ce 2e serveur s'arrête sans erreur,
// le premier continue de servir (avant : erreur « EADDRINUSE » et un serveur à moitié démarré)
server.on('error', (e) => {
  if (e?.code !== 'EADDRINUSE') throw e;
  console.log(`  Boombox tourne déjà sur le port ${PORT} : ce lancement s'arrête.`);
  process.exit(0);
});
server.listen(PORT, '0.0.0.0', () => {
  console.log(`\n  ♫ Boombox est lancé`);
  console.log(`  Sur ce PC :        http://localhost:${PORT}`);
  for (const u of lanUrls()) console.log(`  Sur ton téléphone : ${u}  (même Wi-Fi)`);
  console.log(`  Lecture audio directe (yt-dlp) : ${ytDlpPath ? 'activée' : 'non installée → lecteur YouTube intégré'}\n`);
  relay.startTunnel(PORT, lanUrls);
  relay.announce().catch(() => {});
  startAutoUpdate();
  // Musiques du PC lues dès le départ : les sons des playlists déjà présents sont reconnus sans téléchargement
  setTimeout(() => local.scan().catch(() => {}), 3000);
});
