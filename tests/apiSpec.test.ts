import { describe, expect, it } from "vitest";
import {
  buildLlmsTxt,
  buildMarkdownApiDocs,
  buildOpenApiSpec,
} from "../functions/api/_lib/apiSpec";

type OperationObject = {
  operationId: string;
  summary: string;
  description: string;
  security?: unknown[];
  parameters?: Array<{
    name: string;
    in: string;
    schema?: { enum?: string[] };
  }>;
  requestBody?: {
    content?: {
      "application/json"?: {
        schema?: {
          properties?: Record<string, unknown>;
        };
      };
    };
  };
  responses: Record<string, unknown>;
};

type OpenApiDocument = {
  openapi: string;
  info: { title: string; version: string; description: string };
  servers: Array<{ url: string }>;
  security: Array<Record<string, unknown[]>>;
  paths: Record<string, Record<string, OperationObject>>;
  components: {
    securitySchemes: {
      bearerAuth: {
        type: string;
        scheme: string;
        bearerFormat: string;
        description: string;
      };
    };
    schemas: Record<string, unknown>;
  };
};

describe("apiSpec", () => {
  describe("buildOpenApiSpec", () => {
    it("produces valid OpenAPI 3.1.0 with normalized dynamic baseUrl and bearerAuth", () => {
      const spec = buildOpenApiSpec("https://notes.example.com///") as unknown as OpenApiDocument;

      expect(spec.openapi).toBe("3.1.0");
      expect(spec.info.title).toBe("Note Editor API");
      expect(spec.info.version).toBe("1.0.0");
      expect(spec.servers).toEqual([{ url: "https://notes.example.com" }]);
      expect(spec.security).toEqual([{ bearerAuth: [] }]);
      expect(spec.components.securitySchemes.bearerAuth).toMatchObject({
        type: "http",
        scheme: "bearer",
        bearerFormat: "ne_<64-hex>",
      });
    });

    it("curates exactly 19 operations (<= 20) with unique verb-noun operationIds", () => {
      const spec = buildOpenApiSpec("https://notes.example.com") as unknown as OpenApiDocument;
      const operations: OperationObject[] = [];

      for (const pathItem of Object.values(spec.paths)) {
        for (const operation of Object.values(pathItem)) {
          operations.push(operation);
        }
      }

      expect(operations.length).toBe(19);
      expect(operations.length).toBeLessThanOrEqual(20);

      const operationIds = operations.map((op) => op.operationId);
      expect(new Set(operationIds).size).toBe(19);

      const expectedOperationIds = [
        "getCurrentUser",
        "listNotes",
        "createNote",
        "getNote",
        "updateNote",
        "moveNoteGroup",
        "reorderNotes",
        "deleteNote",
        "restoreNote",
        "permanentDeleteNote",
        "listGroups",
        "createGroup",
        "renameGroup",
        "deleteGroup",
        "reorderGroups",
        "getNoteShare",
        "activateNoteShare",
        "deactivateNoteShare",
        "getSharedNote",
      ];

      expect(operationIds.sort()).toEqual(expectedOperationIds.sort());

      for (const op of operations) {
        expect(op.summary.length).toBeGreaterThan(10);
        expect(op.description.length).toBeGreaterThan(20);
      }
    });

    it("defines reusable schemas and excludes browser-session-only routes", () => {
      const spec = buildOpenApiSpec("https://notes.example.com") as unknown as OpenApiDocument;

      expect(Object.keys(spec.components.schemas).sort()).toEqual([
        "ApiTokenIdentity",
        "ConflictResponse",
        "ErrorResponse",
        "Group",
        "Note",
        "ShareStatus",
        "SharedNote",
      ]);

      expect(spec.paths["/api/tokens"]).toBeUndefined();
      expect(spec.paths["/api/auth/change-password"]).toBeUndefined();
      expect(spec.paths["/api/admin/users"]).toBeUndefined();
    });

    it("configures public security on getSharedNote, search params on listNotes, and 409 conflict on updateNote", () => {
      const spec = buildOpenApiSpec("https://notes.example.com") as unknown as OpenApiDocument;

      const getSharedNote = spec.paths["/api/shared/{shareToken}"].get;
      expect(getSharedNote.security).toEqual([]);

      const listNotes = spec.paths["/api/notes"].get;
      const paramNames = (listNotes.parameters ?? []).map((p) => p.name);
      expect(paramNames).toEqual(["group_id", "trashed", "q"]);
      const trashedParam = (listNotes.parameters ?? []).find((p) => p.name === "trashed");
      expect(trashedParam?.schema?.enum).toEqual(["only"]);

      const updateNote = spec.paths["/api/notes/{id}"].patch;
      const updateProps =
        updateNote.requestBody?.content?.["application/json"]?.schema?.properties ?? {};
      expect(updateProps).toHaveProperty("updated_at");
      expect(updateProps).toHaveProperty("force");
      expect(updateNote.responses).toHaveProperty("409");
    });
  });

  describe("buildMarkdownApiDocs", () => {
    it("renders standalone Markdown docs with baseUrl, curl quick start, concurrency guide, and error table", () => {
      const docs = buildMarkdownApiDocs("https://notes.example.com/");

      expect(docs).toContain("https://notes.example.com");
      expect(docs).not.toContain("https://notes.example.com//");
      expect(docs).toContain('export BASE_URL="https://notes.example.com"');
      expect(docs).toContain("$NOTE_API_TOKEN");
      expect(docs).toContain("/api/openapi.json");
      expect(docs).toContain("/llms.txt");

      // Key endpoints
      expect(docs).toContain("GET /api/auth/me");
      expect(docs).toContain("GET /api/notes");
      expect(docs).toContain("POST /api/notes");
      expect(docs).toContain("PATCH /api/notes/:id");
      expect(docs).toContain("POST /api/notes/:id/restore");
      expect(docs).toContain("DELETE /api/notes/:id/permanent");
      expect(docs).toContain("GET /api/groups");
      expect(docs).toContain("GET /api/shared/:shareToken");

      // Optimistic concurrency
      expect(docs).toContain("Optimistic Concurrency");
      expect(docs).toContain("updated_at");
      expect(docs).toContain('"force": true');
      expect(docs).toContain("409 CONFLICT");

      // Error code table
      for (const code of [
        "UNAUTHORIZED",
        "INSUFFICIENT_SCOPE",
        "VALIDATION",
        "BAD_JSON",
        "NOT_FOUND",
        "FORBIDDEN",
        "CONFLICT",
        "LIMIT",
        "INTERNAL",
      ]) {
        expect(docs).toContain(`\`${code}\``);
      }
    });
  });

  describe("buildLlmsTxt", () => {
    it("links to /api/docs.md, /api/openapi.json, and /api-docs with normalized baseUrl", () => {
      const llmsTxt = buildLlmsTxt("https://notes.example.com/");

      expect(llmsTxt).toContain("# Note Editor API");
      expect(llmsTxt).toContain("## Docs");
      expect(llmsTxt).toContain("https://notes.example.com/api/docs.md");
      expect(llmsTxt).toContain("https://notes.example.com/api/openapi.json");
      expect(llmsTxt).toContain("https://notes.example.com/api-docs");
      expect(llmsTxt).toContain("## Auth");
      expect(llmsTxt).toContain("## Key Capabilities");
    });
  });
});
