// Lancement de Boombox au démarrage de l'ordinateur. Option « ouvrir la fenêtre » : sinon seul le serveur démarre
// (l'appli est prête, le téléphone peut lire / télécommander, et un double-clic sur l'icône ouvre la fenêtre aussitôt).
// - Windows : un raccourci vers Boombox.cmd dans le dossier « Démarrage » de l'utilisateur ;
// - Mac : un agent de session (~/Library/LaunchAgents) qui lance Boombox.app (scripts/mac/Boombox).
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { execFile } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const ROOT = path.join(path.dirname(fileURLToPath(import.meta.url)), '..');
const startupDir = () => path.join(process.env.APPDATA || '', 'Microsoft', 'Windows', 'Start Menu', 'Programs', 'Startup');
const LINK = () => path.join(startupDir(), 'Boombox.lnk');
const PLIST = () => path.join(os.homedir(), 'Library', 'LaunchAgents', 'app.boombox.server.plist');
// Emplacement de Boombox.app, noté par le lanceur Mac à chaque ouverture
const macApp = () => {
  try {
    return fs.readFileSync(path.join(ROOT, 'app-path.txt'), 'utf8').trim();
  } catch {
    return '';
  }
};
const MAC = () => process.platform === 'darwin' && !!macApp();
const SUPPORTED = () => process.platform === 'win32' || MAC();
const STATE = () => path.join(ROOT, 'cache', 'autostart.json');

export function autostartStatus() {
  if (!SUPPORTED()) return { supported: false, on: false };
  const on = fs.existsSync(MAC() ? PLIST() : LINK());
  let openWindow = false;
  try {
    openWindow = on && fs.readFileSync(STATE(), 'utf8').includes('"openWindow":true');
  } catch {}
  return { supported: true, on, openWindow, os: MAC() ? 'mac' : 'win' };
}

const saveState = (openWindow) => {
  fs.mkdirSync(path.join(ROOT, 'cache'), { recursive: true });
  fs.writeFileSync(STATE(), JSON.stringify({ openWindow }));
};

export function setAutostart(on, openWindow = false) {
  return new Promise((resolve, reject) => {
    if (!SUPPORTED()) return reject(new Error('Disponible seulement sur Windows et Mac'));
    if (MAC()) {
      if (!on) {
        fs.rmSync(PLIST(), { force: true });
        return resolve(autostartStatus());
      }
      const esc = (s) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;');
      const args = [path.join(macApp(), 'Contents', 'MacOS', 'Boombox'), ...(openWindow ? [] : ['--serveur'])];
      fs.mkdirSync(path.dirname(PLIST()), { recursive: true });
      fs.writeFileSync(PLIST(), `<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0"><dict>
  <key>Label</key><string>app.boombox.server</string>
  <key>ProgramArguments</key><array>${args.map((a) => `<string>${esc(a)}</string>`).join('')}</array>
  <key>RunAtLoad</key><true/>
  <key>AbandonProcessGroup</key><true/>
</dict></plist>
`);
      saveState(openWindow);
      return resolve(autostartStatus());
    }
    if (!on) {
      fs.rmSync(LINK(), { force: true });
      return resolve(autostartStatus());
    }
    const target = path.join(ROOT, 'Boombox.cmd');
    const q = (s) => s.replace(/'/g, "''");
    const ps = `$s=(New-Object -ComObject WScript.Shell).CreateShortcut('${q(LINK())}');$s.TargetPath='${q(target)}';$s.Arguments='${openWindow ? '' : '/serveur'}';$s.WorkingDirectory='${q(ROOT)}';$s.WindowStyle=7;$s.IconLocation='${q(path.join(ROOT, 'resources', 'boombox.ico'))},0';$s.Description='Boombox';$s.Save()`;
    execFile('powershell', ['-NoProfile', '-Command', ps], { windowsHide: true }, (err) => {
      if (err) return reject(err);
      saveState(openWindow);
      resolve(autostartStatus());
    });
  });
}
