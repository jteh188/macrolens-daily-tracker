/** Real loopback HTTP, cold child processes, exact operator imports. No external endpoint. */
import { createServer } from "node:http";
import { once } from "node:events";
import { execFile } from "node:child_process";
import { promisify } from "node:util";
import { pathToFileURL, fileURLToPath } from "node:url";
import path from "node:path";
import { repository } from "./resolve.mjs";
export async function operatorLoopbackProbe() {
  const received = [];
  const server = createServer((r, s) => {
    received.push({
      path: r.url,
      authorized: r.headers.authorization === "Bearer loopback-only-canary",
      contentLengthCount: r.rawHeaders.filter(
        (v, i) => i % 2 === 0 && v.toLowerCase() === "content-length",
      ).length,
      contentLengthZero: r.headers["content-length"] === "0",
    });
    s.writeHead(200, { "content-type": "application/json", "cache-control": "no-store" });
    s.end('{"ok":true}');
  });
  server.listen(0, "127.0.0.1");
  await once(server, "listening");
  const address = server.address();
  if (!address || typeof address === "string") throw new Error("local-listen-failed");
  const url = `http://127.0.0.1:${address.port}`;
  const results = [];
  try {
    for (const mode of ["plain", "exact-bad", "exact-fixed"]) {
      const root = pathToFileURL(repository).href;
      const source = `const root=${JSON.stringify(root)},mode=${JSON.stringify(mode)};let dispatcherHeaderCount=null,invalidMergedZero=false;
  if(mode!=='plain'){await import(root+'gateway/tools/image-delivered-sequence.mjs');await import(root+'gateway/tools/image-hosted-runtime.mjs');}
  if(mode==='exact-bad'){const {tooling}=await import(root+'gateway/tools/resolve.mjs');const u=tooling('undici'),delegate=u.getGlobalDispatcher();u.setGlobalDispatcher({dispatch(opts,handler){const h=opts.headers;const entries=Array.isArray(h)?Array.from({length:h.length/2},(_,i)=>[h[i*2],h[i*2+1]]):typeof h?.entries==='function'?[...h.entries()]:Object.entries(h??{});const lengths=entries.filter(([k])=>String(k).toLowerCase()==='content-length');dispatcherHeaderCount=lengths.length;invalidMergedZero=lengths.some(([,v])=>/^0\\s*,\\s*0$/.test(String(v)));return delegate.dispatch(opts,handler);}});}
  let options={method:'POST',headers:{'content-length':'0',authorization:'Bearer loopback-only-canary'},signal:AbortSignal.timeout(5000)};
  if(mode==='exact-fixed'){const {operatorRequestOptions}=await import(root+'gateway/tools/operator-request.mjs');options=operatorRequestOptions({key:'loopback-only-canary',headers:{'Content-Length':'0'}});}
  try{const r=await fetch(${JSON.stringify(url)}+'/'+mode,options);const body=await r.json();console.log(JSON.stringify({mode,status:r.status,ok:body.ok===true,dispatcherHeaderCount,invalidMergedZero}));}
  catch(e){console.log(JSON.stringify({mode,status:null,causeCode:e.cause?.code==='UND_ERR_INVALID_ARG'?'UND_ERR_INVALID_ARG':'other-transport',dispatcherHeaderCount,invalidMergedZero}));}`;
      const { stdout } = await promisify(execFile)(
        process.execPath,
        ["--input-type=module", "-e", source],
        { env: process.env, timeout: 20000, maxBuffer: 16384 },
      );
      results.push(JSON.parse(stdout));
    }
    return {
      evidence: "local-loopback-control-requests-only",
      node: process.version,
      results,
      received,
    };
  } finally {
    server.close();
    server.closeAllConnections();
    await once(server, "close");
  }
}
if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url))
  console.log(JSON.stringify(await operatorLoopbackProbe(), null, 2));
