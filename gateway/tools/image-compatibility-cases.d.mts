/** Offline controls only; no Cloudflare response capture. */
export function wideCompatibilityControls(png: Uint8Array): Promise<{
  baseline: Uint8Array;
  progressive: Uint8Array;
  grayscale: Uint8Array;
  metadata: Uint8Array;
  square: Uint8Array;
}>;
