export interface LocalRuntime {
  command(input: Record<string, unknown>): Promise<unknown>;
  dispose(): Promise<void>;
  readonly logs: string[];
  readonly outbound: number;
}
export function createImageTrialRuntime(
  persistence: string,
  bindings?: Record<string, string>,
  omitNamespace?: boolean,
): Promise<LocalRuntime>;
