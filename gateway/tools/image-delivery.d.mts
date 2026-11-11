export const localImagePolicy: {
  preparedJpegIsClean(bytes: Uint8Array, width: number, height: number): boolean;
  isImageDiagnostic(value: unknown): boolean;
};
export interface DeliveryAttestation {
  ok: true;
  operationId: string;
  outputDigest: string;
  outputBytes: number;
  width: number;
  height: number;
  channels: number;
  baselinePolicy: true;
  independentDecode: true;
  transparencyVerified: boolean | null;
}
export function inspectDeliveredJpeg(
  response: Response,
  fixture: string,
  operationId: string,
): Promise<DeliveryAttestation | { ok: false; code: string }>;
