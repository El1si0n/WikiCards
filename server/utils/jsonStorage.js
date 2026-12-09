/**
 * @file Rôle : Moteur de persistance SQLite natif (`node:sqlite` en mode WAL) avec secret `publicId`, migration/assainissement automatique et cache d'annuaire.
 * Dépendances : `node:fs`, `node:path`, `node:crypto`, `node:sqlite`, `./validators.js`.
 * Effets de bord : Création/ouverture de `data/wikicards.db` (WAL) et `data/.server_secret`, assainissement au démarrage et requêtes SQL transactionnelles.
 */

import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { DatabaseSync } from 'node:sqlite';
import {
  sanitizeCode,
  setPublicIdSecret,
  isValidUserCode,
  toPublicUserId,
  isPublicUserId,
  isValidCard,
  sanitizeCardObject,
  sanitizeUserPayload,
  stripSnapshotSecrets,
  isAllowedWikiMediaUrl,
  isAllowedWikiArticleUrl,
} from './validators.js';

const memoryLocks = new Map();
let directoryCacheInvalidator = null;

export const dataDir = process.env.DATA_DIR
  ? path.resolve(process.env.DATA_DIR)
  : path.resolve(process.cwd(), 'data');

export const usersDir = path.join(dataDir, 'users');
export const dbFile = path.join(dataDir, 'wikicards.db');
export const serverSecretFile = path.join(dataDir, '.server_secret');
export const tradesFile = path.join(dataDir, 'trades.json');
export const marketFile = path.join(dataDir, 'market.json');

const DEFAULT_AVATAR_URL =
  'https://fr.wikipedia.org/static/images/icons/wikipedia.png';
const MAX_RESOLVED_KV_HISTORY = 300;

let dbInstance = null;
let cachedSummaries = null;
let transactionDepth = 0;
let serverSecretInitialized = false;

/**
 * Charge ou génère de façon persistante le secret cryptographique local (`data/.server_secret`)
 * servant à saler les identifiants publics `PUB-XXXXXXXX`.
 */
function ensureServerSecretLoaded() {
  if (serverSecretInitialized) return;
  serverSecretInitialized = true;

  if (
    typeof process.env.PUBLIC_ID_SECRET === 'string' &&
    process.env.PUBLIC_ID_SECRET.trim().length >= 16
  ) {
    setPublicIdSecret(process.env.PUBLIC_ID_SECRET.trim());
    return;
  }

  ensureDir();
  try {
    if (fs.existsSync(serverSecretFile)) {
      const saved = fs.readFileSync(serverSecretFile, 'utf-8').trim();
      if (saved.length >= 32) {
        setPublicIdSecret(saved);
        return;
      }
    }
    const generated = crypto.randomBytes(32).toString('hex');
    fs.writeFileSync(serverSecretFile, generated, {
      encoding: 'utf-8',
      mode: 0o600,
    });
    setPublicIdSecret(generated);
  } catch {
    // Repli mémoire aléatoire si le système de fichiers bloque l'écriture du fichier caché
    setPublicIdSecret(crypto.randomBytes(32).toString('hex'));
  }
}

/**
 * Enregistre une fonction de rappel appelée lors de la modification d'un profil joueur pour vider le cache d'annuaire.
 * @param {() => void} fn - Fonction d'invalidation
 */
export function registerDirectoryCacheInvalidator(fn) {
  directoryCacheInvalidator = fn;
}

/**
 * Déclenche l'invalidation du cache d'annuaire des utilisateurs.
 */
export function triggerDirectoryCacheInvalidation() {
  cachedSummaries = null;
  if (typeof directoryCacheInvalidator === 'function') {
    try {
      directoryCacheInvalidator();
    } catch {
      // Ignorer toute erreur d'invalidation
    }
  }
}

/**
 * Exécute une fonction asynchrone sous un verrou de concurrence exclusif basé sur une clé (file d'attente FIFO).
 *
 * @template T
 * @param {string} lockKey - Clé d'identification du verrou (ex: 'market', 'trades')
 * @param {() => Promise<T>} asyncFn - Fonction asynchrone à exécuter en exclusion mutuelle
 * @returns {Promise<T>} Résultat de la fonction asynchrone
 */
export async function withLock(lockKey, asyncFn) {
  const prevPromise = memoryLocks.get(lockKey) || Promise.resolve();
  let release;
  const gate = new Promise((resolve) => {
    release = resolve;
  });
  const currentPromise = prevPromise.then(
    () => gate,
    () => gate
  );
  memoryLocks.set(lockKey, currentPromise);

  try {
    await prevPromise;
  } catch {
    // Ignorer l'erreur d'une opération précédente dans la file d'attente
  }

  try {
    return await asyncFn();
  } finally {
    release();
    if (memoryLocks.get(lockKey) === currentPromise) {
      memoryLocks.delete(lockKey);
    }
  }
}

