import { File, Paths } from 'expo-file-system';
import { Stack, useLocalSearchParams } from 'expo-router';
import { useEffect, useRef, useState } from 'react';
import { StyleSheet, View } from 'react-native';
import { useCard } from '../../../cards/queries';
import { pilotBranchId } from '../../../env';
import { useLocale } from '../../../i18n/LocaleProvider';
import type { LocalFile } from '../../../media/ports';
import { PdfViewer } from '../../../pdf/PdfViewer';
import { useActingRole } from '../../../session/SessionProvider';
import { useTheme } from '../../../theme/ThemeProvider';
import { Banner } from '../../../ui/Banner';
import { Text } from '../../../ui/Text';
import { ZoomableImage } from '../../../ui/ZoomableImage';

type Download = { state: 'loading' } | { state: 'failed' } | { state: 'ready'; file: LocalFile };

/**
 * One certificate, full screen. Images zoom; a PDF is downloaded into the cache and shown by the PDF viewer. A signed
 * link that expired (a failed download) refetches the card once and tries again.
 */
export default function CertificateScreen() {
  const { t } = useLocale();
  const { colors } = useTheme();
  const { staffId, certificateId } = useLocalSearchParams<{ staffId: string; certificateId: string }>();
  const { role } = useActingRole();
  const card = useCard(pilotBranchId(), staffId, role);
  const refetch = useRef(card.refetch);
  refetch.current = card.refetch;
  const cert = card.data?.certificates.find((c) => c.id === certificateId) ?? null;
  const isPdf = cert?.file.content_type === 'application/pdf';
  const found = cert !== null;
  const [download, setDownload] = useState<Download>({ state: 'loading' });

  useEffect(() => {
    if (!found || !isPdf) return;
    let live = true;
    const find = (cards: typeof card.data) => cards?.certificates.find((c) => c.id === certificateId) ?? null;
    setDownload({ state: 'loading' });
    void (async () => {
      let url = find(card.data)!.file.url;
      for (let attempt = 0; attempt < 2; attempt++) {
        try {
          const dest = new File(Paths.cache, `certificate-${staffId}-${certificateId}.pdf`);
          if (dest.exists) dest.delete();
          const saved = await File.downloadFileAsync(url, dest);
          if (live) setDownload({ state: 'ready', file: { uri: saved.uri, mimeType: 'application/pdf', byteSize: saved.size ?? 0 } });
          return;
        } catch {
          if (attempt === 0) {
            const fresh = find((await refetch.current()).data);
            if (fresh) url = fresh.file.url;
          }
        }
      }
      if (live) setDownload({ state: 'failed' });
    })();
    return () => {
      live = false;
    };
    // Keyed on the certificate, not its URL: a refetch must not restart a download that is already retrying.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [found, isPdf, staffId, certificateId]);

  let body;
  if (!cert) {
    body = card.isPending ? (
      <Text variant="muted">{t('certificate.loading')}</Text>
    ) : (
      <Text variant="muted">{t('card.notFound')}</Text>
    );
  } else if (!isPdf) {
    body = <ZoomableImage media={cert.file} accessibilityLabel={cert.title} onExpired={() => void card.refetch()} />;
  } else if (download.state === 'ready') {
    body = <PdfViewer file={download.file} testID="certificate-pdf" />;
  } else if (download.state === 'failed') {
    body = <Banner kind="error" message={t('certificate.pdfUnreadable')} testID="certificate-error" />;
  } else {
    body = <Text variant="muted">{t('certificate.loading')}</Text>;
  }
  return (
    <View style={[styles.fill, { backgroundColor: colors.bg }]}>
      <Stack.Screen options={{ title: cert?.title ?? t('certificate.title') }} />
      <View style={cert && !isPdf ? styles.fill : styles.padded}>{body}</View>
    </View>
  );
}

const styles = StyleSheet.create({
  fill: { flex: 1 },
  padded: { flex: 1, paddingTop: 96, paddingHorizontal: 20 },
});
