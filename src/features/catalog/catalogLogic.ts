import type { CatalogItem } from '../../types/catalog';
import type { DockerImageItem } from '../../types/docker';

/**
 * Pure logic for the catalog's "Download to server" action.
 *
 * The suite has no DOM renderer, so anything worth testing lives here and not in the component.
 */

export interface ImageRef {
  repository: string;
  tag: string;
}

/**
 * Splits an image reference the way docker prints it in `docker images`.
 *
 * `nginx` is `nginx:latest`; a colon only starts a tag when it comes after the last slash (so a
 * registry port, as in `localhost:5000/app`, is not mistaken for one); and the Docker Hub prefixes
 * `docker.io/` and `library/` are not shown by docker, so they are dropped to compare like with like.
 */
export function parseImageRef(ref: string): ImageRef {
  let name = ref.trim();
  if (name.startsWith('docker.io/')) name = name.slice('docker.io/'.length);
  if (name.startsWith('library/')) name = name.slice('library/'.length);

  const lastSlash = name.lastIndexOf('/');
  const colon = name.lastIndexOf(':');
  if (colon > lastSlash) return { repository: name.slice(0, colon), tag: name.slice(colon + 1) || 'latest' };
  return { repository: name, tag: 'latest' };
}

/**
 * Whether the host reports this image as present.
 *
 * `images` is null when the agent could not be read, and then the answer is "unknown", not "no": an
 * "On server" badge is only ever shown for an image the agent actually listed, and its absence is
 * only meaningful when the list was read.
 */
export function isOnServer(imageRef: string | undefined, images: DockerImageItem[] | null): boolean | null {
  if (!imageRef) return false;
  if (images === null) return null;
  const want = parseImageRef(imageRef);
  return images.some((img) => {
    const have = parseImageRef(`${img.repository}:${img.tag}`);
    return have.repository === want.repository && have.tag === want.tag;
  });
}

/** Items that are a single container image the agent can download. The rest (OS cloud images, VM appliances, stacks) cannot be pulled. */
export function isDownloadable(item: CatalogItem): boolean {
  return typeof item.image === 'string' && item.image.length > 0;
}

export type PullPhase = 'idle' | 'pulling' | 'done' | 'failed';

export interface PullState {
  phase: PullPhase;
  /** The agent's own words: the end of docker's output on success, the error on failure. */
  message?: string;
}

/** Label for the primary button, from what is known. */
export function downloadLabel(phase: PullPhase, onServer: boolean | null): string {
  if (phase === 'pulling') return 'Downloading...';
  if (phase === 'failed') return 'Retry download';
  if (phase === 'done' || onServer === true) return 'Update on server';
  return 'Download to server';
}