/**
 * Assure que le répertoire `data/` existe sur le disque.
 */
export function ensureDir() {
  if (!fs.existsSync(dataDir)) {
    fs.mkdirSync(dataDir, { recursive: true });
  }
}

/**
 * Construit le résumé léger d'annuaire d'un joueur pour la route `GET /api/users`.
 * Pré-calculé à la sauvegarde pour éviter de désérialiser toutes les collections lors des requêtes communautaires.
 *
 * @param {object} userObj - Objet compte joueur complet
 * @returns {object} Résumé statistique et vitrine pour l'annuaire
 */
export function buildUserDirectorySummary(userObj) {
  const cleanCode = sanitizeCode(userObj?.code);
  const col = Array.isArray(userObj?.collection) ? userObj.collection : [];
  const showcaseIds = Array.isArray(userObj?.profile?.showcaseIds)
    ? userObj.profile.showcaseIds
    : [];
  const showcaseCards = showcaseIds
    .map((id) =>
      id && id !== 'null'
        ? col.find((c) => String(c.id) === String(id)) || null
        : null
    )
    .filter(Boolean);

  const rawShelves =
    Array.isArray(userObj?.profile?.shelves) && userObj.profile.shelves.length > 0
      ? userObj.profile.shelves
      : [
          {
            id: 'shelf-1',
            name: 'Vitrine du collectionneur',
            cardIds: showcaseIds,
          },
        ];

  const resolvedShelves = rawShelves.slice(0, 4).map((shelf, idx) => {
    const cardIds = [0, 1, 2, 3, 4, 5].map((i) =>
      shelf?.cardIds?.[i] && shelf.cardIds[i] !== 'null'
        ? String(shelf.cardIds[i])
        : null
    );
    const fallbackName =
      idx === 0 ? 'Vitrine du collectionneur' : `Étagère ${idx + 1}`;
    return {
      id: String(shelf?.id || `shelf-${idx + 1}`).slice(0, 40),
      name:
        String(shelf?.name || fallbackName).trim().slice(0, 45) || fallbackName,
      cardIds,
      cards: cardIds.map((id) =>
        id ? col.find((c) => String(c.id) === String(id)) || null : null
      ),
    };
  });

  const baseMap = { C: 10, PC: 35, R: 125, SR: 420, UR: 710, L: 2100 };
  let totalCardsCount = 0;
  let legendaryCount = 0;
  let ultraRareCount = 0;
  let superRareCount = 0;
  let rareCount = 0;
  let uncommonCount = 0;
  let commonCount = 0;
  let gifCount = 0;
  let collectionValue = 0;

  for (const c of col) {
    if (!c) continue;
    const qty = Number(c.count) || 1;
    totalCardsCount += qty;
    if (c.rarity === 'L') legendaryCount += qty;
    else if (c.rarity === 'UR') ultraRareCount += qty;
    else if (c.rarity === 'SR') superRareCount += qty;
    else if (c.rarity === 'R') rareCount += qty;
    else if (c.rarity === 'PC') uncommonCount += qty;
    else if (c.rarity === 'C') commonCount += qty;

    const isGifCard = Boolean(
      c.isFoil ||
        c.isShiny ||
        c.isGif ||
        (typeof c.image === 'string' && c.image.toLowerCase().includes('.gif'))
    );
    if (isGifCard) gifCount += qty;

    const base = baseMap[c.rarity] || 10;
    const mult = c.isShiny ? 3 : 1;
    collectionValue += base * mult * qty;
  }

  const rawUsername = String(userObj?.profile?.username || '').trim().slice(0, 40);
  const safeUsername =
    !rawUsername || isValidUserCode(rawUsername) ? 'Wikipédien' : rawUsername;
  const rawAvatar = String(userObj?.profile?.avatar || '').trim();
  const safeAvatar = isAllowedWikiMediaUrl(rawAvatar)
    ? rawAvatar
    : DEFAULT_AVATAR_URL;
  const rawAvatarUrl = String(userObj?.profile?.avatarUrl || '').trim();
  const safeAvatarUrl = isAllowedWikiArticleUrl(rawAvatarUrl)
    ? rawAvatarUrl
    : '';

  return {
    code: cleanCode,
    publicId: toPublicUserId(cleanCode),
    username: safeUsername,
    avatar: safeAvatar,
    avatarTitle: String(userObj?.profile?.avatarTitle || '').slice(0, 200),
    avatarUrl: safeAvatarUrl,
    bio: String(userObj?.profile?.bio || '').slice(0, 500),
    showcaseIds,
    showcaseCards,
    shelves: resolvedShelves,
    uniqueCardsCount: col.length,
    totalCardsCount,
    legendaryCount,
    ultraRareCount,
    superRareCount,
    rareCount,
    uncommonCount,
    commonCount,
    gifCount,
    collectionValue,
    wikithunes: typeof userObj?.wikithunes === 'number' ? userObj.wikithunes : 0,
    stats: userObj?.stats || {},
    createdAt: userObj?.createdAt || 0,
    snapshots: stripSnapshotSecrets(userObj?.snapshots, 30),
    updatedAt: Number(userObj?.updatedAt || 0),
  };
}

