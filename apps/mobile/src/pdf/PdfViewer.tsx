import { File } from 'expo-file-system';
import { useEffect, useRef, useState } from 'react';
import { StyleSheet, View } from 'react-native';
import { WebView, type WebViewHandle } from './webview';
import type { ShouldStartLoadRequest } from 'react-native-webview/lib/WebViewTypes';
import { useLocale } from '../i18n/LocaleProvider';
import type { LocalFile } from '../media/ports';
import { Banner } from '../ui/Banner';
import { chunkMessages, EngineLink, newRequestId } from './bridge';
import { loadPdfHtml, PDF_BASE_URL } from './PdfEngine';
import { PREVIEW_TIMEOUT_MS } from './usePdfPreview';

/**
 * Every page of a PDF as stacked canvases at the device width, drawn lazily as they scroll into view. The web view
 * does the pinch zoom. A PDF that cannot be opened shows `certificate.pdfUnreadable` instead of a blank view.
 */
export function PdfViewer({ file, testID }: { file: LocalFile; testID: string }) {
  const { t } = useLocale();
  const [html, setHtml] = useState<string | null>(null);
  const [failed, setFailed] = useState(false);
  const ref = useRef<WebViewHandle>(null);
  const [link] = useState(() => new EngineLink());

  useEffect(() => {
    link.attach((js) => ref.current?.injectJavaScript(js));
    return () => link.detach();
  }, [link, html]);

  useEffect(() => {
    let live = true;
    const id = newRequestId();
    let opened = false;
    const fail = () => live && setFailed(true);
    const timer = setTimeout(() => {
      if (!opened) fail();
    }, PREVIEW_TIMEOUT_MS);
    const unsubscribe = link.subscribe((m) => {
      if (m.t === 'log') return;
      if (m.t === 'ready') {
        new File(file.uri).base64().then((b64) => {
          for (const c of chunkMessages(id, b64)) link.send(c);
        }, fail);
        return;
      }
      if (m.t === 'rendered' || m.id !== id) return;
      if (m.t === 'error') return fail();
      if (m.t === 'opened') {
        opened = true;
        clearTimeout(timer);
        if (m.pages < 1) return fail();
        link.send({ t: 'view', id });
      }
    });
    loadPdfHtml().then((h) => live && setHtml(h), fail);
    return () => {
      live = false;
      clearTimeout(timer);
      unsubscribe();
    };
  }, [file.uri, link]);

  if (failed) {
    return (
      <View style={styles.fill}>
        <Banner kind="error" message={t('certificate.pdfUnreadable')} testID={`${testID}-error`} />
      </View>
    );
  }
  if (!html) return <View style={styles.fill} />;
  return (
    <WebView
      ref={ref}
      testID={testID}
      style={styles.fill}
      originWhitelist={['*']}
      javaScriptEnabled
      source={{ html, baseUrl: PDF_BASE_URL }}
      onMessage={(e) => link.receive(e.nativeEvent.data)}
      onShouldStartLoadWithRequest={(req: ShouldStartLoadRequest) => req.url === PDF_BASE_URL || req.url.startsWith('about:')}
    />
  );
}

const styles = StyleSheet.create({ fill: { flex: 1 } });
