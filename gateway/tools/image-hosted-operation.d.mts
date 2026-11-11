export function imageTrialLifecycle(
  io: {
    provisionClosed(): Promise<void>;
    putSecrets(): Promise<void>;
    activate(): Promise<void>;
    retire(): Promise<void>;
    deleteSecrets(): Promise<void>;
    verifyClosed(): Promise<boolean>;
  },
  trial: () => Promise<unknown>,
): Promise<{ outcome: unknown; failure: boolean; cleanup: Record<string, boolean> }>;
export function concurrentStatusDelta(
  before: number,
  replies: { status: number; body: { used?: unknown } }[],
  after: number,
): boolean;
