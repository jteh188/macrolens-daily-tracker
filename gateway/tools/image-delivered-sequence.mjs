/** Same bounded delivery/inspection sequence for native rehearsal and the one hosted run. */
import { targetedImageSequence } from "./image-targeted-sequence.mjs";
import { inspectDeliveredJpeg, localImagePolicy } from "./image-delivery.mjs";
export async function readTrialControl(response) {
  const reader = response.body?.getReader();
  const chunks = [];
  let total = 0,
    timer,
    stopped = false;
  const work = (async () => {
    if (!reader) throw new Error("control-unavailable");
    while (!stopped) {
      const p = await reader.read();
      if (stopped) throw new Error("control-unavailable");
      if (p.done) break;
      total += p.value.length;
      if (total > 16384 || chunks.length >= 128) throw new Error("control-unavailable");
      chunks.push(p.value);
    }
    if (stopped) throw new Error("control-unavailable");
    const bytes = new Uint8Array(total);
    let at = 0;
    for (const c of chunks) {
      bytes.set(c, at);
      at += c.length;
    }
    try {
      return JSON.parse(new TextDecoder().decode(bytes));
    } finally {
      bytes.fill(0);
    }
  })();
  try {
    return await Promise.race([
      work,
      new Promise((_, reject) => {
        timer = setTimeout(() => {
          stopped = true;
          reject(new Error("control-unavailable"));
        }, 5000);
      }),
    ]);
  } finally {
    stopped = true;
    clearTimeout(timer);
    void reader?.cancel().catch(() => undefined);
    for (const c of chunks) c.fill(0);
    void work.catch(() => undefined);
  }
}
export async function deliveredImageSequence(io) {
  const issued = new Map();
  const observe = (response, body) => {
    const codes = [
      "denied",
      "consent",
      "invalid",
      "expired",
      "closed",
      "limit",
      "unavailable",
      "disabled",
      "input",
      "output",
      "timeout",
    ];
    const safe = {
      status: response.status,
      code: typeof body.code === "string" && codes.includes(body.code) ? body.code : null,
      ...(localImagePolicy.isImageDiagnostic(body.diagnostic)
        ? { diagnostic: body.diagnostic }
        : {}),
      ...(typeof body.operationId === "string" && /^[a-f0-9]{64}$/.test(body.operationId)
        ? { operationId: body.operationId }
        : {}),
      ...(Number.isInteger(body.used) && body.used >= 0 && body.used <= 100
        ? { used: body.used }
        : {}),
    };
    io.observation?.(safe, response);
  };
  try {
    return await targetedImageSequence({
      ...io,
      request: async (path, options = {}) => {
        const route = path
          .replace("/trial/permits/", "/trial/output-permits/")
          .replace("/trial/images/", "/trial/outputs/");
        const response = await io.requestRaw(route, options);
        const noStore = response.headers.get("cache-control") === "no-store";
        if (response.status === 200 && response.headers.get("content-type") === "image/jpeg") {
          const expected = issued.get(options.headers?.["x-macrolens-scan-permit"]);
          const start = Date.now();
          const result = await inspectDeliveredJpeg(
            response,
            expected?.fixture,
            expected?.operationId,
          );
          observe(response, result);
          io.attestation({
            fixture: expected?.fixture ?? "unknown",
            ...result,
            inspectionLatencyMs: Date.now() - start,
          });
          return { status: result.ok ? 200 : 502, body: result, noStore };
        }
        const body = await readTrialControl(response);
        if (!body || typeof body !== "object" || Array.isArray(body))
          throw new Error("control-unavailable");
        if (body.diagnostic !== undefined && !localImagePolicy.isImageDiagnostic(body.diagnostic))
          throw new Error("control-unavailable");
        if (route.startsWith("/trial/output-permits/") && response.status === 200) {
          if (
            typeof body.permit !== "string" ||
            body.permit.length > 2048 ||
            !/^[a-f0-9]{64}$/.test(body.operationId)
          )
            throw new Error("control-unavailable");
          issued.set(body.permit, {
            fixture: route.split("/").at(-1),
            operationId: body.operationId,
          });
        }
        observe(response, body);
        return { status: response.status, body, noStore };
      },
    });
  } finally {
    issued.clear();
  }
}
