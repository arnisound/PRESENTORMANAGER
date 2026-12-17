<p align="center"><img src="public/brand/logo-512.png" width="220" alt="PresenThor"></p>

# PresenThor

**by [arnisoundtools.com](https://arnisoundtools.com)**

Logiciel de diffusion pour événements : il gère sur grand écran les présentations PowerPoint, vidéos, images, visioconférences, sondages et questions du public. Il pilote plusieurs sorties vidéo et ne coupe pas l'image entre deux médias.

Il fonctionne de trois façons, à partir du même code :

| Mode | Usage |
|---|---|
| **App Mac / PC** (Electron) | Régie sur l'ordinateur de diffusion. Chaque sortie s'ouvre en plein écran sur l'écran physique choisi. |
| **Réseau local** | Les autres appareils du réseau (téléphones, PC d'écrans déportés) se connectent à la régie. |
| **En ligne** | Serveur hébergé (Docker). Le public vote depuis Internet. Accès régie protégé par code PIN. |

## Fonctions

L'interface fonctionne comme une table de mixage vidéo : une **grille de calques (lignes) et de colonnes**. Chaque case contient un clip, et tous les calques actifs sont mélangés en temps réel.

- **Grille de clips** :
  - un clic sur une vignette déclenche le clip sur son calque ;
  - un clic sur un en-tête de colonne déclenche toute la colonne (les calques sans clip dans la colonne sont vidés) ;
  - touches 1 à 9 pour les colonnes ;
  - glisser-déposer pour déplacer (Alt pour copier) ;
  - clic droit pour les options.
- **Caméras PTZ** : pan, tilt, zoom, mise au point, position de repos et 8 préréglages nommés, depuis les propriétés du clip ou l'onglet « PTZ » (détachable, utilisable sur tablette). Joystick à la souris ou au doigt (plus loin = plus vite), zoom à ressort, flèches du clavier. Commande par le NDI (BirdDog, PTZOptics, Panasonic, Avonic, NDI|HX…) ou par VISCA sur IP (UDP 52381, UDP 1259, TCP 5678). La caméra s'arrête d'elle-même si la liaison avec la régie se coupe.
- **Affichage de la régie** : barre de séparation à glisser entre la grille et le bas, bouton « Agrandir », taille des vignettes réglable ou « Ajuster » (toutes les colonnes visibles), moniteurs PGM + Aperçu toujours entiers, ou un seul des deux au choix. Ces réglages sont mémorisés sur chaque poste.
- **Calques** (X vider, B masquer, S solo) : opacité, mode de fusion (normal, ajout, écran, produit, incrustation…), son en dB, transition propre au calque (fondu enchaîné, passage par le noir ou une couleur, glissement, zoom, volet, cut ; durée, courbe, fondu croisé du son), position / échelle / rotation, effets, masques (ovale, cercle, coins arrondis, losange).
- **Clips** : présentations PowerPoint / Keynote / PDF, vidéos, images, sons, pages web / visio, caméras et cartes d'acquisition, sources NDI, textes, couleurs, QR codes, sondages, questions du public, scènes. Chaque clip a ses propres réglages :
  - fin de lecture : boucle, une fois, clip suivant, ou vider le calque ;
  - vitesse (modifiable en pleine lecture, sans saut d'image) et niveau sonore en dB (0 dB par défaut, jusqu'à +12 dB de gain pour les fichiers trop faibles) ;
  - cadrage, position, effets et masque.
- **Lecture vidéo fluide** : chaque sortie se cale une seule fois (lancement, pause, déplacement), puis lit librement, comme un lecteur classique. Il n'y a aucune variation de vitesse, donc pas de son haché. La boucle est sans couture, et la plage de lecture est gérée image par image. Les écrans de contrôle lisent une version légère, une image fixe, ou rien (au choix).
- **Audio** :
  - carte son par défaut et carte son par sortie (plusieurs sorties sur des cartes différentes) ;
  - pré-écoute au casque dans la régie ;
  - son général (master en dB) et coupure de tout le son, directement en haut de la régie.
- **Vidéos lourdes (4K, HEVC, ProRes…)** : à l'import, ffmpeg (fourni avec l'app) analyse la vidéo, calcule sa vignette et crée une version allégée pour les écrans de la régie. Les sorties gardent le fichier d'origine. Le bouton **⚡ Optimiser** réencode en H.264 (lisible partout, même résolution), et **⚡ 1080p** crée une version beaucoup plus légère. Le clip bascule tout seul sur la nouvelle version.
- **Timeline des vidéos et des sons** (onglet *Clip*) :
  - point de départ et de fin, à glisser, à saisir, ou à marquer à la position actuelle ;
  - fondu d'entrée et de sortie (image et son) ;
  - boucle entre ces deux points ;
  - tête de lecture en direct, et clic dans la barre pour se déplacer.
- **Rogner** : en haut, en bas, à gauche et à droite (bordures, bandes noires, barres de titre). Deux modes : « Découper » (l'image reste en place) ou « Recadrer et agrandir ». Options : adoucir les bords, lier haut/bas ou gauche/droite.
- **Incrustation (fond vert / bleu / couleur au choix)** sur les vidéos, images, caméras, NDI, invités et fenêtres. Le calcul se fait en temps réel sur la carte graphique, avec pipette, similarité, adoucissement et anti-débordement.
- **Curseurs précis** : case de saisie exacte, molette (Maj = ×10), Maj pendant le glissé pour le réglage fin, double-clic sur le libellé = valeur par défaut.
- **Préférences → Réseau** : réseaux accessibles (Wi-Fi, Ethernet, VPN… avec leur adresse) et bouton « Rafraîchir » après avoir changé de Wi-Fi ou branché un câble, accès Internet, choix de l'adresse mise dans les QR codes (iPad, télécommande, vote, invités), adresse publique, STUN/TURN de la visio, adresses NDI à interroger, OSC et jeton de l'API.
- **Projets** (📁 Projets dans l'en-tête, ou Fichier → Nouveau projet ⌘/Ctrl+N, Projets… ⌘/Ctrl+O dans l'app) : chaque projet a son dossier avec ses médias, clips, conducteur, bandeaux et sauvegardes. Nouveau projet (reprend les écrans, les réglages et le logo de l'entreprise, sans les médias), ouvrir, dupliquer, renommer, supprimer (corbeille), importer un paquet .presenthor comme nouveau projet. Les réglages de la machine (cartes son, réseau, NDI, OSC, langue…) suivent d'un projet à l'autre ; ouvrir un projet ne met rien à l'antenne.
- **Rognage partout** : chaque clip (vidéo, image, caméra, couleur, titre, scène…) et chaque calque entier se rognent par côté, avec bords adoucis, côtés liés et mode « recadrer et agrandir ».
- **Encadrement des clips** (propriétés du clip → Encadrement) : modèles prêts (fin blanc, épais couleur, arrondi ombré, double, dégradé, néon, photo avec passe-partout, écran TV) puis couleur(s), épaisseur, arrondi, ombre, passe-partout et étiquette (nom de l'intervenant). Le cadre suit l'image réellement visible (sans les bandes noires, après rognage) et garde la même finesse sur une incrustation réduite.
- **Panneaux détachables** (↗ dans la barre d'onglets) : Public et visio, Direct, Sorties… s'ouvrent dans une fenêtre séparée, à placer sur un autre écran ou en plein écran (⛶). Dans l'app Mac/PC, la régie et les panneaux retrouvent leur place et leur taille au lancement suivant ; le menu **Fenêtre** liste les panneaux, les ramène tous sur l'écran de la régie (⌘/Ctrl+Alt+0) et ramène d'elle-même une fenêtre restée sur un écran débranché.
- **Régie sur iPad / tablette** : bouton 📱 de l'en-tête (ou onglet Infos) → QR code à scanner avec l'appareil photo. La régie complète s'ouvre sur la tablette (même réseau Wi-Fi), utilisable au doigt : appui long = clic droit, l'écran ne se met pas en veille. « Sur l'écran d'accueil » l'ouvre en plein écran comme une app.
- **Effets** (temps réel) : luminosité, contraste, saturation, teinte, flou, noir & blanc, sépia, négatif, miroirs. Ils se glissent sur un calque ou un clip.
- **Effets live au tempo (BPM)** : stroboscope, flash, couleurs en boucle, pulsation, secousse, noir & blanc et négatif au temps. Tempo réglé au clavier, ±1, ×2 / ÷2 ou en tapant (bouton TAP ou touche T), avec recalage du temps 1. Cadence de 1/4 de temps à 1 mesure, intensité réglable. Onglet **⚡ FX live** : pad pour toute la composition (clic = allumé / éteint, maintenu = seulement pendant l'appui) ; les bandeaux et habillages restent nets. Ces effets se posent aussi sur un seul calque, un clip ou un calque de scène. Pilotables en MIDI / OSC / API (`tap`, `bpm`, `livefx strobe`…). Toutes les sorties restent synchronisées.
- **Télécommande de présentation** : elle fait avancer la présentation à l'écran. Après la dernière diapo (ou sans présentation), elle passe à la colonne suivante.
- **Sans coupure** : chaque clip est préparé en arrière-plan avant d'être affiché, et la diapositive suivante est préchargée.
- **PowerPoint** :
  - **images + vidéos intégrées** (fonctionne partout). Conversion via LibreOffice, ou à défaut PowerPoint (Windows / Mac) ou Keynote (Mac) ;
  - **animations au clic sans PowerPoint** : les apparitions / disparitions de chaque clic (puces une par une, formes, images) sont rejouées avec leur effet (fondu, entrée, balayage, fractionner, cercle, zoom…), sans recharger la diapo ni couper ses vidéos ; les transitions entre diapos du fichier (fondu, poussée, balayage, zoom) sont aussi rejouées. Chaque clic de la télécommande joue l'étape suivante (réglable : *Préférences → Lecture*, ou « Images seules » dans le clip) ;
  - **PowerPoint natif** (app Mac / PC avec PowerPoint) : animations et transitions conservées.
- **Routage AUX** : chaque calque va dans la composition principale et/ou sur des écrans précis. Exemples : un logo seulement sur les écrans latéraux, un retour particulier pour la régie. Un clip peut aussi être envoyé seul sur une sortie (clic droit).
- **Pages web** (app Mac / PC) : vrai navigateur intégré. Pas de blocage d'intégration, et les connexions sont mémorisées. Une adresse sans `https://` est corrigée automatiquement.
- **Capture de fenêtre ou d'écran** (app Mac / PC) : n'importe quel logiciel de l'ordinateur devient une source (sélecteur avec aperçus). Le son de l'ordinateur est capturé sous Windows.
- **Visio intégrée (invités à distance)** :
  - un intervenant ouvre un lien dans son navigateur (caméra, micro, partage d'écran), sans rien installer ;
  - la régie voit son aperçu et le place dans la grille comme n'importe quelle source, image et son compris ;
  - elle lui renvoie le son de la salle (console, micro) et une image de retour (sortie, caméra) ;
  - sans image de retour, l'invité voit la diffusion recomposée chez lui.

  Les connexions sont directes (WebRTC). Serveurs STUN et TURN réglables.
- **Sorties** : chaque sortie affiche au choix :
  - la composition ;
  - la composition sans bandeau ;
  - la sortie AUX (uniquement les calques qui lui sont envoyés) ;
  - un calque seul ;
  - le retour présentateur (écran, diapo suivante, notes, chrono, messages) ;
  - le multiview (sortie + un moniteur par calque) ;
  - un clip fixe.

  Chaque sortie peut aussi utiliser le mapping et être publiée en NDI. Le mapping propose :
  - plusieurs zones, chacune avec sa source (composition, sans habillage, AUX, un calque seul, un clip fixe) ;
  - déformation 4 coins, avec un **cadenas** : tirer un coin met toute la zone à l'échelle en gardant son format ;
  - **grille de déformation** (de 3 × 3 à 9 × 9 points) pour tordre l'image sur une surface courbe ou un décor ;
  - **masques** dessinés point par point (cacher une partie, ou ne garder que l'intérieur), avec bord adouci ;
  - fondu de bord pour raccorder plusieurs projecteurs, mire de calage. Une forme impossible (coins croisés) est refusée : l'image ne disparaît jamais.
- **Plein écran des sorties** (app Mac / PC) : **Échap** ou double-clic dans la sortie pour revenir en fenêtre, **Ctrl+Alt+F** (⌘+Alt+F) depuis n'importe où, ou bouton dans l'onglet *Sorties*.
- **Public** : sondages en direct (QR code, résultats animés), nuage de mots, questions modérées.
- **Direct** : message au présentateur, bandeau nom / fonction, écran noir.
- **Conducteur façon QLab** (onglet *Conducteur*) : liste d'étapes (colonne, clip, diapo, bandeau, noir, son, chrono…) jouées une à une avec le gros bouton **GO** ou la barre espace (Maj+espace : revenir). Une étape peut enchaîner la suivante toute seule après un délai.
- **Bandeaux préparés** (onglet *Bandeaux*) : la liste des intervenants (nom, fonction, modèle et position propres si besoin) se saisit dans un tableau, se colle directement depuis Excel / Google Sheets ou s'importe en CSV (export aussi). Affichage d'un clic, Suivant / Précédent (touches L et Maj+L, K pour retirer), retrait automatique après N secondes au choix. Aussi au conducteur, en MIDI, OSC (`/presenthor/lt/next`, `/presenthor/lt/3`, `/presenthor/lt/off`) et HTTP (`/api/go/lt/…`).
- **Fondu général** (bouton ⇄ Fondu dans le bandeau, touche F) : impose un même fondu, de durée réglable (cut à 5 s), à tous les calques et à l'écran noir ; éteint, chaque calque garde sa propre transition.
- **Bandeaux animés** (*Préférences → Bandeau et habillage*) : six modèles (actualités, minimal, verre, carte, bande, néon) avec aperçu cliquable, logo de l'entreprise, animation d'entrée et de sortie.
- **Vumètres** : niveau de chaque calque et du master dans la régie, mesurés sur la sortie qui diffuse le son (crête, maintien, zone rouge).
- **Enregistrement et streaming du programme** (app Mac / PC, *Préférences → Enregistrement et streaming*) : boutons **● REC** et **◉ LIVE** dans le bandeau. L'image et le son de la sortie choisie sont encodés en H.264 + AAC : fichier MP4 (lisible même après un arrêt brutal) et/ou diffusion RTMP vers YouTube, Facebook, Vimeo, Twitch… en même temps. Durée, débit et alertes dans la régie ; reprise automatique après une coupure réseau. La clé de diffusion n'apparaît jamais dans le rapport de diagnostic.
- **Chronomètre réglable** : affiché toujours, seulement quand il tourne (par défaut) ou jamais ; à activer séparément sur la régie, le retour présentateur et la télécommande. Un clic sur le chrono de la régie ouvre son réglage rapide (durée, mode, départ, remise à zéro, affichage).
- **Préférences** (bouton ⚙), par thèmes :
  - lecture ;
  - régie et télécommande (anti-rebond, touches) ;
  - sorties et rendu (curseur, fond, anti-veille, qualité, préchargement) ;
  - bandeau ;
  - public ;
  - visio (lien invité, débit, STUN / TURN) ;
  - NDI (images par seconde, résolution) ;
  - commandes à distance ;
  - sauvegarde et restauration du show.
- **Télécommande smartphone** (`/remote/`) :
  - image de sortie (PGM) ;
  - diapo en cours et diapo suivante ;
  - notes du présentateur en grand (taille réglable A− / A+) ;
  - chrono et messages de la régie ;
  - boutons compacts : précédent, noir, suivant ;
  - reste allumée (anti-veille, y compris sur iPad) ;
  - se reconnecte d'elle-même ;
  - aucun appui perdu en cas de coupure ;
  - s'installe sur l'écran d'accueil.
- **Spout (Windows) / Syphon (Mac)** : case à cocher par sortie (onglet *Sorties*, à côté de NDI). L'image de la sortie est partagée avec les logiciels vidéo du même ordinateur (Resolume, OBS, MadMapper, TouchDesigner, Millumin…), même sans écran branché.
- **Français / English** (*Préférences → Système*) : toute l'interface (régie, préférences, sorties, télécommande, page de vote) passe en anglais ; les textes saisis (noms de clips, titres, notes, sondages) ne sont jamais traduits.
- **Mises à jour automatiques** : sous Windows, la nouvelle version se télécharge en arrière-plan et s'installe à la fermeture (ou tout de suite, sur demande) ; sur Mac, un bouton ⬆ dans le bandeau mène au téléchargement. Publication : changer `version` dans `package.json`, puis pousser un tag du même numéro (`v0.2.0`) — les installeurs sont publiés dans *Releases*.
- **Licences** : en attente (future boutique avec Supabase + Stripe). Le mécanisme de base existe (clés signées vérifiées hors ligne, `tools/license.mjs`) mais reste inactif : aucune clé publique n'est configurée, donc ni essai, ni filigrane, ni onglet Licence.
- **Personnalisation entreprise** : logo et nom de l'entreprise à côté de l'aperçu dans la régie, sur la télécommande, la page de vote et le retour présentateur (*Préférences → Entreprise*).
- **Fiabilité du spectacle** :
  - **vérification avant spectacle** (bouton ✓) : médias manquants ou en erreur, clips sans média, sources NDI absentes, écrans non connectés, son coupé, espace disque, sauvegardes, PIN ;
  - **mode spectacle** (🔒) : la préparation est verrouillée (pas de suppression ni de modification par erreur), le direct reste entièrement jouable (déclenchement, diapos, noir, niveaux) ;
  - **annuler / rétablir** (Ctrl/⌘+Z, Ctrl/⌘+Maj+Z) sur toute la préparation ;
  - **sauvegardes horodatées** automatiques (toutes les 5 min si le show a changé) et restauration en un clic ;
  - **paquet de spectacle** `.presenthor` : show + tous les médias dans un seul fichier, pour changer de machine ou archiver ;
  - **reprise après plantage** : le direct en cours est restauré au redémarrage, un show abîmé est récupéré depuis la dernière sauvegarde, une sortie qui plante ou se fige se recharge toute seule (app desktop).

- **Intégrations** (*Préférences → OSC, MIDI et timecode*) :
  - **OSC** (UDP) pour Companion / Stream Deck, QLab, consoles, TouchOSC : `/presenthor/next`, `/presenthor/column/3`, `/presenthor/clip/2/4`, `/presenthor/blackout 1`, `/presenthor/volume -6`… (mêmes commandes que l'API HTTP `/api/go/…`) ;
  - **MIDI** : apprentissage (touche, pad, fader, pédale) → suivant, colonne, clip, noir, opacité ou son d'un calque, master, chrono… ;
  - **timecode MTC** (MIDI) ou **LTC** (entrée audio) avec déclenchements à des temps précis, affiché dans la régie ;
  - **moniteur de performance** (onglet Infos) : charge du serveur, fluidité, saccades et images perdues de chaque écran, alerte si un écran public rame ;
  - **rapport de diagnostic** à joindre à une demande d'assistance (système, médias, écrans, réglages sans secrets, journal d'erreurs).

## Démarrer

```bash
npm install
```

App desktop :

```bash
npm run desktop
```

Mode serveur (réseau local ou en ligne) :

```bash
npm start
```

Ouvrez ensuite `http://localhost:4517/control/` pour la régie. Sur chaque ordinateur relié à un écran, ouvrez `http://<ip>:4517/output/` puis choisissez la sortie.

**Protéger la régie en ligne :**

```bash
PRESENTHOR_PIN=1234 npm start
```

Pour la conversion PowerPoint, installez [LibreOffice](https://www.libreoffice.org/). Sans LibreOffice, importez vos présentations au format PDF.

### Installeurs Mac / Windows

```bash
npm run dist:mac
```

```bash
npm run dist:win
```

Les installeurs sont produits dans `dist/`, avec l'icône PresenThor (`build/icon.png`, générée depuis `build/logo-source.webp`). Le `.dmg` doit être construit sur un Mac. Le `.exe` se construit de préférence sur Windows.

### En ligne avec Docker

```bash
docker build -t presenthor .
```

```bash
docker run -p 4517:4517 -v presenthor-data:/data -e PRESENTHOR_PIN=1234 presenthor
```

Placez un reverse-proxy HTTPS devant (WebSocket sur `/ws`). Renseignez l'URL publique dans *Réglages* : le QR code de vote pointera dessus.

### Prérequis selon les fonctions

| Fonction | Prérequis |
|---|---|
| Conversion PowerPoint en images | LibreOffice, ou à défaut PowerPoint (Windows / Mac) ou Keynote (Mac) ; sinon importer en PDF |
| PowerPoint natif (animations) | App Mac/PC + Microsoft PowerPoint installé sur la même machine. Mac : autoriser l'app dans *Confidentialité → Automatisation* et *Enregistrement de l'écran* |
| NDI | App Mac/PC. Le module NDI est compilé à l'installation (`npm install`) : Xcode Command Line Tools sur Mac, « Build Tools for Visual Studio » sur Windows |

Sans PowerPoint ou hors de l'app desktop, une présentation réglée en « natif » retombe automatiquement sur le rendu images.

## Commandes à distance (API HTTP)

PresenThor se pilote depuis un Stream Deck (Companion), un automate, un script ou une autre machine. Le jeton se trouve dans *Préférences → Commandes à distance*.

Déclencher une colonne :

```bash
curl "http://<ip>:4517/api/go/column/2?token=<jeton>"
```

Déclencher la colonne 4 du calque 3 :

```bash
curl "http://<ip>:4517/api/go/clip/3/4?token=<jeton>"
```

Envoyer n'importe quelle action de la régie :

```bash
curl -X POST "http://<ip>:4517/api/action" -H "X-Token: <jeton>" -H "content-type: application/json" -d '{"type":"comp.master","value":0.5}'
```

Autres commandes disponibles : `next`, `prev`, `blackout`, `clear`, `clear-layer/<calque>`, `opacity/<calque>/<0-1>`, `master/<0-1>`, `slide/<n>`, `message/<texte>`, et l'état complet sur `/api/status`. Un calque se désigne par son numéro ou son nom.

## Raccourcis régie

| Touche | Action |
|---|---|
| 1 … 9 | Déclencher la colonne |
| → / PageDown | Diapo suivante (puis colonne suivante) |
| ← / PageUp | Diapo précédente |
| B | Écran noir |
| Suppr | Retirer le clip sélectionné de sa case |
| Ctrl/⌘+Z · Ctrl/⌘+Maj+Z | Annuler · rétablir |
| Espace · Maj+Espace | GO du conducteur · étape précédente |
| L · Maj+L · K | Bandeau préparé suivant · précédent · retirer |
| F | Fondu général marche / arrêt |
| Ctrl+Alt+F (⌘+Alt+F) | Sortir toutes les sorties du plein écran |

## Architecture

```
server/        Serveur Node (Express + WebSocket) : état du show, médias, conversion
  store.js     État du show, actions, sondages, Q&R
  comp.js      Composition : calques × colonnes, déclenchement, lecture, télécommande
  media.js     Import, conversion PowerPoint→PDF, extraction des notes et des vidéos
  osc.js       Serveur OSC (UDP) → commandes /api/go
  diag.js      Moniteur de performance, journal, rapport de diagnostic
  safety.js    Annuler / rétablir, mode spectacle, sauvegardes, paquet .presenthor, vérification
  pptx-anim.js Animations au clic : chronologie du .pptx, copie « une page par clic », transitions
  ndi.js       Découverte des sources NDI
public/
  shared/      Moteur de rendu sans coupure, composition (calques mélangés), mapping, client temps réel
  control/     Régie
  output/      Sorties (programme, présentateur, multiview…)
  remote/      Télécommande smartphone
  vote/        Page publique (votes, questions)
electron/      App Mac/PC : serveur embarqué, sorties plein écran par écran physique,
               réception NDI (preload), publication NDI (ndi-out), pilote PowerPoint (ppt),
               enregistrement / streaming du programme avec ffmpeg (recorder)
test/          Tests de la logique de régie et du mapping (npm test)
```

PresenThor — © arnisoundtools.com. NDI® est une marque déposée de Vizrt NDI AB.
