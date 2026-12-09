/**
 * @file Rôle : Fonctions de validation stricte, liste blanche Wikimedia/Wikipédia, sanitization et anonymisation publique salée pour le backend.
 * Dépendances : `node:crypto`.
 * Effets de bord : Configuration mémoire du sel secret `publicIdSecret` utilisé pour le hachage irréversible `PUB-XXXXXXXX`.
 */

import crypto from 'node:crypto';

const DEFAULT_AVATAR_URL =
  'https://fr.wikipedia.org/static/images/icons/wikipedia.png';
const VALID_RARITIES = new Set(['C', 'PC', 'R', 'SR', 'UR', 'L']);
const SNAPSHOT_NUMERIC_FIELDS = [
  'playerScore',
  'wikithunes',
  'collectionValue',
  'uniqueCardsCount',
  'totalCardsCount',
  'boostersOpened',
  'legendaryCount',
  'ultraRareCount',
  'gifCount',
  'lostMoneyCasino',
  'netCasinoGains',
  'netCasinoBilan',
  'recordStreak',
  'lostCards',
  'wonCards',
  'netCardsBilan',
  'totalCardsDrawn',
];

let publicIdSecret =
  process.env.PUBLIC_ID_SECRET || 'wikicards-public-id-v1';

/**
 * Définit le secret cryptographique serveur utilisé pour saler la génération des `PUB-XXXXXXXX`.
 * Empêche toute attaque par dictionnaire/bruteforce hors-ligne sur les codes `WIKI-*`.
 *
 * @param {string} secret - Secret aléatoire persistant du serveur
 */
export function setPublicIdSecret(secret) {
  if (typeof secret === 'string' && secret.trim().length >= 16) {
    publicIdSecret = secret.trim();
  }
}

/**
 * Nettoie et normalise un code de compte joueur (ex: "WIKI-ABCD-1234").
 * @param {string} code - Code brut entré
 * @returns {string} Code assaini en majuscules alphanumériques avec tirets
 */
export function sanitizeCode(code) {
  return String(code || '')
    .toUpperCase()
    .replace(/[^A-Z0-9-]/g, '');
}

/**
 * Génère un identifiant public irréversible (PUB-XXXXXXXX) salé avec le secret du serveur.
 * @param {string} code - Code secret normalisé
 * @returns {string} Identifiant public de 12 caractères (ex: "PUB-8F3A9C12")
 */
export function toPublicUserId(code) {
  const clean = sanitizeCode(code);
  if (!clean) return '';
  if (clean.startsWith('PUB-')) return clean;
  const hash = crypto
    .createHmac('sha256', publicIdSecret)
    .update(`wikicards-public-id-v2:${clean}`)
    .digest('hex')
    .slice(0, 8)
    .toUpperCase();
  return `PUB-${hash}`;
}

/**
 * Indique si l'identifiant fourni est un identifiant public (PUB-XXXXXXXX) et non un code secret.
 * @param {string} id - Identifiant à tester
 * @returns {boolean} Vrai si c'est un identifiant public
 */
export function isPublicUserId(id) {
  return /^PUB-[A-F0-9]{8}$/.test(sanitizeCode(id));
}

/**
 * Masque le code secret d'un joueur par son identifiant public (PUB-XXXXXXXX)
 * sauf s'il s'agit du joueur actuellement connecté (viewerCode).
 * @param {string|null} targetCode - Code cible à masquer
 * @param {string|null} viewerCode - Code du joueur effectuant la requête
 * @returns {string|null} Code original (si soi-même) ou identifiant public
 */
export function maskCodeForViewer(targetCode, viewerCode) {
  if (!targetCode) return targetCode;
  const cleanTarget = sanitizeCode(targetCode);
  const cleanViewer = sanitizeCode(viewerCode);
  if (cleanViewer && cleanTarget === cleanViewer) {
    return cleanTarget;
  }
  return toPublicUserId(cleanTarget);
}

/**
 * Vérifie si un code joueur correspond strictement au format officiel (`WIKI-XXXX` ou `WIKI-XXXX-XXXX`).
 * @param {string} code - Code à vérifier
 * @returns {boolean} Vrai si le code est syntaxiquement valide
 */
