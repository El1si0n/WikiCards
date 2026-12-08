/**
 * @file Rôle : Gestion réactive de l'état du joueur, persistance locale et synchronisation serveur bidirectionnelle.
 * Dépendances : `../services/userStorage`, `../config/rarities`, `../config/themes`, `../config/playerScore`, `../utils/statsHistory`, `../services/sound`.
 * Effets de bord : Lecture/écriture dans localStorage, requêtes réseau vers `/api/users/*`, et déclenchement audio.
 */

import { useState, useEffect, useMemo, useRef, useCallback } from 'react';
import {
  getStoredUserCode,
  clearStoredUserCode,
  setStoredUserCode,
  getDefaultProfile,
  loadLocalProfile,
  saveLocalProfile,
  getStoredUpdatedAt,
  setStoredUpdatedAt,
  isAccountStateNewer,
  fetchServerUserAccount,
  syncUserAccountToServer,
  deleteUserAccount,
} from '../services/userStorage';
import {
  INITIAL_WIKITHUNES,
  DAILY_REWARD_AMOUNT,
  getCardRecycleValue,
  isLocalDevEnvironment,
} from '../config/rarities';
import { detectCardTheme } from '../config/themes';
import { calculatePlayerScore } from '../config/playerScore';
import {
  recordStatsSnapshot,
  getSavedStatsSnapshots,
  getSnapshotStorageKey,
  countRarityCopies,
  countGifCopies,
} from '../utils/statsHistory';
import { soundManager } from '../services/sound';

export const STORAGE_KEYS = {
  COLLECTION: 'wikicards_collection_v1',
  FAVORITES: 'wikicards_favorites_v1',
  STATS: 'wikicards_stats_v1',
  WIKITHUNES: 'wikicards_wikithunes_v1',
  DAILY_REWARD: 'wikicards_daily_reward_claim_v1',
  FREE_BOOSTERS: 'wikicards_free_boosters_count_v1',
  FREE_BOOSTERS_RESET: 'wikicards_free_boosters_reset_v1',
  ACCOUNT_CREATED_AT: 'wikicards_account_created_at_v1',
};

const TWELVE_HOURS_MS = 12 * 60 * 60 * 1000;
const MAX_FREE_BOOSTERS = 2;

/**
 * Retourne la clé de date locale du jour au format YYYY-MM-DD.
 * @returns {string} Date au format ISO court
 */
export function getTodayDateKey() {
  const d = new Date();
  const yyyy = d.getFullYear();
  const mm = String(d.getMonth() + 1).padStart(2, '0');
  const dd = String(d.getDate()).padStart(2, '0');
  return `${yyyy}-${mm}-${dd}`;
}

const LOCAL_DEV_USER_CODE = 'WIKI-DEV0';

function getOrInitLocalUserCode() {
  const existing = getStoredUserCode();
  if (existing) return existing;
  if (isLocalDevEnvironment()) {
    try {
      setStoredUserCode(LOCAL_DEV_USER_CODE);
    } catch {
      // ignore
    }
    return LOCAL_DEV_USER_CODE;
  }
  return null;
}

function resolveTotalCardsDrawn(boostersOpened, rawTotalCardsDrawn) {
  const boosters = Math.max(0, Math.floor(Number(boostersOpened) || 0));
  const raw = Math.max(0, Math.floor(Number(rawTotalCardsDrawn) || 0));
  if (boosters <= 0) return raw;
  // Un booster peut contenir de 4 cartes (Halloween) à 12 cartes (Printemps 6x2).
  // Si raw est dans la fourchette plausible des boosters ouverts, on conserve le décompte exact.
  if (raw >= boosters * 4 && raw <= boosters * 12) {
    return raw;
  }
  return boosters * 6;
}

/**
 * Hook centralisant l'intégralité de l'état joueur, de sa collection et de la synchronisation serveur.
 * @param {Object} [options={}]
 * @param {Function} [options.onHydrateDarkMode] - Callback d'hydratation du thème sombre depuis le profil serveur
 * @param {string[]} [options.readNotifIds=[]] - IDs des notifications lues
 * @param {string[]} [options.dismissedNotifIds=[]] - IDs des notifications rejetées
 * @param {Function} [options.onHydrateNotifIds] - Callback pour hydrater les IDs de notifications du serveur
 * @returns {Object} Ensemble complet de l'état joueur et de ses gestionnaires
 */
