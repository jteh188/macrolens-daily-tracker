import { disabledInferenceResponse } from "../lib/inference.server";

/** Separate Worker-compatible entry, not registered with Lovable/TanStack. No bindings,
 * routes, signing keys, body reads, logs, RPC exposure or provider activation in M3.5.
 * Future object wrapper must own ONE fixed project identity and disable RPC retries. */
export default {
  async fetch(): Promise<Response> {
    return disabledInferenceResponse();
  },
};
