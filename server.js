/**
 * @file Rôle : Serveur HTTP Node.js autonome de production servant l'API `/api/*` et le bundle SPA Vite avec en-têtes de sécurité CSP.
 * Dépendances : `node:http`, `node:fs`, `node:path`, `node:url`, `./server/apiHandler.js`.
 * Effets de bord : Écoute réseau TCP sur `HOST:PORT`, lecture de `dist/` et application des politiques de sécurité HTTP.
 */

import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { handleApiRequest } from './server/apiHandler.js';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const DIST_DIR = path.resolve(__dirname, 'dist');
const PORT = process.env.PORT || 3000;
const HOST = process.env.HOST || '0.0.0.0';

const CONTENT_SECURITY_POLICY = [
  "default-src 'self'",
  "script-src 'self' https://static.cloudflareinsights.com",
  "style-src 'self' 'unsafe-inline'",
  "img-src 'self' data: blob: https://*.wikipedia.org https://wikipedia.org https://*.wikimedia.org https://wikimedia.org",
  "connect-src 'self' https://*.wikipedia.org https://wikipedia.org https://*.wikimedia.org https://wikimedia.org https://cloudflareinsights.com",
  "font-src 'self' data:",
  "worker-src 'self' blob:",
  "object-src 'none'",
  "base-uri 'self'",
  "frame-ancestors 'none'",
  "form-action 'self'",
].join('; ');

/**
 * Applique les en-têtes HTTP de sécurité standards (anti-sniffing, anti-clickjacking, Referrer-Policy et CSP sur HTML).
 *
 * @param {import('node:http').ServerResponse} res - Réponse HTTP sortante
 * @param {boolean} [includeCsp=false] - Inclure la Content-Security-Policy complète pour les documents HTML
 */
function applySecurityHeaders(res, includeCsp = false) {
  res.setHeader('X-Content-Type-Options', 'nosniff');
  res.setHeader('X-Frame-Options', 'DENY');
  res.setHeader('Referrer-Policy', 'same-origin');
  res.setHeader(
    'Permissions-Policy',
    'camera=(), microphone=(), geolocation=()'
  );
  if (includeCsp) {
    res.setHeader('Content-Security-Policy', CONTENT_SECURITY_POLICY);
  }
}

// Empêche le processus de crasher en cas d'erreur asynchrone non interceptée
process.on('uncaughtException', (err) => {
  console.error('[WikiCards Server] Uncaught Exception:', err);
});
process.on('unhandledRejection', (reason, promise) => {
  console.error(
    '[WikiCards Server] Unhandled Rejection at:',
    promise,
    'reason:',
    reason
  );
});

const MIME_TYPES = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'application/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.gif': 'image/gif',
  '.svg': 'image/svg+xml',
  '.ico': 'image/x-icon',
  '.webp': 'image/webp',
  '.woff': 'font/woff',
  '.woff2': 'font/woff2',
  '.ttf': 'font/ttf',
};

