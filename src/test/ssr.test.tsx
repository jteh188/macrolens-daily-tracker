// @vitest-environment node
import { describe, expect, it } from "vitest";
import { renderToString } from "react-dom/server";

describe("server render", () => {
  it("imports storage/state without browser globals and renders neutral loading", async () => {
    expect(typeof window).toBe("undefined");
    const { GuestStoreProvider } = await import("@/state/guest-store");
    const { GuestGate } = await import("@/components/macro/GuestGate");
    await import("@/storage/guest-repository");
    const html = renderToString(
      <GuestStoreProvider>
        <GuestGate>
          <p>READY CONTENT</p>
        </GuestGate>
      </GuestStoreProvider>,
    );
    expect(html).toContain('data-testid="guest-loading"');
    expect(html).not.toContain("READY CONTENT");
    expect(html).not.toContain("2200");
  });
});