/**
 * Lit et parse un fichier JSON en toute sécurité avec une valeur de repli en cas d'erreur.
 * @template T
 * @param {string} filePath - Chemin absolu du fichier
 * @param {T} fallback - Valeur retournée si le fichier est manquant ou invalide
 * @returns {T} Contenu désérialisé ou fallback
 */
export function safeReadJsonSync(filePath, fallback = null) {
  if (!fs.existsSync(filePath)) return fallback;
  try {
    const raw = fs.readFileSync(filePath, 'utf-8');
    return JSON.parse(raw);
  } catch {
    return fallback;
  }
}

/**
 * Migre automatiquement les anciens fichiers `data/users/*.json`, `data/market.json` et `data/trades.json`
 * vers la base SQLite lors du premier démarrage, puis supprime les fichiers utilisateurs migrés.
 *
 * @param {DatabaseSync} db - Instance SQLite ouverte
 */
function migrateLegacyJsonFiles(db) {
  const insertUserStmt = db.prepare(`
    INSERT OR IGNORE INTO users (code, public_id, updated_at, data_json, summary_json)
    VALUES (?, ?, ?, ?, ?)
  `);

  db.exec('BEGIN IMMEDIATE');
  try {
    // 1. Migration des comptes joueurs JSON dans data/users/
    if (fs.existsSync(usersDir)) {
      const files = fs
        .readdirSync(usersDir)
        .filter(
          (f) =>
            f.endsWith('.json') &&
            !f.startsWith('.tmp.') &&
            f !== 'WIKI-1234.json'
        );

      for (const file of files) {
        const fullPath = path.join(usersDir, file);
        try {
          const parsed = safeReadJsonSync(fullPath, null);
          if (!parsed || typeof parsed !== 'object') continue;
          const cleanCode = sanitizeCode(
            parsed.code || path.basename(file, '.json')
          );
          if (!isValidUserCode(cleanCode)) continue;

          const normalized = {
            ...parsed,
            code: cleanCode,
            publicId: toPublicUserId(cleanCode),
            updatedAt: Number(parsed.updatedAt) || Date.now(),
          };
          const summary = buildUserDirectorySummary(normalized);
          insertUserStmt.run(
            cleanCode,
            normalized.publicId,
            normalized.updatedAt,
            JSON.stringify(normalized),
            JSON.stringify(summary)
          );
          fs.unlinkSync(fullPath);
        } catch {
          // Conserver le fichier en cas d'erreur de lecture
        }
      }
    }

    // 2. Migration des registres market.json et trades.json vers kv_store
    const hasKvStmt = db.prepare('SELECT 1 FROM kv_store WHERE key = ?');
    const insertKvStmt = db.prepare(`
      INSERT OR IGNORE INTO kv_store (key, data_json, updated_at)
      VALUES (?, ?, ?)
    `);

    if (!hasKvStmt.get('market')) {
      const marketData = safeReadJsonSync(marketFile, []);
      const validMarket = Array.isArray(marketData) ? marketData : [];
      insertKvStmt.run('market', JSON.stringify(validMarket), Date.now());
    }

    if (!hasKvStmt.get('trades')) {
      const tradesData = safeReadJsonSync(tradesFile, []);
      const validTrades = Array.isArray(tradesData) ? tradesData : [];
      insertKvStmt.run('trades', JSON.stringify(validTrades), Date.now());
    }

    db.exec('COMMIT');
  } catch (err) {
    try {
      db.exec('ROLLBACK');
    } catch {
      // Ignorer
    }
    console.error('[WikiCards SQLite Migration Error]:', err);
  }
}

/**
 * Réindexe les `public_id` salés, purge tout `userCode` des résumés publics `summary_json`
 * et nettoie les éventuelles cartes forgées hors-Wikipédia dans `users`, `market` et `trades`.
 *
 * @param {DatabaseSync} db - Instance SQLite ouverte
 */
