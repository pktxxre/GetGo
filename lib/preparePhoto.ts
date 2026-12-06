import { ImageManipulator, SaveFormat, type ImageRef } from 'expo-image-manipulator';
import { decode } from 'base64-arraybuffer';
import { Platform } from 'react-native';
import type { PhotoInput } from './posts';

export const MAX_PHOTO_EDGE = 1600;
export const MAX_PHOTO_BYTES = 500_000;
export type PreparedPhoto = { bytes: ArrayBuffer; width: number; height: number };

function revoke(uri: unknown) {
  if (Platform.OS === 'web' && typeof uri === 'string' && uri.startsWith('blob:')) URL.revokeObjectURL(uri);
}

function release(image: ImageRef) {
  // Web's ref also owns a temporary blob URL; native refs own decoded bitmap memory.
  const uri = (image as ImageRef & { uri?: string }).uri;
  image.release();
  revoke(uri);
}

/** Decode actual orientation/dimensions, then encode bounded JPEG bytes for web AND native.
 * ArrayBuffer avoids React Native's unsupported Blob/FormData Storage upload path.
 * Always resize from the original, never repeatedly recompress an already-lossy JPEG.
 */
export async function preparePhoto(photo: PhotoInput): Promise<PreparedPhoto> {
  const context = ImageManipulator.manipulate(photo.uri);
  try {
    const original = await context.renderAsync();
    const { width, height } = original;
    release(original);
    if (![width, height].every((n) => Number.isFinite(n) && n > 0)) throw new Error('invalid photo dimensions');
    const longEdge = Math.max(width, height);
    const edges = [...new Set([MAX_PHOTO_EDGE, 1200, 900, 675].map((edge) => Math.min(edge, longEdge)))];
    for (const edge of edges) {
      context.reset();
      if (edge < longEdge) context.resize({
        width: Math.max(1, Math.round(width * edge / longEdge)),
        height: Math.max(1, Math.round(height * edge / longEdge)),
      });
      const image = await context.renderAsync();
      try {
        for (const quality of [0.82, 0.6]) {
          const encoded = await image.saveAsync({ format: SaveFormat.JPEG, compress: quality, base64: true });
          try {
            if (!encoded.base64) throw new Error('photo encoding returned no bytes');
            const bytes = decode(encoded.base64);
            if (bytes.byteLength > 0 && bytes.byteLength < MAX_PHOTO_BYTES &&
                encoded.width > 0 && encoded.height > 0 && Math.max(encoded.width, encoded.height) <= MAX_PHOTO_EDGE) {
              return { bytes, width: encoded.width, height: encoded.height };
            }
          } finally { revoke(encoded.uri); }
        }
      } finally { release(image); }
    }
    throw new Error('photo could not be reduced below the upload budget');
  } finally { context.release(); }
}
