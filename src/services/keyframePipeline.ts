import {compareFrames, shouldOfferToVlm, type FrameSignature} from '../core/frameScore';
import type {CaptureMetadata} from '../core/captureSession';
import type {KeyframeRecord} from './keyframeStore';
import type {VlmDecision} from './localVlm';

export type PipelineOptions = {
  maxGapMs: number;
  minimumSharpness: number;
  noveltyThreshold: number;
  useVlmGate?: boolean;
};
export type PipelineResult = {kept: boolean; record?: KeyframeRecord; reason: string; visualNovelty: number};
export type {CaptureMetadata} from '../core/captureSession';
export type PipelineDependencies = {
  analyze(uri: string): Promise<FrameSignature>;
  discard(uri: string): Promise<void>;
  save(uri: string, record: Omit<KeyframeRecord, 'uri'>): Promise<KeyframeRecord>;
  describe(record: KeyframeRecord, isActive: () => boolean): Promise<KeyframeRecord>;
  vlm: {readonly loaded: boolean; judge(input: {currentUri: string; previousKeyframeUri: string; visualNovelty: number}): Promise<VlmDecision>};
};

export class KeyframePipeline {
  private lastSignature: FrameSignature | null = null;
  private lastUri: string | null = null;
  private lastAt = 0;

  constructor(private readonly dependencies: PipelineDependencies, private readonly options: PipelineOptions) {}

  async process(fileUri: string, capture: CaptureMetadata, isActive = () => true): Promise<PipelineResult> {
    try {
      const signature = await this.dependencies.analyze(fileUri);
      const firstFrame = this.lastSignature === null;
      const score = firstFrame
        ? {histogramDistance: 1, pixelDifference: 1, sharpness: signature.sharpness, visualNovelty: 1}
        : compareFrames(signature, this.lastSignature!);
      const forcedByMaxGap = !firstFrame && capture.requestedAt - this.lastAt >= this.options.maxGapMs;
      const rejected = (reason: string): PipelineResult => ({kept: false, reason, visualNovelty: score.visualNovelty});
      if (!isActive()) return rejected('Capture stopped');
      if (!shouldOfferToVlm({score, ...this.options, forcedByMaxGap: firstFrame || forcedByMaxGap})) {
        return rejected(score.sharpness < this.options.minimumSharpness ? 'Blurry or low-texture image' : 'Similar to the previous keyframe');
      }
      let reason = firstFrame ? 'First sharp frame of this session' : forcedByMaxGap ? 'Maximum keyframe gap reached; sharp frame kept' : `Visual change ${(score.visualNovelty * 100).toFixed(0)}%`;
      let confidence: number | undefined;
      if (this.options.useVlmGate && !firstFrame && !forcedByMaxGap && this.dependencies.vlm.loaded && this.lastUri) {
        try {
          const decision = await this.dependencies.vlm.judge({currentUri: fileUri, previousKeyframeUri: this.lastUri, visualNovelty: score.visualNovelty});
          if (!decision.keep) return rejected(decision.reason);
          reason = decision.reason;
          confidence = decision.confidence;
        } catch (error) {
          reason = `VLM check failed; kept by visual filter: ${error instanceof Error ? error.message : String(error)}`;
        }
      }
      if (!isActive()) return rejected('Capture stopped');
      const record = await this.dependencies.save(fileUri, {
        confidence, createdAt: capture.requestedAt, receivedAt: capture.receivedAt,
        processedAt: Date.now(), timestampSource: 'phone-request',
        location: capture.location, sessionId: capture.sessionId,
        reason, requestId: capture.requestId, visualNovelty: score.visualNovelty,
      });
      // Commit the reference before describing: a description failure must never lose the frame.
      this.lastSignature = signature;
      this.lastUri = record.uri;
      this.lastAt = capture.requestedAt;
      const described = await this.dependencies.describe(record, isActive);
      return {kept: true, record: described, reason, visualNovelty: score.visualNovelty};
    } finally {
      await this.dependencies.discard(fileUri);
    }
  }
}
