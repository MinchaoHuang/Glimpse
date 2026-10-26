import type {CaptureMetadata} from './captureSession';
import type {KeyframeRecord} from './keyframeRepository';

export type PocketPhoto = {requestId: string; sessionId: string; fileUri: string; requestedAt: number; receivedAt: number; byteCount: number};

export function parsePocketPhotos(text: string): PocketPhoto[] {
  const rows: unknown = JSON.parse(text);
  if (!Array.isArray(rows)) throw new Error('Invalid pocket photo list');
  const result = rows.map((value): PocketPhoto => {
    const row = value as PocketPhoto;
    if (!row || !/^pocket-[a-zA-Z0-9-]+$/.test(row.requestId) || typeof row.sessionId !== 'string' ||
      !row.sessionId.startsWith('pocket-session-') || typeof row.fileUri !== 'string' ||
      !row.fileUri.startsWith('file:///') || !row.fileUri.endsWith(`/mentra-pocket-inbox/${row.requestId}.jpg`) ||
      row.fileUri.includes('/../') || row.fileUri.includes('%') || !Number.isSafeInteger(row.requestedAt) || row.requestedAt <= 0 ||
      !Number.isSafeInteger(row.receivedAt) || row.receivedAt <= 0 ||
      !Number.isSafeInteger(row.byteCount) || row.byteCount <= 0 || row.byteCount > 20_000_000) {
      throw new Error('Invalid pocket photo metadata');
    }
    return row;
  });
  if (new Set(result.map((row) => row.requestId)).size !== result.length) throw new Error('Duplicate pocket photo IDs');
  return result.sort((a, b) => a.requestedAt - b.requestedAt);
}

/** Native owns the originals until JS has durably saved or explicitly rejected
 * each photo. A crash after saving is recovered by checking the request ID.
 */
export async function importPocketPhotos(input: {
  photos: PocketPhoto[]; existing: KeyframeRecord[];
  createProcessor(): {process(uri: string, metadata: CaptureMetadata, active: () => boolean): Promise<{kept: boolean}>};
  acknowledge(id: string): Promise<void>; active(): boolean;
  onProgress?(done: number, total: number): void;
}) {
  let processor: ReturnType<typeof input.createProcessor> | undefined;
  let session = '';
  let processed = 0, kept = 0, discarded = 0;
  const existing = new Set(input.existing.map((record) => record.requestId));
  for (const photo of input.photos) {
    if (!input.active()) break;
    if (existing.has(photo.requestId)) {
      await input.acknowledge(photo.requestId);
      kept++;
    } else {
      if (!processor || session !== photo.sessionId) { processor = input.createProcessor(); session = photo.sessionId; }
      const result = await processor.process(photo.fileUri, {
        requestId: photo.requestId, sessionId: photo.sessionId, requestedAt: photo.requestedAt,
        receivedAt: photo.receivedAt, location: {status: 'disabled'},
      }, input.active);
      // Cancellation can look like a filter rejection: never acknowledge it.
      if (!input.active()) break;
      await input.acknowledge(photo.requestId);
      if (result.kept) { kept++; existing.add(photo.requestId); } else discarded++;
    }
    processed++;
    input.onProgress?.(processed, input.photos.length);
  }
  return {processed, kept, discarded, remaining: input.photos.length - processed};
}
