export type FrameSignature = {
  gray: Uint8Array;
  histogram: readonly number[];
  sharpness: number;
  width: number;
  height: number;
};

export type FrameScore = {
  histogramDistance: number;
  pixelDifference: number;
  sharpness: number;
  visualNovelty: number;
};

export function compareFrames(current: FrameSignature, reference: FrameSignature): FrameScore {
  if (
    current.width <= 0 || current.height <= 0 ||
    current.gray.length !== current.width * current.height ||
    current.histogram.length !== reference.histogram.length ||
    current.width !== reference.width ||
    current.height !== reference.height ||
    current.gray.length !== reference.gray.length
  ) {
    throw new Error('Frame signatures must use the same dimensions.');
  }

  let pixelDelta = 0;
  for (let index = 0; index < current.gray.length; index += 1) {
    pixelDelta += Math.abs((current.gray[index] ?? 0) - (reference.gray[index] ?? 0));
  }
  const pixelDifference = pixelDelta / (current.gray.length * 255);

  const histogramLength = Math.min(current.histogram.length, reference.histogram.length);
  let histogramDelta = 0;
  for (let index = 0; index < histogramLength; index += 1) {
    histogramDelta += Math.abs(
      (current.histogram[index] ?? 0) - (reference.histogram[index] ?? 0),
    );
  }
  const histogramDistance = histogramDelta / 2;
  const visualNovelty = clamp01(pixelDifference * 0.72 + histogramDistance * 0.28);

  return {
    histogramDistance,
    pixelDifference,
    sharpness: current.sharpness,
    visualNovelty,
  };
}

export function shouldOfferToVlm(input: {
  score: FrameScore;
  noveltyThreshold: number;
  minimumSharpness: number;
  forcedByMaxGap: boolean;
}) {
  if (!Number.isFinite(input.score.sharpness) || input.score.sharpness < input.minimumSharpness) return false;
  if (input.forcedByMaxGap) return true;
  return (
    input.score.visualNovelty >= input.noveltyThreshold &&
    input.score.sharpness >= input.minimumSharpness
  );
}

function clamp01(value: number) {
  return Math.max(0, Math.min(1, value));
}

export function normalizedLaplacianVariance(gray: Uint8Array, width: number, height: number) {
  const values: number[] = [];
  for (let y = 1; y < height - 1; y += 1) {
    for (let x = 1; x < width - 1; x += 1) {
      const center = gray[y * width + x] ?? 0;
      const laplacian =
        (gray[(y - 1) * width + x] ?? 0) +
        (gray[(y + 1) * width + x] ?? 0) +
        (gray[y * width + x - 1] ?? 0) +
        (gray[y * width + x + 1] ?? 0) -
        center * 4;
      values.push(laplacian);
    }
  }
  if (values.length === 0) return 0;
  const mean = values.reduce((sum, value) => sum + value, 0) / values.length;
  const variance =
    values.reduce((sum, value) => sum + (value - mean) ** 2, 0) / values.length;
  return variance / (255 * 255);
}
