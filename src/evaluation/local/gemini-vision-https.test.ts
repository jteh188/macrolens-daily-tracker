// @vitest-environment node
import { Readable } from "node:stream";
import { expect, it, vi } from "vitest";
import { postGeminiVisionOnce } from "../../../gateway/tools/hosted-vision-https.mjs";

const transport = vi.hoisted(() => ({ request: vi.fn() }));
vi.mock("node:https", () => transport);

it.each([200, 307, 429])(
  "uses one direct TLS request and never follows HTTP %s",
  async (status) => {
    const key = "fictional-gemini-credential";
    const body = '{"synthetic":true}';
    const signal = new AbortController().signal;
    const end = vi.fn();
    const on = vi.fn();
    transport.request.mockReset().mockImplementation((_url, _options, callback) => {
      const incoming = Object.assign(Readable.from([Buffer.from("synthetic")]), {
        statusCode: status,
        headers: {},
      });
      callback(incoming);
      return { end, on };
    });
    const response = await postGeminiVisionOnce(key, body, signal);
    expect(response.status).toBe(status);
    expect(await response.text()).toBe(status === 307 ? "" : "synthetic");
    expect(transport.request).toHaveBeenCalledExactlyOnceWith(
      "https://generativelanguage.googleapis.com/v1beta/models/gemini-3.1-flash-lite:generateContent",
      {
        method: "POST",
        signal,
        agent: false,
        rejectUnauthorized: true,
        headers: {
          "x-goog-api-key": key,
          "content-type": "application/json",
          "content-length": Buffer.byteLength(body),
          "cache-control": "no-store",
          "accept-encoding": "identity",
        },
      },
      expect.any(Function),
    );
    expect(end).toHaveBeenCalledExactlyOnceWith(body);
  },
);
