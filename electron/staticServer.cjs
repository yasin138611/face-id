const http = require('node:http');
const fs = require('node:fs');
const path = require('node:path');

const MIME_TYPES = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.mjs': 'text/javascript; charset=utf-8',
  '.cjs': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.bin': 'application/octet-stream',
  '.wasm': 'application/wasm',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.webp': 'image/webp',
  '.gif': 'image/gif',
  '.ico': 'image/x-icon',
  '.woff': 'font/woff',
  '.woff2': 'font/woff2',
  '.ttf': 'font/ttf',
  '.txt': 'text/plain; charset=utf-8',
};

const DEFAULT_PREFERRED_PORTS = [41739, 41740, 41741, 41742, 41743];

function getMimeType(filePath) {
  const ext = path.extname(filePath).toLowerCase();
  return MIME_TYPES[ext] || 'application/octet-stream';
}

/**
 * Resolves a request pathname safely inside rootDir.
 * Returns null if the decoded path attempts traversal outside rootDir.
 */
function resolveSafeFilePath(rootDir, requestPathname) {
  let decoded;
  try {
    decoded = decodeURIComponent(requestPathname);
  } catch {
    return null;
  }

  const normalizedRoot = path.resolve(rootDir);
  const relative = decoded === '/' ? 'index.html' : decoded.replace(/^\/+/, '');
  const resolved = path.resolve(normalizedRoot, relative);

  if (resolved !== normalizedRoot && !resolved.startsWith(normalizedRoot + path.sep)) {
    return null;
  }
  return resolved;
}

function createStaticHandler(rootDir) {
  const indexPath = path.join(path.resolve(rootDir), 'index.html');

  return (req, res) => {
    const method = (req.method || 'GET').toUpperCase();
    if (method !== 'GET' && method !== 'HEAD') {
      res.writeHead(405, { 'Content-Type': 'text/plain; charset=utf-8' });
      res.end('Method Not Allowed');
      return;
    }

    const rawPathname = (req.url || '/').split('?')[0].split('#')[0] || '/';
    const resolved = resolveSafeFilePath(rootDir, rawPathname);

    if (!resolved) {
      res.writeHead(403, { 'Content-Type': 'text/plain; charset=utf-8' });
      res.end('Forbidden');
      return;
    }

    const trySendFile = (filePath, isFallback = false) => {
      fs.stat(filePath, (err, stats) => {
        if (!err && stats.isFile()) {
          const mime = getMimeType(filePath);
          const isHtml = path.extname(filePath).toLowerCase() === '.html';
          res.writeHead(200, {
            'Content-Type': mime,
            'Content-Length': stats.size,
            'Cache-Control': isHtml ? 'no-store' : 'public, max-age=3600',
            'X-Content-Type-Options': 'nosniff',
          });
          if (method === 'HEAD') {
            res.end();
            return;
          }
          const stream = fs.createReadStream(filePath);
          stream.on('error', () => {
            if (!res.headersSent) {
              res.writeHead(500);
            }
            res.end();
          });
          stream.pipe(res);
          return;
        }

        // SPA fallback for extension-less routes only
        if (!isFallback && !path.extname(rawPathname)) {
          trySendFile(indexPath, true);
          return;
        }

        res.writeHead(404, { 'Content-Type': 'text/plain; charset=utf-8' });
        res.end('Not Found');
      });
    };

    trySendFile(resolved);
  };
}

function listenOnPort(server, host, port) {
  return new Promise((resolve, reject) => {
    const onError = (err) => {
      server.off('listening', onListening);
      reject(err);
    };
    const onListening = () => {
      server.off('error', onError);
      const addr = server.address();
      resolve(addr && typeof addr === 'object' ? addr.port : port);
    };
    server.once('error', onError);
    server.once('listening', onListening);
    server.listen(port, host);
  });
}

/**
 * Starts a local HTTP server bound strictly to 127.0.0.1.
 * Prefers deterministic ports so Chromium localStorage (registered faces, attendance,
 * settings) stays intact across Electron restarts.
 */
async function startStaticServer(rootDir, options = {}) {
  const host = '127.0.0.1';
  const preferredPorts = Array.isArray(options.preferredPorts)
    ? options.preferredPorts
    : DEFAULT_PREFERRED_PORTS;
  const portsToTry = [...preferredPorts, 0];

  const server = http.createServer(createStaticHandler(rootDir));

  let boundPort = null;
  let lastError = null;
  for (const candidate of portsToTry) {
    try {
      boundPort = await listenOnPort(server, host, candidate);
      break;
    } catch (err) {
      lastError = err;
      if (err && err.code === 'EADDRINUSE' && candidate !== 0) {
        continue;
      }
      throw err;
    }
  }

  if (boundPort === null) {
    throw lastError || new Error('Unable to bind embedded static server.');
  }

  const origin = `http://${host}:${boundPort}`;
  return {
    server,
    port: boundPort,
    origin,
    url: `${origin}/`,
    close: () =>
      new Promise((resolve) => {
        server.close(() => resolve());
      }),
  };
}

module.exports = {
  DEFAULT_PREFERRED_PORTS,
  getMimeType,
  resolveSafeFilePath,
  startStaticServer,
};
