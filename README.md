# ⭐ Star vs Paparazzi

Jeu coop 3D asymétrique jouable dans le navigateur (PC + mobile).
Un joueur incarne la **Star**, les autres sont les **Paparazzi**.

## 🆕 v5 : nouvelles maps + etages

**Nouvelles maps (remplacent Plage / Musee / Cinema)**
- 🎭 **Theatre** : parterre avec scene/rideau, colonnes doreees, lustres suspendus, et un **balcon** (2e etage) accessible par deux escaliers symetriques.
- 🟨 **Backrooms** : dedale de cloisons genere proceduralement, neons qui clignotent/grillent, barils et cartons au sol, et une **mezzanine/conduit** dans un coin, accessible par un escalier metallique.
- 🎪 **Atrium (FNAF)** : hall façon parc d'attraction avec bornes d'arcade, pots de plantes et barils decoratifs, et une **passerelle en hauteur** accessible par un escalier central.

**Etages et collisions**
- Chaque map peut avoir plusieurs zones de hauteur differente (rez-de-chaussee + etage). Le joueur (et les PNG) suit automatiquement la hauteur du sol/escalier sous ses pieds - montee/descente fluides, sans pouvoir traverser un sol, un plafond ou un mur.
- Les zones en hauteur sont **isolees physiquement** : impossible d'y acceder autrement que par leur escalier (murs bas qui ne bloquent qu'au rez-de-chaussee, garde-corps qui ne bloquent qu'a hauteur d'etage).
- Tous les elements de decor poses au sol avec collision (pots de fleurs, barils, cartons, colonnes...) bloquent desormais physiquement les PNG et les joueurs - impossible de les traverser.
- Eclairage propre a chaque map (lustres chaleureux au theatre, neons blafards aux Backrooms, verriere/neons d'arcade a l'atrium).

**Lobby**
- Bouton 📋 "Copier" a cote du code de la salle, pour le partager plus facilement.

## 🆕 Nouveautés v2
- Choix manuel de la Star dans le lobby (liste des pseudos + option "Aléatoire"), tirage au sort animé si aléatoire.
- Bouton "Forcer les commandes tactiles" dans le menu (utile si un appareil hybride n'est pas détecté automatiquement).
- Écran de révélation de rôle animé au démarrage de chaque partie.
- La Star porte une couronne dorée (masquée pendant le déguisement).
- Caméra en deux temps : un appui ouvre le viseur (+ un appareil photo 3D visible sur le personnage), un second appui déclenche la vraie capture.
- La photo envoyée à la Star est une vraie image (capture d'écran compressée), pas juste une notification.
- Musée : 3 salles reliées par des portes, avec tableaux, colonnes et socles.
- Cinéma : hall d'entrée avec guichet "TICKETS", salle de projection, et balcon (2e étage) relié par une rampe.
- Plage : mer, ligne d'écume, transats, parasols et immeubles en bord de mer.
- IA des PNG repensée : évitement des murs, virages progressifs (pas de rotation à 90°), déplacement en légers zigzags, pauses pour "regarder" les points d'intérêt (tableaux, guichet, écran...), et zones de forte affluence autour de ces points.
- Vitesse des PNG alignée sur la vitesse de déplacement des joueurs.

## 🆕 v4 : bugs corriges + foule + nouveaux pouvoirs

**Bugs corriges**
- Cercle jaune fantome au milieu de l'ecran mobile : supprime (c'etait le "knob" residuel de la zone de regard).
- Foule autour d'un PNG tue par erreur : la Star peut desormais y circuler mais est fortement ralentie (au lieu d'etre totalement bloquee).