function reconcileDatabaseSecurity(db) {
  db.exec('BEGIN IMMEDIATE');
  try {
    const rows = db
      .prepare('SELECT code, public_id, updated_at, data_json, summary_json FROM users')
      .all();
    const updateStmt = db.prepare(`
      UPDATE users
      SET public_id = ?, data_json = ?, summary_json = ?
      WHERE code = ?
    `);
    const deleteInvalidUserStmt = db.prepare('DELETE FROM users WHERE code = ?');

    for (const row of rows) {
      const cleanCode = sanitizeCode(row.code);
      if (!isValidUserCode(cleanCode)) {
        deleteInvalidUserStmt.run(row.code);
        continue;
      }
      let parsed = null;
      try {
        parsed = JSON.parse(row.data_json);
      } catch {
        continue;
      }
      if (!parsed || typeof parsed !== 'object') continue;

      const expectedPublicId = toPublicUserId(cleanCode);
      const sanitizedPayload = sanitizeUserPayload(parsed, parsed);
      if (Array.isArray(sanitizedPayload.snapshots)) {
        sanitizedPayload.snapshots = sanitizedPayload.snapshots.map((s) => ({
          ...s,
          userCode: cleanCode,
        }));
      }

      const nextData = {
        ...sanitizedPayload,
        code: cleanCode,
        publicId: expectedPublicId,
        createdAt: Number(parsed.createdAt) || Number(row.updated_at) || Date.now(),
        updatedAt: Number(parsed.updatedAt) || Number(row.updated_at) || Date.now(),
      };
      if (Number(parsed.adminOverrideAt) > 0) {
        nextData.adminOverrideAt = Number(parsed.adminOverrideAt);
      }

      const nextSummary = buildUserDirectorySummary(nextData);
      const nextDataJson = JSON.stringify(nextData);
      const nextSummaryJson = JSON.stringify(nextSummary);

      if (
        row.public_id !== expectedPublicId ||
        row.data_json !== nextDataJson ||
        row.summary_json !== nextSummaryJson
      ) {
        updateStmt.run(expectedPublicId, nextDataJson, nextSummaryJson, row.code);
      }
    }

    // Assainissement des registres market et trades (retrait des cartes forgées ou pseudos exposant un WIKI-*)
    const getKvStmt = db.prepare('SELECT data_json FROM kv_store WHERE key = ?');
    const setKvStmt = db.prepare(
      'UPDATE kv_store SET data_json = ?, updated_at = ? WHERE key = ?'
    );

    const marketRow = getKvStmt.get('market');
    if (marketRow?.data_json) {
      try {
        const rawListings = JSON.parse(marketRow.data_json);
        if (Array.isArray(rawListings)) {
          const cleanListings = rawListings
            .filter((l) => l && typeof l === 'object' && isValidCard(l.card))
            .map((l) => ({
              ...l,
              sellerUsername:
                !l.sellerUsername || isValidUserCode(l.sellerUsername)
                  ? 'Wikipédien'
                  : String(l.sellerUsername).slice(0, 40),
              sellerAvatar: isAllowedWikiMediaUrl(l.sellerAvatar)
                ? l.sellerAvatar
                : DEFAULT_AVATAR_URL,
              highestBidderUsername: l.highestBidderUsername
                ? isValidUserCode(l.highestBidderUsername)
                  ? 'Wikipédien'
                  : String(l.highestBidderUsername).slice(0, 40)
                : null,
              buyerUsername: l.buyerUsername
                ? isValidUserCode(l.buyerUsername)
                  ? 'Wikipédien'
                  : String(l.buyerUsername).slice(0, 40)
                : l.buyerUsername,
              card: { ...sanitizeCardObject(l.card), count: 1 },
            }));
          const nextMarketJson = JSON.stringify(cleanListings);
          if (nextMarketJson !== marketRow.data_json) {
            setKvStmt.run(nextMarketJson, Date.now(), 'market');
          }
        }
      } catch {
        // Ignorer
      }
    }

    const tradesRow = getKvStmt.get('trades');
    if (tradesRow?.data_json) {
      try {
        const rawTrades = JSON.parse(tradesRow.data_json);
        if (Array.isArray(rawTrades)) {
          const sanitizeTradeEntry = (entry) => {
            const rawCard = entry?.card || entry;
            if (!isValidCard(rawCard)) return null;
            const cleanCard = sanitizeCardObject(rawCard);
            const qty = Math.max(1, Math.min(99, Math.floor(Number(entry?.qty) || 1)));
            return { id: cleanCard.id, card: { ...cleanCard, count: 1 }, qty };
          };
          const cleanTrades = rawTrades
            .filter((t) => t && typeof t === 'object')
            .map((t) => {
              const offered = Array.isArray(t.offeredCards)
                ? t.offeredCards.map(sanitizeTradeEntry).filter(Boolean)
                : [];
              const requested = Array.isArray(t.requestedCards)
                ? t.requestedCards.map(sanitizeTradeEntry).filter(Boolean)
                : [];
              if (offered.length === 0 && requested.length === 0) return null;
              return {
                ...t,
                fromUsername:
                  !t.fromUsername || isValidUserCode(t.fromUsername)
                    ? 'Wikipédien'
                    : String(t.fromUsername).slice(0, 40),
                fromAvatar: isAllowedWikiMediaUrl(t.fromAvatar)
                  ? t.fromAvatar
                  : DEFAULT_AVATAR_URL,
                toUsername:
                  !t.toUsername || isValidUserCode(t.toUsername)
                    ? 'Wikipédien'
                    : String(t.toUsername).slice(0, 40),
                toAvatar: isAllowedWikiMediaUrl(t.toAvatar)
                  ? t.toAvatar
                  : DEFAULT_AVATAR_URL,
                offeredCards: offered,
                requestedCards: requested,
              };
            })
            .filter(Boolean);
          const nextTradesJson = JSON.stringify(cleanTrades);
          if (nextTradesJson !== tradesRow.data_json) {
            setKvStmt.run(nextTradesJson, Date.now(), 'trades');
          }
        }
      } catch {
        // Ignorer
      }
    }

    db.exec('COMMIT');
  } catch (err) {
    try {
      db.exec('ROLLBACK');
    } catch {
      // Ignorer
    }
    console.error('[WikiCards Security Reconcile Error]:', err);
  }
}

