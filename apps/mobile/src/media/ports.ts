// The only file that calls native media modules. Everything else (and every test) goes through these ports.
import * as DocumentPicker from 'expo-document-picker';
import { File, Paths, UploadType } from 'expo-file-system';
import * as ImageManipulator from 'expo-image-manipulator';
import * as ImagePicker from 'expo-image-picker';

export type LocalFile = {
  uri: string;
  mimeType: 'image/jpeg' | 'image/png' | 'application/pdf';
  byteSize: number;
  width?: number;
  height?: number;
};

function sizeOf(uri: string): number {
  return new File(uri).size ?? 0;
}

export async function pickImage(): Promise<LocalFile | null> {
  const r = await ImagePicker.launchImageLibraryAsync({ mediaTypes: ['images'], quality: 1, exif: false });
  const a = r.canceled ? null : r.assets[0];
  if (!a) return null;
  const isPng = a.mimeType === 'image/png' || /\.png$/i.test(a.uri);
  return {
    uri: a.uri,
    mimeType: isPng ? 'image/png' : 'image/jpeg',
    byteSize: a.fileSize ?? sizeOf(a.uri),
    width: a.width,
    height: a.height,
  };
}

export async function pickPdf(): Promise<LocalFile | null> {
  const r = await DocumentPicker.getDocumentAsync({ type: 'application/pdf', copyToCacheDirectory: true });
  const a = r.canceled ? null : r.assets[0];
  if (!a) return null;
  return { uri: a.uri, mimeType: 'application/pdf', byteSize: a.size ?? sizeOf(a.uri) };
}

/** Re-encodes as JPEG (which drops EXIF, including location), shrinking only when the longest edge exceeds `maxEdge`. */
export async function resizeJpeg(uri: string, maxEdge: number, quality: number): Promise<LocalFile> {
  const context = ImageManipulator.ImageManipulator.manipulate(uri);
  let image = await context.renderAsync();
  if (Math.max(image.width, image.height) > maxEdge) {
    context.resize(image.width >= image.height ? { width: maxEdge } : { height: maxEdge });
    image = await context.renderAsync();
  }
  const out = await image.saveAsync({ format: ImageManipulator.SaveFormat.JPEG, compress: quality });
  return { uri: out.uri, mimeType: 'image/jpeg', byteSize: sizeOf(out.uri), width: out.width, height: out.height };
}

export async function writeBase64Jpeg(base64: string): Promise<LocalFile> {
  const file = new File(Paths.cache, `preview-${Date.now()}-${Math.random().toString(36).slice(2)}.jpg`);
  file.create({ overwrite: true });
  await file.write(base64, { encoding: 'base64' });
  return { uri: file.uri, mimeType: 'image/jpeg', byteSize: file.size ?? 0 };
}

/** PUTs the file bytes to a signed storage URL and returns the HTTP status. */
export async function putFile(url: string, file: LocalFile): Promise<number> {
  const r = await new File(file.uri).upload(url, {
    httpMethod: 'PUT',
    uploadType: UploadType.BINARY_CONTENT,
    mimeType: file.mimeType,
    headers: { 'content-type': file.mimeType },
  });
  return r.status;
}
