/** Operator transport only. Fetch owns HTTP framing; never synthesize Content-Length. */
export function operatorRequestOptions({ key, method = "POST", headers = {}, body } = {}) {
  const safeHeaders = new Headers(headers);
  safeHeaders.delete("content-length");
  safeHeaders.delete("transfer-encoding");
  if (key !== null && key !== undefined) safeHeaders.set("authorization", `Bearer ${key}`);
  return {
    method,
    headers: safeHeaders,
    ...(body === undefined ? {} : { body }),
    redirect: "error",
    signal: AbortSignal.timeout(12000),
  };
}
