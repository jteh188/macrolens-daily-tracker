import type { SequenceIo } from "./image-trial-sequence.mjs";
export function targetedImageSequence(io: SequenceIo): Promise<{
  complete: boolean;
  reason: string;
  diagnostic?: unknown;
  hostedIndependentDecode?: boolean;
}>;
