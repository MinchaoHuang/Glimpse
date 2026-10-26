/** Delete only the confirmed snapshot; stop on failure so the caller can reload
 * the remaining records. Journals must be invalidated before their evidence. */
export async function deleteSelectedFrames(input: {
  uris: readonly string[];
  existingUris: readonly string[];
  deleteJournals(uri: string): Promise<void>;
  deletePhoto(uri: string): Promise<void>;
}) {
  const uris = [...new Set(input.uris)];
  const existing = new Set(input.existingUris);
  if (uris.some((uri) => !existing.has(uri))) throw new Error('Photo selection changed. Select photos again.');
  for (const uri of uris) {
    await input.deleteJournals(uri);
    await input.deletePhoto(uri);
  }
}
