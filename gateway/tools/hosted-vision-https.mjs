import { request } from "node:https";
import { Readable } from "node:stream";

export const GEMINI_GENERATE_CONTENT_URL =
  "https://generativelanguage.googleapis.com/v1beta/models/gemini-3.1-flash-lite:generateContent";

export function postHostedVisionOnce(url, credentials, body, signal, readErrorBody = false) {
  return new Promise((resolve, reject) => {
    const req = request(
      url,
      {
        method: "POST",
        signal,
        agent: false,
        rejectUnauthorized: true,
        headers: {
          ...credentials,
          "content-type": "application/json",
          "content-length": Buffer.byteLength(body),
          "cache-control": "no-store",
          "accept-encoding": "identity",
        },
      },
      (incoming) => {
        const status = incoming.statusCode;
        if (!status || status < 200 || status > 599) {
          incoming.destroy();
          reject(new Error("unexpected-status"));
          return;
        }
        const headers = { "cf-ray": incoming.headers["cf-ray"] ?? "" };
        if (status !== 200 && !(readErrorBody && status >= 400)) {
          incoming.destroy();
          resolve(new Response(null, { status, headers }));
          return;
        }
        resolve(new Response(Readable.toWeb(incoming), { status, headers }));
      },
    );
    req.on("error", reject);
    req.end(body);
  });
}

export function postGeminiVisionOnce(key, body, signal) {
  return postHostedVisionOnce(
    GEMINI_GENERATE_CONTENT_URL,
    { "x-goog-api-key": key },
    body,
    signal,
    true,
  );
}