export function isValidUserCode(code) {
  return /^WIKI-[A-Z0-9]{4}(-[A-Z0-9]{4})?$/.test(sanitizeCode(code));
}

/**
 * Vérifie qu'une URL pointe exclusivement en HTTPS vers un média officiel Wikipédia ou Wikimedia.
 * Bloque les trackers IP externes, payloads `javascript:`/`data:` et images tierces arbitraires.
 *
 * @param {unknown} rawUrl - URL d'image ou d'avatar à contrôler
 * @returns {boolean} Vrai si le domaine est officiel et sûr
 */
export function isAllowedWikiMediaUrl(rawUrl) {
  if (typeof rawUrl !== 'string' || !rawUrl.trim() || rawUrl.length > 600) {
    return false;
  }
  try {
    const parsed = new URL(rawUrl.trim());
    if (parsed.protocol !== 'https:') return false;
    const host = parsed.hostname.toLowerCase();
    return (
      host === 'wikimedia.org' ||
      host.endsWith('.wikimedia.org') ||
      host === 'wikipedia.org' ||
      host.endsWith('.wikipedia.org')
    );
  } catch {
    return false;
  }
}

/**
 * Vérifie qu'une URL d'article pointe exclusivement en HTTPS vers une page encyclopédique `wikipedia.org/wiki/...`.
 * Bloque toute injection `javascript:` (XSS stocké) ou redirection de phishing externe.
 *
 * @param {unknown} rawUrl - URL d'article à contrôler
 * @returns {boolean} Vrai si l'URL pointe vers un article Wikipédia valide
 */
export function isAllowedWikiArticleUrl(rawUrl) {
  if (typeof rawUrl !== 'string' || !rawUrl.trim() || rawUrl.length > 500) {
    return false;
  }
  try {
    const parsed = new URL(rawUrl.trim());
    if (parsed.protocol !== 'https:') return false;
    const host = parsed.hostname.toLowerCase();
    const isWikiHost =
      host === 'wikipedia.org' || host.endsWith('.wikipedia.org');
    return isWikiHost && parsed.pathname.startsWith('/wiki/');
  } catch {
    return false;
  }
}

/**
 * Vérifie si un montant de Wikithunes (₩) est un entier positif ou nul valide.
 * @param {unknown} amount - Montant à vérifier
 * @returns {boolean} Vrai si le montant est un entier fini non-négatif
 */
export function isValidWikithuneAmount(amount) {
  return (
    typeof amount === 'number' &&
    Number.isFinite(amount) &&
    amount >= 0 &&
    Math.floor(amount) === amount
  );
}

/**
 * Vérifie si un objet carte respecte strictement l'origine Wikipédia (`wiki-*` et domaines officiels).
 * Rejette les cartes forgées avec des identifiants arbitraires, des images externes ou des liens non-Wikipédia.
 *
 * @param {unknown} card - Carte à vérifier
 * @returns {boolean} Vrai si l'objet est une carte Wikipédia valide
 */
export function isValidCard(card) {
  if (!card || typeof card !== 'object') return false;
  const id = typeof card.id === 'string' ? card.id.trim() : '';
  const title = typeof card.title === 'string' ? card.title.trim() : '';

  if (
    !id.startsWith('wiki-') ||
    id.length < 6 ||
    id.length > 160 ||
    title.length === 0 ||
    title.length > 200
  ) {
    return false;
  }

  // Rejette toute carte portant une illustration hébergée hors Wikimedia / Wikipédia
  if (
    card.image !== null &&
    card.image !== undefined &&
    card.image !== '' &&
    !isAllowedWikiMediaUrl(card.image)
  ) {
    return false;
  }

  // Rejette toute carte portant un lien externe hors wikipedia.org/wiki/
  if (
    card.url !== null &&
    card.url !== undefined &&
    card.url !== '' &&
    !isAllowedWikiArticleUrl(card.url)
  ) {
    return false;
  }

  return true;
}

/**
 * Nettoie et reconstruit un objet carte selon une liste blanche stricte de propriétés (sans `...card`).
 *
 * @param {Record<string, any>} card - Carte préalablement validée par `isValidCard`
 * @returns {Record<string, any>} Carte normalisée et sécurisée
 */
