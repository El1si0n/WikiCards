/**
 * @file Rôle : Contrôleur des routes utilisateurs (/api/users) : annuaire SQLite pré-indexé, anonymisation publique (`publicId`), rate-limiting durci, synchronisation et suppression.
 * Dépendances : `../utils/jsonStorage.js`, `../utils/validators.js`, `./marketRoute.js`.
 * Effets de bord : Lecture, écriture transactionnelle SQLite et limitation de débit bornée en mémoire.
 */

import {
  marketFile,
  tradesFile,
  loadUserFile,
  saveUserFile,
  deleteUserFile,
  getAllUserSummaries,
  loadJsonArrayFile,
  saveJsonArrayFile,
  addCardsToUserCollection,
  readJsonBody,
  withTransaction,
} from '../utils/jsonStorage.js';
import {
  sanitizeCode,
  isValidUserCode,
  sanitizeUserPayload,
  stripSnapshotSecrets,
  toPublicUserId,
  isPublicUserId,
  maskCodeForViewer,
} from '../utils/validators.js';
import { resolveExpiredMarketAuctions } from './marketRoute.js';

const failedLookupAttempts = new Map();
const userWriteAttempts = new Map();
const accountCreationAttempts = new Map();

const RATE_LIMIT_WINDOW_MS = 60 * 1000;
const MAX_RATE_MAP_ENTRIES = 2000;
const MAX_FAILED_LOOKUPS_PER_MIN = 20;
const MAX_USER_WRITES_PER_MIN = 60;
const MAX_ACCOUNT_CREATIONS_PER_MIN = 8;

/**
 * Vérifie si une adresse socket provient d'un reverse-proxy local ou réseau privé Docker/LAN
 * (ex: Coolify Traefik, cloudflared local, localhost).
 *
 * @param {string} addr - Adresse distante de la socket TCP
 * @returns {boolean} Vrai si la socket est un relais local de confiance
 */
function isTrustedProxySocket(addr) {
  if (
    process.env.TRUST_PROXY === 'true' ||
    process.env.TRUST_PROXY === '1'
  ) {
    return true;
  }
  const clean = String(addr || '').replace(/^::ffff:/i, '');
  if (clean === '127.0.0.1' || clean === '::1') return true;
  if (clean.startsWith('10.') || clean.startsWith('192.168.')) return true;
  const m172 = clean.match(/^172\.(\d{1,2})\./);
  if (m172) {
    const second = Number(m172[1]);
    if (second >= 16 && second <= 31) return true;
  }
  return false;
}

/**
 * Extrait l'adresse IP réelle du client en protégeant contre l'usurpation directe de `CF-Connecting-IP` / `X-Forwarded-For`.
 * @param {import('node:http').IncomingMessage} req - Requête HTTP entrante
 * @returns {string} Adresse IP résolue du client
 */
export function getClientIp(req) {
  const socketAddr = req.socket?.remoteAddress || 'unknown';
  if (isTrustedProxySocket(socketAddr)) {
    const cfIp = req.headers?.['cf-connecting-ip'];
    if (typeof cfIp === 'string' && cfIp.trim()) {
      return cfIp.trim().slice(0, 64);
    }
    const xff = req.headers?.['x-forwarded-for'];
    if (typeof xff === 'string' && xff.trim()) {
      return xff.split(',')[0].trim().slice(0, 64);
    }
  }
  return String(socketAddr).slice(0, 64);
}

/**
 * Vérifie et incrémente un compteur de limitation de débit glissant par IP avec éviction FIFO unitaire
 * (empêche un attaquant de purger la table de rate-limiting en spammant des IPs).
 *
 * @param {Map<string, { windowStart: number, count: number }>} store - Table de compteurs
 * @param {string} key - Clé IP
 * @param {number} maxAllowed - Seuil maximal autorisé par fenêtre d'une minute
 * @param {boolean} [increment=true] - Incrémenter immédiatement le compteur
 * @returns {boolean} Vrai si la requête dépasse la limite autorisée
 */