const server = http.createServer(async (req, res) => {
  // 1. Healthcheck Render & Coolify
  if (
    req.url === '/healthz' ||
    req.url === '/ping' ||
    req.url === '/health'
  ) {
    if (!res.headersSent) {
      res.statusCode = 200;
      applySecurityHeaders(res, false);
      res.setHeader('Content-Type', 'text/plain; charset=utf-8');
      res.end('OK');
    }
    return;
  }

  // 2. API routes (/api/*)
  if (req.url && req.url.startsWith('/api/')) {
    try {
      await handleApiRequest(req, res);
    } catch (apiErr) {
      console.error('[WikiCards API Error]:', apiErr);
      if (!res.headersSent) {
        res.statusCode = 500;
        applySecurityHeaders(res, false);
        res.setHeader('Content-Type', 'application/json; charset=utf-8');
        res.end(JSON.stringify({ ok: false, error: 'Erreur serveur API' }));
      }
    }
    // Ne JAMAIS poursuivre l'exécution vers les fichiers statiques ou le fallback SPA pour une route API
    return;
  }

  // Sécurité headersSent avant traitement des fichiers statiques
  if (res.headersSent) return;

  // 3. Fichiers statiques depuis dist/
  if (!fs.existsSync(DIST_DIR)) {
    if (!res.headersSent) {
      res.statusCode = 503;
      applySecurityHeaders(res, true);
      res.setHeader('Content-Type', 'text/html; charset=utf-8');
      res.end(
        "<h1>WikiCards en cours d'initialisation</h1><p>Veuillez d'abord lancer <code>npm run build</code> avant de démarrer le serveur.</p>"
      );
    }
    return;
  }

  try {
    if (res.headersSent) return;

    const parsedUrl = new URL(
      req.url || '/',
      `http://${req.headers.host || 'localhost'}`
    );
    let reqPath = decodeURIComponent(parsedUrl.pathname);
    if (reqPath === '/') reqPath = '/index.html';

    const filePath = path.resolve(DIST_DIR, `.${reqPath}`);
    if (
      filePath !== DIST_DIR &&
      !filePath.startsWith(`${DIST_DIR}${path.sep}`)
    ) {
      if (!res.headersSent) {
        res.statusCode = 403;
        applySecurityHeaders(res, false);
        res.end('Accès interdit');
      }
      return;
    }

    // Si le fichier physique existe, on le sert
    if (fs.existsSync(filePath) && fs.statSync(filePath).isFile()) {
      if (res.headersSent) return;
      const ext = path.extname(filePath).toLowerCase();
      applySecurityHeaders(res, ext === '.html');
      res.setHeader(
        'Content-Type',
        MIME_TYPES[ext] || 'application/octet-stream'
      );
      // Cache-Control optimisé pour les assets hashés par Vite vs no-cache pour index.html
      if (reqPath.startsWith('/assets/')) {
        res.setHeader('Cache-Control', 'public, max-age=31536000, immutable');
      } else if (ext === '.html') {
        res.setHeader('Cache-Control', 'no-cache, no-store, must-revalidate');
        res.setHeader('Pragma', 'no-cache');
        res.setHeader('Expires', '0');
      }
      const stream = fs.createReadStream(filePath);
      stream.on('error', (streamErr) => {
        console.error('[WikiCards Stream Error]:', streamErr);
        if (!res.headersSent) {
          res.statusCode = 500;
          res.end('Erreur de lecture du fichier');
        }
      });
      stream.pipe(res);
      return;
    }

    // Si c'est une requête d'asset statique (.js, .css, .png, etc.) manquante, on renvoie 404
    // (et JAMAIS index.html qui ferait crasher les imports dynamiques JS)
    const hasFileExt = path.extname(reqPath).length > 0;
    if (hasFileExt) {
      if (!res.headersSent) {
        res.statusCode = 404;
        applySecurityHeaders(res, false);
        res.setHeader('Content-Type', 'text/plain; charset=utf-8');
        res.end('Fichier introuvable');
      }
      return;
    }

    // SPA Fallback : pour toute navigation d'URL (ex: /wikisino, /profil), on sert index.html
    const indexPath = path.join(DIST_DIR, 'index.html');
    if (fs.existsSync(indexPath)) {
      if (!res.headersSent) {
        applySecurityHeaders(res, true);
        res.setHeader('Content-Type', 'text/html; charset=utf-8');
        res.setHeader('Cache-Control', 'no-cache, no-store, must-revalidate');
        res.setHeader('Pragma', 'no-cache');
        res.setHeader('Expires', '0');
        const stream = fs.createReadStream(indexPath);
        stream.on('error', (streamErr) => {
          console.error('[WikiCards Stream Error index.html]:', streamErr);
          if (!res.headersSent) {
            res.statusCode = 500;
            res.end('Erreur de chargement');
          }
        });
        stream.pipe(res);
      }
      return;
    }

    if (!res.headersSent) {
      res.statusCode = 404;
      applySecurityHeaders(res, false);
      res.end('Fichier non trouvé');
    }
  } catch (err) {
    console.error('[WikiCards Request Error]:', err);
    if (!res.headersSent) {
      res.statusCode = 500;
      applySecurityHeaders(res, false);
      res.end('Erreur interne du serveur');
    }
  }
});

server.listen(PORT, HOST, () => {
  console.log(`🃏 WikiCards est en ligne sur http://${HOST}:${PORT}`);
});
