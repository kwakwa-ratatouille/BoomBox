# Prompt : recréer Boombox de A à Z

> À coller dans Claude Code, dans un dossier vide. Travaille **phase par phase** : un seul prompt ne peut pas tout
> produire d'un coup. Après chaque phase, teste, puis dis « phase suivante ».

---

## Rôle et objectif

Tu es un développeur senior full-stack. Construis **Boombox**, un lecteur de musique personnel inspiré de l'ergonomie de Spotify
(sans reprendre son nom, son logo ni ses visuels). La musique vient de YouTube / YouTube Music. Les playlists, les likes et l'historique
sont synchronisés entre le PC, le web, un iPhone (installé via SideStore, sans App Store) et Android (APK). L'interface est en
**français**, sombre, rapide, et doit rester fluide même avec des playlists de plus de 5 000 titres.

Règles de travail :
- Dis-moi **avant** de coder ce qui est impossible, risqué ou dépend d'une clé ou d'un compte externe. Ne le découvre pas après coup.
- Pas de framework front : du **JavaScript vanilla en modules ES**, du HTML et du CSS. Le back est en Node.js (ESM).
- Aucun secret dans le dépôt. Les clés vont dans `config.json`, qui est ignoré par git, avec un `config.example.json` versionné.
- Code découpé en modules courts, nommés par domaine (`player.js`, `views-social.js`…).
- À la fin de chaque phase, donne la commande pour tester et la liste de ce qui reste.

## Architecture

```
BoomBox/
  server/            API Node/Express (port 8787) : recherche, flux audio, paroles, imports, IA, relais
  public/            interface web (index.html, css, js/*.js en modules ES)
  mobile/            local-api.js = même API que server/, exécutée DANS le téléphone ; shims ; plugin natif
  scripts/           build-mobile.mjs, publish-web.mjs, vendor.mjs, installeur Windows (Inno Setup), tray.ps1
  .github/workflows/mobile.yml   compilation IPA + APK sur GitHub Actions + source SideStore
  firebase.json, firestore.rules
```

- **Serveur PC** : Express 5 et `youtubei.js` (recherche, infos, flux audio, avec `bgutils-js` pour le PoToken), plus
  `music-metadata` pour les fichiers locaux. Il tourne en tâche de fond avec une icône dans la barre des tâches, un démarrage
  automatique et un installeur `.exe`.
- **Mobile** : Capacitor 6 (app, filesystem, local-notifications, network, share) plus un plugin natif maison `boombox-native`
  (lecture en veille, contrôles sur l'écran verrouillé). L'API locale `mobile/local-api.js` est empaquetée par **esbuild** dans
  `public/js/local-api.bundle.js`. L'appli marche donc **PC éteint**. Le front appelle `/api/...` ; sur mobile, ces appels sont
  interceptés et servis par le bundle local.
- **Synchronisation** : Firebase Firestore (profils, playlists, likes, historique, social), avec un cache local en cas de
  connexion perdue. **Firebase Hosting** sert l'interface et la page invité du mode soirée.
- **Mises à jour sans réinstaller** : `npm run publish:web` envoie l'interface sur Hosting avec un numéro de version
  `AAAA.MMJJ.HHmm`. Au démarrage, le téléphone télécharge la nouvelle interface et l'active à l'ouverture suivante. Si une version
  plante deux fois au démarrage, l'appli **revient** automatiquement à la précédente. Un rebuild natif n'est nécessaire que si un
  plugin change.
- **CI** : `mobile.yml` compile l'IPA sur un runner macOS (sans signature, avec `NSCameraUsageDescription` et le mode audio en
  arrière-plan) et l'APK. Elle publie une Release qui contient `Boombox.ipa`, `Boombox.apk` et `source.json` (source SideStore).
  L'appli connaît son numéro de build pour activer ou masquer les fonctions qui dépendent du natif.

## Fonctionnalités (par module)

**Lecture (`player.js`, `automix.js`, `analyzer-worker.js`)**
- Deux éléments audio pour un fondu enchaîné réglable de 0 à 12 s, une vitesse de lecture et un égaliseur ou filtres Web Audio.
- Automix : un Web Worker analyse le tempo, les temps forts, la tonalité (notation Camelot), le volume et l'outro. Il propose un
  aléatoire harmonique et des transitions calées sur le temps fort, avec ajustement du tempo, échange des basses et volumes égalisés.
  Une rampe de vitesse ne doit **jamais** déborder sur le titre suivant : chaque fondu porte un identifiant de génération, et un
  `load()` annule tout.
- Sur mobile, le titre est **téléchargé en blob avant d'être joué**, et le suivant est préchargé. Résultat : démarrage immédiat,
  avance rapide instantanée, lecture hors ligne.
- File d'attente réordonnable, mini-lecteur flottant, lecture en arrière-plan, maintien de l'écran allumé, réveil musical, minuteur.

