/** Cleanup entry. No authentication, scenario, bootstrap, store or inference implementation. */
import { DurableObject } from "cloudflare:workers";
const closed = () =>
  new Response('{"ok":false,"code":"closed"}', {
    status: 410,
    headers: {
      "content-type": "application/json",
      "cache-control": "no-store",
      "x-content-type-options": "nosniff",
    },
  });
export class SyntheticVerificationLedger extends DurableObject {
  override async fetch() {
    return closed();
  }
}
export default {
  async fetch() {
    return closed();
  },
} satisfies ExportedHandler;
