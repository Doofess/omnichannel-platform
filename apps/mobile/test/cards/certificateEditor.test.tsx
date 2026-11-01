import AsyncStorage from '@react-native-async-storage/async-storage';
import { act, fireEvent, screen, waitFor } from '@testing-library/react-native';
import { Alert } from 'react-native';
import { ApiProblem } from '@omni/api-client';
import { errorMessage } from '@omni/strings';
import { CardEditor } from '../../src/cards/CardEditor';
import { CertificateEditor } from '../../src/cards/CertificateEditor';
import * as ports from '../../src/media/ports';
import { LocalMediaError } from '../../src/media/prepare';
import { he, renderScreen } from '../screens/helpers';
import { mockApi, PILOT_BRANCH, resetMocks } from '../screens/mocks';
import { memberTrainerMe } from '../tabs/fixtures';
import { certificate, staffCard } from './fixtures';

jest.mock('expo-localization', () => ({ getLocales: () => [{ languageCode: 'he' }] }));
jest.mock('expo-image', () => {
  const { View } = require('react-native');
  return { Image: (props: object) => <View {...props} /> };
});
jest.mock('../../src/session/supabase', () => ({ supabase: require('../screens/mocks').mockSupabase }));
jest.mock('../../src/session/api', () => ({
  useApi: () => require('../screens/mocks').mockApi,
  newIdempotencyKey: () => require('../screens/mocks').nextKey(),
}));
jest.mock('../../src/env', () => require('../screens/mocks').envMock);
jest.mock('../../src/media/ports', () => ({
  pickImage: jest.fn(),
  pickPdf: jest.fn(),
  resizeJpeg: jest.fn(),
  writeBase64Jpeg: jest.fn(),
  putFile: jest.fn(),
}));
jest.mock('../../src/pdf/PdfEngine', () => ({ PdfEngine: () => null }));
const mockRender = jest.fn();
jest.mock('../../src/pdf/usePdfPreview', () => ({ usePdfPreview: () => ({ render: (f: object) => mockRender(f) }) }));

const pickImage = ports.pickImage as jest.Mock;
const pickPdf = ports.pickPdf as jest.Mock;
const resizeJpeg = ports.resizeJpeg as jest.Mock;
const putFile = ports.putFile as jest.Mock;
const pdf = { uri: 'file:///c.pdf', mimeType: 'application/pdf' as const, byteSize: 4000 };
const preview = { uri: 'file:///p.jpg', mimeType: 'image/jpeg' as const, byteSize: 900 };

beforeEach(async () => {
  resetMocks();
  await AsyncStorage.clear();
  await AsyncStorage.setItem('acting-role', 'trainer');
  for (const fn of [pickImage, pickPdf, resizeJpeg, putFile, mockRender]) fn.mockReset();
  mockApi.reserveUpload.mockImplementation(async (_b: string, body: { purpose: string }) => ({
    media_id: `id-${body.purpose}`,
    upload_url: `https://s/${body.purpose}`,
    expires_at: 'x',
  }));
  putFile.mockResolvedValue(200);
});
afterEach(() => jest.restoreAllMocks());

const press = async (id: string) => {
  await fireEvent.press(screen.getByTestId(id));
};
const card = (n = 0) =>
  staffCard({
    phone_visible: false,
    certificates: Array.from({ length: n }, (_, i) => certificate(`c${i + 1}`, { position: i + 1, version: 4 })),
  });

it('pdf path uploads file and preview then adds certificate', async () => {
  pickPdf.mockResolvedValue(pdf);
  mockRender.mockResolvedValue(preview);
  mockApi.addCertificate.mockResolvedValue({ certificate: certificate('new'), card: staffCard({ version: 3 }) });
  const onDone = jest.fn();
  await renderScreen(<CertificateEditor card={card()} onDone={onDone} />, memberTrainerMe);
  await press('cert-from-pdf');
  await waitFor(() => expect(screen.getByTestId('cert-title')).toBeTruthy());
  await fireEvent.changeText(screen.getByTestId('cert-title'), 'קורס מדריכים');
  await press('cert-save');
  const purposes = mockApi.reserveUpload.mock.calls.map((c) => c[1].purpose);
  expect(purposes).toEqual(['certificate_file', 'certificate_preview']);
  expect(putFile).toHaveBeenCalledWith('https://s/certificate_file', pdf);
  expect(putFile).toHaveBeenCalledWith('https://s/certificate_preview', preview);
  expect(mockApi.addCertificate).toHaveBeenCalledTimes(1);
  expect(mockApi.addCertificate.mock.calls[0][2]).toEqual({
    title: 'קורס מדריכים',
    file_media_id: 'id-certificate_file',
    preview_media_id: 'id-certificate_preview',
  });
  expect(onDone).toHaveBeenCalled();
});

it('image path makes an 800 px preview', async () => {
  pickImage.mockResolvedValue({ uri: 'file:///in.png', mimeType: 'image/png', byteSize: 9000 });
  resizeJpeg.mockImplementation(async (_u: string, edge: number) => ({
    uri: `file:///r${edge}.jpg`,
    mimeType: 'image/jpeg',
    byteSize: 700,
  }));
  await renderScreen(<CertificateEditor card={card()} onDone={jest.fn()} />, memberTrainerMe);
  await press('cert-from-photo');
  await waitFor(() => expect(screen.getByTestId('cert-title')).toBeTruthy());
  expect(resizeJpeg).toHaveBeenCalledWith('file:///in.png', 3000, 0.85);
  expect(resizeJpeg).toHaveBeenCalledWith('file:///r3000.jpg', 800, 0.8);
});

