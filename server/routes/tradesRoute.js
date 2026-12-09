/**
 * @file Rôle : Contrôleur sécurisé des routes d'échanges (/api/trades) : cloisonnement par joueur, validation d'inventaire réel et transfert atomique SQLite.
 * Dépendances : `../utils/jsonStorage.js`, `../utils/validators.js`, `./usersRoute.js`.
 * Effets de bord : Transactions SQLite atomiques sur `kv_store('trades')`, mise à jour des inventaires `users` et limitation de débit.
 */

import {
  tradesFile,
  loadUserFile,
  saveUserFile,
  resolveUserCode,
  loadJsonArrayFile,
  saveJsonArrayFile,
  addCardsToUserCollection,
  removeCardsFromUserCollection,
  readJsonBody,
  withTransaction,
} from '../utils/jsonStorage.js';
import {
  sanitizeCode,
  isValidUserCode,
  isPublicUserId,
  maskCodeForViewer,
  isValidCard,
  sanitizeCardObject,
  isAllowedWikiMediaUrl,
} from '../utils/validators.js';
import { getClientIp, checkRateLimit } from './usersRoute.js';

const DEFAULT_AVATAR_URL =
  'https://fr.wikipedia.org/static/images/icons/wikipedia.png';
const tradeWriteAttempts = new Map();
const MAX_TRADE_WRITES_PER_MIN = 30;
const MAX_CARDS_PER_SIDE = 4;

function resolveSafeUsername(userObj) {
  const raw = String(userObj?.profile?.username || '').trim().slice(0, 40);
  return !raw || isValidUserCode(raw) ? 'Wikipédien' : raw;
}

function resolveSafeAvatar(userObj) {
  const raw = String(userObj?.profile?.avatar || '').trim();
  return isAllowedWikiMediaUrl(raw) ? raw : DEFAULT_AVATAR_URL;
}

/**
 * Agrège et valide une liste de cartes d'échange directement contre le classeur réel stocké en base SQLite.
 * Empêche toute création/forge de carte par désynchronisation entre `entry.id` et `entry.card`.
 *
 * @param {Array<object>} ownerCollection - Collection réelle du joueur en base
 * @param {Array<any>} rawEntries - Liste brute soumise ou enregistrée dans l'offre
 * @returns {{ ok: boolean, entries: Array<{ id: string, card: object, qty: number }> }} Cartes authentiques vérifiées
 */
function resolveVerifiedTradeEntries(ownerCollection = [], rawEntries = []) {
  if (!Array.isArray(rawEntries)) return { ok: false, entries: [] };
  if (rawEntries.length === 0) return { ok: true, entries: [] };

  const qtyById = new Map();
  let totalCards = 0;

  for (const raw of rawEntries) {
    if (!raw || typeof raw !== 'object') return { ok: false, entries: [] };
    const idKey = String(raw.id || raw.card?.id || '').trim();
    if (!idKey) return { ok: false, entries: [] };
    const qty = Math.floor(Number(raw.qty) || 1);
    if (!Number.isFinite(qty) || qty < 1 || qty > MAX_CARDS_PER_SIDE) {
      return { ok: false, entries: [] };
    }
    totalCards += qty;
    if (totalCards > MAX_CARDS_PER_SIDE) {
      return { ok: false, entries: [] };
    }
    qtyById.set(idKey, (qtyById.get(idKey) || 0) + qty);
  }

  const verifiedEntries = [];
  for (const [idKey, neededQty] of qtyById.entries()) {
    const ownedCard = ownerCollection.find((c) => String(c?.id) === idKey);
    if (
      !ownedCard ||
      (Number(ownedCard.count) || 1) < neededQty ||
      !isValidCard(ownedCard)
    ) {
      return { ok: false, entries: [] };
    }
    const cleanCard = sanitizeCardObject(ownedCard);
    verifiedEntries.push({
      id: cleanCard.id,
      card: { ...cleanCard, count: 1 },
      qty: neededQty,
    });
  }

  return { ok: true, entries: verifiedEntries };
}

