import {toByteArray} from 'base64-js';
import * as FileSystem from 'expo-file-system/legacy';
import {manipulateAsync, SaveFormat} from 'expo-image-manipulator';
import jpeg from 'jpeg-js';
import {normalizedLaplacianVariance, type FrameSignature} from '../core/frameScore';

const ANALYSIS_WIDTH = 32;
const ANALYSIS_HEIGHT = 24;
const HISTOGRAM_BINS = 16;

export async function analyzeFrame(fileUri: string): Promise<FrameSignature> {
  const resized = await manipulateAsync(
    fileUri,
    [{resize: {width: ANALYSIS_WIDTH, height: ANALYSIS_HEIGHT}}],
    {compress: 0.72, format: SaveFormat.JPEG},
  );

  try {
    const base64 = await FileSystem.readAsStringAsync(resized.uri, {
      encoding: FileSystem.EncodingType.Base64,
    });
    const decoded = jpeg.decode(toByteArray(base64), {useTArray: true});
    const gray = new Uint8Array(decoded.width * decoded.height);
    const histogramCounts = new Array<number>(HISTOGRAM_BINS).fill(0);

    for (let pixel = 0; pixel < gray.length; pixel += 1) {
      const rgbaOffset = pixel * 4;
      const red = decoded.data[rgbaOffset] ?? 0;
      const green = decoded.data[rgbaOffset + 1] ?? 0;
      const blue = decoded.data[rgbaOffset + 2] ?? 0;
      const value = Math.round(red * 0.299 + green * 0.587 + blue * 0.114);
      gray[pixel] = value;
      const bin = Math.min(HISTOGRAM_BINS - 1, Math.floor(value / (256 / HISTOGRAM_BINS)));
      histogramCounts[bin] = (histogramCounts[bin] ?? 0) + 1;
    }

    const histogram = histogramCounts.map((count) => count / gray.length);
    return {
      gray,
      histogram,
      sharpness: normalizedLaplacianVariance(gray, decoded.width, decoded.height),
      width: decoded.width,
      height: decoded.height,
    };
  } finally {
    await FileSystem.deleteAsync(resized.uri, {idempotent: true}).catch(() => undefined);
  }
}
