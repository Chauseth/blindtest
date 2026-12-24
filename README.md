# Blindtest

Le blindtest entre amis : un code à 4 lettres, des équipes, un buzzer, et des musiques YouTube dont les joueurs ne voient jamais le titre.

## Jouer

1. **Partie rapide** permet de choisir un thème, le nombre de morceaux et les équipes. La correction est automatique.
2. **Partie personnalisée** permet de jouer au buzzer avec un animateur ou de saisir les réponses sur son téléphone. Choisis l’écran commun ou les téléphones pour diffuser le son.
3. **Mode Soirée** enchaîne de deux à dix manches avec des thèmes et des règles différents. Le code, le mode d’animation et le classement restent les mêmes. Une vidéo ne revient pas deux fois dans la soirée. Deux sélections qui se recoupent peuvent raccourcir une manche.
4. **Mes listes** regroupe les créations du groupe. Les personnes qui connaissent le code du groupe peuvent les consulter et les modifier. Le catalogue intégré est séparé. Seuls les thèmes et leurs tailles sont affichés, y compris pour les anciennes copies intégrées.
5. Les amis rejoignent avec le QR code ou le code à quatre lettres. Les joueurs sans équipe sont répartis au départ. En cours de jeu, les nouveaux arrivants doivent choisir une équipe.

En mode automatique, seul le créateur pilote la partie. Les joueurs peuvent contester une de leurs dix dernières propositions pendant la révélation. Le créateur peut accorder les points manquants, sans bonus. Ces propositions sont effacées au changement de morceau.

Les variantes de réponse sont séparées par un point-virgule dans l’éditeur. Pour les fichiers CSV, utilise le modèle produit par l’export. La fin de l’extrait limite la durée du morceau. Le contrôle des vidéos utilise les métadonnées et ne garantit pas la lecture sur chaque appareil.

Les parties sont conservées pendant 24 heures après la dernière activité. Si tous les joueurs se déconnectent, le créateur peut reprendre au retour. Raccourcis de l’animateur : espace pour lecture ou pause, flèche droite pour le morceau suivant.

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
| `src/listes-de-base.json` | Sélections intégrées, côté serveur |
| `public/js/youtube.js` | Lecteur YouTube calé sur l'horloge du serveur |

Limite connue : quand le son sort des téléphones, l'identifiant de la vidéo y est forcément envoyé. Un joueur qui fouille dans les outils du navigateur peut donc le retrouver.
