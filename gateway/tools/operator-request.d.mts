export function operatorRequestOptions(options?: {
  key?: string | null;
  method?: string;
  headers?: Record<string, string>;
  body?: string;
}): RequestInit;