export function checkRateLimit(store, key, maxAllowed, increment = true) {
  const now = Date.now();
  let entry = store.get(key);

  if (entry && now - entry.windowStart >= RATE_LIMIT_WINDOW_MS) {
    store.delete(key);
    entry = undefined;
  }

  if (!entry) {
    if (!increment) return false;
    if (store.size >= MAX_RATE_MAP_ENTRIES) {
      const oldestKey = store.keys().next().value;
      if (oldestKey !== undefined) {
        store.delete(oldestKey);
      }
    }
    store.set(key, { windowStart: now, count: 1 });
    return false;
  }

  if (entry.count >= maxAllowed) {
    return true;
  }

  if (increment) {
    entry.count += 1;
  }
  return false;
}

/**
 * Vérifie dans le registre `market` si l'utilisateur a remporté des enchères (`status === 'sold'`)
 * dont les cartes n'auraient pas encore été intégrées ou acquittées dans son profil.
 *
 * @param {object} userObj - Données actuelles du joueur
 * @param {string} cleanCode - Code secret normalisé du joueur
 * @returns {{ user: object, changed: boolean }} Objet joueur consolidé
 */
function ensureUnclaimedMarketWinsApplied(userObj, cleanCode) {
  if (!userObj || !cleanCode) return { user: userObj, changed: false };
  try {
    let listings = loadJsonArrayFile(marketFile);
    listings = resolveExpiredMarketAuctions(listings);

    const claimed = new Set(
      Array.isArray(userObj.claimedMarketWins) ? userObj.claimedMarketWins : []
    );
    let currentCol = Array.isArray(userObj.collection) ? userObj.collection : [];
    let changed = false;

    for (const listing of listings) {
      if (
        listing &&
        (listing.status === 'sold' || listing.status === 'ended') &&
        (listing.buyerCode === cleanCode ||
          listing.highestBidderCode === cleanCode) &&
        listing.sellerCode !== cleanCode &&
        listing.card &&
        listing.id &&
        !claimed.has(listing.id)
      ) {
        currentCol = addCardsToUserCollection(currentCol, [
          { card: listing.card, qty: 1 },
        ]);
        claimed.add(listing.id);
        changed = true;
      }
    }

    if (!changed) {
      return { user: userObj, changed: false };
    }

    return {
      user: {
        ...userObj,
        collection: currentCol,
        claimedMarketWins: Array.from(claimed).slice(-200),
        updatedAt: Date.now(),
      },
      changed: true,
    };
  } catch {
    return { user: userObj, changed: false };
  }
}

/**
 * Compare rapidement deux états d'un compte joueur sans re-sérialiser toute la collection ni les snapshots.
 * @param {object|null} existing - État actuel en base
 * @param {object} merged - Nouvel état fusionné
 * @param {number} clientTimestamp - Horodatage soumis par le client
 * @returns {boolean} Vrai si une écriture en base est nécessaire
 */
function hasUserAccountChanged(existing, merged, clientTimestamp) {
  if (!existing || !existing.code) return true;
  if (existing.wikithunes !== merged.wikithunes) return true;
  if (existing.freeBoostersCount !== merged.freeBoostersCount) return true;
  if (existing.lastDailyClaimDate !== merged.lastDailyClaimDate) return true;
  if (existing.lastFreeBoostersResetTime !== merged.lastFreeBoostersResetTime)
    return true;

  const existingCol = Array.isArray(existing.collection) ? existing.collection : [];
  const mergedCol = Array.isArray(merged.collection) ? merged.collection : [];
  if (existingCol.length !== mergedCol.length) return true;

  const sumCopies = (col) =>
    col.reduce((acc, c) => acc + (Number(c?.count) || 1), 0);
  if (sumCopies(existingCol) !== sumCopies(mergedCol)) return true;

  if (
    (existing.claimedMarketWins?.length || 0) !==
    (merged.claimedMarketWins?.length || 0)
  )
    return true;
  if (
    (existing.readNotifIds?.length || 0) !==
    (merged.readNotifIds?.length || 0)
  )
    return true;
  if (
    (existing.dismissedNotifIds?.length || 0) !==
    (merged.dismissedNotifIds?.length || 0)
  )
    return true;
  if ((existing.snapshots?.length || 0) !== (merged.snapshots?.length || 0))
    return true;

  if (clientTimestamp > 0 && clientTimestamp !== Number(existing.updatedAt || 0))
    return true;

  if (
    JSON.stringify(existing.favorites || []) !==
    JSON.stringify(merged.favorites || [])
  )
    return true;
  if (
    JSON.stringify(existing.stats || {}) !== JSON.stringify(merged.stats || {})
  )
    return true;
  if (
    JSON.stringify(existing.profile || {}) !==
    JSON.stringify(merged.profile || {})
  )
    return true;

  return false;
}