export function sanitizeCardObject(card) {
  const cleanTitle = String(card.title || '').trim().slice(0, 200);
  const encodedTitle = encodeURIComponent(cleanTitle.replace(/ /g, '_'));
  const cleanImage =
    card.image && isAllowedWikiMediaUrl(card.image)
      ? String(card.image).trim().slice(0, 600)
      : null;
  const cleanUrl = isAllowedWikiArticleUrl(card.url)
    ? String(card.url).trim().slice(0, 500)
    : `https://fr.wikipedia.org/wiki/${encodedTitle}`;
  const count = Math.max(
    1,
    Math.min(9999, Math.floor(Number(card.count) || 1))
  );
  const views = Math.max(
    0,
    Math.min(500_000_000, Math.floor(Number(card.views) || 0))
  );
  const rarity = VALID_RARITIES.has(card.rarity) ? card.rarity : 'C';

  const cleanCard = {
    id: String(card.id).trim().slice(0, 160),
    title: cleanTitle,
    description:
      typeof card.description === 'string'
        ? card.description.slice(0, 300)
        : '',
    extract:
      typeof card.extract === 'string' ? card.extract.slice(0, 450) : '',
    image: cleanImage,
    imageContain: Boolean(card.imageContain),
    isGif: Boolean(card.isGif),
    isShiny: Boolean(card.isShiny),
    views,
    rarity,
    url: cleanUrl,
    theme:
      typeof card.theme === 'string' && card.theme.trim()
        ? card.theme.trim().slice(0, 40)
        : 'DIVERS',
    count,
  };

  if (typeof card.pageid === 'number' && Number.isFinite(card.pageid)) {
    cleanCard.pageid = Math.floor(card.pageid);
  }
  if (typeof card.obtainedAt === 'number' && Number.isFinite(card.obtainedAt)) {
    cleanCard.obtainedAt = Math.floor(card.obtainedAt);
  }
  if (
    typeof card.firstObtainedAt === 'number' &&
    Number.isFinite(card.firstObtainedAt)
  ) {
    cleanCard.firstObtainedAt = Math.floor(card.firstObtainedAt);
  }

  return cleanCard;
}

/**
 * Supprime toute trace du code secret (`userCode`) dans une liste d'instantanés publics.
 * Doit obligatoirement être appliquée avant toute exposition dans l'annuaire ou un profil pair.
 *
 * @param {unknown} snapshots - Tableau brut d'instantanés
 * @param {number} [limit=30] - Nombre maximal de points récents à conserver
 * @returns {Array<Record<string, number>>} Instantanés publics anonymisés
 */
export function stripSnapshotSecrets(snapshots, limit = 30) {
  if (!Array.isArray(snapshots)) return [];
  return snapshots
    .filter((s) => s && typeof s === 'object' && typeof s.timestamp === 'number' && Number.isFinite(s.timestamp))
    .slice(-limit)
    .map((s) => {
      const safe = { timestamp: Math.floor(s.timestamp) };
      for (const field of SNAPSHOT_NUMERIC_FIELDS) {
        if (typeof s[field] === 'number' && Number.isFinite(s[field])) {
          safe[field] = Math.floor(s[field]);
        }
      }
      return safe;
    });
}

/**
 * Assainit et valide la charge utile d'un compte utilisateur selon une liste blanche stricte (sans `...payload`).
 * Protège SQLite et la RAM contre l'injection de propriétés arbitraires, d'images externes ou de cartes forgées.
 *
 * @param {Record<string, any>} payload - Données brutes soumises par le client
 * @param {Record<string, any>} [existingUser={}] - Données actuelles du joueur si disponibles
 * @returns {Record<string, any>} Données assainies et sécurisées
 */
