/** No active image route, authentication surface, fixture access, or service binding. */
export default {
  async fetch() {
    return Response.json(
      { ok: false, code: "closed" },
      {
        status: 410,
        headers: {
          "cache-control": "no-store",
          "x-content-type-options": "nosniff",
        },
      },
    );
  },
} satisfies ExportedHandler;
