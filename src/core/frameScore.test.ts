import assert from 'node:assert/strict';
import test from 'node:test';
import {compareFrames, shouldOfferToVlm, normalizedLaplacianVariance, type FrameSignature} from './frameScore';

function signature(gray: number[], histogram: number[], sharpness = 0.02): FrameSignature {
  return {
    gray: Uint8Array.from(gray),
    histogram,
    sharpness,
    width: 2,
    height: 2,
  };
}

test('identical frames have zero novelty', () => {
  const frame = signature([20, 40, 60, 80], [0.5, 0.5]);
  assert.equal(compareFrames(frame, frame).visualNovelty, 0);
});

test('large visual changes become candidates', () => {
  const before = signature([0, 0, 0, 0], [1, 0]);
  const after = signature([255, 255, 255, 255], [0, 1]);
  const score = compareFrames(after, before);
  assert.ok(score.visualNovelty > 0.9);
  assert.equal(
    shouldOfferToVlm({
      score,
      noveltyThreshold: 0.18,
      minimumSharpness: 0.002,
      forcedByMaxGap: false,
    }),
    true,
  );
});

test('blurred frames are rejected even when max-gap coverage is due', () => {
  const score = compareFrames(
    signature([255, 255, 255, 255], [0, 1], 0.0001),
    signature([0, 0, 0, 0], [1, 0]),
  );
  const input = {score, noveltyThreshold: 0.18, minimumSharpness: 0.002};
  assert.equal(shouldOfferToVlm({...input, forcedByMaxGap: false}), false);
  assert.equal(shouldOfferToVlm({...input, forcedByMaxGap: true}), false);
});

test('mismatched dimensions and histogram sizes fail instead of producing misleading scores', () => {
  const frame = signature([0, 10, 20, 30], [0.5, 0.5]);
  assert.throws(() => compareFrames(frame, {...frame, width: 1}));
  assert.throws(() => compareFrames(frame, {...frame, histogram: [1]}));
});

test('Laplacian distinguishes sharp texture from a uniform or smoothly varying image', () => {
  const sharp = Uint8Array.from({length: 64}, (_, i) => (i + Math.floor(i / 8)) % 2 ? 255 : 0);
  const smooth = Uint8Array.from({length: 64}, (_, i) => (i % 8) * 20);
  assert.ok(normalizedLaplacianVariance(sharp, 8, 8) > 0.002);
  assert.equal(normalizedLaplacianVariance(smooth, 8, 8), 0);
  assert.equal(normalizedLaplacianVariance(new Uint8Array(64), 8, 8), 0);
});