/**
 * Retourne l'instance singleton SQLite configurée en mode WAL (initialisation paresseuse).
 * @returns {DatabaseSync} Instance SQLite prête à l'emploi
 */
export function getDb() {
  if (dbInstance) return dbInstance;
  ensureDir();
  ensureServerSecretLoaded();

  const db = new DatabaseSync(dbFile);
  db.exec(`
    PRAGMA journal_mode = WAL;
    PRAGMA synchronous = NORMAL;
    PRAGMA busy_timeout = 5000;
    PRAGMA temp_store = MEMORY;
    PRAGMA cache_size = -8000;
  `);

  db.exec(`
    CREATE TABLE IF NOT EXISTS users (
      code TEXT PRIMARY KEY,
      public_id TEXT UNIQUE NOT NULL,
      updated_at INTEGER NOT NULL,
      data_json TEXT NOT NULL,
      summary_json TEXT NOT NULL
    );
    CREATE INDEX IF NOT EXISTS idx_users_public_id ON users(public_id);
    CREATE INDEX IF NOT EXISTS idx_users_updated_at ON users(updated_at DESC);

    CREATE TABLE IF NOT EXISTS kv_store (
      key TEXT PRIMARY KEY,
      data_json TEXT NOT NULL,
      updated_at INTEGER NOT NULL
    );

    CREATE TABLE IF NOT EXISTS pageviews_cache (
      cache_key TEXT PRIMARY KEY,
      views INTEGER NOT NULL,
      expires_at INTEGER NOT NULL
    );
    CREATE INDEX IF NOT EXISTS idx_pageviews_expires_at ON pageviews_cache(expires_at);
  `);

  migrateLegacyJsonFiles(db);
  reconcileDatabaseSecurity(db);
  dbInstance = db;

  process.once('exit', () => {
    if (dbInstance) {
      try {
        dbInstance.close();
      } catch {
        // Ignorer à la fermeture
      }
      dbInstance = null;
    }
  });

  return dbInstance;
}

/**
 * Exécute une fonction synchrone à l'intérieur d'une transaction SQLite atomique (`BEGIN IMMEDIATE ... COMMIT`).
 * Garantit l'isolation stricte ACID contre les conditions de concurrence (marché, échanges, synchro).
 *
 * @template T
 * @param {() => T} syncFn - Opérations SQLite synchrones à exécuter atomiquement
 * @returns {T} Valeur retournée par `syncFn`
 */
export function withTransaction(syncFn) {
  const db = getDb();
  if (transactionDepth > 0) {
    return syncFn();
  }

  transactionDepth += 1;
  db.exec('BEGIN IMMEDIATE');
  try {
    const result = syncFn();
    db.exec('COMMIT');
    return result;
  } catch (err) {
    try {
      db.exec('ROLLBACK');
    } catch {
      // Ignorer
    }
    throw err;
  } finally {
    transactionDepth -= 1;
  }
}

