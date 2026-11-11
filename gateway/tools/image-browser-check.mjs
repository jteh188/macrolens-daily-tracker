// Loopback-only browser check. No Images binding, remote image, or application route.
import { createServer } from "node:http";
import { tooling, repository, checkTools } from "./resolve.mjs";
import { jpegForPng } from "./image-pixels.mjs";
checkTools();
const { build } = tooling("esbuild");
const catalogue = (
  await build({
    absWorkingDir: repository,
    stdin: {
      contents: "export { imageFixture } from './src/gateway/image-fixtures.server';",
      resolveDir: repository,
    },
    bundle: true,
    write: false,
    format: "esm",
    target: "es2022",
  })
).outputFiles[0].text;
const { imageFixture } = await import(
  `data:text/javascript;base64,${Buffer.from(catalogue).toString("base64")}`
);
const controls = Object.fromEntries(
  await Promise.all(
    ["clean", "metadata", "wide"].map(async (id) => [
      id,
      Buffer.from(await jpegForPng(imageFixture(id))).toString("base64"),
    ]),
  ),
);
const source = `
import { processImageFixture } from './src/gateway/image-trial.server';
const controls = ${JSON.stringify(controls)};
const checks = [];
const record = (name, ok) => { checks.push({name, ok}); };
let canvasHasProfile = false;
const canvasBinding = { input(stream) { return { transform(options) { return { async output() {
  const bitmap = await createImageBitmap(await new Response(stream).blob());
  const ratio = Math.min(1, options.width/bitmap.width, options.height/bitmap.height);
  const canvas = document.createElement('canvas');
  canvas.width = Math.max(1,Math.round(bitmap.width*ratio));
  canvas.height = Math.max(1,Math.round(bitmap.height*ratio));
  const ctx = canvas.getContext('2d');
  ctx.fillStyle = '#fff'; ctx.fillRect(0,0,canvas.width,canvas.height);
  ctx.drawImage(bitmap,0,0,canvas.width,canvas.height); bitmap.close();
  const blob = await new Promise(resolve => canvas.toBlob(resolve,'image/jpeg',0.8));
  canvas.width = canvas.height = 0;
  const data = new Uint8Array(await blob.arrayBuffer());
  let at=2; canvasHasProfile = false;
  while(at+4<data.length && data[at]===255) {
    if(data[at+1]===226) canvasHasProfile = true;
    if(data[at+1]===218) break;
    at+=2+data[at+2]*256+data[at+3];
  }
  return { response: () => new Response(blob, {headers:{'content-type':'image/jpeg'}}) };
} }; } }; } };
try {
  for (const id of ['clean','metadata','wide']) {
    const bytes = Uint8Array.from(atob(controls[id]),c=>c.charCodeAt(0));
    const binding = { input() { return { transform() { return { async output() {
      return { response: () => new Response(bytes, {headers:{'content-type':'image/jpeg'}}) };
    } }; } }; } };
    const result = await processImageFixture(id,binding);
    let ok = result.ok;
    if (ok) {
      const bitmap = await createImageBitmap(new Blob([result.jpeg],{type:'image/jpeg'}));
      ok = bitmap.width === (id === 'wide' ? 512 : 2) && bitmap.height === (id === 'wide' ? 256 : 2);
      bitmap.close();
    }
    record(id+'-baseline-and-independent-browser-decode',ok);
    const canvasResult = await processImageFixture(id,canvasBinding);
    record(id+'-canvas-ICC-rejected-or-clean-output-accepted',canvasHasProfile ? !canvasResult.ok && canvasResult.code==='output' : canvasResult.ok);
  }
  record('malformed-input', (await processImageFixture('bad-crc',canvasBinding)).code === 'input');
  record('no-arbitrary-url', (await processImageFixture('https://example.com/image',canvasBinding)).code === 'invalid');
  record('disabled-binding', (await processImageFixture('clean',null)).code === 'unavailable');
} catch { record('browser-failure',false); }
document.getElementById('results').textContent = JSON.stringify({ok:checks.every(c=>c.ok),checks},null,2);
`;
const script = (
  await build({
    absWorkingDir: repository,
    stdin: {
      contents: source,
      resolveDir: repository,
      sourcefile: "m37-browser-local.ts",
      loader: "ts",
    },
    bundle: true,
    write: false,
    format: "esm",
    target: "es2022",
  })
).outputFiles[0].text;
const server = createServer((request, response) => {
  response.setHeader("cache-control", "no-store");
  response.setHeader("x-content-type-options", "nosniff");
  if (request.method !== "GET") {
    response.writeHead(405);
    response.end();
    return;
  }
  if (request.url === "/check.js") {
    response.setHeader("content-type", "text/javascript");
    response.end(script);
    return;
  }
  if (request.url !== "/") {
    response.writeHead(404);
    response.end();
    return;
  }
  response.setHeader("content-type", "text/html");
  response.setHeader(
    "content-security-policy",
    "default-src 'none'; script-src 'self'; img-src blob:; connect-src 'none'; base-uri 'none'; form-action 'none'",
  );
  response.end(
    '<!doctype html><meta name="viewport" content="width=device-width,initial-scale=1"><title>M3.7 local synthetic image check</title><h1>Local synthetic image checks</h1><pre id="results">Running</pre><script type="module" src="/check.js"></script>',
  );
});
server.listen(0, "127.0.0.1", () =>
  console.log(`Local synthetic checks: http://127.0.0.1:${server.address().port}/`),
);
