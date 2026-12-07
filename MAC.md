# Boombox sur Mac : le tuto

Boombox est une vraie appli Mac : sa propre fenêtre, son icône dans le Dock, ses menus.
**C'est gratuit, et il n'y a rien d'autre à installer** : pas de navigateur, pas de Node, rien.

**Ce qu'il faut :** macOS 12 (Monterey) ou plus récent, sur un Mac avec puce Apple (M1, M2, M3, M4…) ou Intel.
Pour vérifier : menu  → *À propos de ce Mac*.

---

## 1. Télécharger

👉 **[Télécharger Boombox-Mac.dmg](https://github.com/kwakwa-ratatouille/BoomBox/releases/latest/download/Boombox-Mac.dmg)** (environ 180 Mo)

> ⚠️ Prends bien **Boombox-Mac.dmg**. Les autres fichiers de la page GitHub ne sont pas pour Mac : le `.exe` est pour Windows, le `.ipa` pour iPhone, le `.apk` pour Android, et « Source code » contient le code brut, qui ne se lance pas.

## 2. Installer

1. Ouvre le fichier **Boombox-Mac.dmg** téléchargé (dans *Téléchargements*).
2. Dans la fenêtre qui s'ouvre, **glisse l'icône Boombox sur le dossier Applications**.
3. Tu peux ensuite éjecter le disque « Boombox » (dans le Finder, flèche ⏏ à côté de son nom).

Si tu avais déjà une ancienne version de Boombox, macOS te propose de la **remplacer** : accepte. Tes réglages sont conservés.

## 3. Première ouverture (une seule fois)

Boombox ne vient pas de l'App Store, donc macOS demande une confirmation **la première fois seulement**.

**Méthode normale :**
1. Ouvre le dossier **Applications**.
2. Fais un **clic droit** (ou ctrl + clic) sur **Boombox**, puis **Ouvrir**.
3. Dans la fenêtre d'avertissement, clique encore sur **Ouvrir**.

**Sur macOS 15 (Sequoia) ou plus récent**, si aucun bouton « Ouvrir » n'apparaît :
1. Clique sur **OK** (ou *Terminé*) dans l'avertissement.
2. Ouvre **Réglages Système → Confidentialité et sécurité**.
3. Descends tout en bas : à côté de « *Boombox a été bloqué* », clique sur **Ouvrir quand même**, puis confirme avec ton mot de passe ou Touch ID.

**Si macOS dit que « Boombox est endommagé et ne peut pas être ouvert »** (Boombox n'est pas abîmé : c'est une protection de macOS) :
1. Ouvre l'app **Terminal** (*Applications → Utilitaires → Terminal*, ou cmd + espace, puis tape « Terminal »).
2. Colle cette ligne, puis appuie sur **Entrée** :
   ```
   xattr -cr /Applications/Boombox.app
   ```
3. Ouvre Boombox normalement.

Ensuite, Boombox s'ouvre d'un simple clic, comme n'importe quelle appli.

## 4. Premier lancement

1. Le premier démarrage prend quelques secondes : Boombox s'installe dans ton dossier personnel.
2. **Connecte-toi** avec ton compte Boombox. La connexion Google s'ouvre dans ton navigateur habituel ; reviens ensuite dans Boombox.
3. **Lier ton téléphone** (facultatif) : *Paramètres → Lier mes appareils*, puis scanne le QR code avec ton téléphone.
4. Si macOS demande l'accès à la **caméra** (photo dans les conversations) ou au **micro** (recherche vocale), accepte si tu veux utiliser ces fonctions.

## 5. Au quotidien

| Je veux… | Comment |
|---|---|
| Ouvrir Boombox | Clic sur l'icône dans le **Dock** ou dans **Applications** |
| Garder l'icône dans le Dock | Clic droit sur l'icône du Dock → *Options* → *Garder dans le Dock* |
| Fermer la fenêtre | cmd + W (la musique et Boombox continuent) |
| Quitter l'appli | cmd + Q |
| Tout arrêter (y compris le serveur pour le téléphone) | *Paramètres → Quitter Boombox* |
| Lancer Boombox au démarrage du Mac | *Paramètres → Lancer Boombox au démarrage de l'ordinateur* |
| Plein écran | cmd + ctrl + F |
| Recharger si l'affichage bug | cmd + R |

Les sons téléchargés vont dans **Musique → Boombox** (modifiable dans les Paramètres), et les exports de fichiers dans **Téléchargements**.

## 6. Mises à jour

**Automatiques** : Boombox se met à jour tout seul en arrière-plan, jamais pendant que tu écoutes. Tu n'as rien à faire.

## 7. En cas de problème

- **La fenêtre reste sur « Démarrage de Boombox… »** : quitte Boombox (cmd + Q), attends 5 secondes, puis rouvre-le.
- **Ça freeze ou une page reste blanche** : appuie sur cmd + R.
- **Ça ne marche toujours pas** : envoie une capture d'écran et le fichier journal. Pour le trouver, ouvre le Finder, fais *Aller → Aller au dossier* (cmd + maj + G), colle ce chemin puis appuie sur Entrée :
  ```
  ~/Library/Application Support/Boombox/serveur.log
  ```

## Désinstaller

1. Paramètres → **Quitter Boombox**.
2. Mets **Boombox** (dans Applications) à la corbeille.
3. Facultatif, pour tout effacer : supprime le dossier `~/Library/Application Support/Boombox` (même méthode que pour le journal ci-dessus).
