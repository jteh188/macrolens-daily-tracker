export function localCameraFixture(orientation?: number): Promise<Uint8Array>;
export function localJpegMetadata(bytes: Uint8Array): Promise<{
  width: number | undefined;
  height: number | undefined;
  exif: boolean;
  icc: boolean;
  xmp: boolean;
  orientation: number | null;
}>;
