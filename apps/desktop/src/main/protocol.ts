import { readFile } from 'node:fs/promises';
import { extname, resolve, sep } from 'node:path';
import { app, protocol, session } from 'electron';

export const APP_SCHEME = 'app';
export const APP_HOST = 'staff';
/** Prefix every renderer URL starts with in a production build. */
export const APP_ORIGIN_PREFIX = `${APP_SCHEME}://${APP_HOST}/`;

/** Production CSP, sent on every response of the app:// protocol. The renderer makes no network requests of its own. */
export const CSP =
  "default-src 'self'; script-src 'self'; style-src 'self' 'unsafe-inline'; img-src 'self' data: blob:; " +
  "connect-src 'self'; font-src 'self'; object-src 'none'; base-uri 'none'; frame-ancestors 'none'; form-action 'none'";

/** Dev server CSP: the production string plus 'unsafe-eval' and the React refresh preamble ('unsafe-inline') for scripts, and the HMR socket. */
export const DEV_CSP = CSP.replace("script-src 'self'", "script-src 'self' 'unsafe-inline' 'unsafe-eval'").replace(
  "connect-src 'self'",
  "connect-src 'self' ws://127.0.0.1:* ws://localhost:*",
);

const MIME: Record<string, string> = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.mjs': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.map': 'application/json; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.webp': 'image/webp',
  '.ico': 'image/x-icon',
  '.woff': 'font/woff',
  '.woff2': 'font/woff2',
  '.ttf': 'font/ttf',
  '.txt': 'text/plain; charset=utf-8',
};

/**
 * The dev server URL, only for an unpackaged app and only on loopback. electron-vite sets ELECTRON_RENDERER_URL in dev;
 * a packaged app ignores the variable so nobody can point it at a remote page.
 */
export function devServerUrl(): string | null {
  if (app.isPackaged) return null;
  const raw = process.env['ELECTRON_RENDERER_URL'];
  if (!raw) return null;
  try {
    const url = new URL(raw);
    const loopback = url.hostname === 'localhost' || url.hostname === '127.0.0.1';
    return url.protocol === 'http:' && loopback ? url.origin + '/' : null;
  } catch {
    return null;
  }
}

/** True for URLs the renderer may load or navigate to: app://staff/ in production, the dev server origin in dev. */
export function isAppUrl(raw: string): boolean {
  const dev = devServerUrl();
  if (dev !== null) return raw.startsWith(dev);
  return raw.startsWith(APP_ORIGIN_PREFIX);
}

/** The URL the main window loads. */
export function rendererUrl(): string {
  return devServerUrl() ?? `${APP_ORIGIN_PREFIX}index.html`;
}

function reply(status: number, body: ConstructorParameters<typeof Response>[0], contentType: string): Response {
  return new Response(body, { status, headers: { 'content-type': contentType, 'content-security-policy': CSP } });
}

/** Maps an app:// URL to a file under rendererDir, or null when it points outside it. Extension-less paths fall back to index.html. */
export function resolveRendererFile(rendererDir: string, rawUrl: string): string | null {
  let url: URL;
  let pathname: string;
  try {
    url = new URL(rawUrl);
    pathname = decodeURIComponent(url.pathname);
  } catch {
    return null;
  }
  if (url.protocol !== `${APP_SCHEME}:` || url.host !== APP_HOST) return null;
  if (pathname.includes('\0') || pathname.includes(':') || pathname.includes('\\')) return null;
  const root = resolve(rendererDir);
  let relative = pathname.replace(/^\/+/, '');
  if (relative === '' || extname(relative) === '') relative = 'index.html';
  const target = resolve(root, relative);
  return target.startsWith(root + sep) ? target : null;
}

/** Call before app is ready: registers the privileged app scheme, then serves rendererDir (and only it) once ready. */
export function registerAppProtocol(rendererDir: string): void {
  protocol.registerSchemesAsPrivileged([
    { scheme: APP_SCHEME, privileges: { standard: true, secure: true, supportFetchAPI: true } },
  ]);

  void app.whenReady().then(() => {
    protocol.handle(APP_SCHEME, async (request) => {
      const file = resolveRendererFile(rendererDir, request.url);
      if (file === null) return reply(403, 'Forbidden', 'text/plain; charset=utf-8');
      try {
        const body = await readFile(file);
        return reply(200, new Uint8Array(body), MIME[extname(file).toLowerCase()] ?? 'application/octet-stream');
      } catch {
        return reply(404, 'Not found', 'text/plain; charset=utf-8');
      }
    });

    // Dev only: the Vite dev server sends no CSP, so set the dev one on its responses.
    const dev = devServerUrl();
    if (dev !== null) {
      session.defaultSession.webRequest.onHeadersReceived((details, callback) => {
        if (!details.url.startsWith(dev)) return callback({});
        callback({ responseHeaders: { ...details.responseHeaders, 'Content-Security-Policy': [DEV_CSP] } });
      });
    }
  });
}
