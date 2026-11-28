// Memory the page shares with its workers (SharedArrayBuffer), for a live picture worked out at the image's full
// size on several threads at once: each worker reads and writes its own band of the same channels, and nothing
// is copied from one thread to another. A browser allows it only to a page that is cross-origin isolated (the
// server's headers: server/src/static.ts); where it is not, `canShare` is false and the picture is worked out
// on the page's own thread.
import type { PictureValues } from '@fasterism/shared/picture/values';

/** Whether memory can be shared with workers here. */
export function canShare(): boolean {
  return typeof SharedArrayBuffer !== 'undefined' && globalThis.crossOriginIsolated === true;
}

/** Channels of `length` samples, each in memory that can be shared with workers. */
export function sharedChannels(count: number, length: number): Float32Array[] {
  return Array.from({ length: count }, () => new Float32Array(new SharedArrayBuffer(length * 4)));
}

/** Whether every channel is in memory that can be shared with workers. */
export function isShared(channels: readonly Float32Array[]): boolean {
  return channels.every((channel) => channel.buffer instanceof SharedArrayBuffer);
}

/** The values copied into memory that can be shared with workers. */
export function shareValues(values: PictureValues): PictureValues {
  const channels = sharedChannels(values.channels.length, values.width * values.height);
  channels.forEach((channel, c) => channel.set(values.channels[c] ?? []));
  return { width: values.width, height: values.height, channels };
}