/**
 * Masque les codes secrets (`fromCode`, `toCode`) d'une offre d'échange
 * pour les joueurs tiers tout en conservant le code du joueur authentifié.
 *
 * @param {object} trade - Offre d'échange brute stockée en base
 * @param {string} viewerCode - Code secret du joueur effectuant la requête
 * @returns {object} Offre sécurisée pour la réponse HTTP
 */
function formatTradeForClient(trade, viewerCode) {
  if (!trade || typeof trade !== 'object') return trade;
  return {
    ...trade,
    fromCode: maskCodeForViewer(trade.fromCode, viewerCode),
    toCode: maskCodeForViewer(trade.toCode, viewerCode),
  };
}

/**
 * Traite les requêtes HTTP ciblant les routes d'échanges `/api/trades`.
 *
 * @param {import('node:http').IncomingMessage} req - Requête HTTP entrante
 * @param {import('node:http').ServerResponse} res - Réponse HTTP sortante
 * @param {string} pathname - Chemin d'accès de l'URL
 * @param {URL} urlObj - Objet URL complet
 * @returns {Promise<boolean>} Vrai si la requête a été prise en charge
 */
export async function handleTradesRoute(req, res, pathname, urlObj) {
  const headerViewerCode = sanitizeCode(req.headers?.['x-user-code'] || '');

  // 1. Lister uniquement ses propres échanges : GET /api/trades
  if (req.method === 'GET' && pathname === '/api/trades') {
    const rawQueryCode = sanitizeCode(urlObj.searchParams.get('code') || '');
    const viewerCode =
      headerViewerCode && isValidUserCode(headerViewerCode)
        ? headerViewerCode
        : rawQueryCode && isValidUserCode(rawQueryCode)
        ? rawQueryCode
        : '';

    if (!viewerCode || isPublicUserId(viewerCode)) {
      res.statusCode = 403;
      res.end(
        JSON.stringify({
          ok: false,
          error: 'Authentification requise pour consulter vos échanges.',
        })
      );
      return true;
    }

    if (rawQueryCode) {
      const resolvedQuery = resolveUserCode(rawQueryCode);
      if (resolvedQuery && resolvedQuery !== viewerCode) {
        res.statusCode = 403;
        res.end(
          JSON.stringify({
            ok: false,
            error: 'Consultation des échanges d’un autre joueur interdite.',
          })
        );
        return true;
      }
    }

    const allTrades = loadJsonArrayFile(tradesFile);
    const filtered = allTrades.filter(
      (t) => t.fromCode === viewerCode || t.toCode === viewerCode
    );
    filtered.sort((a, b) => (b.createdAt || 0) - (a.createdAt || 0));

    const safeTrades = filtered.map((t) => formatTradeForClient(t, viewerCode));
    res.statusCode = 200;
    res.end(JSON.stringify({ ok: true, trades: safeTrades }));
    return true;
  }

  const clientIp = getClientIp(req);

  // 2. Créer une nouvelle offre d'échange vérifiée : POST /api/trades
  if (req.method === 'POST' && pathname === '/api/trades') {
    if (
      checkRateLimit(
        tradeWriteAttempts,
        clientIp,
        MAX_TRADE_WRITES_PER_MIN,
        true
      )
    ) {
      res.statusCode = 429;
      res.end(
        JSON.stringify({
          ok: false,
          error: 'Trop de propositions d’échange. Réessayez dans une minute.',
        })
      );
      return true;
    }

    const body = await readJsonBody(req);
    const fromCode = sanitizeCode(body?.fromCode);

    if (
      !fromCode ||
      isPublicUserId(fromCode) ||
      !isValidUserCode(fromCode) ||
      (headerViewerCode && headerViewerCode !== fromCode)
    ) {
      res.statusCode = 403;
      res.end(
        JSON.stringify({
          ok: false,
          error: 'Code utilisateur émetteur invalide.',
        })
      );
      return true;
    }

    const rawOffered = Array.isArray(body?.offeredCards)
      ? body.offeredCards
      : [];
    const rawRequested = Array.isArray(body?.requestedCards)
      ? body.requestedCards
      : [];

    if (rawOffered.length === 0 && rawRequested.length === 0) {
      res.statusCode = 400;
      res.end(
        JSON.stringify({
          ok: false,
          error: 'Sélectionnez au moins une carte pour créer une offre.',
        })
      );
      return true;
    }

    if (
      rawOffered.length > MAX_CARDS_PER_SIDE ||
      rawRequested.length > MAX_CARDS_PER_SIDE
    ) {
      res.statusCode = 400;
      res.end(
        JSON.stringify({
          ok: false,
          error: `Maximum ${MAX_CARDS_PER_SIDE} cartes par joueur dans un échange.`,
        })
      );
      return true;
    }

    const outcome = withTransaction(() => {
      const toCode = resolveUserCode(body?.toCode);
      if (!toCode || fromCode === toCode) {
        return {
          status: 400,
          error: 'Codes utilisateurs invalides pour cet échange.',
        };
      }

      const fromUser = loadUserFile(fromCode);
      const toUser = loadUserFile(toCode);
      if (!fromUser || !toUser) {
        return {
          status: 404,
          error: 'Un des deux profils est introuvable.',
        };
      }

      const verifiedOffered = resolveVerifiedTradeEntries(
        fromUser.collection || [],
        rawOffered
      );
      if (!verifiedOffered.ok) {
        return {
          status: 400,
          error:
            'Certaines cartes proposées sont invalides ou absentes de votre classeur.',
        };
      }

      const verifiedRequested = resolveVerifiedTradeEntries(
        toUser.collection || [],
        rawRequested
      );
      if (!verifiedRequested.ok) {
        return {
          status: 400,
          error:
            'Certaines cartes demandées ne sont pas disponibles chez ce joueur.',
        };
      }

      const allTrades = loadJsonArrayFile(tradesFile);
      const newTrade = {
        id: `TRD-${Date.now()}-${Math.random().toString(36).slice(2, 6).toUpperCase()}`,
        fromCode,
        fromUsername: resolveSafeUsername(fromUser),
        fromAvatar: resolveSafeAvatar(fromUser),
        toCode,
        toUsername: resolveSafeUsername(toUser),
        toAvatar: resolveSafeAvatar(toUser),
        offeredCards: verifiedOffered.entries,
        requestedCards: verifiedRequested.entries,
        status: 'pending',
        createdAt: Date.now(),
      };

      allTrades.unshift(newTrade);
      saveJsonArrayFile(tradesFile, allTrades);

      return {
        status: 200,
        trade: formatTradeForClient(newTrade, fromCode),
      };
    });

    res.statusCode = outcome.status;
    if (outcome.error) {
      res.end(JSON.stringify({ ok: false, error: outcome.error }));
    } else {
      res.end(JSON.stringify({ ok: true, trade: outcome.trade }));
    }
    return true;
  }

  // 3. Actions sur une offre : POST /api/trades/:id/(accept|decline|cancel)
  const tradeActionMatch = pathname.match(
    /^\/api\/trades\/([^/]+)\/(accept|decline|cancel)$/
  );
  if (req.method === 'POST' && tradeActionMatch) {
    if (
      checkRateLimit(
        tradeWriteAttempts,
        clientIp,
        MAX_TRADE_WRITES_PER_MIN,
        true
      )
    ) {
      res.statusCode = 429;
      res.end(
        JSON.stringify({
          ok: false,
          error: 'Trop d’actions rapprochées. Réessayez dans une minute.',
        })
      );
      return true;
    }

    const rawBody = await readJsonBody(req).catch(() => ({}));
    const actorCode = sanitizeCode(rawBody?.userCode || '') || headerViewerCode;
    const tradeId = decodeURIComponent(tradeActionMatch[1]);
    const action = tradeActionMatch[2];

    if (
      !actorCode ||
      isPublicUserId(actorCode) ||
      !isValidUserCode(actorCode) ||
      (headerViewerCode && headerViewerCode !== actorCode)
    ) {
      res.statusCode = 403;
      res.end(JSON.stringify({ ok: false, error: 'Action non autorisée.' }));
      return true;
    }

    const outcome = withTransaction(() => {
      const allTrades = loadJsonArrayFile(tradesFile);
      const idx = allTrades.findIndex((t) => t.id === tradeId);

      if (idx === -1) {
        return { status: 404, error: 'Offre introuvable.' };
      }

      const trade = allTrades[idx];
      if (trade.status !== 'pending') {
        return { status: 400, error: 'Cette offre a déjà été traitée.' };
      }

      if (action === 'cancel' && trade.fromCode !== actorCode) {
        return { status: 403, error: 'Action non autorisée.' };
      }
      if (
        (action === 'accept' || action === 'decline') &&
        trade.toCode !== actorCode
      ) {
        return { status: 403, error: 'Action non autorisée.' };
      }

      if (action === 'decline' || action === 'cancel') {
        trade.status = action === 'decline' ? 'declined' : 'cancelled';
        trade.resolvedAt = Date.now();
        saveJsonArrayFile(tradesFile, allTrades);
        return {
          status: 200,
          trade: formatTradeForClient(trade, actorCode),
        };
      }

      // Action === 'accept' : extraction stricte des cartes authentiques depuis les deux collections SQLite
      const fromUser = loadUserFile(trade.fromCode);
      const toUser = loadUserFile(trade.toCode);
      if (!fromUser || !toUser) {
        return { status: 404, error: 'Un des joueurs est introuvable.' };
      }

      const verifiedFrom = resolveVerifiedTradeEntries(
        fromUser.collection || [],
        trade.offeredCards || []
      );
      if (!verifiedFrom.ok) {
        return {
          status: 400,
          error: `${trade.fromUsername} ne possède plus toutes les cartes proposées.`,
        };
      }

      const verifiedTo = resolveVerifiedTradeEntries(
        toUser.collection || [],
        trade.requestedCards || []
      );
      if (!verifiedTo.ok) {
        return {
          status: 400,
          error:
            'Vous ne possédez plus toutes les cartes demandées dans cet échange.',
        };
      }

      const remFrom = removeCardsFromUserCollection(
        fromUser.collection || [],
        verifiedFrom.entries
      );
      if (!remFrom.ok) {
        return {
          status: 400,
          error: `${trade.fromUsername} ne possède plus toutes les cartes proposées.`,
        };
      }

      const remTo = removeCardsFromUserCollection(
        toUser.collection || [],
        verifiedTo.entries
      );
      if (!remTo.ok) {
        return {
          status: 400,
          error:
            'Vous ne possédez plus toutes les cartes demandées dans cet échange.',
        };
      }

      const nextFromCol = addCardsToUserCollection(
        remFrom.collection,
        verifiedTo.entries
      );
      const nextToCol = addCardsToUserCollection(
        remTo.collection,
        verifiedFrom.entries
      );

      const updatedFrom = saveUserFile(trade.fromCode, {
        ...fromUser,
        collection: nextFromCol,
      });
      const updatedTo = saveUserFile(trade.toCode, {
        ...toUser,
        collection: nextToCol,
      });

      trade.offeredCards = verifiedFrom.entries;
      trade.requestedCards = verifiedTo.entries;
      trade.status = 'accepted';
      trade.resolvedAt = Date.now();
      saveJsonArrayFile(tradesFile, allTrades);

      const updatedUser =
        actorCode === trade.fromCode ? updatedFrom : updatedTo;

      return {
        status: 200,
        trade: formatTradeForClient(trade, actorCode),
        updatedUser,
      };
    });

    res.statusCode = outcome.status;
    if (outcome.error) {
      res.end(JSON.stringify({ ok: false, error: outcome.error }));
    } else {
      res.end(
        JSON.stringify({
          ok: true,
          trade: outcome.trade,
          updatedUser: outcome.updatedUser,
        })
      );
    }
    return true;
  }

  return false;
}
