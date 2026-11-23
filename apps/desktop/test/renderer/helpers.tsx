import { act, type ReactNode } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { vi } from 'vitest';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

export function installBridge() {
  const setTitleBarTheme = vi.fn().mockResolvedValue(undefined);
  (window as unknown as { desktop: unknown }).desktop = {
    appVersion: '0.0.0',
    window: { platform: 'win32', setTitleBarTheme },
  };
  return { setTitleBarTheme };
}

export function stubMatchMedia(matches: (query: string) => boolean) {
  window.matchMedia = ((query: string) => ({
    matches: matches(query),
    media: query,
    addEventListener: () => {},
    removeEventListener: () => {},
    addListener: () => {},
    removeListener: () => {},
    onchange: null,
    dispatchEvent: () => false,
  })) as unknown as typeof window.matchMedia;
}

export function setNavigatorLanguage(lang: string) {
  Object.defineProperty(window.navigator, 'language', { value: lang, configurable: true });
}

let mounted: { root: Root; host: HTMLElement } | null = null;

export function render(ui: ReactNode): HTMLElement {
  const host = document.createElement('div');
  document.body.append(host);
  const root = createRoot(host);
  // AccountPage reads the query client (it refetches lists on a language change); a test that builds its own client nests inside this one.
  act(() => root.render(<QueryClientProvider client={new QueryClient()}>{ui}</QueryClientProvider>));
  mounted = { root, host };
  return host;
}

export function cleanup() {
  if (!mounted) return;
  act(() => mounted!.root.unmount());
  mounted.host.remove();
  mounted = null;
}

/** Lets pending promises and the state updates they cause settle. */
export async function flush(times = 3): Promise<void> {
  for (let i = 0; i < times; i += 1) await act(async () => { await Promise.resolve(); });
}

export async function click(el: Element | null | undefined): Promise<void> {
  if (!el) throw new Error('click: element not found');
  await act(async () => {
    (el as HTMLElement).click();
  });
  await flush();
}

/** Sets a React-controlled input's value the way typing does. */
export async function typeInto(el: Element | null | undefined, value: string): Promise<void> {
  if (!(el instanceof HTMLInputElement)) throw new Error('typeInto: input not found');
  await act(async () => {
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!.call(el, value);
    el.dispatchEvent(new Event('input', { bubbles: true }));
  });
}

/**
 * Leaves a date input half-typed: first a whole date, then the browser's view of an incomplete one (the value reads ''
 * while validity.badInput is set; jsdom has no real badInput, so the test defines it).
 */
export async function typeHalfDate(el: Element | null | undefined, whole = '2000-06-15'): Promise<void> {
  await typeInto(el, whole);
  Object.defineProperty(el!, 'validity', { value: { badInput: true }, configurable: true });
  await typeInto(el, '');
}

/** As typeInto, but first cut to the input's maxlength, as a browser does with typed or pasted text (jsdom does not). */
export async function typeCapped(el: Element | null | undefined, value: string): Promise<void> {
  if (!(el instanceof HTMLInputElement)) throw new Error('typeCapped: input not found');
  await typeInto(el, el.maxLength >= 0 ? value.slice(0, el.maxLength) : value);
}

export async function pasteInto(el: Element | null | undefined, text: string): Promise<void> {
  if (!el) throw new Error('pasteInto: element not found');
  await act(async () => {
    const event = new Event('paste', { bubbles: true, cancelable: true });
    (event as unknown as { clipboardData: unknown }).clipboardData = { getData: () => text };
    el.dispatchEvent(event);
  });
  await flush();
}

export function buttonByText(host: ParentNode, text: string): HTMLButtonElement | null {
  return [...host.querySelectorAll('button')].find((b) => b.textContent?.trim() === text) ?? null;
}

/** The round pencil buttons show no text: their accessible name is the label (D496). */
export function buttonByLabel(host: ParentNode, label: string): HTMLButtonElement | null {
  return host.querySelector<HTMLButtonElement>(`button[aria-label="${label}"]`);
}

function labelOf(control: HTMLElement): HTMLElement | null {
  if (control.id) {
    const byFor = control.ownerDocument.querySelector<HTMLElement>(`label[for="${control.id}"]`);
    if (byFor) return byFor;
  }
  const wrapping = control.closest('label');
  if (wrapping) return wrapping;
  const ids = control.getAttribute('aria-labelledby');
  return ids ? control.ownerDocument.getElementById(ids.split(' ')[0]!) : null;
}

/** The control's label holds the red required star (D503). */
export function expectStarred(control: HTMLElement | null | undefined): void {
  if (!control) throw new Error('expectStarred: control not found');
  const label = labelOf(control);
  if (!label) throw new Error('expectStarred: control has no label');
  if (!label.querySelector('.field-required')) throw new Error(`expectStarred: no star in "${label.textContent}"`);
}

export function expectNotStarred(control: HTMLElement | null | undefined): void {
  if (!control) throw new Error('expectNotStarred: control not found');
  const label = labelOf(control);
  if (label?.querySelector('.field-required')) throw new Error(`expectNotStarred: star in "${label.textContent}"`);
}

/** A label's own text without the required mark (D503): the star and its hidden "Required field". */
export function labelText(label: Element): string {
  const copy = label.cloneNode(true) as Element;
  copy.querySelectorAll('.field-required, .visually-hidden').forEach((n) => n.remove());
  return copy.textContent ?? '';
}