/**
 * Résout un identifiant joueur (code secret `WIKI-...` ou identifiant public `PUB-...`) en son code interne.
 * @param {string} codeOrPublicId - Code secret ou identifiant public
 * @returns {string|null} Code interne normalisé ou null s'il est introuvable/invalide
 */
export function resolveUserCode(codeOrPublicId) {
  const clean = sanitizeCode(codeOrPublicId);
  if (!clean) return null;
  const db = getDb();

  if (isPublicUserId(clean)) {
    const row = db
      .prepare('SELECT code FROM users WHERE public_id = ?')
      .get(clean);
    return row ? row.code : null;
  }

  if (!isValidUserCode(clean)) return null;
  const row = db.prepare('SELECT code FROM users WHERE code = ?').get(clean);
  return row ? row.code : clean;
}

/**
 * Charge les données d'un compte utilisateur depuis SQLite par son code secret ou son identifiant public.
 * @param {string} codeOrPublicId - Code du compte joueur ou identifiant public
 * @returns {object|null} Objet utilisateur complet ou null si inexistant/invalide
 */
export function loadUserFile(codeOrPublicId) {
  const clean = sanitizeCode(codeOrPublicId);
  if (!clean) return null;
  const db = getDb();

  const row = isPublicUserId(clean)
    ? db.prepare('SELECT data_json FROM users WHERE public_id = ?').get(clean)
    : isValidUserCode(clean)
    ? db.prepare('SELECT data_json FROM users WHERE code = ?').get(clean)
    : null;

  if (!row || !row.data_json) return null;
  try {
    const parsed = JSON.parse(row.data_json);
    if (!parsed || typeof parsed !== 'object') return null;
    const resolvedCode = sanitizeCode(parsed.code || clean);
    return {
      ...parsed,
      code: resolvedCode,
      publicId: toPublicUserId(resolvedCode),
    };
  } catch {
    return null;
  }
}

/**
 * Sauvegarde les données d'un compte utilisateur dans SQLite avec horodatage et mise à jour de son résumé d'annuaire.
 *
 * @param {string} code - Code secret du compte joueur
 * @param {object} userObj - Données de compte à enregistrer
 * @param {{ preserveUpdatedAt?: boolean }} [options={}] - Options d'enregistrement
 * @returns {object|null} Objet utilisateur persisté
 */
export function saveUserFile(code, userObj, options = {}) {
  const cleanCode = sanitizeCode(code);
  if (!isValidUserCode(cleanCode) || isPublicUserId(cleanCode)) return null;

  const db = getDb();
  const publicId = toPublicUserId(cleanCode);
  const nextUpdatedAt =
    options.preserveUpdatedAt && Number(userObj?.updatedAt) > 0
      ? Number(userObj.updatedAt)
      : Date.now();

  const next = {
    ...userObj,
    code: cleanCode,
    publicId,
    updatedAt: nextUpdatedAt,
  };

  const summary = buildUserDirectorySummary(next);

  db.prepare(`
    INSERT INTO users (code, public_id, updated_at, data_json, summary_json)
    VALUES (?, ?, ?, ?, ?)
    ON CONFLICT(code) DO UPDATE SET
      public_id = excluded.public_id,
      updated_at = excluded.updated_at,
      data_json = excluded.data_json,
      summary_json = excluded.summary_json
  `).run(
    cleanCode,
    publicId,
    nextUpdatedAt,
    JSON.stringify(next),
    JSON.stringify(summary)
  );

  triggerDirectoryCacheInvalidation();
  return next;
}

/**
 * Supprime définitivement un compte joueur de la base SQLite.
 * @param {string} code - Code secret du compte à supprimer
 * @returns {boolean} Vrai si au moins une ligne a été supprimée
 */
export function deleteUserFile(code) {
  const cleanCode = sanitizeCode(code);
  if (!isValidUserCode(cleanCode) || isPublicUserId(cleanCode)) return false;

  const db = getDb();
  const info = db.prepare('DELETE FROM users WHERE code = ?').run(cleanCode);
  triggerDirectoryCacheInvalidation();
  return Boolean(info && info.changes > 0);
}

/**
 * Retourne la liste complète des résumés d'annuaire de tous les joueurs inscrits,
 * triée du plus récemment actif au plus ancien (avec mise en cache mémoire).
 *
 * @returns {Array<object>} Liste des résumés joueurs
 */