**Bibliothèque et interface (`views.js`, `components.js`, `ui.js`, `state.js`, `app.js`)**
- Disposition à la Spotify : barre latérale, vue centrale, panneau droit redimensionnable (paroles et file), lecteur en bas.
- **Listes virtuelles** : seules les lignes visibles sont dans le DOM, avec un petit tampon. La hauteur totale est fixe, avec des
  lignes squelettes pendant le chargement. La barre de défilement reste stable et son curseur fait au moins 64 px.
- Historique propre à l'appli (boutons précédent et suivant, retour Android) qui restaure la position de défilement. Il ne doit
  jamais recharger l'appli.
- Dossiers de playlists, like automatique des titres ajoutés, « Ne plus proposer », couleur d'accent, gestes mobiles (glisser à
  droite pour la file, à gauche pour ajouter à une playlist, appui long pour le menu).
- Pages d'artiste : top 10 avec nombre d'écoutes et auditeurs mensuels.
- Profils avec photo, page publique et code à 4 chiffres. Un code oublié se réinitialise en tapant six fois « 4 ».

**Paroles (`lyrics.js`, `server/lyrics.js`)** : plusieurs sources (lrclib, NetEase, YouTube Music, lyrics.ovh), synchronisées,
avec un mode karaoké plein écran compact sur PC.

**Import et données** : CSV (Exportify, TuneMyMusic, Soundiiz, Excel ; séparateur `,` ou `;`, tout encodage), plusieurs fichiers
ou un `.zip`, données Spotify (likes, abonnements, historique d'écoute). Liens Spotify, Deezer, YouTube et Apple Music, qui sont
résolus en titres YouTube (`resolve.js`). Fichiers locaux du PC. SoundCloud.

**Découverte et IA** : nouveaux artistes et titres par style ou « pour toi », Mix du jour, playlist de l'année. Assistant IA
(Gemini, avec clé dans `config.json`) qui agit sur la bibliothèque, et commande vocale.

**Statistiques** : récap complet (minutes, écoutes, évolution, heures et jours d'écoute, séries, tops, découvertes), récap annuel
animé façon « Wrapped », classements et comparaison des goûts avec un ami (« blend », « jumeaux »).

**Social (`social.js`, `views-social.js`)** : amis, chat avec stickers en pixel art, GIF, images et **photo prise directement**
(webcam sur PC ; `capture` sur mobile, à n'activer sur iOS qu'à partir du build qui déclare l'appareil photo). Partage de
playlists par code, stories, statut Discord.

**Mode soirée / jam (`party.js`, `relay.js`)** : QR code vers une page invité sans compte. Les invités ajoutent des titres par
recherche ou par lien, et un écran plein écran sert pour la télé. Un relais via l'hôte permet aux invités de participer en 4G.

**Hors ligne (`offline.js`)** : télécharger une playlist ou les likes, avec limite d'espace, cache LRU intelligent et option
« Wi-Fi uniquement ».

**Extras** : mode voiture et TV, thèmes et événements saisonniers avec icônes en pixel art, visite guidée, signalement de bugs,
récupération après plantage, lien PC vers mobile par QR `boombox://`, alerte deux jours avant l'expiration SideStore.

## Phases de construction

1. **Socle** : serveur Express, recherche et flux YouTube, interface avec lecteur, une playlist locale. Test : rechercher et
   écouter un titre.
2. **Bibliothèque** : playlists, likes, file d'attente, listes virtuelles, historique de navigation, design complet.
3. **Firebase** : profils, synchronisation, règles Firestore, Hosting.
4. **Lecture avancée** : fondu, automix avec son worker, paroles et karaoké.
5. **Imports, découverte, IA, statistiques et Wrapped.**
6. **Social et mode soirée.**
7. **Mobile** : API locale avec esbuild, Capacitor, plugin natif, hors ligne, préchargement en blob, workflow GitHub Actions,
   source SideStore, mises à jour web avec retour automatique en arrière.
8. **Finitions** : installeur Windows, barre des tâches, mode voiture et TV, thèmes, visite guidée, performances (profilage du
   défilement et de la mémoire).

## Commandes attendues

```
npm start              # serveur PC
npm run dev            # serveur avec rechargement automatique
npm run build:mobile   # bundle de l'API locale et synchronisation Capacitor
npm run publish:web    # déploie l'interface (mise à jour des téléphones)
```

## Contraintes et limites à rappeler

- YouTube change souvent son fonctionnement interne : isole tout ce qui touche à YouTube dans `yt.js` et `stream.js`, avec des
  replis en cas d'échec.
- iOS sans compte développeur payant : l'appli est réinstallée tous les 7 jours via SideStore. Les nouvelles permissions natives
  nécessitent un nouveau build.
- Le dépôt doit être public pour que SideStore télécharge l'IPA. Il ne doit donc contenir **aucune clé**.
- Demande-moi confirmation avant toute action publique : publication web, push, Release.
