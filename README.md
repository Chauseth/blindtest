# Blindtest

Le blindtest entre amis : un code à 4 lettres, des équipes, un buzzer, et des musiques YouTube dont les joueurs ne voient jamais le titre.

## Jouer

Trois façons de jouer :

- **Animateur** : les joueurs buzzent, l’animateur écoute la réponse et donne les points.
- **Buzzer automatique** : le premier qui buzze coupe la musique et répond, au micro ou au clavier. La correction est automatique.
- **Réponses libres** : tout le monde écrit en même temps, avec correction automatique.

1. **Partie rapide** permet de choisir un thème, le nombre de morceaux et les équipes. La correction est automatique.
2. **Partie personnalisée** permet de jouer au buzzer avec un animateur ou de saisir les réponses sur son téléphone. Choisis l’écran commun, une télé ou les téléphones pour diffuser le son.
3. **Mode Soirée** enchaîne de deux à dix manches avec des thèmes et des règles différents. Le code, les équipes et le classement restent les mêmes. Sans animateur, chaque manche se joue au choix en réponses libres ou au buzzer automatique. Une vidéo ne revient pas deux fois dans la soirée. Deux sélections qui se recoupent peuvent raccourcir une manche.
4. **Mes listes** regroupe les créations du groupe. Les personnes qui connaissent le code du groupe peuvent les consulter et les modifier. Le catalogue intégré est séparé. Seuls les thèmes et leurs tailles sont affichés, y compris pour les anciennes copies intégrées.
5. Les amis rejoignent avec le QR code ou le code à quatre lettres. Les joueurs sans équipe sont répartis au départ. En cours de jeu, les nouveaux arrivants doivent choisir une équipe.
6. À la fin, **Rejouer** relance la partie avec d’autres morceaux des mêmes catégories. **Changer les catégories** (ou **Changer les manches** en soirée) en choisit d’autres, avec le même code, les mêmes joueurs et les mêmes équipes. Seul le créateur peut le faire, à la fin ou dans la salle d’attente. Les morceaux déjà entendus ne reviennent que s’il n’y en a plus d’autres.

En mode automatique, chaque joueur peut voter pour passer un morceau, avec une confirmation. La réponse s’affiche quand plus de la moitié des joueurs connectés sont d’accord, et la musique continue en attendant. Dès le premier vote, un bandeau prévient les autres joueurs et l’écran commun, et permet de voter ou de refuser. Un vote peut être retiré, et ne vaut que pour le morceau en cours. Le reste de la partie est piloté par le créateur seul. Il peut mettre en pause pendant l’extrait ou sur l’écran de la réponse, pour retarder le morceau suivant. Sur l’écran de la réponse, « Laisser tourner la vidéo » la laisse continuer sans limite, jusqu’à ce qu’il choisisse « Morceau suivant ». Après la révélation, tout le monde voit les réponses du morceau et peut en contester une, la sienne ou celle d’un autre. Le créateur tranche dans les deux sens : compter une réponse refusée, ou refuser une réponse comptée. Il peut aussi corriger sans contestation. Les points du morceau sont alors recalculés pour tout le monde, bonus compris, dans l’ordre d’arrivée des réponses. Les dix dernières mauvaises réponses de chaque joueur sont gardées, et tout est effacé au changement de morceau.

Les variantes de réponse sont séparées par un point-virgule dans l’éditeur. Pour les fichiers CSV, utilise le modèle produit par l’export. La fin de l’extrait limite la durée du morceau. Le contrôle des vidéos utilise les métadonnées et ne garantit pas la lecture sur chaque appareil.

Les parties sont conservées pendant 24 heures après la dernière activité. Si tous les joueurs se déconnectent, le créateur peut reprendre au retour. Raccourcis de l’animateur : espace pour lecture ou pause, flèche droite pour le morceau suivant.

## Difficulté

Chaque morceau du catalogue a un niveau (`level` dans `src/listes-de-base.json`), estimé pour un groupe d’amis français : 1 incontournable, 2 connu, 3 pointu. Pour une catégorie de passionnés comme la K-pop, le niveau vise quelqu’un qui aime ce style. **Facile** ne garde que le niveau 1, **Normal** (par défaut) les niveaux 1 et 2, **Difficile** les niveaux 2 et 3, **Tout** ne trie rien. Le choix se fait à la création, et au moment de changer les catégories. En soirée, chaque manche a sa difficulté. Les listes du groupe ne sont pas classées et sont jouées en entier. Tout nouveau morceau du catalogue doit avoir un niveau. Pendant la partie, la difficulté du morceau est affichée à côté de sa catégorie.

## Buzzer automatique

Le joueur qui a buzzé a 15 secondes pour répondre (réglable de 5 à 30), avec une seule proposition par buzz. Ce temps n’est jamais pris sur l’extrait. Barème par défaut : 1 point pour le titre, 1 pour l’artiste, 3 pour les deux ensemble. Si une moitié seulement est trouvée, la musique reprend pour l’autre.

Après une erreur ou un temps écoulé, le joueur ou son équipe est bloqué 5 secondes, ou jusqu’à ce qu’une autre équipe se trompe. Personne n’est bloqué s’il n’y a pas d’autre équipe connectée. Un joueur déconnecté pendant son tour a 5 secondes pour revenir.

