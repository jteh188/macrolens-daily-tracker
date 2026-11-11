export interface SequenceReply {
  status: number;
  body: Record<string, unknown>;
  noStore?: boolean;
}
export interface SequenceIo {
  request(
    path: string,
    options?: {
      key?: string | null;
      method?: string;
      body?: string;
      headers?: Record<string, string>;
    },
  ): Promise<SequenceReply>;
  record(name: string, ok: boolean): void;
  snapshot(value: Record<string, unknown>): void;
  counters(value: Record<string, unknown>): void;
  now(): number;
  end(): number;
  waitUntil(time: number): Promise<void>;
}
export function imageTrialSequence(io: SequenceIo): Promise<unknown>;
