/**
 * iOS gives an app a new data container path (…/Application/<UUID>/Documents/) each time the app is installed
 * again, and moves its files there. A file:// URI saved by an earlier install then points into a folder that no
 * longer exists: the photo cannot be shown, described or deleted. A stored URI for a file directly inside a
 * folder with root's name is moved onto the current root; anything else is returned unchanged.
 */
export function rebaseToRoot(uri: string, root: string): string {
  if (uri.startsWith(root) || !uri.startsWith('file://')) return uri;
  const trimmed = root.replace(/\/+$/, '');
  const folder = `/${trimmed.slice(trimmed.lastIndexOf('/') + 1)}/`;
  const at = uri.lastIndexOf(folder);
  if (at < 0) return uri;
  const name = uri.slice(at + folder.length);
  return name && !name.includes('/') ? root + name : uri;
}
