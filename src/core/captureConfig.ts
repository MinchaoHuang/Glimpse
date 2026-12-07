import type {PipelineOptions} from '../services/keyframePipeline';

/**
 * Target time between photo requests in foreground capture.
 * Pocket mode keeps its own copy in PocketCaptureService.CAPTURE_INTERVAL_MS; captureConfig.test.ts checks they match.
 */
export const CAPTURE_INTERVAL_MS = 30_000;

/**
 * Shared by foreground capture and pocket import.
 *
 * maxGapMs force-keeps the next sharp frame once this long has passed without a keyframe. It must be several
 * capture intervals long: at one interval or less every sharp frame qualifies, and unchanged scenes are never
 * dropped. It must also stay below the journal's EVENT_GAP_MS, so a long static scene still yields keyframes
 * close enough together to form one event instead of being split.
 */
export const PIPELINE_OPTIONS: PipelineOptions = {
  maxGapMs: 2 * 60_000,
  minimumSharpness: 0.002,
  noveltyThreshold: 0.18,
  useVlmGate: false,
};

/**
 * Pocket mode limits used by iOS pocket mode. Android keeps its own copies in PocketPolicy.java;
 * captureConfig.test.ts checks they match.
 */
/** Safety cap on one continuous capture run, long enough that endurance tests end on their own (battery, heat, disconnect). */
export const POCKET_RUN_LIMIT_MS = 12 * 60 * 60_000;
/** Pocket mode exits after this long enabled without capturing. Time spent capturing never counts. */
export const POCKET_IDLE_LIMIT_MS = 2 * 60 * 60_000;
/**
 * iOS pocket runs skip a failed photo (e.g. the glasses camera reporting "Camera disconnected") and try again at
 * the next interval; this many failures in a row end the run. A long endurance run should not end on one hiccup.
 */
export const POCKET_MAX_CONSECUTIVE_ERRORS = 3;
