# Blindtest

Le blindtest entre amis : un code à 4 lettres, des équipes, un buzzer, et des musiques YouTube dont les joueurs ne voient jamais le titre.

## Jouer

1. **Prépare une liste** dans « Mes listes de musiques » : colle des liens YouTube ou une playlist. Le titre et l'artiste se remplissent tout seuls. Vérifie-les, et choisis où démarre chaque extrait.
   Des listes toutes prêtes, par thème, s'ajoutent en un clic depuis la même page.
   Pour jouer sans animateur, envoie le lien d'invitation de cette page à tes amis : chacun prépare sa liste. En créant la partie, coche-les toutes : l'appli pioche autant dans chacune.
2. **Crée une partie** et choisis :
   - *Un animateur* : les joueurs buzzent, répondent à voix haute, et l'animateur donne les points.
   - *Personne* : chacun écrit sa réponse, l'appli corrige (fautes de frappe tolérées) et enchaîne les morceaux. Au choix, tous ceux qui trouvent marquent, ou seulement le premier. Bonus : 1 point si titre et artiste sont donnés dans la même réponse, 1 point au premier qui a tout trouvé.
   - Le son sort de l'appareil principal, ou de chaque téléphone si vous jouez à distance.
3. **Les amis rejoignent** avec le QR code ou le code de la partie, et choisissent leur équipe.

L'animateur peut ouvrir « l'écran télé » pour afficher les scores en grand.

Bon à savoir :

- Une mauvaise réponse bloque l'équipe jusqu'à ce qu'une autre se trompe, ou jusqu'au morceau suivant.
- Les listes sont rangées sous un **code de groupe**. Quiconque connaît ce code peut les voir et les modifier.
- Une partie survit aux coupures et aux rechargements de page. Elle est effacée après 24 h sans activité.
- Raccourcis de l'animateur : espace pour lecture ou pause, flèche droite pour le morceau suivant.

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
| `public/listes-de-base.json` | Listes toutes prêtes |
| `public/js/youtube.js` | Lecteur YouTube calé sur l'horloge du serveur |

Limite connue : quand le son sort des téléphones, l'identifiant de la vidéo y est forcément envoyé. Un joueur qui fouille dans les outils du navigateur peut donc le retrouver.