/**
 * Construit la représentation publique sécurisée d'un joueur lors de l'inspection par un pair (`PUB-XXXXXXXX`).
 * Ne contient jamais le code secret `WIKI-...` (ni à la racine, ni dans `snapshots`, ni dans `profile`).
 *
 * @param {object} user - Données complètes du joueur en base
 * @returns {object} Profil public anonymisé
 */
function buildPublicPeerProfile(user) {
  const pubId = user.publicId || toPublicUserId(user.code);
  const rawProfile = user.profile || {};
  const safeUsername =
    !rawProfile.username || isValidUserCode(rawProfile.username)
      ? 'Wikipédien'
      : rawProfile.username;

  return {
    code: pubId,
    publicId: pubId,
    profile: {
      ...rawProfile,
      username: safeUsername,
    },
    collection: Array.isArray(user.collection) ? user.collection : [],
    wikithunes: typeof user.wikithunes === 'number' ? user.wikithunes : 0,
    stats: user.stats || {},
    createdAt: user.createdAt || 0,
    snapshots: stripSnapshotSecrets(user.snapshots, 30),
    updatedAt: user.updatedAt || 0,
  };
}

/**
 * Traite les requêtes HTTP ciblant les routes `/api/users`.
 *
 * @param {import('node:http').IncomingMessage} req - Requête HTTP entrante
 * @param {import('node:http').ServerResponse} res - Réponse HTTP sortante
 * @param {string} pathname - Chemin d'accès de l'URL
 * @param {URL} [urlObj] - Objet URL complet
 * @returns {Promise<boolean>} Vrai si la requête a été prise en charge
 */
