<div align="center">

# 🃏 WikiCards

### *L'encyclopédie libre que vous pouvez collectionner.*

**WikiCards** transforme les articles réels de **Wikipédia en français** en un jeu de cartes à collectionner (TCG) communautaire, fidèle à la charte officielle **MediaWiki Vector 2022**. Chaque carte tire sa rareté, sa finition holographique et sa valeur de son **audience réelle sur les 30 derniers jours**.

<p>
  <a href="https://react.dev/"><img src="https://img.shields.io/badge/React-19-61DAFB?style=for-the-badge&logo=react&logoColor=000" alt="React 19" /></a>
  <a href="https://vite.dev/"><img src="https://img.shields.io/badge/Vite-8-646CFF?style=for-the-badge&logo=vite&logoColor=fff" alt="Vite 8" /></a>
  <a href="https://tailwindcss.com/"><img src="https://img.shields.io/badge/Tailwind_CSS-v4-06B6D4?style=for-the-badge&logo=tailwindcss&logoColor=fff" alt="Tailwind CSS v4" /></a>
  <a href="https://nodejs.org/"><img src="https://img.shields.io/badge/Node.js-24_LTS-339933?style=for-the-badge&logo=nodedotjs&logoColor=fff" alt="Node.js 24" /></a>
  <a href="https://nodejs.org/api/sqlite.html"><img src="https://img.shields.io/badge/SQLite-Native_WAL-003B57?style=for-the-badge&logo=sqlite&logoColor=fff" alt="SQLite WAL" /></a>
  <a href="https://www.docker.com/"><img src="https://img.shields.io/badge/Docker-ARM64_%7C_AMD64-2496ED?style=for-the-badge&logo=docker&logoColor=fff" alt="Docker" /></a>
  <a href="https://fr.wikipedia.org/"><img src="https://img.shields.io/badge/Wikipédia_FR-Live_API-000000?style=for-the-badge&logo=wikipedia&logoColor=fff" alt="Wikipédia FR API" /></a>
</p>

<p>
  <a href="#-aperçu-visuel">Aperçu</a> •
  <a href="#-concept--gameplay">Gameplay</a> •
  <a href="#-raretés--boosters">Raretés &amp; Boosters</a> •
  <a href="#-le-wikisino">WikiSino</a> •
  <a href="#-architecture--schémas">Architecture</a> •
  <a href="#-référence-api">API</a> •
  <a href="#-installation--déploiement">Déploiement</a>
</p>

<br />

<img src="./docs/screenshots/booster.jpg" alt="WikiCards - Ouverture de Booster et Barème des Raretés" width="100%" />

</div>

---

> [!NOTE]
> **100 % en direct de Wikipédia FR** - Aucune base de cartes figée : chaque ouverture interroge l'API REST officielle de Wikipédia pour tirer de vrais articles et calcule leur rareté à partir des statistiques d'audience **Wikimedia Pageviews** sur 30 jours glissants.

---

## 📸 Aperçu Visuel

<table>
  <tr>
    <td width="50%" align="center">
      <img src="./docs/screenshots/booster.jpg" alt="Ouverture de booster 3D" width="100%" />
      <br />
      <sub><b>📦 Ouverture de Booster</b> - Sachet 3D interactif, effet <i>Walkout Glow</i> et barème des raretés en direct.</sub>
    </td>
    <td width="50%" align="center">
      <img src="./docs/screenshots/classeur.jpg" alt="Classeur de cartes Wikipédia" width="100%" />
      <br />
      <sub><b>📚 Classeur Encyclopédique</b> - Filtrage par rareté, thème, favoris, cartes GIF et recyclage sécurisé.</sub>
    </td>
  </tr>
  <tr>
    <td width="50%" align="center">
      <img src="./docs/screenshots/profil.png" alt="Profil joueur et étagères de collections" width="100%" />
      <br />
      <sub><b>👤 Profil &amp; Étagères</b> - Score d'accomplissement, 12 statistiques détaillées et jusqu'à 4 étagères personnalisées.</sub>
    </td>
    <td width="50%" align="center">
      <img src="./docs/screenshots/stats-history.png" alt="Historique boursier des statistiques" width="100%" />
      <br />
      <sub><b>📈 Suivi Historique</b> - Courbes d'évolution interactives style boursier sur <code>1J</code>, <code>1S</code>, <code>1M</code> et <code>TOUT</code>.</sub>
    </td>
  </tr>
