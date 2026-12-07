#!/bin/bash
# Serveur de Boombox sur Mac (Boombox.app/Contents/Resources/boombox-server.sh), lancé par l'appli (scripts/mac/main.swift).
# - Copie l'appli dans ~/Library/Application Support/Boombox/app à la 1re ouverture et après chaque mise à jour
#   (le .app reste intact ; bibliothèque locale, réglages et config.json sont conservés).
# - Démarre le serveur en arrière-plan (relancé s'il s'arrête) et attend qu'il réponde.
BUNDLE="$(cd "$(dirname "$0")/../.." && pwd)"
SRC="$BUNDLE/Contents/Resources/app"
SUPPORT="$HOME/Library/Application Support/Boombox"
ROOT="$SUPPORT/app"
URL="http://localhost:8787"
LOG="$SUPPORT/serveur.log"
mkdir -p "$SUPPORT"

up() { curl -s -m 2 -o /dev/null "http://127.0.0.1:8787/api/status"; }

# Installation / mise à jour des fichiers (version différente de celle copiée)
if [ ! -f "$ROOT/pc-version.json" ] || ! cmp -s "$SRC/pc-version.json" "$ROOT/pc-version.json"; then
  if up; then curl -s -m 2 -X POST "http://127.0.0.1:8787/api/quit" >/dev/null; pkill -f "$ROOT/server/index.js"; sleep 1; fi
  mkdir -p "$ROOT"
  # public/ est mis à jour en ligne : on ne remplace que si la version du .app est plus récente (rsync -u)
  rsync -a --delete --exclude '/data/' --exclude '/cache/' --exclude '/bin/' --exclude '/config.json' --exclude '/public/' --exclude '/pc-version.json' --exclude '/arch/' --exclude '/node/' "$SRC/" "$ROOT/"
  rsync -a -u "$SRC/public/" "$ROOT/public/"
  # Node et cloudflared selon le processeur (Apple Silicon ou Intel) ; yt-dlp est universel
  A=$([ "$(uname -m)" = arm64 ] && echo arm64 || echo x64)
  mkdir -p "$ROOT/bin" "$ROOT/node/bin"
  cp -f "$SRC/arch/$A/node" "$ROOT/node/bin/node"
  cp -f "$SRC/arch/$A/cloudflared" "$SRC/bin/yt-dlp" "$ROOT/bin/" 2>/dev/null
  rm -rf "$ROOT/arch"
  chmod +x "$ROOT/node/bin/node" "$ROOT/bin/"* 2>/dev/null
  xattr -dr com.apple.quarantine "$ROOT" 2>/dev/null
  cp -f "$SRC/pc-version.json" "$ROOT/pc-version.json"
fi
# Emplacement du .app : la mise à jour automatique le remplace (server/pc-update.js)
echo "$BUNDLE" > "$ROOT/app-path.txt"

if ! up; then
  # Serveur surveillé : relancé s'il s'arrête (sauf « Quitter », qui écrit cache/quit)
  rm -f "$ROOT/cache/quit"
  (
    cd "$ROOT" || exit 1
    n=0
    while [ ! -f "$ROOT/cache/quit" ] && [ $n -lt 20 ]; do
      "$ROOT/node/bin/node" "$ROOT/server/index.js" >>"$LOG" 2>&1
      n=$((n + 1)); sleep 2
    done
  ) </dev/null >/dev/null 2>&1 &
  disown
  for _ in $(seq 1 60); do up && break; sleep 0.5; done
  up || "$ROOT/node/bin/node" "$ROOT/server/report.js" "Le serveur ne demarre pas" lanceur-mac >/dev/null 2>&1
fi

exit 0
