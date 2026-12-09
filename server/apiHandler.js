/**
 * @file Rôle : Contrôleur et routeur HTTP autonome pour l'ensemble des routes /api/* avec sécurité CSRF/Origin et compression Gzip asynchrone.
 * Dépendances : `node:zlib`, `./routes/pageviewsRoute.js`, `./routes/usersRoute.js`, `./routes/tradesRoute.js`, `./routes/marketRoute.js`.
 * Effets de bord : Dispatch des requêtes API, validation d'origine HTTP, compression gzip non-bloquante et écriture de réponses HTTP JSON.
 */

import zlib from 'node:zlib';
import { handlePageviewsRoute } from './routes/pageviewsRoute.js';
import { handleUsersRoute } from './routes/usersRoute.js';
import { handleTradesRoute } from './routes/tradesRoute.js';
import { handleMarketRoute } from './routes/marketRoute.js';

const MUTATING_METHODS = new Set(['POST', 'PUT', 'DELETE', 'PATCH']);

/**
 * Vérifie qu'une requête mutative (`POST`, `PUT`, `DELETE`) provient bien de la même origine
 * et transporte un en-tête `Content-Type: application/json` (bloque les attaques CSRF cross-site).
 *
 * @param {import('node:http').IncomingMessage} req - Requête HTTP entrante
 * @returns {{ ok: boolean, status?: number, error?: string }} Résultat de la vérification
 */
function verifyMutatingRequestSecurity(req) {
  const secFetchSite = String(
    req.headers?.['sec-fetch-site'] || ''
  ).toLowerCase();
  if (secFetchSite === 'cross-site') {
    return {
      ok: false,
      status: 403,
      error: 'Requête cross-site non autorisée.',
    };
  }

  const originHeader = req.headers?.origin;
  if (typeof originHeader === 'string' && originHeader.trim()) {
    try {
      const originHost = new URL(originHeader.trim()).host.toLowerCase();
      const rawExpectedHost = String(
        req.headers?.['x-forwarded-host'] || req.headers?.host || ''
      )
        .split(',')[0]
        .trim()
        .toLowerCase();
      if (rawExpectedHost && originHost !== rawExpectedHost) {
        return {
          ok: false,
          status: 403,
          error: 'Origine HTTP non autorisée.',
        };
      }
    } catch {
      return {
        ok: false,
        status: 403,
        error: 'En-tête Origin invalide.',
      };
    }
  }

  const contentType = String(req.headers?.['content-type'] || '').toLowerCase();
  if (!contentType.includes('application/json')) {
    return {
      ok: false,
      status: 415,
      error: 'En-tête Content-Type: application/json requis.',
    };
  }

  return { ok: true };
}

/**
 * Traite les requêtes HTTP entrantes préfixées par `/api/`.
 * Distribue les requêtes vers les sous-routeurs spécialisés et compresse les réponses JSON > 1 Ko en Gzip asynchrone.
 *
 * @param {import('node:http').IncomingMessage} req - Requête HTTP entrante
 * @param {import('node:http').ServerResponse} res - Réponse HTTP sortante
 * @returns {Promise<boolean>} Vrai si la requête a été prise en charge par ce routeur, faux sinon
 */
export async function handleApiRequest(req, res) {
  if (!req.url || !req.url.startsWith('/api/')) {
    return false;
  }

  if (res.headersSent) {
    return true;
  }

  res.setHeader('Content-Type', 'application/json; charset=utf-8');
  res.setHeader('X-Content-Type-Options', 'nosniff');
  res.setHeader('X-Frame-Options', 'DENY');
  res.setHeader('Referrer-Policy', 'same-origin');
  res.setHeader(
    'Cache-Control',
    'no-store, no-cache, must-revalidate, proxy-revalidate'
  );
  res.setHeader('Pragma', 'no-cache');
  res.setHeader('Expires', '0');

  if (MUTATING_METHODS.has(String(req.method || '').toUpperCase())) {
    const check = verifyMutatingRequestSecurity(req);
    if (!check.ok) {
      res.statusCode = check.status || 403;
      res.end(JSON.stringify({ ok: false, error: check.error }));
      return true;
    }
  }

  // Compression Gzip asynchrone non-bloquante pour préserver l'Event Loop sur Raspberry Pi
  const acceptEncoding = String(req.headers?.['accept-encoding'] || '');
  if (/\bgzip\b/i.test(acceptEncoding)) {
    const rawEnd = res.end.bind(res);
    res.end = (chunk, encoding, cb) => {
      const callback = typeof encoding === 'function' ? encoding : cb;
      const enc = typeof encoding === 'string' ? encoding : 'utf-8';
      if (
        !res.headersSent &&
        chunk !== undefined &&
        chunk !== null &&
        !res.getHeader('Content-Encoding')
      ) {
        const buf = Buffer.isBuffer(chunk)
          ? chunk
          : Buffer.from(String(chunk), enc);
        if (buf.length > 1024) {
          zlib.gzip(buf, { level: 6 }, (gzipErr, compressed) => {
            if (!gzipErr && compressed && !res.headersSent) {
              res.setHeader('Content-Encoding', 'gzip');
              res.setHeader('Vary', 'Accept-Encoding');
              res.removeHeader('Content-Length');
              rawEnd(compressed, callback);
              return;
            }
            rawEnd(chunk, encoding, cb);
          });
          return res;
        }
      }
      return rawEnd(chunk, encoding, cb);
    };
  }

  try {
    const urlObj = new URL(req.url, 'http://localhost');
    const pathname = urlObj.pathname;

    // 1. Healthchecks API
    if (pathname === '/api/health' || pathname === '/api/ping') {
      res.statusCode = 200;
      res.end(JSON.stringify({ ok: true, status: 'healthy' }));
      return true;
    }

    // 2. Proxy Wikimedia Pageviews (/api/pageviews)
    if (await handlePageviewsRoute(req, res, urlObj)) {
      return true;
    }

    // 3. Utilisateurs (/api/users)
    if (await handleUsersRoute(req, res, pathname, urlObj)) {
      return true;
    }

    // 4. Échanges entre joueurs (/api/trades)
    if (await handleTradesRoute(req, res, pathname, urlObj)) {
      return true;
    }

    // 5. Marché aux enchères et ventes directes (/api/market)
    if (await handleMarketRoute(req, res, pathname)) {
      return true;
    }

    // 6. Route inconnue
    if (!res.headersSent) {
      res.statusCode = 404;
      res.end(JSON.stringify({ ok: false, error: 'Route inconnue' }));
    }
    return true;
  } catch (err) {
    const safeStatus =
      err?.statusCode === 400 || err?.statusCode === 413
        ? err.statusCode
        : 500;
    if (safeStatus === 500) {
      console.error('[WikiCards API Handler Error]:', err);
    }
    if (!res.headersSent) {
      res.statusCode = safeStatus;
      res.end(
        JSON.stringify({
          ok: false,
          error:
            safeStatus === 500
              ? 'Erreur interne du serveur'
              : err?.message || 'Requête invalide',
        })
      );
    }
    return true;
  }
}
