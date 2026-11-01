import { screen, waitFor } from '@testing-library/react-native';
import { File } from 'expo-file-system';
import CertificateRoute from '../../src/app/certificate/[staffId]/[certificateId]';
import { he, renderScreen } from '../screens/helpers';
import { mockApi, PILOT_BRANCH, resetMocks } from '../screens/mocks';
import { media } from '../branch/fixtures';
import { memberMe } from '../tabs/fixtures';
import { certificate, staffCard } from './fixtures';

jest.mock('expo-router', () => ({
  ...jest.requireActual('expo-router'),
  useRouter: () => ({ push: jest.fn(), back: jest.fn() }),
  useLocalSearchParams: () => ({ staffId: 's1', certificateId: 'c1' }),
  Stack: { Screen: () => null },
}));
jest.mock('expo-localization', () => ({ getLocales: () => [{ languageCode: 'he' }] }));
jest.mock('expo-image', () => {
  const { View } = require('react-native');
  return { Image: (props: object) => <View {...props} /> };
});
jest.mock('expo-file-system', () => {
  const File: jest.Mock & { downloadFileAsync?: jest.Mock } = jest.fn().mockImplementation((...parts: unknown[]) => ({
    uri: `file:///cache/${String(parts[parts.length - 1])}`,
    size: 100,
    exists: false,
    delete: jest.fn(),
  }));
  File.downloadFileAsync = jest.fn();
  return { File, Paths: { cache: 'cache' } };
});
jest.mock('../../src/ui/ZoomableImage', () => {
  const { View } = require('react-native');
  return { ZoomableImage: (p: { media: { media_id: string } }) => <View testID="zoomable" accessibilityLabel={p.media.media_id} /> };
});
jest.mock('../../src/pdf/PdfViewer', () => {
  const { View } = require('react-native');
  return { PdfViewer: (p: { file: { uri: string } }) => <View testID="pdf-viewer" accessibilityLabel={p.file.uri} /> };
});
jest.mock('../../src/session/supabase', () => ({ supabase: require('../screens/mocks').mockSupabase }));
jest.mock('../../src/session/api', () => ({
  useApi: () => require('../screens/mocks').mockApi,
  newIdempotencyKey: () => require('../screens/mocks').nextKey(),
}));
jest.mock('../../src/env', () => require('../screens/mocks').envMock);

const download = (File as unknown as { downloadFileAsync: jest.Mock }).downloadFileAsync;
const pdfCert = certificate('c1', {
  title: 'קורס',
  file: { ...media('file-c1'), content_type: 'application/pdf', url: 'https://signed.test/file-c1.pdf?sig=1' },
});

beforeEach(() => {
  resetMocks();
  download.mockReset();
});

it('image certificate renders ZoomableImage', async () => {
  mockApi.card.mockResolvedValue(staffCard({ certificates: [certificate('c1')] }));
  await renderScreen(<CertificateRoute />, memberMe);
  expect(await screen.findByTestId('zoomable')).toBeTruthy();
  expect(mockApi.card).toHaveBeenCalledWith(PILOT_BRANCH, 's1', 'member');
  expect(download).not.toHaveBeenCalled();
});

it('pdf certificate downloads then renders PdfViewer', async () => {
  mockApi.card.mockResolvedValue(staffCard({ certificates: [pdfCert] }));
  download.mockResolvedValue({ uri: 'file:///cache/cert-c1.pdf', size: 321 });
  await renderScreen(<CertificateRoute />, memberMe);
  expect(await screen.findByTestId('pdf-viewer')).toBeTruthy();
  expect(download).toHaveBeenCalledTimes(1);
  expect(download.mock.calls[0]![0]).toBe('https://signed.test/file-c1.pdf?sig=1');
});

it('pdf download in progress shows certificate.loading', async () => {
  mockApi.card.mockResolvedValue(staffCard({ certificates: [pdfCert] }));
  download.mockReturnValue(new Promise(() => {}));
  await renderScreen(<CertificateRoute />, memberMe);
  expect(await screen.findByText(he('certificate.loading'))).toBeTruthy();
});

it('pdf error shows certificate.pdfUnreadable after one refetch and retry', async () => {
  mockApi.card.mockResolvedValue(staffCard({ certificates: [pdfCert] }));
  download.mockRejectedValue(new Error('403'));
  await renderScreen(<CertificateRoute />, memberMe);
  expect(await screen.findByText(he('certificate.pdfUnreadable'))).toBeTruthy();
  await waitFor(() => expect(download).toHaveBeenCalledTimes(2));
  expect(mockApi.card).toHaveBeenCalledTimes(2);
});

it('a certificate that is not on the card shows card.notFound', async () => {
  mockApi.card.mockResolvedValue(staffCard({ certificates: [] }));
  await renderScreen(<CertificateRoute />, memberMe);
  expect(await screen.findByText(he('card.notFound'))).toBeTruthy();
});
