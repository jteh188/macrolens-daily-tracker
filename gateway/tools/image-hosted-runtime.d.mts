export interface ImageHostedRuntime {
  readonly bundle: string;
  request(
    path: string,
    key?: string,
    options?: { method?: string; body?: string; headers?: Record<string, string> },
  ): Promise<{ status: number; body: Record<string, unknown>; headers: Record<string, string> }>;
  requestRaw(
    path: string,
    key?: string,
    options?: { method?: string; body?: string; headers?: Record<string, string> },
  ): Promise<Response>;
  control(input: Record<string, unknown>): Promise<unknown>;
  inspect(): Promise<{
    calls: number;
    state: {
      guard: { used: number; closed: boolean };
      dispatches: { nonce: string; fixture: string; status: string }[];
    };
    stored: { value: string }[];
  }>;
  dispose(): Promise<void>;
  readonly outbound: number;
  readonly logs: string[];
}
export function createImageHostedRuntime(
  persistence: string,
  bindings: Record<string, string>,
  entry?: "test" | "production" | "retired",
): Promise<ImageHostedRuntime>;
