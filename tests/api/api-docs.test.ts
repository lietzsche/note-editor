import { SELF } from "cloudflare:test";
import { describe, expect, it } from "vitest";

const BASE = "http://example.com";

describe("Public LLM & API documentation endpoints", () => {
  it("GET /api/openapi.json returns public OpenAPI 3.1.0 JSON with dynamic origin", async () => {
    const res = await SELF.fetch(`${BASE}/api/openapi.json`);

    expect(res.status).toBe(200);
    expect(res.headers.get("content-type")).toBe("application/json; charset=utf-8");
    expect(res.headers.get("cache-control")).toBe("public, max-age=300");
    expect(res.headers.get("access-control-allow-origin")).toBe("*");

    const spec = (await res.json()) as {
      openapi: string;
      info: { title: string; version: string };
      servers: Array<{ url: string }>;
      paths: Record<string, unknown>;
    };

    expect(spec.openapi).toBe("3.1.0");
    expect(spec.info.title).toBe("Note Editor API");
    expect(spec.info.version).toBe("1.0.0");
    expect(spec.servers).toEqual([{ url: BASE }]);
    expect(spec.paths["/api/notes"]).toBeDefined();
    expect(spec.paths["/api/shared/{shareToken}"]).toBeDefined();
  });

  it("GET /api/docs.md returns public Markdown docs with Link header and dynamic origin", async () => {
    const res = await SELF.fetch(`${BASE}/api/docs.md`);

    expect(res.status).toBe(200);
    expect(res.headers.get("content-type")).toBe("text/markdown; charset=utf-8");
    expect(res.headers.get("cache-control")).toBe("public, max-age=300");
    expect(res.headers.get("access-control-allow-origin")).toBe("*");
    expect(res.headers.get("link")).toBe("</api/openapi.json>; rel=\"describedby\"");

    const text = await res.text();
    expect(text).toContain("# Note Editor API");
    expect(text).toContain(`export BASE_URL="${BASE}"`);
    expect(text).toContain(`${BASE}/api/openapi.json`);
    expect(text).toContain("$NOTE_API_TOKEN");
  });

  it("GET /llms.txt returns public llms.txt index with Link headers and dynamic origin", async () => {
    const res = await SELF.fetch(`${BASE}/llms.txt`);

    expect(res.status).toBe(200);
    expect(res.headers.get("content-type")).toBe("text/plain; charset=utf-8");
    expect(res.headers.get("cache-control")).toBe("public, max-age=300");
    expect(res.headers.get("access-control-allow-origin")).toBe("*");
    expect(res.headers.get("link")).toBe(
      "</api/docs.md>; rel=\"describedby\", </api/openapi.json>; rel=\"alternate\""
    );

    const text = await res.text();
    expect(text).toContain("# Note Editor API");
    expect(text).toContain(`${BASE}/api/docs.md`);
    expect(text).toContain(`${BASE}/api/openapi.json`);
    expect(text).toContain(`${BASE}/api-docs`);
  });

  it("reflects request origin dynamically for custom hosts", async () => {
    const customOrigin = "https://notes.custom.dev";
    const [openApiRes, docsRes, llmsRes] = await Promise.all([
      SELF.fetch(`${customOrigin}/api/openapi.json`),
      SELF.fetch(`${customOrigin}/api/docs.md`),
      SELF.fetch(`${customOrigin}/llms.txt`),
    ]);

    expect(openApiRes.status).toBe(200);
    const spec = (await openApiRes.json()) as { servers: Array<{ url: string }> };
    expect(spec.servers).toEqual([{ url: customOrigin }]);

    expect(docsRes.status).toBe(200);
    expect(await docsRes.text()).toContain(`export BASE_URL="${customOrigin}"`);

    expect(llmsRes.status).toBe(200);
    expect(await llmsRes.text()).toContain(`${customOrigin}/api/docs.md`);
  });
});