export function usePlayerAccount({
  onHydrateDarkMode,
  readNotifIds = [],
  dismissedNotifIds = [],
  onHydrateNotifIds,
} = {}) {
  const [userCode, setUserCode] = useState(() => getOrInitLocalUserCode());
  const [userProfile, setUserProfile] = useState(() => {
    const code = getOrInitLocalUserCode();
    return code ? loadLocalProfile(code) : getDefaultProfile('WIKI-0000');
  });

  const [accountCreatedAt, setAccountCreatedAt] = useState(() => {
    try {
      const saved = Number(localStorage.getItem(STORAGE_KEYS.ACCOUNT_CREATED_AT));
      return saved > 0 ? saved : null;
    } catch {
      return null;
    }
  });

  const [wikithunes, setWikithunes] = useState(() => {
    try {
      const saved = localStorage.getItem(STORAGE_KEYS.WIKITHUNES);
      if (saved !== null) {
        const parsed = JSON.parse(saved);
        if (typeof parsed === 'number' && !Number.isNaN(parsed)) {
          return parsed;
        }
      }
    } catch {
      // ignore
    }
    return INITIAL_WIKITHUNES;
  });

  const [lastDailyClaimDate, setLastDailyClaimDate] = useState(() => {
    try {
      return localStorage.getItem(STORAGE_KEYS.DAILY_REWARD) || '';
    } catch {
      return '';
    }
  });
  const [dailyRewardToast, setDailyRewardToast] = useState(null);

  const [favorites, setFavorites] = useState(() => {
    try {
      const saved = localStorage.getItem(STORAGE_KEYS.FAVORITES);
      if (saved) {
        const parsed = JSON.parse(saved);
        if (Array.isArray(parsed)) {
          return parsed.filter((id) => !String(id).startsWith('demo-'));
        }
      }
    } catch {
      // ignore
    }
    return [];
  });

  const [stats, setStats] = useState(() => {
    try {
      const saved = localStorage.getItem(STORAGE_KEYS.STATS);
      if (saved) {
        const parsed = JSON.parse(saved);
        const boosters = Number(parsed?.boostersOpened || 0);
        return {
          boostersOpened: 0,
          lostMoneyCasino: 0,
          lostCards: 0,
          wonCards: 0,
          netCasinoGains: 0,
          recordStreak: 0,
          ...parsed,
          totalCardsDrawn: resolveTotalCardsDrawn(
            boosters,
            parsed?.totalCardsDrawn
          ),
        };
      }
    } catch {
      // ignore
    }
    return {
      boostersOpened: 0,
      totalCardsDrawn: 0,
      lostMoneyCasino: 0,
      lostCards: 0,
      wonCards: 0,
      netCasinoGains: 0,
      recordStreak: 0,
    };
  });

  const [collection, setCollection] = useState(() => {
    try {
      const saved = localStorage.getItem(STORAGE_KEYS.COLLECTION);
      if (saved) {
        const parsed = JSON.parse(saved);
        if (Array.isArray(parsed)) {
          return parsed.filter((c) => !String(c?.id).startsWith('demo-'));
        }
      }
    } catch {
      // ignore
    }
    return [];
  });

  const playerScore = useMemo(
    () =>
      calculatePlayerScore({
        collection,
        wikithunes,
        stats,
      }),
    [collection, wikithunes, stats]
  );

  const [localUpdatedAt, setLocalUpdatedAt] = useState(() =>
    getStoredUpdatedAt(getStoredUserCode(), collection)
  );
  const [adminOverrideAt, setAdminOverrideAt] = useState(() => {
    try {
      return Number(localStorage.getItem('wikicards_admin_override_at_v1') || 0);
    } catch {
      return 0;
    }
  });
  const isServerHydratedRef = useRef(false);
  const skipNextPushRef = useRef(false);
  const isReconcilingRef = useRef(false);
  const reconcileFnRef = useRef(null);
  const lastLocalMutationAtRef = useRef(0);
  const localUpdatedAtRef = useRef(localUpdatedAt);
  const mutationVersionRef = useRef(0);
  const hasPendingPushRef = useRef(false);

  const bumpLocalUpdatedAt = useCallback(() => {
    const now = Date.now();
    lastLocalMutationAtRef.current = now;
    mutationVersionRef.current += 1;
    hasPendingPushRef.current = true;
    const nextVal = Math.max(now, (Number(localUpdatedAtRef.current) || 0) + 1);
    localUpdatedAtRef.current = nextVal;
    setStoredUpdatedAt(nextVal);
    setLocalUpdatedAt(nextVal);
    return nextVal;
  }, []);

  const [freeBoostersCount, setFreeBoostersCount] = useState(() => {
    try {
      const savedReset = localStorage.getItem(STORAGE_KEYS.FREE_BOOSTERS_RESET);
      const savedCount = localStorage.getItem(STORAGE_KEYS.FREE_BOOSTERS);
      if (savedReset !== null) {
        const resetNum = Number(savedReset);
        if (!Number.isNaN(resetNum) && resetNum > 0) {
          const elapsed = Date.now() - resetNum;
          if (elapsed >= TWELVE_HOURS_MS) {
            return MAX_FREE_BOOSTERS;
          }
          if (savedCount !== null) {
            const parsed = Number(savedCount);
            if (!Number.isNaN(parsed) && parsed >= 0) {
              return Math.min(MAX_FREE_BOOSTERS, parsed);
            }
          }
        }
      }
    } catch {
      // ignore
    }
    return MAX_FREE_BOOSTERS;
  });

  const [lastFreeBoostersResetTime, setLastFreeBoostersResetTime] = useState(() => {
    try {
      const savedReset = localStorage.getItem(STORAGE_KEYS.FREE_BOOSTERS_RESET);
      if (savedReset !== null) {
        const resetNum = Number(savedReset);
        if (!Number.isNaN(resetNum) && resetNum > 0) {
          const elapsed = Date.now() - resetNum;
          if (elapsed >= TWELVE_HOURS_MS) {
            const newReset = Date.now();
            try {
              localStorage.setItem(STORAGE_KEYS.FREE_BOOSTERS_RESET, String(newReset));
              localStorage.setItem(STORAGE_KEYS.FREE_BOOSTERS, String(MAX_FREE_BOOSTERS));
            } catch {
              // ignore
            }
            return newReset;
          }
          return resetNum;
        }
      }
    } catch {
      // ignore
    }
    const now = Date.now();
    try {
      localStorage.setItem(STORAGE_KEYS.FREE_BOOSTERS_RESET, String(now));
      localStorage.setItem(STORAGE_KEYS.FREE_BOOSTERS, String(MAX_FREE_BOOSTERS));
    } catch {
      // ignore
    }
    return now;
  });

  const [timeRemainingFreeBoosters, setTimeRemainingFreeBoosters] = useState('');

  // Compte à rebours des 12 heures et recharge automatique des boosters gratuits
  useEffect(() => {
    const updateCountdown = () => {
      const now = Date.now();
      const nextReset = lastFreeBoostersResetTime + TWELVE_HOURS_MS;
      const diff = nextReset - now;

      if (diff <= 0) {
        setFreeBoostersCount(MAX_FREE_BOOSTERS);
        setLastFreeBoostersResetTime(now);
        try {
          localStorage.setItem(STORAGE_KEYS.FREE_BOOSTERS, String(MAX_FREE_BOOSTERS));
          localStorage.setItem(STORAGE_KEYS.FREE_BOOSTERS_RESET, String(now));
        } catch {
          // ignore
        }
        bumpLocalUpdatedAt();
      } else {
        const h = Math.floor(diff / (1000 * 60 * 60));
        const m = Math.floor((diff % (1000 * 60 * 60)) / (1000 * 60));
        const s = Math.floor((diff % (1000 * 60)) / 1000);
        setTimeRemainingFreeBoosters(
          `${String(h).padStart(2, '0')}h ${String(m).padStart(2, '0')}m ${String(s).padStart(2, '0')}s`
        );
      }
    };

    updateCountdown();
    const interval = setInterval(updateCountdown, 1000);
    return () => clearInterval(interval);
  }, [lastFreeBoostersResetTime, bumpLocalUpdatedAt]);

  const handleUseFreeBooster = useCallback(() => {
    bumpLocalUpdatedAt();
    setFreeBoostersCount((prev) => {
      const next = Math.max(0, prev - 1);
      try {
        localStorage.setItem(STORAGE_KEYS.FREE_BOOSTERS, String(next));
      } catch {
        // ignore
      }
      return next;
    });
  }, [bumpLocalUpdatedAt]);

  // Sauvegarde automatique de l'état dans localStorage et enregistrement différé (debounce) des instantanés
  useEffect(() => {
    try {
      localStorage.setItem(STORAGE_KEYS.WIKITHUNES, JSON.stringify(wikithunes));
    } catch {
      // ignore
    }
    if (
      typeof wikithunes !== 'number' ||
      !userCode ||
      typeof userCode !== 'string' ||
      !userCode.startsWith('WIKI-')
    ) {
      return undefined;
    }

    const timer = setTimeout(() => {
      try {
        const safeCol = Array.isArray(collection) ? collection : [];
        const legendaryCount = countRarityCopies(safeCol, 'L');
        const ultraRareCount = countRarityCopies(safeCol, 'UR');
        const gifCount = countGifCopies(safeCol);
        recordStatsSnapshot({
          userCode,
          playerScore,
          wikithunes,
          collectionValue: safeCol.reduce(
            (sum, c) => sum + (c ? getCardRecycleValue(c) * (c.count || 1) : 0),
            0
          ),
          uniqueCardsCount: safeCol.length,
          totalCardsCount: safeCol.reduce((sum, c) => sum + (c?.count || 1), 0),
          legendaryCount,
          ultraRareCount,
          gifCount,
          collection: safeCol,
          stats: stats || {},
        });
      } catch (snapErr) {
        console.warn('[WikiCards stats snapshot error]:', snapErr);
      }
    }, 300);

    return () => clearTimeout(timer);
  }, [wikithunes, collection, stats, userCode, playerScore]);

  useEffect(() => {
    const serialized = JSON.stringify(collection);
    try {
      localStorage.setItem(STORAGE_KEYS.COLLECTION, serialized);
    } catch {
      // Si le quota localStorage est saturé, libérer les caches jetables (annuaire/marché) et réessayer
      try {
        localStorage.removeItem('wikicards_cached_users_directory_v1');
        localStorage.removeItem('wikicards_cached_market_listings_v1');
        localStorage.removeItem('wikicards_local_users_dir_v1');
        localStorage.setItem(STORAGE_KEYS.COLLECTION, serialized);
      } catch {
        // ignore
      }
    }
  }, [collection]);

  useEffect(() => {
    try {
      localStorage.setItem(STORAGE_KEYS.FAVORITES, JSON.stringify(favorites));
    } catch {
      // ignore
    }
  }, [favorites]);

  useEffect(() => {
    try {
      localStorage.setItem(STORAGE_KEYS.STATS, JSON.stringify(stats));
    } catch {
      // ignore
    }
  }, [stats]);

  useEffect(() => {
    if (userCode) {
      saveLocalProfile(userProfile, userCode);
    }
  }, [userProfile, userCode]);

  const onHydrateDarkModeRef = useRef(onHydrateDarkMode);
  const onHydrateNotifIdsRef = useRef(onHydrateNotifIds);
  useEffect(() => {
    onHydrateDarkModeRef.current = onHydrateDarkMode;
    onHydrateNotifIdsRef.current = onHydrateNotifIds;
  }, [onHydrateDarkMode, onHydrateNotifIds]);

  const applyServerAccountState = useCallback(
    (serverAccount) => {
      if (!serverAccount) return;
      skipNextPushRef.current = true;
      hasPendingPushRef.current = false;
      mutationVersionRef.current += 1;
      if (serverAccount.profile) {
        setUserProfile({
          ...getDefaultProfile(serverAccount.code || userCode),
          ...serverAccount.profile,
        });
        if (serverAccount.profile.themePreference && typeof onHydrateDarkModeRef.current === 'function') {
          onHydrateDarkModeRef.current(serverAccount.profile.themePreference === 'dark');
        }
      }
      if (Array.isArray(serverAccount.collection)) {
        setCollection(
          serverAccount.collection.filter(
            (c) => !String(c?.id).startsWith('demo-')
          )
        );
      }
      if (Array.isArray(serverAccount.favorites)) {
        setFavorites(
          serverAccount.favorites.filter((id) => !String(id).startsWith('demo-'))
        );
      }
      if (typeof serverAccount.wikithunes === 'number') {
        setWikithunes(serverAccount.wikithunes);
      }
      if (typeof onHydrateNotifIdsRef.current === 'function') {
        if (Array.isArray(serverAccount.readNotifIds) || Array.isArray(serverAccount.dismissedNotifIds)) {
          onHydrateNotifIdsRef.current({
            read: serverAccount.readNotifIds,
            dismissed: serverAccount.dismissedNotifIds,
          });
        }
      }
      if (serverAccount.stats && typeof serverAccount.stats === 'object') {
        const serverBoosters = Number(serverAccount.stats.boostersOpened || 0);
        const resolvedDraws = resolveTotalCardsDrawn(
          serverBoosters,
          serverAccount.stats.totalCardsDrawn
        );
        setStats({
          boostersOpened: serverBoosters,
          lostMoneyCasino: Number(serverAccount.stats.lostMoneyCasino || 0),
          lostCards: Number(serverAccount.stats.lostCards || 0),
          wonCards: Number(serverAccount.stats.wonCards || 0),
          netCasinoGains: Number(serverAccount.stats.netCasinoGains || 0),
          recordStreak: Number(serverAccount.stats.recordStreak || 0),
          ...serverAccount.stats,
          totalCardsDrawn: resolvedDraws,
        });
      }
      if (serverAccount.lastDailyClaimDate) {
        setLastDailyClaimDate(serverAccount.lastDailyClaimDate);
        try {
          localStorage.setItem(
            STORAGE_KEYS.DAILY_REWARD,
            serverAccount.lastDailyClaimDate
          );
        } catch {
          // ignore
        }
      }
      if (typeof serverAccount.freeBoostersCount === 'number') {
        let serverCount = serverAccount.freeBoostersCount;
        let serverReset =
          Number(serverAccount.lastFreeBoostersResetTime) || Date.now();
        if (Date.now() - serverReset >= TWELVE_HOURS_MS) {
          serverCount = MAX_FREE_BOOSTERS;
          serverReset = Date.now();
        }
        setFreeBoostersCount(serverCount);
        setLastFreeBoostersResetTime(serverReset);
        try {
          localStorage.setItem(STORAGE_KEYS.FREE_BOOSTERS, String(serverCount));
          localStorage.setItem(
            STORAGE_KEYS.FREE_BOOSTERS_RESET,
            String(serverReset)
          );
        } catch {
          // ignore
        }
      }
      if (serverAccount.createdAt) {
        const createdTs = Number(serverAccount.createdAt);
        if (createdTs > 0) {
          setAccountCreatedAt(createdTs);
          try {
            localStorage.setItem(STORAGE_KEYS.ACCOUNT_CREATED_AT, String(createdTs));
          } catch {}
        }
      }
      if (serverAccount.adminOverrideAt !== undefined) {
        const overrideTs = Number(serverAccount.adminOverrideAt || 0);
        setAdminOverrideAt(overrideTs);
        try {
          localStorage.setItem('wikicards_admin_override_at_v1', String(overrideTs));
        } catch {}
      }
      if (serverAccount.updatedAt) {
        const syncedTs = setStoredUpdatedAt(serverAccount.updatedAt);
        localUpdatedAtRef.current = syncedTs;
        setLocalUpdatedAt(syncedTs);
      }
    },
    [userCode]
  );

  const latestAccountRef = useRef({
    userCode,
    userProfile,
    collection,
    favorites,
    wikithunes,
    stats,
    lastDailyClaimDate,
    freeBoostersCount,
    lastFreeBoostersResetTime,
    readNotifIds,
    dismissedNotifIds,
    localUpdatedAt,
    adminOverrideAt,
    accountCreatedAt,
  });

  useEffect(() => {
    latestAccountRef.current = {
      userCode,
      userProfile,
      collection,
      favorites,
      wikithunes,
      stats,
      lastDailyClaimDate,
      freeBoostersCount,
      lastFreeBoostersResetTime,
      readNotifIds,
      dismissedNotifIds,
      localUpdatedAt,
      adminOverrideAt,
      accountCreatedAt,
    };
  }, [
    userCode,
    userProfile,
    collection,
    favorites,
    wikithunes,
    stats,
    lastDailyClaimDate,
    freeBoostersCount,
    lastFreeBoostersResetTime,
    readNotifIds,
    dismissedNotifIds,
    localUpdatedAt,
    adminOverrideAt,
    accountCreatedAt,
  ]);

  const flushAccountToServer = useCallback(
    async ({ keepalive = false } = {}) => {
      const current = latestAccountRef.current;
      if (
        !current.userCode ||
        current.userCode === LOCAL_DEV_USER_CODE ||
        !isServerHydratedRef.current
      ) {
        return null;
      }

      const pushVersion = mutationVersionRef.current;
      const effectiveUpdatedAt = Math.max(
        Number(localUpdatedAtRef.current || 0),
        Number(current.localUpdatedAt || 0)
      );

      const payload = {
        profile: current.userProfile,
        collection: current.collection,
        favorites: current.favorites,
        wikithunes: current.wikithunes,
        stats: current.stats,
        createdAt: current.accountCreatedAt || undefined,
        snapshots: getSavedStatsSnapshots(current.userCode).slice(-40),
        lastDailyClaimDate: current.lastDailyClaimDate,
        freeBoostersCount: current.freeBoostersCount,
        lastFreeBoostersResetTime: current.lastFreeBoostersResetTime,
        readNotifIds: current.readNotifIds,
        dismissedNotifIds: current.dismissedNotifIds,
        clientUpdatedAt: effectiveUpdatedAt,
        adminOverrideAt: current.adminOverrideAt,
      };

      const result = await syncUserAccountToServer(current.userCode, payload, {
        keepalive,
      });

      // Si une nouvelle mutation locale a eu lieu pendant le trajet réseau de ce POST,
      // ignorer la réponse obsolète pour ne jamais écraser les nouvelles cartes/actions locales.
      if (mutationVersionRef.current !== pushVersion) {
        return result;
      }

      if (result?.serverIsNewer && result?.user) {
        const localSnapshot = {
          ...payload,
          code: current.userCode,
          updatedAt: effectiveUpdatedAt,
        };
        if (isAccountStateNewer(result.user, localSnapshot)) {
          applyServerAccountState(result.user);
        }
      } else if (result?.user?.updatedAt) {
        hasPendingPushRef.current = false;
        const syncedTs = Math.max(
          Number(localUpdatedAtRef.current || 0),
          setStoredUpdatedAt(result.user.updatedAt)
        );
        localUpdatedAtRef.current = syncedTs;
        setStoredUpdatedAt(syncedTs);
      }
      return result;
    },
    [applyServerAccountState]
  );

  // Réconciliation bidirectionnelle avec le serveur
  useEffect(() => {
    if (!userCode) {
      isServerHydratedRef.current = false;
      return;
    }

    // Mode test local (WIKI-DEV0) : évite de polluer data/users/ avec un fichier de compte temporaire
    if (userCode === LOCAL_DEV_USER_CODE) {
      isServerHydratedRef.current = true;
      return;
    }

    let isCancelled = false;

    const reconcileWithServer = async () => {
      if (isReconcilingRef.current) return;
      // Si l'utilisateur vient de faire une action locale (ex: ouverture booster, favori, achat, recyclage),
      // laisser le push debounced s'exécuter avant de lire l'état serveur.
      const elapsedSinceMutation = Date.now() - lastLocalMutationAtRef.current;
      if (
        isServerHydratedRef.current &&
        (elapsedSinceMutation < 1500 ||
          (hasPendingPushRef.current && elapsedSinceMutation < 3000))
      ) {
        return;
      }
      isReconcilingRef.current = true;
      try {
        const current = latestAccountRef.current;
        if (!current.userCode) return;
        const snapshotVersion = mutationVersionRef.current;
        const effectiveLocalUpdatedAt = Math.max(
          Number(localUpdatedAtRef.current || 0),
          Number(current.localUpdatedAt || 0)
        );

        const localSnapshot = {
          code: current.userCode,
          profile: current.userProfile,
          collection: current.collection,
          favorites: current.favorites,
          wikithunes: current.wikithunes,
          stats: current.stats,
          createdAt: current.accountCreatedAt || undefined,
          snapshots: getSavedStatsSnapshots(current.userCode).slice(-40),
          lastDailyClaimDate: current.lastDailyClaimDate || '',
          freeBoostersCount:
            typeof current.freeBoostersCount === 'number'
              ? current.freeBoostersCount
              : MAX_FREE_BOOSTERS,
          lastFreeBoostersResetTime:
            current.lastFreeBoostersResetTime || Date.now(),
          updatedAt: effectiveLocalUpdatedAt,
          clientUpdatedAt: effectiveLocalUpdatedAt,
          adminOverrideAt: current.adminOverrideAt || 0,
        };

        const res = await fetchServerUserAccount(current.userCode);
        if (isCancelled) return;
        // Si une mutation locale a eu lieu pendant le trajet réseau du GET, ne pas écraser l'état local,
        // mais marquer l'hydratation comme prête et pousser immédiatement la mutation en attente.
        if (mutationVersionRef.current !== snapshotVersion) {
          isServerHydratedRef.current = true;
          if (hasPendingPushRef.current) {
            flushAccountToServer();
          }
          return;
        }

        if (res.status === 'not_found') {
          const pushed = await syncUserAccountToServer(
            current.userCode,
            localSnapshot,
            { forceOverwrite: true }
          );
          if (
            !isCancelled &&
            mutationVersionRef.current === snapshotVersion &&
            pushed?.user?.updatedAt
          ) {
            hasPendingPushRef.current = false;
            const syncedTs = setStoredUpdatedAt(pushed.user.updatedAt);
            localUpdatedAtRef.current = Math.max(
              Number(localUpdatedAtRef.current || 0),
              syncedTs
            );
          }
        } else if (res.status === 'ok' && res.user) {
          if (isAccountStateNewer(res.user, localSnapshot)) {
            applyServerAccountState(res.user);
          } else if (isAccountStateNewer(localSnapshot, res.user)) {
            const pushed = await syncUserAccountToServer(
              current.userCode,
              localSnapshot
            );
            if (isCancelled || mutationVersionRef.current !== snapshotVersion) {
              isServerHydratedRef.current = true;
              return;
            }
            if (pushed?.serverIsNewer && pushed?.user) {
              if (isAccountStateNewer(pushed.user, localSnapshot)) {
                applyServerAccountState(pushed.user);
              }
            } else if (pushed?.user?.updatedAt) {
              hasPendingPushRef.current = false;
              const syncedTs = setStoredUpdatedAt(pushed.user.updatedAt);
              localUpdatedAtRef.current = Math.max(
                Number(localUpdatedAtRef.current || 0),
                syncedTs
              );
            }
          }
        }

        if (!isCancelled) {
          isServerHydratedRef.current = true;
          if (hasPendingPushRef.current) {
            flushAccountToServer();
          }
        }
      } finally {
        isReconcilingRef.current = false;
      }
    };

    reconcileFnRef.current = reconcileWithServer;
    reconcileWithServer();

    const handleVisibilityOrFocus = () => {
      if (document.visibilityState === 'visible') {
        reconcileWithServer();
      } else if (
        document.visibilityState === 'hidden' &&
        hasPendingPushRef.current
      ) {
        flushAccountToServer({ keepalive: true });
      }
    };

    const handlePageHide = () => {
      if (hasPendingPushRef.current) {
        flushAccountToServer({ keepalive: true });
      }
    };

    window.addEventListener('focus', handleVisibilityOrFocus);
    window.addEventListener('pagehide', handlePageHide);
    document.addEventListener('visibilitychange', handleVisibilityOrFocus);
    const interval = setInterval(() => {
      if (typeof document === 'undefined' || document.visibilityState !== 'hidden') {
        reconcileWithServer();
      }
    }, 12000);

    return () => {
      isCancelled = true;
      reconcileFnRef.current = null;
      window.removeEventListener('focus', handleVisibilityOrFocus);
      window.removeEventListener('pagehide', handlePageHide);
      document.removeEventListener('visibilitychange', handleVisibilityOrFocus);
      clearInterval(interval);
    };
  }, [userCode, applyServerAccountState, flushAccountToServer]);

  const triggerServerReconcile = useCallback(() => {
    if (typeof reconcileFnRef.current === 'function') {
      reconcileFnRef.current();
    }
  }, []);

  // Synchronisation automatique vers SQLite (data/wikicards.db)
  useEffect(() => {
    if (!userCode || userCode === LOCAL_DEV_USER_CODE || !isServerHydratedRef.current) return;
    if (skipNextPushRef.current) {
      skipNextPushRef.current = false;
      return;
    }

    const timer = setTimeout(() => {
      flushAccountToServer();
    }, 600);
    return () => clearTimeout(timer);
  }, [
    userCode,
    userProfile,
    collection,
    favorites,
    wikithunes,
    stats,
    lastDailyClaimDate,
    freeBoostersCount,
    lastFreeBoostersResetTime,
    readNotifIds,
    dismissedNotifIds,
    localUpdatedAt,
    adminOverrideAt,
    accountCreatedAt,
    flushAccountToServer,
  ]);

  const todayKey = getTodayDateKey();
  const isDailyRewardAvailable = lastDailyClaimDate !== todayKey;

  const handleClaimDailyReward = useCallback(async () => {
    if (!isDailyRewardAvailable) return;
    const nowKey = getTodayDateKey();
    setLastDailyClaimDate(nowKey);
    try {
      localStorage.setItem(STORAGE_KEYS.DAILY_REWARD, nowKey);
    } catch {
      // ignore
    }
    const now = bumpLocalUpdatedAt();
    const nextWikithunes = wikithunes + DAILY_REWARD_AMOUNT;
    setWikithunes(nextWikithunes);

    try {
      const safeCol = Array.isArray(collection) ? collection : [];
      const legendaryCount = countRarityCopies(safeCol, 'L');
      const ultraRareCount = countRarityCopies(safeCol, 'UR');
      const gifCount = countGifCopies(safeCol);
      recordStatsSnapshot({
        userCode,
        wikithunes: nextWikithunes,
        collectionValue: safeCol.reduce(
          (sum, c) => sum + (c ? getCardRecycleValue(c) * (c.count || 1) : 0),
          0
        ),
        uniqueCardsCount: safeCol.length,
        totalCardsCount: safeCol.reduce((sum, c) => sum + (c?.count || 1), 0),
        legendaryCount,
        ultraRareCount,
        gifCount,
        collection: safeCol,
        stats: stats || {},
      });
    } catch (snapErr) {
      console.warn('[WikiCards Snapshot Daily Reward Error]:', snapErr);
    }

    if (userCode && userCode !== LOCAL_DEV_USER_CODE) {
      const pushVersion = mutationVersionRef.current;
      syncUserAccountToServer(userCode, {
        profile: userProfile,
        collection,
        favorites,
        wikithunes: nextWikithunes,
        stats,
        createdAt: accountCreatedAt || undefined,
        snapshots: getSavedStatsSnapshots(userCode).slice(-40),
        lastDailyClaimDate: nowKey,
        clientUpdatedAt: now,
      })
        .then((res) => {
          if (
            mutationVersionRef.current === pushVersion &&
            !res?.serverIsNewer &&
            res?.user?.updatedAt
          ) {
            hasPendingPushRef.current = false;
            const syncedTs = setStoredUpdatedAt(res.user.updatedAt);
            localUpdatedAtRef.current = Math.max(
              Number(localUpdatedAtRef.current || 0),
              syncedTs
            );
          }
        })
        .catch(() => {});
    }

    soundManager.playRarityReveal('R');
    setDailyRewardToast(
      `Bourse quotidienne réclamée : +${DAILY_REWARD_AMOUNT} ₩ ont été crédités à votre solde !`
    );
    setTimeout(() => {
      setDailyRewardToast(null);
    }, 4500);
  }, [
    isDailyRewardAvailable,
    bumpLocalUpdatedAt,
    wikithunes,
    collection,
    stats,
    userCode,
    userProfile,
    favorites,
    accountCreatedAt,
  ]);

  const toggleFavorite = useCallback((cardId) => {
    bumpLocalUpdatedAt();
    setFavorites((prev) => {
      const isAdding = !prev.includes(cardId);
      soundManager.playFavoriteToggle(isAdding);
      return isAdding ? [...prev, cardId] : prev.filter((id) => id !== cardId);
    });
  }, [bumpLocalUpdatedAt]);

  const spendWikithunes = useCallback((amount) => {
    bumpLocalUpdatedAt();
    setWikithunes((prev) => Math.max(0, prev - amount));
  }, [bumpLocalUpdatedAt]);

  const addWikithunes = useCallback((amount) => {
    bumpLocalUpdatedAt();
    setWikithunes((prev) => Math.max(0, prev + amount));
  }, [bumpLocalUpdatedAt]);

  const handleUpdateStats = useCallback((deltas) => {
    if (!deltas || typeof deltas !== 'object') return;
    bumpLocalUpdatedAt();
    setStats((prev) => {
      const next = { ...prev };
      if (typeof deltas.boostersOpened === 'number') {
        next.boostersOpened = (next.boostersOpened || 0) + deltas.boostersOpened;
      }
      if (typeof deltas.totalCardsDrawn === 'number') {
        next.totalCardsDrawn = (next.totalCardsDrawn || 0) + deltas.totalCardsDrawn;
      }
      if (typeof deltas.lostMoneyCasino === 'number') {
        next.lostMoneyCasino = (next.lostMoneyCasino || 0) + deltas.lostMoneyCasino;
      }
      if (typeof deltas.lostCards === 'number') {
        next.lostCards = (next.lostCards || 0) + deltas.lostCards;
      }
      if (typeof deltas.wonCards === 'number') {
        next.wonCards = (next.wonCards || 0) + deltas.wonCards;
      }
      if (typeof deltas.netCasinoGains === 'number') {
        next.netCasinoGains = (next.netCasinoGains || 0) + deltas.netCasinoGains;
      }
      if (typeof deltas.recordStreak === 'number') {
        next.recordStreak = Math.max(next.recordStreak || 0, deltas.recordStreak);
      }
      return next;
    });
  }, [bumpLocalUpdatedAt]);

  const addCardsToCollection = useCallback((newCards, fromBooster = true) => {
    const now = bumpLocalUpdatedAt();
    setCollection((prev) => {
      const map = new Map(prev.map((item) => [item.id, { ...item }]));
      newCards.forEach((card, idx) => {
        const resolvedTheme = card.theme || detectCardTheme(card);
        if (map.has(card.id)) {
          const existing = map.get(card.id);
          map.set(card.id, {
            ...existing,
            theme: existing.theme || resolvedTheme,
            isShiny: Boolean(existing.isShiny || card.isShiny),
            count: (existing.count || 1) + 1,
            firstObtainedAt:
              existing.firstObtainedAt || existing.obtainedAt || now + idx,
            obtainedAt: now + idx,
          });
        } else {
          const compactExtract =
            typeof card.extract === 'string' ? card.extract.slice(0, 450) : '';
          const compactDescription =
            typeof card.description === 'string'
              ? card.description.slice(0, 300)
              : '';
          map.set(card.id, {
            ...card,
            extract: compactExtract,
            description: compactDescription,
            theme: resolvedTheme,
            count: 1,
            firstObtainedAt: now + idx,
            obtainedAt: now + idx,
          });
        }
      });
      return Array.from(map.values());
    });

    if (fromBooster) {
      setStats((prev) => ({
        ...prev,
        boostersOpened: (prev.boostersOpened || 0) + 1,
        totalCardsDrawn: (prev.totalCardsDrawn || 0) + newCards.length,
      }));
    }
  }, [bumpLocalUpdatedAt]);

  const consumeCardsFromCollection = useCallback((quantitiesMap) => {
    if (!quantitiesMap) return;
    bumpLocalUpdatedAt();
    setCollection((prev) =>
      prev
        .map((item) => {
          const idKey = String(item.id);
          const toRemove = Number(
            quantitiesMap[item.id] !== undefined
              ? quantitiesMap[item.id]
              : quantitiesMap[idKey] || 0
          );
          if (toRemove <= 0) return item;
          return {
            ...item,
            count: Math.max(0, (item.count || 1) - toRemove),
          };
        })
        .filter((item) => (item.count || 0) > 0)
    );
  }, [bumpLocalUpdatedAt]);

  const recycleCards = useCallback((selectedCounts, gain) => {
    if (!selectedCounts || gain <= 0) return;
    bumpLocalUpdatedAt();
    setCollection((prev) =>
      prev
        .map((item) => {
          const qtyToRemove = selectedCounts[String(item.id)] || 0;
          if (qtyToRemove <= 0) return item;
          return { ...item, count: (item.count || 1) - qtyToRemove };
        })
        .filter((item) => (item.count || 0) > 0)
    );
    addWikithunes(gain);
    soundManager.playCoinSound();
  }, [bumpLocalUpdatedAt, addWikithunes]);

  const handleUpdateUserProfile = useCallback(async (nextProfile) => {
    if (!nextProfile || !userCode) return;
    setUserProfile(nextProfile);
    saveLocalProfile(nextProfile, userCode);
    const now = bumpLocalUpdatedAt();
    if (userCode === LOCAL_DEV_USER_CODE) return;
    const pushVersion = mutationVersionRef.current;
    try {
      const res = await syncUserAccountToServer(userCode, {
        profile: nextProfile,
        collection,
        favorites,
        wikithunes,
        stats,
        lastDailyClaimDate,
        clientUpdatedAt: now,
      });
      if (
        mutationVersionRef.current === pushVersion &&
        !res?.serverIsNewer &&
        res?.user?.updatedAt
      ) {
        hasPendingPushRef.current = false;
        const syncedTs = setStoredUpdatedAt(res.user.updatedAt);
        localUpdatedAtRef.current = Math.max(
          Number(localUpdatedAtRef.current || 0),
          syncedTs
        );
      }
    } catch {
      // ignore
    }
  }, [
    userCode,
    collection,
    favorites,
    wikithunes,
    stats,
    lastDailyClaimDate,
    bumpLocalUpdatedAt,
  ]);

  const handleSyncAccountState = useCallback((updatedAccount) => {
    if (!updatedAccount) return;
    applyServerAccountState(updatedAccount);
  }, [applyServerAccountState]);

  const handleLoginSuccess = useCallback((account) => {
    if (!account || !account.code) return;
    const cleanCode = setStoredUserCode(account.code);
    const syncedTs = setStoredUpdatedAt(account.updatedAt || Date.now());
    skipNextPushRef.current = true;
    isServerHydratedRef.current = true;
    hasPendingPushRef.current = false;
    mutationVersionRef.current += 1;
    localUpdatedAtRef.current = syncedTs;
    setLocalUpdatedAt(syncedTs);
    setUserCode(cleanCode);
    if (account.createdAt) {
      const cTs = Number(account.createdAt);
      if (cTs > 0) {
        setAccountCreatedAt(cTs);
        try {
          localStorage.setItem(STORAGE_KEYS.ACCOUNT_CREATED_AT, String(cTs));
        } catch {}
      }
    }
    const nextProf = account.profile || getDefaultProfile(cleanCode);
    setUserProfile(nextProf);
    saveLocalProfile(nextProf, cleanCode);
    if (nextProf.themePreference && typeof onHydrateDarkMode === 'function') {
      onHydrateDarkMode(nextProf.themePreference === 'dark');
    }
    setCollection(Array.isArray(account.collection) ? account.collection : []);
    setFavorites(Array.isArray(account.favorites) ? account.favorites : []);
    setWikithunes(
      typeof account.wikithunes === 'number'
        ? account.wikithunes
        : INITIAL_WIKITHUNES
    );
    const loginBoosters = Number(account.stats?.boostersOpened || 0);
    setStats({
      boostersOpened: 0,
      lostMoneyCasino: 0,
      lostCards: 0,
      wonCards: 0,
      netCasinoGains: 0,
      recordStreak: 0,
      ...(account.stats || {}),
      totalCardsDrawn: resolveTotalCardsDrawn(
        loginBoosters,
        account.stats?.totalCardsDrawn
      ),
    });
    if (Array.isArray(account.snapshots) && account.snapshots.length > 0) {
      try {
        localStorage.setItem(
          getSnapshotStorageKey(cleanCode),
          JSON.stringify(account.snapshots.slice(-120))
        );
      } catch {}
    }
    if (account.lastDailyClaimDate) {
      setLastDailyClaimDate(account.lastDailyClaimDate);
      try {
        localStorage.setItem(
          STORAGE_KEYS.DAILY_REWARD,
          account.lastDailyClaimDate
        );
      } catch {
        // ignore
      }
    }
    let loginCount =
      typeof account.freeBoostersCount === 'number'
        ? account.freeBoostersCount
        : MAX_FREE_BOOSTERS;
    let loginReset = Number(account.lastFreeBoostersResetTime) || Date.now();
    if (Date.now() - loginReset >= TWELVE_HOURS_MS) {
      loginCount = MAX_FREE_BOOSTERS;
      loginReset = Date.now();
    }
    setFreeBoostersCount(loginCount);
    setLastFreeBoostersResetTime(loginReset);
    if (typeof onHydrateNotifIds === 'function') {
      onHydrateNotifIds({
        read: account.readNotifIds,
        dismissed: account.dismissedNotifIds,
      });
    }
    try {
      localStorage.setItem(STORAGE_KEYS.FREE_BOOSTERS, String(loginCount));
      localStorage.setItem(
        STORAGE_KEYS.FREE_BOOSTERS_RESET,
        String(loginReset)
      );
    } catch {
      // ignore
    }
  }, [onHydrateDarkMode, onHydrateNotifIds]);

  const handleLogout = useCallback(() => {
    hasPendingPushRef.current = false;
    isServerHydratedRef.current = false;
    mutationVersionRef.current += 1;
    localUpdatedAtRef.current = 0;
    clearStoredUserCode();
    setUserCode(null);
    setAccountCreatedAt(null);
    try {
      localStorage.removeItem(STORAGE_KEYS.ACCOUNT_CREATED_AT);
      localStorage.removeItem(STORAGE_KEYS.STATS);
      localStorage.removeItem(STORAGE_KEYS.COLLECTION);
      localStorage.removeItem(STORAGE_KEYS.WIKITHUNES);
      localStorage.removeItem(STORAGE_KEYS.FREE_BOOSTERS);
      localStorage.removeItem(STORAGE_KEYS.FREE_BOOSTERS_RESET);
      localStorage.removeItem(STORAGE_KEYS.DAILY_REWARD);
    } catch {}
    if (typeof onHydrateDarkMode === 'function') {
      onHydrateDarkMode(false);
    }
    if (typeof onHydrateNotifIds === 'function') {
      onHydrateNotifIds({ read: [], dismissed: [] });
    }
    setCollection([]);
    setFavorites([]);
    setWikithunes(INITIAL_WIKITHUNES);
    setStats({
      boostersOpened: 0,
      totalCardsDrawn: 0,
      lostMoneyCasino: 0,
      lostCards: 0,
      wonCards: 0,
      netCasinoGains: 0,
      recordStreak: 0,
    });
  }, [onHydrateDarkMode, onHydrateNotifIds]);

  const handleDeleteAccount = useCallback(async () => {
    if (!userCode) return;
    hasPendingPushRef.current = false;
    isServerHydratedRef.current = false;
    mutationVersionRef.current += 1;
    localUpdatedAtRef.current = 0;
    if (userCode !== LOCAL_DEV_USER_CODE) {
      try {
        await deleteUserAccount(userCode);
      } catch (err) {
        console.error('[handleDeleteAccount Error]:', err);
      }
    }

    try {
      localStorage.removeItem(STORAGE_KEYS.COLLECTION);
      localStorage.removeItem(STORAGE_KEYS.FAVORITES);
      localStorage.removeItem(STORAGE_KEYS.STATS);
      localStorage.removeItem(STORAGE_KEYS.WIKITHUNES);
      localStorage.removeItem(STORAGE_KEYS.DAILY_REWARD);
      localStorage.removeItem(STORAGE_KEYS.FREE_BOOSTERS);
      localStorage.removeItem(STORAGE_KEYS.FREE_BOOSTERS_RESET);
    } catch {
      // ignore
    }

    setUserCode(null);
    setCollection([]);
    setFavorites([]);
    setWikithunes(INITIAL_WIKITHUNES);
    setStats({
      boostersOpened: 0,
      totalCardsDrawn: 0,
      lostMoneyCasino: 0,
      lostCards: 0,
      wonCards: 0,
      netCasinoGains: 0,
      recordStreak: 0,
    });
    setLastDailyClaimDate('');
    setFreeBoostersCount(MAX_FREE_BOOSTERS);
    setLastFreeBoostersResetTime(Date.now());
    setUserProfile(getDefaultProfile('WIKI-0000'));
    if (typeof onHydrateNotifIds === 'function') {
      onHydrateNotifIds({ read: [], dismissed: [] });
    }
    soundManager.playCardSlide();
  }, [userCode, onHydrateNotifIds]);

  const existingCardIds = useMemo(
    () => collection.map((c) => c.id),
    [collection]
  );

  const totalCopiesCount = useMemo(
    () => collection.reduce((sum, c) => sum + (c.count || 1), 0),
    [collection]
  );

  return {
    userCode,
    setUserCode,
    userProfile,
    setUserProfile,
    accountCreatedAt,
    wikithunes,
    setWikithunes,
    lastDailyClaimDate,
    dailyRewardToast,
    setDailyRewardToast,
    favorites,
    setFavorites,
    stats,
    setStats,
    collection,
    setCollection,
    playerScore,
    localUpdatedAt,
    bumpLocalUpdatedAt,
    freeBoostersCount,
    lastFreeBoostersResetTime,
    timeRemainingFreeBoosters,
    handleUseFreeBooster,
    isDailyRewardAvailable,
    todayKey,
    handleClaimDailyReward,
    toggleFavorite,
    spendWikithunes,
    addWikithunes,
    handleUpdateStats,
    addCardsToCollection,
    consumeCardsFromCollection,
    recycleCards,
    handleUpdateUserProfile,
    handleSyncAccountState,
    triggerServerReconcile,
    handleLoginSuccess,
    handleLogout,
    handleDeleteAccount,
    existingCardIds,
    totalCopiesCount,
  };
}
