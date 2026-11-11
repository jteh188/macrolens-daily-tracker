export const GEMINI_GENERATE_CONTENT_URL: string;
export function postGeminiVisionOnce(
  key: string,
  body: string,
  signal: AbortSignal,
): Promise<Response>;
