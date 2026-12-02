import type { Engine } from '../core/Engine';

export type ImageFormat = 'image/png' | 'image/webp' | 'image/jpeg';

function canvasToBlob(canvas: HTMLCanvasElement, type: ImageFormat, quality?: number): Promise<Blob> {
  return new Promise((resolve, reject) => {
    try {
      canvas.toBlob((blob) => (blob ? resolve(blob) : reject(new Error('The browser could not encode the image.'))), type, quality);
    } catch (error) {
      reject(error instanceof Error ? error : new Error(String(error)));
    }
  });
}

/**
 * Captures the current frame at the canvas' own resolution (no extra render
 * targets, so no additional GPU memory). The frame is rendered and read in
 * the same task because the WebGL drawing buffer is not preserved.
 */
export async function captureFrame(engine: Engine, type: ImageFormat = 'image/png'): Promise<Blob> {
  engine.renderNow();
  return canvasToBlob(engine.renderer.canvas, type);
}

/** Square, centre-cropped thumbnail of the current frame (WebP when supported, else PNG). */
export async function captureThumbnail(engine: Engine, size = 320): Promise<Blob> {
  engine.renderNow();
  const source = engine.renderer.canvas;
  const crop = Math.min(source.width, source.height);
  const canvas = document.createElement('canvas');
  canvas.width = canvas.height = size;
  const ctx = canvas.getContext('2d');
  if (!ctx) throw new Error('2D canvas is not available.');
  ctx.drawImage(source, (source.width - crop) / 2, (source.height - crop) / 2, crop, crop, 0, 0, size, size);
  const webp = await canvasToBlob(canvas, 'image/webp', 0.86).catch(() => null);
  return webp && webp.type === 'image/webp' ? webp : canvasToBlob(canvas, 'image/png');
}

/** Share (mobile) or download (desktop) an image. Returns how it was delivered. */
export async function deliverImage(blob: Blob, fileName: string, preferShare: boolean): Promise<'share' | 'download'> {
  const file = new File([blob], fileName, { type: blob.type });
  const nav = navigator as Navigator & { canShare?: (data: ShareData) => boolean };
  if (preferShare && nav.share && nav.canShare?.({ files: [file] })) {
    await nav.share({ files: [file], title: 'Tactical Blades photo' });
    return 'share';
  }
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = fileName;
  a.rel = 'noopener';
  document.body.append(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 10_000);
  return 'download';
}

export function photoFileName(name: string, ext = 'png'): string {
  const safe = name.replace(/[^a-z0-9-_]+/gi, '-').replace(/^-+|-+$/g, '').toLowerCase() || 'object';
  const stamp = new Date().toISOString().replace(/[:T]/g, '-').slice(0, 19);
  return `tactical-blades-${safe}-${stamp}.${ext}`;
}