export function getAllUserSummaries() {
  if (Array.isArray(cachedSummaries)) {
    return cachedSummaries;
  }

  const db = getDb();
  const rows = db
    .prepare('SELECT summary_json FROM users ORDER BY updated_at DESC')
    .all();

  const summaries = [];
  for (const row of rows) {
    if (!row?.summary_json) continue;
    try {
      summaries.push(JSON.parse(row.summary_json));
    } catch {
      // Ignorer une entrée corrompue
    }
  }

  cachedSummaries = summaries;
  return summaries;
}

function resolveKvKeyFromPath(filePath) {
  const base = path.basename(String(filePath || ''));
  if (base === 'market.json') return 'market';
  if (base === 'trades.json') return 'trades';
  return null;
}

/**
 * Charge un tableau de données (`market` ou `trades`) depuis SQLite `kv_store`.
 * @param {string} filePath - Chemin identifiant le registre (`marketFile` ou `tradesFile`)
 * @returns {Array<object>} Tableau désérialisé ou tableau vide si absent
 */
export function loadJsonArrayFile(filePath) {
  const kvKey = resolveKvKeyFromPath(filePath);
  if (!kvKey) {
    const parsed = safeReadJsonSync(filePath, []);
    return Array.isArray(parsed) ? parsed : [];
  }

  const db = getDb();
  const row = db
    .prepare('SELECT data_json FROM kv_store WHERE key = ?')
    .get(kvKey);
  if (!row?.data_json) return [];

  try {
    const parsed = JSON.parse(row.data_json);
    return Array.isArray(parsed) ? parsed : [];
  } catch {
    return [];
  }
}

/**
 * Persiste un tableau de données (`market` ou `trades`) dans SQLite `kv_store`
 * en plafonnant l'historique terminé pour préserver la RAM du serveur.
 *
 * @param {string} filePath - Chemin identifiant le registre (`marketFile` ou `tradesFile`)
 * @param {Array<object>} arr - Données à persister
 */
export function saveJsonArrayFile(filePath, arr) {
  const safeArr = Array.isArray(arr) ? arr : [];
  const kvKey = resolveKvKeyFromPath(filePath);
  if (!kvKey) return;

  const activeStatus = kvKey === 'market' ? 'active' : 'pending';
  const activeItems = [];
  const resolvedItems = [];
  for (const item of safeArr) {
    if (!item || typeof item !== 'object') continue;
    if (item.status === activeStatus) {
      activeItems.push(item);
    } else if (resolvedItems.length < MAX_RESOLVED_KV_HISTORY) {
      resolvedItems.push(item);
    }
  }
  const boundedArr = [...activeItems, ...resolvedItems];

  const db = getDb();
  const now = Date.now();
  db.prepare(`
    INSERT INTO kv_store (key, data_json, updated_at)
    VALUES (?, ?, ?)
    ON CONFLICT(key) DO UPDATE SET
      data_json = excluded.data_json,
      updated_at = excluded.updated_at
  `).run(kvKey, JSON.stringify(boundedArr), now);
}

/**
 * Lit un lot de compteurs Pageviews encore valides depuis le cache SQLite.
 * @param {string[]} cacheKeys - Clés normalisées `titre::start::end`
 * @returns {Map<string, number>} Dictionnaire des vues trouvées en cache
 */
export function getCachedPageviewsBatch(cacheKeys = []) {
  const result = new Map();
  if (!Array.isArray(cacheKeys) || cacheKeys.length === 0) return result;

  const uniqueKeys = Array.from(new Set(cacheKeys.filter(Boolean))).slice(0, 30);
  if (uniqueKeys.length === 0) return result;

  const db = getDb();
  const now = Date.now();
  const placeholders = uniqueKeys.map(() => '?').join(',');
  const rows = db
    .prepare(
      `SELECT cache_key, views FROM pageviews_cache WHERE cache_key IN (${placeholders}) AND expires_at > ?`
    )
    .all(...uniqueKeys, now);

  for (const row of rows) {
    if (row?.cache_key) {
      result.set(row.cache_key, Number(row.views || 0));
    }
  }
  return result;
}

/**
 * Enregistre un lot de compteurs Pageviews en cache SQLite (24h par défaut) et purge les entrées expirées si besoin.
 * @param {Array<{ cacheKey: string, views: number, expiresAt: number }>} entries - Entrées à persister
 */