La dictée est facultative et utilise la reconnaissance vocale du navigateur, qui peut envoyer la voix à son fournisseur. Blindtest n’enregistre aucun son et ne reçoit que le texte validé. Sur ordinateur (Chrome, Edge et Firefox récents), le micro est autorisé une seule fois, puis gardé en sourdine entre deux réponses. Le joueur choisit l’appareil dans le salon ou entre deux buzz. Firefox télécharge d’abord un module de dictée, chargé dès le buzz avec le micro coupé. Une réponse qui sonne comme la bonne (« Winks » pour « Winx ») est acceptée, sauf en tolérance stricte. Sans reconnaissance vocale (Firefox sur Android par exemple), la réponse s’écrit au clavier.

## Jouer sur une télé en pilotant depuis son téléphone

1. Crée la partie sur ton téléphone et choisis **Sur une télé** à la question « Où écouter ? ».
2. Dans le navigateur de la télé, ouvre l’adresse du site suivie de `/tv`, puis entre le code à quatre lettres.
3. Ton téléphone affiche « Télé connectée » : lance la partie, mets en pause, passe et règle le volume de la télé depuis là.

La télé affiche la partie et joue la musique, sans aucune commande. Si plusieurs écrans sont ouverts, un seul joue le son. Si la télé se déconnecte, la partie se met en pause. Avec un animateur, le titre reste sur son téléphone.

## Signaler un extrait

Pendant le jeu ou la révélation, sélectionne « Signaler l’extrait », puis le motif. Le signalement ne modifie ni la lecture ni les scores. Le créateur voit les motifs en direct. Chaque participant peut signaler une fois par passage. Les motifs « Trop dur » et « Trop facile » donnent un avis sur la difficulté du morceau.

Les retours sur les créations du groupe sont disponibles dans « Mes listes de musiques » sous « Extraits signalés ». Le lien « Vérifier l’extrait » permet de retrouver la fiche. Les 150 derniers extraits distincts sont conservés par groupe jusqu’à leur traitement.

### Reprendre les morceaux signalés du catalogue

Pour une demande de maintenance après une soirée, lancer `node scripts/reports.mjs`. Cette commande rapproche les compteurs de production du catalogue local et classe les extraits par nombre de retours. Si le réseau local est indisponible, lire [les compteurs anonymes](https://blindtest.chauseth.workers.dev/api/catalog/reports) dans le navigateur, puis passer leur JSON à `node scripts/reports.mjs fichier.json`.

L’API publique renvoie uniquement des références et des compteurs par motif et sortie sonore. Les champs `silent`, `strange` et `timing` correspondent à « Pas de son », « Extrait étrange » et « Mauvais timing ». Les avis sur la difficulté sont comptés avec le niveau du morceau à ce moment-là : `hard-2` veut dire « Trop dur » pour un morceau de niveau 2, `easy-3` « Trop facile » pour un niveau 3. Ils ne sont pas rattachés à une sortie sonore. Les compteurs survivent à la suppression de la partie. Ils n’incluent ni code de groupe, ni pseudo, ni titre, ni lien vidéo.

Vérifier les fiches concernées dans `src/listes-de-base.json` avant toute correction. Pour la difficulté, la commande liste à part les morceaux `aReclasser`, avec le niveau proposé : il suffit de corriger `level`, et les avis donnés à l’ancien niveau ne comptent plus. Un même extrait peut apparaître dans plusieurs thèmes. Un changement de vidéo, de début ou de fin ouvre automatiquement une nouvelle série de compteurs. Pour une autre correction vérifiée, incrémenter `revision` sur la fiche. Les retours des anciennes versions sont comptés séparément. Ne pas écarter un retour sans vérification.

## Mettre en ligne (gratuit)

L'appli tourne sur l'offre gratuite de Cloudflare Workers :

1. Crée un compte sur [dash.cloudflare.com](https://dash.cloudflare.com/sign-up).
2. Dans **Workers & Pages**, crée une application en important ce dépôt GitHub.
3. Garde le nom `blindtest` et la commande de déploiement `npx wrangler deploy`, puis déploie.

Ensuite, chaque changement sur `master` est mis en ligne automatiquement.

## Développer

```bash
npm install
npm run dev        # http://localhost:8787
npm test           # règles du jeu et correction des réponses
npm run test:e2e   # parties complètes dans des navigateurs (Playwright requis, avec « npm run dev » lancé)
```

| Fichier | Rôle |
|---|---|
| `src/game.js` | Règles du jeu, sans réseau ni stockage |
| `src/worker.js` | API, parties en temps réel et listes (Durable Objects) |
| `public/js/` | Écrans joueur, animateur, télé et listes (Preact, sans étape de build) |
| `src/listes-de-base.json` | Sélections intégrées, côté serveur. Le champ `themes` range aussi un morceau dans d’autres catégories du catalogue |
| `public/js/themes.js` | Choix des catégories et des manches, à la création et entre deux parties |
| `public/js/buzz.js`, `public/js/speech.js` | Buzzer et son anneau, écrans du buzzer automatique, dictée du navigateur |
| `public/js/clip.js` | Chronomètre de l’extrait affiché autour du buzzer |
| `public/js/youtube.js` | Lecteur YouTube calé sur l'horloge du serveur : chargement en silence avant le départ, puis départ avancé du temps de démarrage mesuré sur l'appareil, puis recalage dès 0,15 s d'écart quand chacun écoute sur son appareil (testé dans `test/sync.test.js`) |
| `public/js/synchro.js`, `public/js/gap.js` | Preuve du son en partie (départ mesuré chez chacun, musique entendue au buzz) et réglage du retard d'un casque Bluetooth |

Limite connue : quand le son sort des téléphones, l'identifiant de la vidéo y est forcément envoyé. Un joueur qui fouille dans les outils du navigateur peut donc le retrouver.
