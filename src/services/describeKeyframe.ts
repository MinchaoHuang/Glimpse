import {SCENE_SCHEMA_VERSION, type SceneRecord} from '../core/sceneRecord';
import type {FrameDescription, KeyframeRecord} from './keyframeStore';

export interface SceneDescriber {
  readonly loaded: boolean;
  readonly modelName: string;
  describe(uri: string): Promise<SceneRecord>;
}

export async function describeKeyframe(
  record: KeyframeRecord,
  vlm: SceneDescriber,
  update: (uri: string, description: FrameDescription) => Promise<KeyframeRecord>,
  isActive: () => boolean = () => true,
): Promise<KeyframeRecord> {
  if (!vlm.loaded || !isActive() || record.description?.status === 'complete') return record;
  const startedAt = Date.now();
  const model = vlm.modelName;
  let description: FrameDescription;
  try {
    const scene = await vlm.describe(record.uri);
    if (!isActive()) return record;
    description = {
      status: 'complete', scene, schemaVersion: SCENE_SCHEMA_VERSION, model,
      describedAt: Date.now(), durationMs: Date.now() - startedAt,
    };
  } catch (error) {
    if (!isActive()) return record;
    description = {status: 'failed', attemptedAt: Date.now(),
      error: (error instanceof Error ? error.message : String(error)).slice(0, 240)};
  }
  return update(record.uri, description);
}
