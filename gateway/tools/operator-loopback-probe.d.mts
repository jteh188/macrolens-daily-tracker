export function operatorLoopbackProbe(): Promise<{
  evidence: string;
  node: string;
  results: {
    mode: string;
    status: number | null;
    ok?: boolean;
    causeCode?: string;
    dispatcherHeaderCount: number | null;
    invalidMergedZero: boolean;
  }[];
  received: {
    path: string;
    authorized: boolean;
    contentLengthCount: number;
    contentLengthZero: boolean;
  }[];
}>;