it('pdfUnreadable shows certificate.pdfUnreadable and adds nothing', async () => {
  pickPdf.mockResolvedValue(pdf);
  mockRender.mockRejectedValue(new LocalMediaError('pdfUnreadable'));
  await renderScreen(<CertificateEditor card={card()} onDone={jest.fn()} />, memberTrainerMe);
  await press('cert-from-pdf');
  await waitFor(() => expect(screen.getByText(he('certificate.pdfUnreadable'))).toBeTruthy());
  expect(screen.queryByTestId('cert-title')).toBeNull();
  expect(mockApi.addCertificate).not.toHaveBeenCalled();
  expect(mockApi.reserveUpload).not.toHaveBeenCalled();
});

it('Add hidden at 12 certificates', async () => {
  const view = await renderScreen(<CardEditor card={card(11)} mode="owner" />, memberTrainerMe);
  expect(screen.getByTestId('cert-add')).toBeTruthy();
  await view.unmount();
  await renderScreen(<CardEditor card={card(12)} mode="owner" />, memberTrainerMe);
  expect(screen.queryByTestId('cert-add')).toBeNull();
});

it('CERTIFICATE_LIMIT shows its error string and the editor stays open', async () => {
  pickPdf.mockResolvedValue(pdf);
  mockRender.mockResolvedValue(preview);
  mockApi.addCertificate.mockRejectedValue(new ApiProblem({ status: 409, code: 'CERTIFICATE_LIMIT', message: 'x' }));
  const onDone = jest.fn();
  await renderScreen(<CertificateEditor card={card()} onDone={onDone} />, memberTrainerMe);
  await press('cert-from-pdf');
  await waitFor(() => expect(screen.getByTestId('cert-title')).toBeTruthy());
  await fireEvent.changeText(screen.getByTestId('cert-title'), 'קורס');
  await press('cert-save');
  await waitFor(() =>
    expect(screen.getByText(errorMessage('CERTIFICATE_LIMIT', { lang: 'he', form: 'slash' }))).toBeTruthy(),
  );
  expect(onDone).not.toHaveBeenCalled();
});

it('manager certificate actions stay active and a tap without a reason explains it and sends nothing', async () => {
  await AsyncStorage.setItem('acting-role', 'manager');
  const managerMe = { ...memberTrainerMe, branches: [{ ...memberTrainerMe.branches[0]!, staff_roles: ['manager'] }] };
  mockApi.patchCertificate.mockResolvedValue(staffCard({ version: 3 }));
  await renderScreen(<CardEditor card={card(3)} mode="manager" />, managerMe);
  expect(screen.getByTestId('cert-down-c1')).toBeEnabled();
  expect(screen.getByTestId('cert-add')).toBeEnabled();
  await press('cert-down-c1');
  expect(screen.getByText(he('common.reasonRequired'))).toBeTruthy();
  expect(mockApi.patchCertificate).not.toHaveBeenCalled();
  await fireEvent.changeText(screen.getByTestId('reason-input'), 'סיבה');
  expect(screen.queryByText(he('common.reasonRequired'))).toBeNull();
  await press('cert-down-c1');
  await waitFor(() => expect(mockApi.patchCertificate).toHaveBeenCalledTimes(1));
  expect(mockApi.patchCertificate.mock.calls[0][3]).toMatchObject({ reason: 'סיבה' });
});

it('move up sends position n-1', async () => {
  mockApi.patchCertificate.mockResolvedValue(staffCard({ version: 3 }));
  await renderScreen(<CardEditor card={card(3)} mode="owner" />, memberTrainerMe);
  expect(screen.getByTestId('cert-up-c1')).toBeDisabled();
  await press('cert-up-c3');
  expect(mockApi.patchCertificate).toHaveBeenCalledTimes(1);
  const [branch, staff, id, body, role] = mockApi.patchCertificate.mock.calls[0];
  expect([branch, staff, id, role]).toEqual([PILOT_BRANCH, 's1', 'c3', 'trainer']);
  expect(body).toEqual({ position: 2, expected_version: 4 });
});

it('remove asks for confirmation', async () => {
  mockApi.removeCertificate.mockResolvedValue(staffCard({ version: 3 }));
  const alert = jest.spyOn(Alert, 'alert').mockImplementation(() => {});
  await renderScreen(<CardEditor card={card(2)} mode="owner" />, memberTrainerMe);
  await press('cert-remove-c2');
  expect(alert).toHaveBeenCalledTimes(1);
  expect(alert.mock.calls[0][0]).toBe(he('certificate.removeConfirm'));
  expect(mockApi.removeCertificate).not.toHaveBeenCalled();
  const buttons = alert.mock.calls[0][2]!;
  await act(async () => buttons[buttons.length - 1]!.onPress?.());
  expect(mockApi.removeCertificate).toHaveBeenCalledTimes(1);
  expect(mockApi.removeCertificate.mock.calls[0][2]).toBe('c2');
  expect(mockApi.removeCertificate.mock.calls[0][3]).toEqual({ expected_version: 4 });
});