export function saveCachedPageviewsBatch(entries = []) {
  if (!Array.isArray(entries) || entries.length === 0) return;

  withTransaction(() => {
    const db = getDb();
    const upsertStmt = db.prepare(`
      INSERT INTO pageviews_cache (cache_key, views, expires_at)
      VALUES (?, ?, ?)
      ON CONFLICT(cache_key) DO UPDATE SET
        views = excluded.views,
        expires_at = excluded.expires_at
    `);
    for (const entry of entries) {
      if (!entry?.cacheKey) continue;
      upsertStmt.run(
        entry.cacheKey,
        Math.max(0, Math.floor(Number(entry.views) || 0)),
        Number(entry.expiresAt) || Date.now() + 24 * 60 * 60 * 1000
      );
    }

    // Purge occasionnelle des entrées expirées pour garder la base légère
    if (Math.random() < 0.05) {
      db.prepare('DELETE FROM pageviews_cache WHERE expires_at <= ?').run(
        Date.now()
      );
    }
  });
}

/**
 * Ajoute une liste de cartes à la collection d'un utilisateur de manière idempotente.
 * Incrémente le champ `count` si la carte est déjà possédée et met à jour `obtainedAt`.
 *
 * @param {Array<object>} collection - Collection existante de cartes
 * @param {Array<object>} cardsToAdd - Cartes ou entrées { card, qty } à ajouter
 * @returns {Array<object>} Nouvelle collection mise à jour
 */
export function addCardsToUserCollection(collection = [], cardsToAdd = []) {
  const map = new Map(collection.map((item) => [String(item.id), { ...item }]));
  const now = Date.now();
  cardsToAdd.forEach((entry, idx) => {
    const rawCard = entry?.card || entry;
    if (!isValidCard(rawCard)) return;
    const card = sanitizeCardObject(rawCard);
    const qty = Math.max(1, Math.min(9999, Math.floor(Number(entry?.qty) || 1)));
    const idKey = String(card.id);
    if (map.has(idKey)) {
      const existing = map.get(idKey);
      map.set(idKey, {
        ...existing,
        count: Math.min(9999, (existing.count || 1) + qty),
        firstObtainedAt:
          existing.firstObtainedAt || existing.obtainedAt || now + idx,
        obtainedAt: now + idx,
      });
    } else {
      map.set(idKey, {
        ...card,
        count: qty,
        firstObtainedAt: now + idx,
        obtainedAt: now + idx,
      });
    }
  });
  return Array.from(map.values());
}

/**
 * Retire une liste de cartes de la collection d'un utilisateur en vérifiant les quantités disponibles.
 *
 * @param {Array<object>} collection - Collection initiale
 * @param {Array<object>} cardsToRemove - Cartes ou entrées { id, qty } à soustraire
 * @returns {{ ok: boolean, collection: Array<object> }} Résultat de l'opération et nouvelle collection
 */
export function removeCardsFromUserCollection(
  collection = [],
  cardsToRemove = []
) {
  const removeMap = {};
  cardsToRemove.forEach((entry) => {
    const idKey = String(entry.id || entry.card?.id);
    const qty = Math.max(1, Number(entry.qty || 1));
    removeMap[idKey] = (removeMap[idKey] || 0) + qty;
  });

  for (const [idKey, neededQty] of Object.entries(removeMap)) {
    const found = collection.find((c) => String(c.id) === idKey);
    if (!found || (found.count || 1) < neededQty) {
      return { ok: false, collection };
    }
  }

  const nextCollection = collection
    .map((item) => {
      const toRem = removeMap[String(item.id)] || 0;
      if (toRem <= 0) return item;
      return {
        ...item,
        count: Math.max(0, (item.count || 1) - toRem),
      };
    })
    .filter((item) => (item.count || 0) > 0);

  return { ok: true, collection: nextCollection };
}

/**
 * Lit et parse de manière asynchrone le corps JSON d'une requête HTTP Node.js.
 * @param {import('node:http').IncomingMessage} req - Requête HTTP entrante
 * @param {number} [maxSizeBytes=1048576] - Taille maximale autorisée en octets (défaut: 1 Mo)
 * @returns {Promise<any>} Données JSON parsées
 */
export function readJsonBody(req, maxSizeBytes = 1024 * 1024) {
  return new Promise((resolve, reject) => {
    const chunks = [];
    let bytesReceived = 0;

    req.on('data', (chunk) => {
      bytesReceived += chunk.length;
      if (bytesReceived > maxSizeBytes) {
        const sizeErr = new Error('Taille de corps de requête dépassée (max 1 Mo)');
        sizeErr.statusCode = 413;
        reject(sizeErr);
        req.destroy();
        return;
      }
      chunks.push(chunk);
    });

    req.on('end', () => {
      try {
        const raw = Buffer.concat(chunks).toString('utf-8');
        resolve(raw ? JSON.parse(raw) : {});
      } catch {
        const parseErr = new Error('Corps JSON invalide');
        parseErr.statusCode = 400;
        reject(parseErr);
      }
    });

    req.on('error', reject);
  });
}