</table>

---

## ✨ Concept & Gameplay

| Pilier | Ce qui rend WikiCards unique |
| :--- | :--- |
| 🌐 **Données réelles Wikipédia** | Articles tirés en direct (`fr.wikipedia.org`), résumés officiels, illustrations HD et lien direct vers l'article encyclopédique. |
| 📦 **Boosters 3D & Walkout Glow** | Sachet métallisé à déchirer, lueur colorée annonçant la meilleure rareté avant ouverture, révélation croissante et préchargement fluide en file d'attente. |
| 📚 **Classeur & 6 Grands Thèmes** | Classification automatique (*Sciences & Tech*, *Nature & Vivant*, *Géographie & Lieux*, *Histoire & Politique*, *Arts & Culture*, *Société & Sport*), favoris protégés et recyclage de doublons. |
| 🎰 **WikiSino (3 Mini-Jeux)** | **Upgrader** de rareté, **Plus ou Moins** à multiplicateurs croissants, et **Quitte ou Double** multi-roues (1 à 8 cartes simultanées) avec mécanisme anti-farm. |
| 🏛️ **Marché aux Enchères 24h** | Ventes directes (achat immédiat) ou enchères sur 24h avec **anti-sniping (+5 min)** si une offre tombe dans les 5 dernières minutes. |
| 🤝 **Social & Échanges P2P** | Annuaire des joueurs, consultation des profils et vitrines, et échanges asynchrones sécurisés (jusqu'à 4 cartes par camp) exécutés en transaction atomique. |
| 👤 **Étagères & Courbes Boursières** | Jusqu'à **4 étagères de 6 cartes** personnalisables, avatar issu de votre collection, score d'accomplissement global et graphiques temporels pour chaque statistique. |
| 🔊 **Audio Procédural Natif** | Synthétiseur temps réel **Web Audio API** (froissement, déchirure, glissement, roulette, fanfare) - **0 fichier MP3**, latence nulle. |
| 🌓 **Thème Vector 2022 Clair & Sombre** | Respect strict de la typographie et de l'ergonomie Wikipédia, avec mode sombre synchronisé sur votre compte. |

---

## 🎴 Raretés & Boosters

### Échelle des raretés (vues sur 30 jours glissants)

| Rareté | Code | Seuil d'audience (30j) | Taux indicatif | Recyclage | Recyclage GIF Métal (`×3`) | Score / carte | Habillage visuel |
| :--- | :---: | :--- | :---: | :---: | :---: | :---: | :--- |
| **Commun** | `C` | `< 50 vues` | **52 %** | `10 ₩` | `30 ₩` | `5 pts` | Émeraude pastel |
| **Peu Commun** | `PC` | `50 – 249 vues` | **30 %** | `35 ₩` | `105 ₩` | `20 pts` | Azur saphir |
| **Rare** | `R` | `250 – 999 vues` | **12 %** | `125 ₩` | `375 ₩` | `80 pts` | Améthyste lumineuse |
| **Super Rare** | `SR` | `1 000 – 4 999 vues` | **4,2 %** | `420 ₩` | `1 260 ₩` | `300 pts` | Rubis rosé + effet *foil* |
| **Ultra Rare** | `UR` | `5 000 – 19 999 vues` | **1,5 %** | `710 ₩` | `2 130 ₩` | `1 100 pts` | Ambre ardent + confettis |
| **Légendaire** | `L` | `20 000+ vues` | **0,3 %** | `2 100 ₩` | `6 300 ₩` | `4 000 pts` | Or 24k, onde solaire & éclat prismatique |

> [!TIP]
> **Cartes GIF Métal (`.gif`)** : Tout article illustré par un GIF animé obtient un habillage métallique holographique, une valeur de recyclage triplée (`×3`) et un bonus de `+50 pts` au score joueur.

### Catalogue des boosters & événements saisonniers

À chaque nouveau sachet, le jeu tire le type du prochain booster selon des probabilités dédiées :

| Type de Booster | Prix | Contenu | Apparition / Période | Particularité |
| :--- | :---: | :---: | :--- | :--- |
| **Booster Standard** | `200 ₩` | 6 cartes | Permanent *(2 gratuits / 12h)* | Tirage classique sur toute l'encyclopédie |
| **Booster Offert Surprise** | `0 ₩` | 6 cartes | **5 %** de chance à chaque tirage | Sachet offert sans consommer votre stock gratuit |
| **Booster Iconique** | `1 000 ₩` | 6 cartes | **0,5 %** de chance *(1 / 200)* | Sélection d'articles emblématiques à forte notoriété |
| **Booster de Printemps** | `320 ₩` | 12 cartes *(6 × 2)* | **15 mars – 15 avril** *(20 %)* | Chaque carte tirée est obtenue en double |
| **Booster Estival** | `20 ₩` | 6 cartes | **15 juil. – 15 août** *(20 %)* | Tarif spécial vacances à prix mini |
| **Booster d'Halloween** | `220 ₩` | 4 cartes | **15 oct. – 2 nov.** *(20 %)* | Aucune carte Commune (`C` exclue) |
| **Booster de Noël** | `220 ₩` | 8 cartes | **1er déc. – 31 déc.** *(20 %)* | +2 cartes bonus par sachet |

> [!NOTE]
> **Économie de départ** : Chaque nouveau compte débute avec **`3 000 ₩`** (Wikithunes), **2 boosters gratuits** rechargés toutes les **12 heures**, et une **bourse journalière de `550 ₩ / jour`**.

---

## 🎰 Le WikiSino

Le **WikiSino** réunit trois mini-jeux aux règles équilibrées et protégées contre les abus :

1. **🔄 L'Upgrader (`C → PC → R → SR → UR → L`)**
   Sacrifiez une ou plusieurs cartes d'une même rareté (et complétez éventuellement en Wikithunes) pour viser le palier supérieur sur une jauge circulaire de probabilité :
   | Palier | Chance / carte | Coût / +1 % | Plafond max |
   | :--- | :---: | :---: | :---: |
   | `C → PC` | `+25 %` | `1 ₩` | `95 %` |
   | `PC → R` | `+20 %` | `2 ₩` | `90 %` |
   | `R → SR` | `+14 %` | `10 ₩` | `85 %` |
   | `SR → UR` | `+12 %` | `38 ₩` | `80 %` |
   | `UR → L` | `+9 %` | `85 ₩` | `75 %` |

2. **📊 Le Plus ou Moins**
   Pariez en Wikithunes et devinez si l'article Wikipédia suivant cumule plus ou moins de visiteurs mensuels. Encaissez à tout moment ou prolongez votre série :
   `×1,5` (1) → `×2,1` (2) → `×2,9` (3) → `×4,0` (4) → `×5,5` (5) → `×7,5` (6) → `×10,2` (7) → `×14,0+` (8+).

3. **🎡 Le Quitte ou Double (1 à 8 cartes)**
   Engagez jusqu'à **8 cartes** simultanément, chacune dotée de sa propre roue animée à arrêt échelonné. Chances de base selon la rareté (`C: 58 %`, `PC: 55 %`, `R: 52 %`, `SR: 49 %`, `UR: 46 %`) avec un **système de fatigue anti-farm** progressif (plancher `12 %`) qui récupère automatiquement **1 palier toutes les 5 minutes**.

<details>
<summary><b>🧮 Formule détaillée du Score d'Accomplissement (anti-exploit)</b></summary>

<br />

Le score global affiché sur le profil et dans l'annuaire communautaire (`src/config/playerScore.js`) agrège l'ensemble des 12 métriques du joueur :

```text
Score = Raretés (C×5 + PC×20 + R×80 + SR×300 + UR×1100 + L×4000)
      + Cartes GIF Métal × 50
      + Articles uniques × 10
      + Total d'exemplaires × 1
      + floor(Wikithunes / 10) + floor(Valeur du classeur / 40)
      + Boosters ouverts × 10 + Cartes tirées × 1
      + max(0, Cartes gagnées − Cartes perdues) × 15
      + floor(max(0, Gains casino − Pertes casino) / 20)
      + Record série Plus ou Moins × 5
```

*Seuls les **bilans nets positifs** du casino sont comptabilisés afin d'empêcher tout farming artificiel de score.*

</details>

---

## 📐 Architecture & Schémas

### 1. Architecture Technique Globale

```mermaid
flowchart TB
    subgraph Client["🖥️ Client SPA — React 19 + Vite 8 + Tailwind v4"]
        UI["Interface Vector 2022<br/>Boosters • Classeur • WikiSino • Marché • Social • Profil"]
        Hooks["Custom Hooks métier<br/>État compte, file boosters, synchro anti-écrasement"]
        Audio["Web Audio API<br/>Synthèse procédurale temps réel"]
        Local["LocalStorage & Historique<br/>Cache session + snapshots 1J/1S/1M/TOUT"]
        UI --> Hooks
        UI --> Audio
        Hooks --> Local
    end

    subgraph Server["⚙️ Serveur Node.js 24 autonome (Zéro framework lourd)"]
        Sec["Sécurité HTTP<br/>CSP • Anti-CSRF/Origin • Rate-Limit • Gzip Async"]
        API["Routeur REST /api/*<br/>users • market • trades • pageviews • health"]
        Proxy["Proxy Pageviews multi-niveaux<br/>RAM (6h) → SQLite (24h) → Edge Cloudflare (24h)"]
        Sec --> API
        API --> Proxy
    end

    subgraph Data["💾 Persistance Locale (/app/data)"]
        DB[("SQLite Native (node:sqlite)<br/>data/wikicards.db — Mode WAL<br/>users • kv_store • pageviews_cache")]
        Secret["Secret Cryptographique<br/>data/.server_secret → PUB-XXXXXXXX"]
    end

    subgraph External["🌐 APIs Wikimedia"]
        WikiREST["MediaWiki & REST API<br/>fr.wikipedia.org"]
        Pageviews["Wikimedia Metrics API<br/>Pageviews 30j glissants"]
    end

    Hooks <-->|"HTTPS / JSON + Gzip"| Sec
    Hooks -->|"Tirage aléatoire & résumés"| WikiREST
    API <-->|"Transactions ACID"| DB
    API -.->|"Anonymisation codes"| Secret
    Proxy <--> DB
    Proxy -->|"Requêtes batch cachées"| Pageviews
```

### 2. Pipeline d'Ouverture d'un Booster

```mermaid
sequenceDiagram
    actor J as Joueur
    participant UI as BoosterOpening (Client)
    participant Wiki as Wikipédia FR API
    participant API as /api/pageviews/batch
    participant DB as SQLite WAL (Serveur)

    UI->>UI: Tirage du type de booster<br/>(Standard / Offert 5% / Saisonnier 20% / Iconique 0,5%)
    UI->>Wiki: Préchargement d'articles aléatoires (pool partagé)
    Wiki-->>UI: Titres, extraits, illustrations (.jpg / .png / .gif)
    UI->>API: POST /api/pageviews/batch (lot de titres sur 30j)
    API->>DB: Lecture cache pageviews_cache (TTL 24h)
    API-->>UI: Vues mensuelles consolidées
    UI->>UI: Calcul Rareté (C→L), Thème (6 portails), GIF Métal & tri croissant
    J->>UI: Déchirure du sachet 3D (Walkout Glow + audio Web Audio)
    UI-->>J: Révélation progressive des cartes + confettis (UR / L)
    UI->>DB: PUT /api/users/:code (sauvegarde atomique + anti-rollback)
```

### 3. Boucle Économique & Écosystème

```mermaid
flowchart LR
    Daily["🎁 Revenus Gratuits<br/>550 ₩ / jour<br/>2 boosters / 12h"] --> Wallet(("💰 Wikithunes (₩)"))
    Wallet -->|"200 ₩ / 20–1000 ₩"| Pack["📦 Ouverture de Boosters"]
    Pack --> Binder["📚 Classeur & Étagères"]
    Binder -->|"Recyclage doublons<br/>(×3 GIF Métal)"| Wallet
    Binder <-->|"Pari & Upgrade"| Casino["🎰 WikiSino<br/>Upgrader • +/− • Quitte ou Double"]
    Wallet <--> Casino
    Binder <-->|"Enchères 24h<br/>& Achat direct"| Market["🏛️ Marché Communautaire"]
    Wallet <--> Market
    Binder <-->|"Offres P2P<br/>(max 4 cartes)"| Trade["🤝 Échanges entre Joueurs"]
    Binder --> Score["🏆 Score d'Accomplissement<br/>& Courbes Historiques"]
```

---

## 🛡️ Sécurité & Fiabilité Backend

WikiCards embarque un serveur HTTP natif Node.js durci pour l'auto-hébergement (Raspberry Pi, VPS, Coolify, derrière Cloudflare) :

- **Persistance ACID SQLite (`node:sqlite`, mode WAL)** : Zéro dépendance C/C++ à compiler (`node-gyp` inutile), transactions atomiques pour les achats, enchères et échanges.
- **Anonymisation cryptographique (`PUB-XXXXXXXX`)** : Les comptes utilisent un code secret sans mot de passe (`WIKI-XXXX-XXXX`). Côté serveur, un secret persistant (`data/.server_secret` ou `PUBLIC_ID_SECRET`) dérive un identifiant public irréversible (`PUB-XXXXXXXX`) exposé aux tiers dans l'annuaire, le marché et les échanges — **le code secret ne fuite jamais vers d'autres joueurs**.
- **Protection Anti-Écrasement** : Arbitrage strict client/serveur par horodatage et progression pour empêcher qu'un onglet ou appareil obsolète n'écrase une session plus récente.
- **Durcissement HTTP** : `Content-Security-Policy` stricte, validation `Origin` / `Sec-Fetch-Site` anti-CSRF sur les requêtes mutatives, validation des URLs Wikimedia, compression **Gzip asynchrone** et **rate-limiting par IP** compatible `CF-Connecting-IP` / `X-Forwarded-For` derrière proxy de confiance.

---

## 🔌 Référence API

| Méthode | Endpoint | Description |
| :---: | :--- | :--- |
| `GET` | `/api/health` · `/healthz` | Contrôle de santé HTTP (Docker / Coolify / Render). |
| `GET` | `/api/users` | Annuaire public pré-indexé (codes masqués en `PUB-XXXXXXXX`). |
| `GET` | `/api/users/:code` | Récupère l'état complet d'un compte (par code secret) ou profil public (`PUB-...`). |
| `POST` / `PUT` | `/api/users/:code` | Crée ou synchronise un compte joueur avec arbitrage anti-rollback. |
| `DELETE` | `/api/users/:code` | Supprime définitivement un compte et nettoie ses annonces/échanges en cascade. |
| `GET` / `POST` | `/api/market` | Liste les enchères/ventes actives (avec résolution des expirations 24h) ou publie une annonce. |
| `POST` | `/api/market/:id/:action` | Exécute une action atomique (`bid`, `buyout`, `cancel`) avec anti-sniping `+5 min`. |
| `GET` / `POST` | `/api/trades` | Liste les échanges d'un joueur ou crée une proposition (max 4 cartes vérifiées par camp). |
| `POST` | `/api/trades/:id/:action` | Résout un échange (`accept`, `decline`, `cancel`) en transaction SQLite atomique. |
| `GET` | `/api/pageviews` | Proxy caché (RAM + SQLite 24h + Edge) vers Wikimedia Pageviews pour un article. |
| `POST` | `/api/pageviews/batch` | Résolution groupée des vues mensuelles d'un lot de titres Wikipédia. |

---

## 🛠️ Stack Technique & Arborescence

| Couche | Technologies |
| :--- | :--- |
| **Frontend** | [React 19](https://react.dev/) · [Vite 8](https://vite.dev/) · [Tailwind CSS v4](https://tailwindcss.com/) |
| **Animations & UI** | [Framer Motion 14](https://www.framer.com/motion/) · [Lucide React](https://lucide.dev/) · [Canvas Confetti](https://github.com/catdad/canvas-confetti) |
| **Audio** | Web Audio API native (synthèse procédurale 0 dépendance) |
| **Backend** | Serveur HTTP natif [Node.js 24](https://nodejs.org/) (`node:http`, `node:zlib`, `node:crypto`) |
| **Base de données** | SQLite natif [`node:sqlite`](https://nodejs.org/api/sqlite.html) en mode WAL (`data/wikicards.db`) |
| **Qualité & Lint** | [Oxlint](https://oxc.rs/) (vérification statique ultra-rapide) |
| **Déploiement** | Docker multi-stage (`node:24-alpine`), Coolify v4, Raspberry Pi (ARM64) & x86_64 |

<details>
<summary><b>📁 Explorer l'arborescence complète du projet</b></summary>

```text
WikiCards/
├── docs/
│   └── screenshots/                # Captures d'écran de présentation
├── data/                           # Volume persistant (wikicards.db, .server_secret)
├── server/
│   ├── apiHandler.js               # Routeur /api/*, anti-CSRF, Gzip asynchrone
│   ├── routes/
│   │   ├── usersRoute.js           # Annuaire, synchro comptes, rate-limiting
│   │   ├── marketRoute.js          # Enchères 24h, anti-sniping, achats directs
│   │   ├── tradesRoute.js          # Échanges P2P vérifiés en transaction ACID
│   │   └── pageviewsRoute.js       # Proxy batch Wikimedia + cache multi-niveaux
│   └── utils/
│       ├── jsonStorage.js          # Moteur SQLite WAL, verrous FIFO, transactions
│       └── validators.js           # Assainissement payloads, URLs Wikimedia, publicId
├── src/
│   ├── components/
│   │   ├── booster/                # BoosterPackView, BoosterRevealView, BoosterSummaryView, PackDecorations
│   │   ├── card/                   # RarityWavePattern (ondes topographiques SVG)
│   │   ├── casino/                 # CasinoCardPicker, UpgraderGame
│   │   ├── market/                 # MarketBrowseTab, MarketSellTab, MarketMyListingsTab
│   │   ├── profile/                # ProfileHeader, ProfileStatsGrid, ProfileShowcase, Avatar/Delete Modals
│   │   ├── social/                 # SocialDirectoryTab, PeerProfileView, SocialTradesTab, TradeProposalView
│   │   ├── AppTabContent.jsx       # Routage des onglets principaux
│   │   ├── AuctionMarket.jsx       # Salle des marchés
│   │   ├── AuthGateway.jsx         # Connexion / création par Code Unique
│   │   ├── BoosterOpening.jsx      # Orchestrateur d'ouverture de booster
│   │   ├── Classeur.jsx            # Classeur, filtres, favoris et recyclage
│   │   ├── DoubleOrNothingGame.jsx # Quitte ou Double multi-roues (1–8 cartes)
│   │   ├── HigherLowerGame.jsx     # Plus ou Moins à multiplicateurs
│   │   ├── StatsHistoryModal.jsx   # Graphiques historiques boursiers
│   │   ├── WikiCard.jsx            # Rendu normalisé d'une carte (284 × 443 px)
│   │   ├── WikiHeader.jsx          # En-tête Vector 2022 & navigation
│   │   └── WikiSino.jsx            # Hub Casino
│   ├── config/
│   │   ├── rarities.js             # Paliers, prix, boosters saisonniers & iconiques
│   │   ├── casino.js               # Probabilités Upgrader, Plus/Moins & fatigue anti-farm
│   │   ├── playerScore.js          # Calcul du score d'accomplissement
│   │   ├── statsMetrics.js         # Définition des 12 métriques historiques
│   │   └── themes.js               # Heuristique des 6 portails encyclopédiques
│   ├── hooks/                      # 10 custom hooks métier (compte, booster, marché, social, casino...)
│   ├── services/
│   │   ├── wikipedia.js            # Client MediaWiki REST + pool partagé + Pageviews
│   │   ├── userStorage.js          # Persistance locale & passerelle /api/*
│   │   └── sound.js                # Moteur audio procédural Web Audio API
│   └── utils/
│       ├── statsHistory.js         # Snapshots horodatés & séries temporelles
│       └── cardText.js             # Formatage typographique des cartes
├── server.js                       # Serveur de production (SPA + API + CSP)
├── Dockerfile                      # Build multi-stage node:24-alpine (ARM64 / AMD64)
├── vite.config.js                  # Configuration Vite + middleware API dev
└── package.json
```

</details>

---

## 🚀 Installation & Déploiement

### Prérequis

- **[Node.js 24+](https://nodejs.org/)** *(requis pour le module natif `node:sqlite`)*
- `npm` (inclus avec Node.js)

### Développement local

```bash
# 1. Cloner le dépôt
git clone https://github.com/El1si0n/WikiCards.git
cd WikiCards

# 2. Installer les dépendances
npm install

# 3. Lancer le serveur de développement (Frontend Vite + API /api/* intégrée)
npm run dev
```

L'application est accessible sur **[http://localhost:5173](http://localhost:5173)**.

### Scripts disponibles

| Commande | Rôle |
| :--- | :--- |
| `npm run dev` | Démarre Vite en mode développement avec le middleware API local. |
| `npm run build` | Compile le bundle de production optimisé dans `dist/`. |
| `npm start` | Lance le serveur autonome Node.js de production sur le port `3000`. |
| `npm run lint` | Exécute l'analyse statique ultra-rapide `oxlint`. |
| `npm run preview` | Prévisualise le build de production via Vite. |

### Variables d'environnement (Production)

| Variable | Défaut | Description |
| :--- | :---: | :--- |
| `PORT` | `3000` | Port d'écoute HTTP du serveur. |
| `HOST` | `0.0.0.0` | Interface réseau d'écoute. |
| `DATA_DIR` | `/app/data` *(Docker)* ou `./data` | Dossier contenant `wikicards.db` (WAL) et `.server_secret`. |
| `PUBLIC_ID_SECRET` | *(auto-généré dans `.server_secret`)* | Secret (≥ 16 car.) salant les identifiants publics `PUB-XXXXXXXX`. |
| `TRUST_PROXY` | `false` *(réseaux privés auto-approuvés)* | Active la lecture de `CF-Connecting-IP` / `X-Forwarded-For` sur proxy externe. |

### 🐳 Déploiement Docker & Coolify (Raspberry Pi / VPS)

> [!IMPORTANT]
> **Volume persistant obligatoire** : Montez impérativement un volume sur `/app/data` pour conserver la base SQLite `wikicards.db` et le fichier `.server_secret` entre deux redéploiements.

```bash
# Construire l'image multi-stage (Node 24 Alpine, ~< 50 Mo de RAM en exécution)
docker build -t wikicards .

# Démarrer le conteneur avec volume persistant
docker run -d \
  -p 3000:3000 \
  -v wikicards_data:/app/data \
  --name wikicards \
  --restart unless-stopped \
  wikicards
```

<details>
<summary><b>🍓 Déploiement en 1 clic sur Coolify v4 (ARM64 / Raspberry Pi)</b></summary>

1. Dans **Coolify**, cliquez sur **+ Create New Resource** → **Public Repository** et renseignez `https://github.com/El1si0n/WikiCards`.
2. Build Pack : **Dockerfile** (détecté automatiquement, basé sur `node:24-alpine` avec `curl` préinstallé pour le healthcheck).
3. Port exposé : `3000` — Healthcheck : `/healthz` ou `/api/health`.
4. Dans l'onglet **Storages**, ajoutez un volume persistant :
   - **Destination Path** : `/app/data`
   - **Volume Name** : `wikicards-data`
5. Déployez : l'application est immédiatement prête en production !

</details>

---

## 📜 Droits d'Auteur & Mentions Légales

- **Contenus encyclopédiques** : Les titres, extraits et illustrations proviennent des contributeurs de [Wikipédia en français](https://fr.wikipedia.org) et sont distribués sous licences libres ([CC BY-SA 4.0](https://creativecommons.org/licenses/by-sa/4.0/) et [GFDL](https://www.gnu.org/licenses/fdl-1.3.html)).
- **Marques déposées** : *WIKIPEDIA* et le globe-puzzle sont des marques déposées de la [Wikimedia Foundation](https://wikimediafoundation.org/). **WikiCards** est un projet communautaire indépendant à but ludique et éducatif, non affilié à la Wikimedia Foundation.

---

<div align="center">
  <sub>Fait avec ❤️ autour de l'encyclopédie libre — <a href="https://github.com/El1si0n/WikiCards">github.com/El1si0n/WikiCards</a></sub>
</div>
