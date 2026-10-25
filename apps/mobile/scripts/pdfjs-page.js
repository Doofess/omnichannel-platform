// Page logic for assets/pdfjs/pdf.html. build-pdfjs.mjs inlines this after the pdf.js library and defines
// `PDFJS_WORKER_SOURCE` (the worker module's text) and `globalThis.pdfjsLib` (the library's exports) before it.
// It speaks the JSON protocol in src/pdf/bridge.ts and never touches the network.
const pdfjsLib = globalThis.pdfjsLib;
const post = (m) => window.ReactNativeWebView.postMessage(JSON.stringify(m));
const log = (m) => post({ t: 'log', m: String(m) });

window.addEventListener('error', (e) => log('error: ' + e.message));
window.addEventListener('unhandledrejection', (e) => log('rejection: ' + ((e.reason && e.reason.message) || e.reason)));

const pending = new Map(); // id -> { parts: string[] }
const docs = new Map(); // id -> { doc: PDFDocumentProxy, task: PDFDocumentLoadingTask }

function codeFor(e) {
  const name = e && e.name;
  if (name === 'PasswordException') return 'password';
  if (name === 'InvalidPDFException' || name === 'FormatError' || name === 'MissingPDFException') return 'invalid';
  return 'unknown';
}

function toBytes(b64) {
  const bin = atob(b64);
  const bytes = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
  return bytes;
}

async function open(id, b64) {
  try {
    const bytes = toBytes(b64);
    if (bytes.length === 0) return post({ t: 'error', id, code: 'empty' });
    const task = pdfjsLib.getDocument({ data: bytes, isEvalSupported: false, useWorkerFetch: false });
    const doc = await task.promise;
    docs.set(id, { doc, task });
    post({ t: 'opened', id, pages: doc.numPages });
  } catch (e) {
    post({ t: 'error', id, code: codeFor(e) });
  }
}

function whiteCanvas(canvas, viewport) {
  canvas.width = Math.floor(viewport.width);
  canvas.height = Math.floor(viewport.height);
  const ctx = canvas.getContext('2d');
  ctx.fillStyle = '#fff';
  ctx.fillRect(0, 0, canvas.width, canvas.height);
  return ctx;
}

async function render(m) {
  const entry = docs.get(m.id);
  if (!entry) return post({ t: 'error', id: m.id, code: 'unknown' });
  try {
    const page = await entry.doc.getPage(m.page);
    const base = page.getViewport({ scale: 1 });
    // The preview is exactly `width` px wide, with no device scaling: the output file size depends on it.
    const viewport = page.getViewport({ scale: m.width / base.width });
    const canvas = document.createElement('canvas');
    const ctx = whiteCanvas(canvas, viewport);
    await page.render({ canvasContext: ctx, viewport }).promise;
    const url = canvas.toDataURL('image/jpeg', m.quality);
    post({ t: 'rendered', id: m.id, jpegBase64: url.slice(url.indexOf(',') + 1) });
  } catch (e) {
    post({ t: 'error', id: m.id, code: codeFor(e) });
  } finally {
    void entry.task.destroy();
    docs.delete(m.id);
  }
}

async function view(m) {
  const entry = docs.get(m.id);
  if (!entry) return post({ t: 'error', id: m.id, code: 'unknown' });
  const doc = entry.doc;
  const host = document.getElementById('pages');
  host.textContent = '';
  const width = document.documentElement.clientWidth;
  const ratio = Math.min(window.devicePixelRatio || 1, 2);
  const observer = new IntersectionObserver(
    (entries) => {
      for (const entry of entries) {
        if (!entry.isIntersecting) continue;
        const slot = entry.target;
        observer.unobserve(slot);
        const number = Number(slot.dataset.page);
        doc
          .getPage(number)
          .then((page) => {
            const base = page.getViewport({ scale: 1 });
            const scale = width / base.width;
            const viewport = page.getViewport({ scale: scale * ratio });
            const canvas = document.createElement('canvas');
            const ctx = whiteCanvas(canvas, viewport);
            canvas.style.width = width + 'px';
            canvas.style.height = Math.floor(base.height * scale) + 'px';
            slot.textContent = '';
            slot.appendChild(canvas);
            return page.render({ canvasContext: ctx, viewport }).promise;
          })
          .catch((e) => log('page ' + number + ': ' + e.message));
      }
    },
    { rootMargin: '600px 0px' },
  );
  for (let n = 1; n <= doc.numPages; n++) {
    const page = await doc.getPage(n);
    const base = page.getViewport({ scale: 1 });
    const slot = document.createElement('div');
    slot.className = 'page';
    slot.dataset.page = String(n);
    slot.style.width = width + 'px';
    slot.style.height = Math.floor((base.height * width) / base.width) + 'px';
    host.appendChild(slot);
    observer.observe(slot);
  }
}

window.__recv = (raw) => {
  let m;
  try {
    m = JSON.parse(raw);
  } catch {
    return;
  }
  if (m.t === 'chunk') {
    const entry = pending.get(m.id) || { parts: [] };
    entry.parts[m.seq] = m.data;
    pending.set(m.id, entry);
    if (m.last) {
      pending.delete(m.id);
      open(m.id, entry.parts.join(''));
    }
  } else if (m.t === 'render') render(m);
  else if (m.t === 'view') view(m);
};

try {
  const blobUrl = URL.createObjectURL(new Blob([PDFJS_WORKER_SOURCE], { type: 'text/javascript' }));
  pdfjsLib.GlobalWorkerOptions.workerPort = new Worker(blobUrl, { type: 'module' });
  post({ t: 'ready' });
} catch (e) {
  log('worker: ' + e.message);
}
