import { Asset } from 'expo-asset';
import { File } from 'expo-file-system';
import { useEffect, useRef, useState } from 'react';
import { StyleSheet } from 'react-native';
import { WebView, type WebViewHandle } from './webview';
import { previewLink, type EngineLink } from './bridge';

let htmlPromise: Promise<string> | null = null;

/** The bundled pdf.js page, read from the asset once. A failed read is not cached. */
export function loadPdfHtml(): Promise<string> {
  htmlPromise ??= (async () => {
    const asset = Asset.fromModule(require('../../assets/pdfjs/pdf.html'));
    await asset.downloadAsync();
    return new File(asset.localUri ?? asset.uri).text();
  })().catch((e) => {
    htmlPromise = null;
    throw e;
  });
  return htmlPromise;
}

/** `baseUrl` gives the page a real origin: from `about:blank` Chromium refuses to start the Blob worker. It is never fetched. */
export const PDF_BASE_URL = 'https://pdf.invalid/';

/** Both web views stay on their own page: a link or script in a PDF cannot navigate them anywhere. */
export const stayOnPdfPage = (req: { url: string }): boolean => req.url === PDF_BASE_URL || req.url.startsWith('about:');

/** A 1×1 invisible web view that runs pdf.js for `usePdfPreview`. The screen that uses the hook mounts it. */
export function PdfEngine({ link = previewLink }: { link?: EngineLink }) {
  const [html, setHtml] = useState<string | null>(null);
  const ref = useRef<WebViewHandle>(null);

  useEffect(() => {
    let live = true;
    loadPdfHtml().then(
      (h) => live && setHtml(h),
      () => undefined,
    );
    return () => {
      live = false;
    };
  }, []);

  useEffect(() => {
    link.attach((js) => ref.current?.injectJavaScript(js));
    return () => link.detach();
  }, [link, html]);

  if (!html) return null;
  return (
    <WebView
      ref={ref}
      style={styles.hidden}
      pointerEvents="none"
      originWhitelist={['*']}
      javaScriptEnabled
      source={{ html, baseUrl: PDF_BASE_URL }}
      onShouldStartLoadWithRequest={stayOnPdfPage}
      setSupportMultipleWindows={false}
      onMessage={(e) => link.receive(e.nativeEvent.data)}
      accessible={false}
      importantForAccessibility="no-hide-descendants"
    />
  );
}

const styles = StyleSheet.create({ hidden: { width: 1, height: 1, opacity: 0, position: 'absolute' } });
