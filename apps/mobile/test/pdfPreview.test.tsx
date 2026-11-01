import { act, render, renderHook, screen } from '@testing-library/react-native';
import type { ReactNode } from 'react';
import { LocaleProvider } from '../src/i18n/LocaleProvider';
import { LocalMediaError } from '../src/media/prepare';
import * as ports from '../src/media/ports';
import { chunkBase64 } from '../src/pdf/bridge';
import { PdfEngine } from '../src/pdf/PdfEngine';
import { PdfViewer } from '../src/pdf/PdfViewer';
import { usePdfPreview } from '../src/pdf/usePdfPreview';
import { ThemeProvider } from '../src/theme/ThemeProvider';

// A WebView stand-in: the test reads what was injected and drives onMessage by hand.
const mockWebView = { injected: [] as string[], props: null as null | { onMessage: (e: object) => void } };
jest.mock('react-native-webview', () => {
  const React = require('react');
  const { View } = require('react-native');
  const WebView = React.forwardRef((props: { onMessage: (e: object) => void; testID?: string }, ref: React.Ref<object>) => {
    mockWebView.props = props;
    React.useImperativeHandle(ref, () => ({ injectJavaScript: (js: string) => mockWebView.injected.push(js) }));
    return <View testID={props.testID ?? 'webview'} />;
  });
  return { WebView };
});

jest.mock('expo-asset', () => ({
  Asset: { fromModule: () => ({ downloadAsync: async () => undefined, localUri: 'file:///pdf.html' }) },
}));
jest.mock('expo-file-system', () => ({
  File: jest.fn().mockImplementation((uri: string) => ({
    uri,
    text: async () => '<html>pdf</html>',
    base64: async () => 'UERGLXN5bnRoZXRpYw==',
  })),
}));
jest.mock('../src/media/ports', () => ({ writeBase64Jpeg: jest.fn() }));

const writeBase64Jpeg = ports.writeBase64Jpeg as jest.Mock;
const pdf = { uri: 'file:///cert.pdf', mimeType: 'application/pdf' as const, byteSize: 100 };
const jpeg = { uri: 'file:///preview.jpg', mimeType: 'image/jpeg' as const, byteSize: 50 };

const send = (m: object) => act(() => mockWebView.props!.onMessage({ nativeEvent: { data: JSON.stringify(m) } }));
/** What the app injected into the page, decoded back to the protocol messages. */
const sent = () =>
  mockWebView.injected.map(
    (js) => JSON.parse(JSON.parse(/^window\.__recv\((.*)\);true;$/s.exec(js)![1]!) as string) as Record<string, unknown>,
  );

const wrapper = ({ children }: { children: ReactNode }) => (
  <ThemeProvider>
    <LocaleProvider me={{ language: 'en' }}>{children}</LocaleProvider>
  </ThemeProvider>
);

async function mountEngine() {
  const hook = await renderHook(() => usePdfPreview(), { wrapper });
  await render(<PdfEngine />, { wrapper });
  await act(async () => {});
  return hook;
}

/** Starts a render, lets the page report ready and returns the request id plus the pending promise. */
async function startRender(render: (f: typeof pdf) => Promise<unknown>) {
  let out!: Promise<unknown>;
  await act(async () => {
    out = render(pdf);
  });
  const failure = out.catch((e) => e);
  await send({ t: 'ready' });
  const id = sent().find((m) => m.t === 'chunk')!.id as string;
  return { out, failure, id };
}

beforeEach(() => {
  writeBase64Jpeg.mockReset();
  mockWebView.injected = [];
  mockWebView.props = null;
});
afterEach(() => jest.useRealTimers());

describe('usePdfPreview', () => {
  it('render resolves with a JPEG LocalFile after rendered', async () => {
    writeBase64Jpeg.mockResolvedValue(jpeg);
    const { result } = await mountEngine();
    const { out, id } = await startRender(result.current.render);
    const chunks = sent().filter((m) => m.t === 'chunk');
    expect(chunks).toHaveLength(chunkBase64('UERGLXN5bnRoZXRpYw==').length);
    expect(chunks.at(-1)).toMatchObject({ seq: 0, last: true, data: 'UERGLXN5bnRoZXRpYw==' });
    await send({ t: 'opened', id, pages: 2 });
    expect(sent().at(-1)).toEqual({ t: 'render', id, page: 1, width: 800, quality: 0.8 });
    await send({ t: 'rendered', id, jpegBase64: '/9j/AAAA' });
    await expect(out).resolves.toEqual(jpeg);
    expect(writeBase64Jpeg).toHaveBeenCalledWith('/9j/AAAA');
  });

  it("render throws pdfUnreadable on error 'password'", async () => {
    const { result } = await mountEngine();
    const { failure, id } = await startRender(result.current.render);
    await send({ t: 'error', id, code: 'password' });
    const err = (await failure) as LocalMediaError;
    expect(err).toBeInstanceOf(LocalMediaError);
    expect(err.kind).toBe('pdfUnreadable');
    expect(writeBase64Jpeg).not.toHaveBeenCalled();
  });

  it('render throws pdfUnreadable when 0 pages', async () => {
    const { result } = await mountEngine();
    const { failure, id } = await startRender(result.current.render);
    await send({ t: 'opened', id, pages: 0 });
    await expect(failure).resolves.toMatchObject({ kind: 'pdfUnreadable' });
    expect(sent().some((m) => m.t === 'render')).toBe(false);
  });

  it('render throws pdfUnreadable after 20 s', async () => {
    jest.useFakeTimers();
    const { result } = await mountEngine();
    const { failure } = await startRender(result.current.render);
    let settled = false;
    void failure.then(() => (settled = true));
    await act(async () => {
      jest.advanceTimersByTime(19_999);
    });
    expect(settled).toBe(false);
    await act(async () => {
      jest.advanceTimersByTime(1);
    });
    await expect(failure).resolves.toMatchObject({ kind: 'pdfUnreadable' });
  });
});

describe('PdfViewer', () => {
  it('shows certificate.pdfUnreadable in place of the web view on error', async () => {
    await render(<PdfViewer file={pdf} testID="viewer" />, { wrapper });
    await act(async () => {});
    expect(screen.getByTestId('viewer')).toBeTruthy();
    await send({ t: 'ready' });
    const id = sent().find((m) => m.t === 'chunk')!.id as string;
    await send({ t: 'opened', id, pages: 3 });
    expect(sent().at(-1)).toEqual({ t: 'view', id });
    await send({ t: 'error', id, code: 'invalid' });
    expect(screen.getByTestId('viewer-error')).toBeTruthy();
    expect(screen.queryByTestId('viewer')).toBeNull();
  });
});

it('the preview engine refuses to navigate away from its page', async () => {
  await mountEngine();
  const allow = (mockWebView.props as unknown as { onShouldStartLoadWithRequest?: (r: { url: string }) => boolean })
    .onShouldStartLoadWithRequest;
  expect(allow).toBeDefined();
  expect(allow!({ url: 'https://pdf.invalid/' })).toBe(true);
  expect(allow!({ url: 'https://attacker.example/x' })).toBe(false);
});
