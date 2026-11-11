import type { SequenceIo } from "./image-trial-sequence.mjs";
export interface DeliveredIo extends Omit<SequenceIo, "request"> {
  requestRaw(path: string, options?: Parameters<SequenceIo["request"]>[1]): Promise<Response>;
  observation?(value: Record<string, unknown>, response: Response): void;
  attestation(value: Record<string, unknown>): void;
}
export function deliveredImageSequence(io: DeliveredIo): Promise<unknown>;

export function readTrialControl(response: Response): Promise<Record<string, unknown>>;
