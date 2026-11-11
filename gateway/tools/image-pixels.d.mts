export function jpegForPng(bytes: Uint8Array): Promise<Uint8Array>;
export function decodePixels(
  bytes: Uint8Array,
  limitInputPixels?: number,
): Promise<{ width: number; height: number; channels: number; bytes: number }>;

export function transparencySamples(bytes: Uint8Array): Promise<number[][]>;