**Foule**
- Jusqu'a 150 PNG, avec apparence unique (teint de peau, cheveux, couleur de vetements, taille) par individu.
- Apparition progressive en debut de partie (formation echelonnee, pas tout d'un coup).
- La Star est ralentie quand elle traverse une zone dense de PNG (proportionnel au nombre de PNG autour d'elle).
- Foule dense (jusqu'a ~90 figurants) qui se rassemble autour d'un PNG tue par erreur, assez pour y cacher visuellement le Paparazzi.

**Nouveaux pouvoirs**
- Star : ❓ Interroger (3 utilisations par defaut) - vise un PNG/joueur proche pour savoir si c'est le Paparazzi.
- Star : 🧊 Freeze (10s, 1 utilisation par defaut) - immobilise tout le monde (joueurs + PNG) sauf elle.
- Paparazzi : 💣 Fumigene (2 par defaut) - nuage de fumee qui obscurcit l'ecran de quiconque (PNG y compris visuellement, mais concretement l'effet s'applique a la vue de tout joueur) se trouve a moins de 5m.
- Tous les compteurs sont configurables dans les parametres de la salle (hote uniquement).

**Touches personnalisables (PC)**
- Bouton "⌨️ Configurer les touches" sur l'ecran d'accueil : reassigne chaque action (deplacement, sprint, sniper, deguisement, camera, photo, interroger, freeze, fumigene).
- Sauvegarde automatiquement dans le navigateur (localStorage) pour les parties suivantes.

## 🛠️ Correctifs v3
- **Bug tactile critique corrigé** : la zone de "regard" (drag pour tourner la camera) recouvrait tout le bas de l'ecran et empechait de toucher le joystick de déplacement ET les boutons d'action. Elle est maintenant limitée à la partie haute de l'écran, au-dessus du joystick et des boutons.
- Maps agrandies (musée et cinéma notamment).
- Cinéma repensé : hall d'entrée avec guichet "TICKETS", puis 3 salles de projection distinctes (chacune avec son écran et ses rangées de sièges). Le 2e étage/balcon a été retiré.
- Les PNG sont maintenant assignés à une salle/zone précise et n'essaient plus de rejoindre des points inaccessibles derrière des murs (ce qui les faisait "buter" bêtement contre les cloisons).

## 🎮 Règles rapides
- **Paparazzi** : maintenir 📷 pour viser, relâcher pour prendre la photo (recharge 10s par défaut). Chaque photo réussie de la Star est envoyée à la Star.
- **Star** : 🏃 Courir, 🎯 Sniper (viser + cliquer/taper pour tirer), 🎭 Déguisement (prend le skin des PNG pendant X secondes).
  - Tuer un Paparazzi = 1 point. Tuer un PNG par erreur = zone bloquée 30s autour du corps ; 3 PNG tués = défaite.
- Le lobby fonctionne comme "Mocha Chameleon" : maintenez le cercle central pour tenter de devenir la Star, sinon tirage aléatoire.

## 🗂️ Structure du projet
```
project/
  server/index.js     -> serveur Node.js + Socket.io (logique de jeu autoritaire)
  public/              -> client (HTML/CSS/JS + Three.js via CDN)
  render.yaml          -> config de déploiement Render
  package.json
```

## ▶️ Lancer en local
```bash
npm install
npm start
```
Puis ouvre http://localhost:3000 (ouvre plusieurs onglets/appareils pour tester le multijoueur).

## 🚀 Déployer sur GitHub + Render

1. **Créer le dépôt GitHub**
   ```bash
   git init
   git add .
   git commit -m "Star vs Paparazzi - v1"
   git branch -M main
   git remote add origin https://github.com/<ton-pseudo>/star-vs-paparazzi.git
   git push -u origin main
   ```

2. **Déployer sur Render**
   - Va sur [render.com](https://render.com) → **New +** → **Web Service**
   - Connecte ton dépôt GitHub
   - Render détecte automatiquement `render.yaml` (Build: `npm install`, Start: `npm start`)
   - Clique sur **Deploy** — ton jeu sera accessible sur une URL du type `https://star-vs-paparazzi.onrender.com`

3. **Partager** l'URL à tes amis, chacun crée ou rejoint une salle avec un code à 5 caractères.

## ⚠️ Limites connues (v1)
- Les positions des PNG sont calculées de façon déterministe (même seed envoyée à tous les clients) plutôt que synchronisées en réseau, pour économiser la bande passante.
- La détection "photo réussie" (Star visible dans le cadre) et le tir au sniper sont calculés côté client puis validés simplement côté serveur (pas de simulation physique serveur complète) — suffisant pour une v1 coopérative entre amis, mais pas anti-triche.
- Pas de son, pas de lobby vocal, pas de système de comptes — à ajouter si besoin.

## 🔧 Prochaines améliorations possibles
- Mini-carte pour la Star
- Sons (déclic d'appareil photo, tir sniper, ambiance par map)
- Système de skins/cosmétiques
- Historique des parties / classement