export async function handleUsersRoute(req, res, pathname, urlObj) {
  const viewerCode = sanitizeCode(req.headers?.['x-user-code'] || '');

  // 1. Annuaire public des joueurs : GET /api/users (pré-indexé en SQLite, codes secrets masqués)
  if (req.method === 'GET' && pathname === '/api/users') {
    const summaries = getAllUserSummaries();
    const users = summaries.map((u) => ({
      ...u,
      code: maskCodeForViewer(u.code, viewerCode),
      publicId: u.publicId || toPublicUserId(u.code),
    }));

    res.statusCode = 200;
    res.setHeader('Content-Type', 'application/json; charset=utf-8');
    res.end(JSON.stringify({ ok: true, users }));
    return true;
  }

  // 2. Opérations sur un compte spécifique : /api/users/:code
  const userMatch = pathname.match(/^\/api\/users\/([^/]+)$/);
  if (!userMatch) {
    return false;
  }

  const rawId = decodeURIComponent(userMatch[1]);
  const cleanCode = sanitizeCode(rawId);
  const isPublicLookup = isPublicUserId(cleanCode);

  if (!cleanCode || (!isPublicLookup && !isValidUserCode(cleanCode))) {
    res.statusCode = 400;
    res.end(JSON.stringify({ ok: false, error: 'Code invalide' }));
    return true;
  }

  const clientIp = getClientIp(req);

  // GET /api/users/:id (connexion par code secret OU inspection publique par PUB-XXXXXXXX)
  if (req.method === 'GET') {
    if (isPublicLookup) {
      if (urlObj?.searchParams?.get('login') === '1') {
        res.statusCode = 403;
        res.end(
          JSON.stringify({
            ok: false,
            error: 'Ce code public ne permet pas de se connecter.',
          })
        );
        return true;
      }

      const peer = loadUserFile(cleanCode);
      if (!peer) {
        res.statusCode = 404;
        res.end(JSON.stringify({ ok: false, error: 'Utilisateur introuvable' }));
        return true;
      }

      const responseUser =
        viewerCode && peer.code === viewerCode
          ? peer
          : buildPublicPeerProfile(peer);
      res.statusCode = 200;
      res.end(JSON.stringify({ ok: true, user: responseUser }));
      return true;
    }

    if (checkRateLimit(failedLookupAttempts, clientIp, MAX_FAILED_LOOKUPS_PER_MIN, false)) {
      res.statusCode = 429;
      res.end(
        JSON.stringify({
          ok: false,
          error: 'Trop de tentatives. Réessayez dans une minute.',
        })
      );
      return true;
    }

    try {
      const consolidated = withTransaction(() => {
        const loaded = loadUserFile(cleanCode);
        if (!loaded) return null;
        const { user, changed } = ensureUnclaimedMarketWinsApplied(
          loaded,
          cleanCode
        );
        if (changed) {
          return saveUserFile(cleanCode, user, { preserveUpdatedAt: true });
        }
        return user;
      });

      if (!consolidated) {
        checkRateLimit(failedLookupAttempts, clientIp, MAX_FAILED_LOOKUPS_PER_MIN, true);
        res.statusCode = 404;
        res.end(JSON.stringify({ ok: false, error: 'Utilisateur introuvable' }));
        return true;
      }

      res.statusCode = 200;
      res.end(JSON.stringify({ ok: true, user: consolidated }));
    } catch {
      res.statusCode = 500;
      res.end(
        JSON.stringify({ ok: false, error: 'Erreur de lecture du profil' })
      );
    }
    return true;
  }

  // POST ou PUT /api/users/:code (synchronisation atomique avec protection anti-écrasement)
  if (req.method === 'POST' || req.method === 'PUT') {
    if (isPublicLookup) {
      res.statusCode = 403;
      res.end(
        JSON.stringify({
          ok: false,
          error: 'Action non autorisée avec un identifiant public.',
        })
      );
      return true;
    }

    // Si l'en-tête X-User-Code est présent, il doit obligatoirement correspondre au compte ciblé
    if (viewerCode && viewerCode !== cleanCode) {
      res.statusCode = 403;
      res.end(
        JSON.stringify({
          ok: false,
          error: 'Modification d’un compte tiers non autorisée.',
        })
      );
      return true;
    }

    if (checkRateLimit(userWriteAttempts, clientIp, MAX_USER_WRITES_PER_MIN, true)) {
      res.statusCode = 429;
      res.end(
        JSON.stringify({
          ok: false,
          error: 'Trop de requêtes de synchronisation. Réessayez dans une minute.',
        })
      );
      return true;
    }

    const rawBody = await readJsonBody(req);
    if (!rawBody || typeof rawBody !== 'object' || Array.isArray(rawBody)) {
      res.statusCode = 400;
      res.end(JSON.stringify({ ok: false, error: 'Payload utilisateur invalide.' }));
      return true;
    }

    const result = withTransaction(() => {
      let existing = loadUserFile(cleanCode);
      const exists = Boolean(existing && existing.code);

      if (!exists) {
        if (
          checkRateLimit(
            accountCreationAttempts,
            clientIp,
            MAX_ACCOUNT_CREATIONS_PER_MIN,
            true
          )
        ) {
          return { rateLimitedCreation: true };
        }
        existing = {};
      } else {
        const { user: consolidated, changed } = ensureUnclaimedMarketWinsApplied(
          existing,
          cleanCode
        );
        existing = consolidated;
        if (changed) {
          existing = saveUserFile(cleanCode, existing, {
            preserveUpdatedAt: true,
          });
        }
      }

      const body = sanitizeUserPayload(rawBody, existing);
      const clientUpdatedAt =
        typeof rawBody.clientUpdatedAt === 'number' &&
        Number.isFinite(rawBody.clientUpdatedAt)
          ? Math.floor(rawBody.clientUpdatedAt)
          : Number(body.updatedAt || 0);

      // Protection anti-écrasement stricte (forceOverwrite n'est jamais accepté pour écraser un compte déjà existant)
      if (exists && existing.code) {
        const existingDraws = Number(existing.stats?.totalCardsDrawn || 0);
        const existingBoosters = Number(existing.stats?.boostersOpened || 0);
        const incomingDraws = Number(
          body.stats?.totalCardsDrawn !== undefined
            ? body.stats.totalCardsDrawn
            : existingDraws
        );
        const incomingBoosters = Number(
          body.stats?.boostersOpened !== undefined
            ? body.stats.boostersOpened
            : existingBoosters
        );
        const existingUpdatedAt = Number(existing.updatedAt || 0);
        const incomingUpdatedAt = Number(clientUpdatedAt || 0);
        const serverAdminOverrideAt = Number(existing.adminOverrideAt || 0);
        const clientAdminOverrideAt = Number(rawBody.adminOverrideAt || 0);

        const hasUnacknowledgedManualEdit =
          serverAdminOverrideAt > 0 &&
          clientAdminOverrideAt < serverAdminOverrideAt;

        const isIncomingStrictlyOlder =
          incomingUpdatedAt > 0 &&
          existingUpdatedAt > 0 &&
          incomingUpdatedAt < existingUpdatedAt;

        const isIncomingBehindInProgress =
          incomingDraws < existingDraws || incomingBoosters < existingBoosters;

        const hasServerAsyncUpdate =
          isIncomingStrictlyOlder &&
          incomingDraws <= existingDraws &&
          incomingBoosters <= existingBoosters;

        if (
          hasUnacknowledgedManualEdit ||
          hasServerAsyncUpdate ||
          isIncomingBehindInProgress
        ) {
          return { user: existing, serverIsNewer: true };
        }
      }

      const now = Date.now();
      const existingClaimDate = String(existing.lastDailyClaimDate || '');
      const incomingClaimDate = String(body.lastDailyClaimDate || '');
      const resolvedClaimDate =
        incomingClaimDate > existingClaimDate
          ? incomingClaimDate
          : existingClaimDate;

      const existingWins = Array.isArray(existing.claimedMarketWins)
        ? existing.claimedMarketWins
        : [];
      const incomingWins = Array.isArray(body.claimedMarketWins)
        ? body.claimedMarketWins
        : [];
      const mergedWins = Array.from(
        new Set([...existingWins, ...incomingWins])
      ).slice(-200);

      let mergedCollection = Array.isArray(body.collection)
        ? body.collection
        : existing.collection || [];

      if (
        existingWins.length > incomingWins.length &&
        Array.isArray(body.collection)
      ) {
        const missingWinIds = existingWins.filter(
          (id) => !incomingWins.includes(id)
        );
        if (missingWinIds.length > 0) {
          try {
            const allListings = loadJsonArrayFile(marketFile);
            for (const winId of missingWinIds) {
              const winListing = allListings.find((l) => l && l.id === winId);
              if (winListing?.card) {
                const hasCard = mergedCollection.some(
                  (c) => String(c.id) === String(winListing.card.id)
                );
                if (!hasCard) {
                  mergedCollection = addCardsToUserCollection(mergedCollection, [
                    { card: winListing.card, qty: 1 },
                  ]);
                }
              }
            }
          } catch {
            // Ignorer
          }
        }
      }

      const merged = {
        ...existing,
        ...body,
        collection: mergedCollection,
        claimedMarketWins: mergedWins,
        code: cleanCode,
        publicId: toPublicUserId(cleanCode),
        lastDailyClaimDate: resolvedClaimDate,
        createdAt: existing.createdAt || body.createdAt || now,
        updatedAt: existing.updatedAt || clientTimestampOrNow(clientUpdatedAt, now),
      };

      // Préserve uniquement un adminOverrideAt déjà inscrit côté serveur (jamais forgé par le client)
      if (Number(existing.adminOverrideAt) > 0) {
        merged.adminOverrideAt = Number(existing.adminOverrideAt);
      } else {
        delete merged.adminOverrideAt;
      }

      if (Array.isArray(merged.snapshots)) {
        merged.snapshots = merged.snapshots
          .filter(
            (s) =>
              s &&
              typeof s.timestamp === 'number' &&
              !(
                s.uniqueCardsCount === 0 &&
                s.totalCardsCount === 0 &&
                (s.wikithunes === 3000 || s.wikithunes === 450)
              )
          )
          .map((s) => ({ ...s, userCode: cleanCode }));
      }

      let persisted = merged;
      if (hasUserAccountChanged(existing, merged, clientUpdatedAt)) {
        const clampedClientTs = Math.min(clientUpdatedAt || 0, now + 60_000);
        merged.updatedAt = exists
          ? Math.max(now, clampedClientTs)
          : clampedClientTs || now;
        persisted = saveUserFile(cleanCode, merged, {
          preserveUpdatedAt: true,
        });
      }

      return { user: persisted, serverIsNewer: false };
    });

    if (result.rateLimitedCreation) {
      res.statusCode = 429;
      res.end(
        JSON.stringify({
          ok: false,
          error: 'Trop de créations de comptes récentes. Réessayez dans une minute.',
        })
      );
      return true;
    }

    res.statusCode = 200;
    res.end(
      JSON.stringify({
        ok: true,
        user: result.user,
        serverIsNewer: result.serverIsNewer,
      })
    );
    return true;
  }

  // DELETE /api/users/:code (suppression de compte confirmée par en-tête X-User-Code et nettoyage en cascade)
  if (req.method === 'DELETE') {
    if (isPublicLookup || !viewerCode || viewerCode !== cleanCode) {
      res.statusCode = 403;
      res.end(
        JSON.stringify({
          ok: false,
          error: 'Action de suppression non autorisée.',
        })
      );
      return true;
    }

    if (
      checkRateLimit(
        failedLookupAttempts,
        clientIp,
        MAX_FAILED_LOOKUPS_PER_MIN,
        false
      )
    ) {
      res.statusCode = 429;
      res.end(
        JSON.stringify({
          ok: false,
          error: 'Trop de tentatives. Réessayez dans une minute.',
        })
      );
      return true;
    }

    const deleted = withTransaction(() => {
      const wasDeleted = deleteUserFile(cleanCode);
      if (!wasDeleted) return false;

      const allListings = loadJsonArrayFile(marketFile);
      const nextListings = allListings.filter((l) => l.sellerCode !== cleanCode);
      if (nextListings.length !== allListings.length) {
        saveJsonArrayFile(marketFile, nextListings);
      }

      const allTrades = loadJsonArrayFile(tradesFile);
      const nextTrades = allTrades.filter(
        (t) => t.fromCode !== cleanCode && t.toCode !== cleanCode
      );
      if (nextTrades.length !== allTrades.length) {
        saveJsonArrayFile(tradesFile, nextTrades);
      }
      return true;
    });

    if (!deleted) {
      checkRateLimit(
        failedLookupAttempts,
        clientIp,
        MAX_FAILED_LOOKUPS_PER_MIN,
        true
      );
      res.statusCode = 404;
      res.end(JSON.stringify({ ok: false, error: 'Compte introuvable.' }));
      return true;
    }

    res.statusCode = 200;
    res.end(
      JSON.stringify({
        ok: true,
        message: 'Compte supprimé avec succès',
      })
    );
    return true;
  }

  return false;
}

function clientTimestampOrNow(clientTs, now) {
  if (clientTs > 0 && clientTs <= now + 60_000) {
    return clientTs;
  }
  return now;
}
