<div align="center">

# WikiCards

Jeu web de cartes à collectionner basé sur les articles réels de Wikipédia en français, développé avec React, Vite et Node.js.

[![React 19](https://img.shields.io/badge/React-19-61DAFB?style=flat-square&logo=react&logoColor=black)](#architecture)
[![Vite 8](https://img.shields.io/badge/Vite-8-646CFF?style=flat-square&logo=vite&logoColor=white)](#architecture)
[![Tailwind CSS v4](https://img.shields.io/badge/Tailwind_CSS-v4-06B6D4?style=flat-square&logo=tailwindcss&logoColor=white)](#architecture)
[![Node.js 24](https://img.shields.io/badge/Node.js-24-339933?style=flat-square&logo=nodedotjs&logoColor=white)](#architecture)
[![SQLite WAL](https://img.shields.io/badge/SQLite-node:sqlite-003B57?style=flat-square&logo=sqlite&logoColor=white)](#architecture)
[![Docker](https://img.shields.io/badge/Docker-Alpine-2496ED?style=flat-square&logo=docker&logoColor=white)](#déploiement)
[![Licence MIT](https://img.shields.io/badge/Licence-MIT-4a6e4f?style=flat-square)](./LICENSE)

[Captures](#captures) | [Fonctionnalités](#fonctionnalités) | [Architecture](#architecture) | [Installation](#installation) | [Déploiement](#déploiement)

</div>

---

## Présentation

**WikiCards** est une application web qui transforme les articles de Wikipédia FR en cartes à collectionner, dans une interface inspirée du thème MediaWiki Vector 2022.

Les articles sont tirés en direct depuis l'API Wikipédia. La rareté de chaque carte est calculée à partir de son nombre réel de visites sur les 30 derniers jours via l'API Wikimedia Pageviews.

## Captures

<table>
  <tr>
    <td align="center" width="50%">
      <img src="docs/screenshots/booster.jpg" alt="Ouverture de booster" />
      <br />
      <strong>Ouverture de booster</strong>
    </td>
    <td align="center" width="50%">
      <img src="docs/screenshots/classeur.jpg" alt="Classeur de cartes" />
      <br />
      <strong>Classeur de cartes</strong>
    </td>
  </tr>
  <tr>
    <td align="center" width="50%">
      <img src="docs/screenshots/profil.png" alt="Profil et étagères" />
      <br />
      <strong>Profil et étagères</strong>
    </td>
    <td align="center" width="50%">
      <img src="docs/screenshots/stats-history.png" alt="Historique des statistiques" />
      <br />
      <strong>Historique des statistiques</strong>
    </td>
  </tr>
</table>

## Fonctionnalités

- **Boosters et tirages en direct** : ouverture de sachets de 6 cartes préchargés en file d'attente, avec boosters gratuits rechargés toutes les 12h, boosters offerts aléatoires, booster Iconique et boosters saisonniers (Printemps, Été, Halloween, Noël).
- **Classeur et recyclage** : filtrage par rareté, thème (6 catégories encyclopédiques), doublons, favoris et cartes GIF animées (valeur de recyclage x3).
- **WikiSino** : trois mini-jeux intégrés - *Upgrader* (fusion vers la rareté supérieure), *Plus ou Moins* (paris sur le nombre de vues avec multiplicateurs) et *Quitte ou Double* (1 à 8 cartes avec malus progressif anti-farm).
- **Marché aux enchères** : ventes en achat immédiat ou enchères de 24h avec prolongation automatique (+5 min) sur offre de dernière minute.
- **Social et échanges** : annuaire des joueurs, consultation des profils et échanges directs de cartes (jusqu'à 4 cartes par camp) exécutés en transaction atomique.
- **Profil et suivi** : score global, 12 statistiques suivies sous forme de courbes (`1J`, `1S`, `1M`, `TOUT`), avatar issu de la collection et jusqu'à 4 étagères personnalisables.
- **Comptes sans mot de passe** : connexion via code unique (`WIKI-XXXX-XXXX`), identifiant public anonymisé (`PUB-XXXXXXXX`) exposé aux autres joueurs, mode clair/sombre synchronisé et effets sonores générés via Web Audio API.

### Raretés

| Rareté | Code | Vues (30 jours) | Taux | Recyclage |
| :--- | :---: | :--- | :---: | :---: |
| Commun | `C` | < 50 | 52 % | 10 ₩ |
| Peu Commun | `PC` | 50 - 249 | 30 % | 35 ₩ |
| Rare | `R` | 250 - 999 | 12 % | 125 ₩ |
| Super Rare | `SR` | 1 000 - 4 999 | 4,2 % | 420 ₩ |
| Ultra Rare | `UR` | 5 000 - 19 999 | 1,5 % | 710 ₩ |
| Légendaire | `L` | 20 000+ | 0,3 % | 2 100 ₩ |

## Architecture

```mermaid
flowchart LR
    Client["Client SPA<br/>React 19 + Vite 8 + Tailwind v4<br/>Web Audio API + LocalStorage"]
    Server["Serveur HTTP Node.js 24<br/>API /api/* + CSP / CSRF + Gzip<br/>Rate-limiting + Cache Pageviews"]
    DB[("SQLite (node:sqlite WAL)<br/>data/wikicards.db")]
    Wiki["APIs Wikimedia<br/>fr.wikipedia.org + Pageviews"]

    Client <-->|"HTTP JSON"| Server
    Client -->|"Tirages & résumés"| Wiki
    Server <-->|"Transactions ACID"| DB
    Server -->|"Batch Pageviews (cache 24h)"| Wiki
```

- **Frontend** : React 19, Vite 8, Tailwind CSS v4, Framer Motion, Lucide React, Canvas Confetti.
- **Backend** : serveur HTTP natif Node.js 24 (`server.js` + `server/apiHandler.js`) sans framework tiers.
- **Stockage** : SQLite natif (`node:sqlite`, mode WAL) dans `data/wikicards.db` avec verrouillage FIFO et transactions atomiques.
- **Routes API** : `/api/users`, `/api/market`, `/api/trades`, `/api/pageviews`, `/api/pageviews/batch`, `/api/health`.

```text
WikiCards/
├── server.js                 # Serveur de production (SPA + API + CSP)
├── server/
│   ├── apiHandler.js         # Routeur /api/*, sécurité CSRF/Origin, Gzip
│   ├── routes/               # users, market, trades, pageviews
│   └── utils/                # Persistance SQLite WAL et validation
├── src/
│   ├── components/           # booster, card, casino, market, profile, social
│   ├── config/               # Raretés, casino, thèmes, score, métriques
│   ├── hooks/                # Logique métier et synchronisation compte
│   ├── services/             # API Wikipédia, stockage client, audio Web Audio
│   └── utils/                # Historique des statistiques et formatage
├── data/                     # Base SQLite locale et secret serveur
├── docs/screenshots/         # Captures d'écran
└── Dockerfile                # Build multi-stage node:24-alpine
```

## Installation

Prérequis : **Node.js 24+** (requis pour `node:sqlite`).

```bash
git clone https://github.com/El1si0n/WikiCards.git
cd WikiCards
npm install
npm run dev
```

Application disponible sur `http://localhost:5173`.

Scripts disponibles :

```bash
npm run dev      # Développement (Vite + API locale)
npm run build    # Compilation production dans dist/
npm start        # Serveur Node.js de production (port 3000)
npm run lint     # Analyse statique avec oxlint
```

## Déploiement

Le `Dockerfile` multi-stage basé sur `node:24-alpine` fonctionne sur `x86_64` et `ARM64` (Raspberry Pi, Coolify).

```bash
docker build -t wikicards .
docker run -d \
  -p 3000:3000 \
  -v wikicards_data:/app/data \
  --name wikicards \
  --restart unless-stopped \
  wikicards
```

Montez un volume persistant sur `/app/data` pour conserver `wikicards.db` et `.server_secret` entre les redéploiements. Healthcheck disponible sur `/healthz` et `/api/health`.

Variables d'environnement optionnelles :

| Variable | Défaut | Rôle |
| :--- | :--- | :--- |
| `PORT` | `3000` | Port HTTP d'écoute |
| `HOST` | `0.0.0.0` | Interface réseau |
| `DATA_DIR` | `/app/data` (Docker) / `./data` | Dossier de persistance SQLite |
| `PUBLIC_ID_SECRET` | généré dans `.server_secret` | Clé de dérivation des identifiants `PUB-XXXXXXXX` |
| `TRUST_PROXY` | `false` | Active la lecture des en-têtes proxy (`CF-Connecting-IP`, `X-Forwarded-For`) |

## Contribuer & Licence

Les retours, signalements de bugs et Pull Requests sont les bienvenus (voir [CONTRIBUTING.md](./CONTRIBUTING.md)).

- Code source distribué sous licence [MIT](./LICENSE) - [El1si0n](https://github.com/El1si0n).
- Textes et illustrations issus de [Wikipédia en français](https://fr.wikipedia.org) sous licences [CC BY-SA 4.0](https://creativecommons.org/licenses/by-sa/4.0/) et [GFDL](https://www.gnu.org/licenses/fdl-1.3.html).
- *Wikipédia* est une marque déposée de la [Wikimedia Foundation](https://wikimediafoundation.org/). Ce projet est indépendant et non affilié à la Wikimedia Foundation.
