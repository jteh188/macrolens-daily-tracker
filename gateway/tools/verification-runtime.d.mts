export interface VerificationRuntime {
  request(
    path: string,
    key?: string,
    method?: string,
    body?: string,
  ): Promise<{ status: number; body: Record<string, unknown> }>;
  dispose(): Promise<void>;
  readonly logs: string[];
  readonly outbound: number;
}
export function createVerificationRuntime(
  persistence: string,
  bindings: Record<string, string>,
  closed?: boolean,
): Promise<VerificationRuntime>;
