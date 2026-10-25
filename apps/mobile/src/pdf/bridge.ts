// The JSON protocol between the app and assets/pdfjs/pdf.html (D233). Pure: no React Native imports.
import { z } from 'zod';

export const CHUNK_SIZE = 512 * 1024;

export type InMsg =
  | { t: 'chunk'; id: string; seq: number; last: boolean; data: string }
  | { t: 'render'; id: string; page: 1; width: 800; quality: 0.8 }
  | { t: 'view'; id: string };

const OutSchema = z.discriminatedUnion('t', [
  z.object({ t: z.literal('ready') }),
  z.object({ t: z.literal('opened'), id: z.string(), pages: z.number().int().min(0) }),
  z.object({ t: z.literal('rendered'), id: z.string(), jpegBase64: z.string() }),
  z.object({ t: z.literal('error'), id: z.string(), code: z.enum(['password', 'invalid', 'empty', 'unknown']) }),
  // Page diagnostics (script errors, a worker that could not start); never part of a request's outcome.
  z.object({ t: z.literal('log'), m: z.string() }),
]);
export type OutMsg = z.infer<typeof OutSchema>;

/** Splits base64 text into fixed-size pieces; joining the pieces gives the input back exactly. */
export function chunkBase64(b64: string, size = CHUNK_SIZE): string[] {
  if (b64.length === 0) return [''];
  const parts: string[] = [];
  for (let i = 0; i < b64.length; i += size) parts.push(b64.slice(i, i + size));
  return parts;
}

/** Parses a message from the page; anything that is not valid JSON of a known shape is dropped. */
export function parseOut(raw: string): OutMsg | null {
  let json: unknown;
  try {
    json = JSON.parse(raw);
  } catch {
    return null;
  }
  const r = OutSchema.safeParse(json);
  return r.success ? r.data : null;
}

/** The script that hands one message to the page. The message is a JSON string inside a JSON string literal. */
export function injection(msg: InMsg): string {
  return `window.__recv(${JSON.stringify(JSON.stringify(msg))});true;`;
}

export function chunkMessages(id: string, b64: string): InMsg[] {
  const parts = chunkBase64(b64);
  return parts.map((data, seq) => ({ t: 'chunk', id, seq, last: seq === parts.length - 1, data }));
}

export function newRequestId(): string {
  return `${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 10)}`;
}

/**
 * Where the mounted `PdfEngine` and its callers meet. The engine attaches its web view's `injectJavaScript` and feeds
 * the page's messages in; `usePdfPreview` and `PdfViewer` subscribe and send. One page is alive at a time per attach.
 */
export class EngineLink {
  private sender: ((js: string) => void) | null = null;
  private listeners = new Set<(m: OutMsg) => void>();
  ready = false;

  attach(sender: (js: string) => void) {
    this.sender = sender;
  }

  detach() {
    this.sender = null;
    this.ready = false;
  }

  receive(raw: string) {
    const m = parseOut(raw);
    if (!m) return;
    if (m.t === 'ready') this.ready = true;
    for (const l of [...this.listeners]) l(m);
  }

  subscribe(listener: (m: OutMsg) => void): () => void {
    this.listeners.add(listener);
    return () => this.listeners.delete(listener);
  }

  send(msg: InMsg) {
    this.sender?.(injection(msg));
  }
}

/** The engine a screen mounted for previews. The full viewer owns its own page and a private link. */
export const previewLink = new EngineLink();