export function sanitizeUserPayload(payload, existingUser = {}) {
  if (!payload || typeof payload !== 'object') {
    return existingUser;
  }

  const sanitized = {};

  // 1. Wikithunes : borné à [0, 10_000_000], immunisé contre NaN et Infinity
  if (typeof payload.wikithunes === 'number') {
    if (!Number.isFinite(payload.wikithunes) || Number.isNaN(payload.wikithunes)) {
      sanitized.wikithunes = Number(existingUser.wikithunes) || 0;
    } else {
      sanitized.wikithunes = Math.max(
        0,
        Math.min(10_000_000, Math.floor(payload.wikithunes))
      );
    }
  } else if (existingUser.wikithunes !== undefined) {
    sanitized.wikithunes = Math.max(
      0,
      Math.min(10_000_000, Math.floor(Number(existingUser.wikithunes) || 0))
    );
  }

  // 2. Collection de cartes : uniquement des cartes Wikipédia valides, max 5 000 articles uniques
  if (Array.isArray(payload.collection)) {
    sanitized.collection = payload.collection
      .filter((card) => isValidCard(card))
      .slice(0, 5000)
      .map((card) => sanitizeCardObject(card));
  }

  // 3. Profil public : liste blanche stricte et vérification Wikimedia sur l'avatar
  if (payload.profile && typeof payload.profile === 'object') {
    const rawShowcaseIds = Array.isArray(payload.profile.showcaseIds)
      ? payload.profile.showcaseIds
          .slice(0, 6)
          .map((id) => (id && id !== 'null' ? String(id).slice(0, 160) : null))
      : [];

    let rawShelves =
      Array.isArray(payload.profile.shelves) &&
      payload.profile.shelves.length > 0
        ? payload.profile.shelves
        : null;

    if (
      !rawShelves &&
      Array.isArray(existingUser.profile?.shelves) &&
      existingUser.profile.shelves.length > 0 &&
      payload.profile.shelves === undefined
    ) {
      rawShelves = existingUser.profile.shelves;
    }

    const sanitizedShelves = (
      rawShelves || [
        {
          id: 'shelf-1',
          name: 'Vitrine du collectionneur',
          cardIds: rawShowcaseIds,
        },
      ]
    )
      .slice(0, 4)
      .map((shelf, idx) => {
        const rawIds = Array.isArray(shelf?.cardIds) ? shelf.cardIds : [];
        const cardIds = Array.from({ length: 6 }, (_, i) => {
          const val = rawIds[i];
          return val && val !== 'null' ? String(val).slice(0, 160) : null;
        });
        const fallbackName =
          idx === 0 ? 'Vitrine du collectionneur' : `Étagère ${idx + 1}`;
        const cleanName = String(shelf?.name || '')
          .trim()
          .slice(0, 45);
        return {
          id: String(shelf?.id || `shelf-${idx + 1}`).slice(0, 40),
          name: cleanName || fallbackName,
          cardIds,
        };
      });

    const rawAvatar = String(payload.profile.avatar || '').trim();
    const safeAvatar = isAllowedWikiMediaUrl(rawAvatar)
      ? rawAvatar
      : existingUser.profile?.avatar &&
        isAllowedWikiMediaUrl(existingUser.profile.avatar)
      ? existingUser.profile.avatar
      : DEFAULT_AVATAR_URL;

    const rawAvatarUrl = String(payload.profile.avatarUrl || '').trim();
    const safeAvatarUrl = isAllowedWikiArticleUrl(rawAvatarUrl)
      ? rawAvatarUrl
      : '';

    const rawUsername = String(payload.profile.username || '')
      .trim()
      .slice(0, 40);
    // Empêche qu'un pseudo contienne littéralement un code secret WIKI-XXXX-XXXX
    const safeUsername = /^WIKI-[A-Z0-9]{4}(-[A-Z0-9]{4})?$/i.test(rawUsername)
      ? 'Wikipédien'
      : rawUsername || 'Wikipédien';

    sanitized.profile = {
      username: safeUsername,
      bio: String(payload.profile.bio || '').slice(0, 500),
      avatar: safeAvatar,
      avatarTitle: String(payload.profile.avatarTitle || '').slice(0, 200),
      avatarUrl: safeAvatarUrl,
      themePreference:
        payload.profile.themePreference === 'dark' ? 'dark' : 'light',
      showcaseIds:
        rawShowcaseIds.length > 0
          ? rawShowcaseIds
          : sanitizedShelves[0].cardIds.filter(Boolean).slice(0, 6),
      shelves: sanitizedShelves,
    };
  }

  // 4. Statistiques de jeu : validation des entiers positifs
  if (payload.stats && typeof payload.stats === 'object') {
    const rawStats = payload.stats;
    const boostersOpened = Math.max(
      0,
      Math.floor(Number(rawStats.boostersOpened) || 0)
    );
    const rawTotalDrawn = Math.max(
      0,
      Math.floor(Number(rawStats.totalCardsDrawn) || 0)
    );
    const resolvedTotalDrawn =
      boostersOpened > 0
        ? rawTotalDrawn >= boostersOpened * 4 &&
          rawTotalDrawn <= boostersOpened * 12
          ? rawTotalDrawn
          : boostersOpened * 6
        : rawTotalDrawn;
    sanitized.stats = {
      boostersOpened,
      totalCardsDrawn: resolvedTotalDrawn,
      wonCards: Math.max(0, Math.floor(Number(rawStats.wonCards) || 0)),
      lostCards: Math.max(0, Math.floor(Number(rawStats.lostCards) || 0)),
      lostMoneyCasino: Math.max(
        0,
        Math.floor(Number(rawStats.lostMoneyCasino) || 0)
      ),
      netCasinoGains: Math.max(
        0,
        Math.floor(Number(rawStats.netCasinoGains) || 0)
      ),
      recordStreak: Math.max(0, Math.floor(Number(rawStats.recordStreak) || 0)),
      duelVictories: Math.max(
        0,
        Math.floor(Number(rawStats.duelVictories) || 0)
      ),
      duelDefeats: Math.max(0, Math.floor(Number(rawStats.duelDefeats) || 0)),
    };
  }

  // 5. Favoris et notifications : tableaux de chaînes bornés
  if (Array.isArray(payload.favorites)) {
    sanitized.favorites = payload.favorites
      .map((id) => String(id).slice(0, 160))
      .slice(0, 500);
  }
  if (Array.isArray(payload.readNotifIds)) {
    sanitized.readNotifIds = payload.readNotifIds
      .map((id) => String(id).slice(0, 120))
      .slice(-400);
  }
  if (Array.isArray(payload.dismissedNotifIds)) {
    sanitized.dismissedNotifIds = payload.dismissedNotifIds
      .map((id) => String(id).slice(0, 120))
      .slice(-400);
  }
  if (Array.isArray(payload.claimedMarketWins)) {
    sanitized.claimedMarketWins = payload.claimedMarketWins
      .map((id) => String(id).slice(0, 80))
      .slice(-200);
  }

  // 6. Boosters gratuits et dates
  if (payload.freeBoostersCount !== undefined) {
    sanitized.freeBoostersCount = Math.max(
      0,
      Math.min(50, Math.floor(Number(payload.freeBoostersCount) || 0))
    );
  }
  if (
    typeof payload.lastFreeBoostersResetTime === 'number' &&
    Number.isFinite(payload.lastFreeBoostersResetTime) &&
    payload.lastFreeBoostersResetTime > 0
  ) {
    sanitized.lastFreeBoostersResetTime = Math.floor(
      payload.lastFreeBoostersResetTime
    );
  }
  if (
    typeof payload.lastDailyClaimDate === 'string' &&
    /^\d{4}-\d{2}-\d{2}$/.test(payload.lastDailyClaimDate)
  ) {
    sanitized.lastDailyClaimDate = payload.lastDailyClaimDate;
  }
  if (
    typeof payload.createdAt === 'number' &&
    Number.isFinite(payload.createdAt) &&
    payload.createdAt > 0
  ) {
    sanitized.createdAt = Math.floor(payload.createdAt);
  }
  if (
    typeof payload.updatedAt === 'number' &&
    Number.isFinite(payload.updatedAt) &&
    payload.updatedAt > 0
  ) {
    sanitized.updatedAt = Math.floor(payload.updatedAt);
  }

  // 7. Instantanés historiques : uniquement des nombres bornés (max 120 points)
  if (Array.isArray(payload.snapshots)) {
    sanitized.snapshots = stripSnapshotSecrets(payload.snapshots, 120);
  }

  return sanitized;
}
