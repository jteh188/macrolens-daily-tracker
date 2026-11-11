/** Independent cleanup artifact: no Images, auth, fixture, SQL, or execute RPC code. */
import { DurableObject } from "cloudflare:workers";
const closed = () =>
  Response.json(
    { ok: false, code: "closed" },
    { status: 410, headers: { "cache-control": "no-store", "x-content-type-options": "nosniff" } },
  );
export class ImageTrialLedger extends DurableObject {
  override async fetch() {
    return closed();
  }
}
export default {
  async fetch() {
    return closed();
  },
} satisfies ExportedHandler;
