const API_VERSION = "1.0.0";

function normalizeBaseUrl(baseUrl: string): string {
  return baseUrl.trim().replace(/\/+$/, "");
}

function jsonContent(schema: Record<string, unknown>) {
  return {
    "application/json": {
      schema,
    },
  };
}

function dataEnvelope(dataSchema: Record<string, unknown>) {
  return {
    type: "object",
    required: ["data"],
    additionalProperties: false,
    properties: {
      data: dataSchema,
    },
  };
}

function errorResponse(description: string) {
  return {
    description,
    content: jsonContent({
      $ref: "#/components/schemas/ErrorResponse",
    }),
  };
}

function pathParam(name: string, description: string) {
  return {
    name,
    in: "path",
    required: true,
    description,
    schema: {
      type: "string",
      minLength: 1,
    },
  };
}

export function buildOpenApiSpec(baseUrl: string): Record<string, unknown> {
  const normalizedBaseUrl = normalizeBaseUrl(baseUrl);

  return {
    openapi: "3.1.0",
    info: {
      title: "Note Editor API",
      version: API_VERSION,
      description:
        "Personal Markdown note-taking API for reading, searching, creating, organizing, and sharing notes using scoped Bearer API tokens (`read`, `write`). Token management, password changes, and admin endpoints are browser-session only and intentionally excluded from this specification.",
    },
    servers: [
      {
        url: normalizedBaseUrl,
      },
    ],
    security: [
      {
        bearerAuth: [],
      },
    ],
    tags: [
      { name: "Auth", description: "Verify API token identity and granted scopes." },
      { name: "Notes", description: "Search, read, create, update, reorder, trash, and restore notes." },
      { name: "Groups", description: "List, create, rename, reorder, and delete note groups." },
      { name: "Sharing", description: "Manage public read-only share links for notes." },
    ],
    paths: {
      "/api/auth/me": {
        get: {
          operationId: "getCurrentUser",
          tags: ["Auth"],
          summary: "Verify the current API token and return user identity and scopes",
          description:
            "Requires scope: `read`. Validates the Bearer token and returns the owning user's ID, username, authentication type (`api_token`), and granted scopes. Use this as the first health check before calling write endpoints. Errors: `401 UNAUTHORIZED` (missing, invalid, revoked, or expired token), `403 INSUFFICIENT_SCOPE`.",
          responses: {
            "200": {
              description: "Authenticated API token identity.",
              content: jsonContent(
                dataEnvelope({ $ref: "#/components/schemas/ApiTokenIdentity" })
              ),
            },
            "401": errorResponse("Missing, invalid, expired, or revoked Bearer token (`UNAUTHORIZED`)."),
            "403": errorResponse("Token lacks the `read` scope (`INSUFFICIENT_SCOPE`)."),
          },
        },
      },
      "/api/notes": {
        get: {
          operationId: "listNotes",
          tags: ["Notes"],
          summary: "List or search notes in active workspace or trash",
          description:
            "Requires scope: `read`. Lists active notes ordered by `sort_order ASC`, or trashed notes ordered by `deleted_at DESC, sort_order ASC` when `trashed=only`. Supports case-insensitive substring search across `title` and `content` via `q` (SQL LIKE wildcards `%` and `_` are escaped as literals). Precondition: `group_id` cannot be combined with `trashed=only` (`400 VALIDATION`). Errors: `400 VALIDATION`, `401 UNAUTHORIZED`, `403 FORBIDDEN` (group not owned), `403 INSUFFICIENT_SCOPE`.",
          parameters: [
            {
              name: "group_id",
              in: "query",
              required: false,
              description:
                "Filter active notes by a specific group ID owned by the user. Cannot be used together with `trashed=only`.",
              schema: {
                type: "string",
                minLength: 1,
              },
            },
            {
              name: "trashed",
              in: "query",
              required: false,
              description:
                "Pass `only` to list soft-deleted notes in the trash instead of active notes.",
              schema: {
                type: "string",
                enum: ["only"],
              },
            },
            {
              name: "q",
              in: "query",
              required: false,
              description:
                "Optional case-insensitive substring search matched against note `title` and `content`.",
              schema: {
                type: "string",
                minLength: 1,
              },
            },
          ],
          responses: {
            "200": {
              description: "List of matching notes.",
              content: jsonContent(
                dataEnvelope({
                  type: "array",
                  items: { $ref: "#/components/schemas/Note" },
                })
              ),
            },
            "400": errorResponse("Invalid `trashed` value or invalid parameter combination (`VALIDATION`)."),
            "401": errorResponse("Authentication required (`UNAUTHORIZED`)."),
            "403": errorResponse("Group not owned (`FORBIDDEN`) or token lacks `read` scope (`INSUFFICIENT_SCOPE`)."),
          },
        },
        post: {
          operationId: "createNote",
          tags: ["Notes"],
          summary: "Create a new Markdown note",
          description:
            "Requires scope: `write`. Creates an active note appended to the end of the user's `sort_order`. If `group_id` is omitted, the note is placed in the user's default `미분류` group. Side effects: inserts a new row into `pages`. Validation: trimmed `title` must be 1..120 chars; `content` must be <= 20,000 chars. Errors: `400 VALIDATION`, `400 BAD_JSON`, `401 UNAUTHORIZED`, `403 FORBIDDEN` (group not owned), `403 INSUFFICIENT_SCOPE`.",
          requestBody: {
            required: true,
            content: jsonContent({
              type: "object",
              required: ["title"],
              additionalProperties: false,
              properties: {
                title: {
                  type: "string",
                  minLength: 1,
                  maxLength: 120,
                  description: "Note title (trimmed length 1..120 characters).",
                },
                content: {
                  type: "string",
                  maxLength: 20000,
                  default: "",
                  description: "Markdown note body (up to 20,000 characters).",
                },
                group_id: {
                  type: "string",
                  minLength: 1,
                  description: "Optional target group ID. Defaults to the user's `미분류` group.",
                },
              },
            }),
          },
          responses: {
            "201": {
              description: "Created note.",
              content: jsonContent(
                dataEnvelope({ $ref: "#/components/schemas/Note" })
              ),
            },
            "400": errorResponse("Validation failure (`VALIDATION`) or malformed JSON (`BAD_JSON`)."),
            "401": errorResponse("Authentication required (`UNAUTHORIZED`)."),
            "403": errorResponse("Group not owned (`FORBIDDEN`) or token lacks `write` scope (`INSUFFICIENT_SCOPE`)."),
          },
        },
      },
      "/api/notes/{id}": {
        get: {
          operationId: "getNote",
          tags: ["Notes"],
          summary: "Fetch a single note by ID",
          description:
            "Requires scope: `read`. Returns the full note record (active or trashed) owned by the authenticated user, including the latest `updated_at` timestamp needed for optimistic concurrency on `PATCH /api/notes/{id}`. Errors: `401 UNAUTHORIZED`, `403 INSUFFICIENT_SCOPE`, `404 NOT_FOUND`.",
          parameters: [pathParam("id", "Note ID (UUID).")],
          responses: {
            "200": {
              description: "Requested note.",
              content: jsonContent(
                dataEnvelope({ $ref: "#/components/schemas/Note" })
              ),
            },
            "401": errorResponse("Authentication required (`UNAUTHORIZED`)."),
            "403": errorResponse("Token lacks `read` scope (`INSUFFICIENT_SCOPE`)."),
            "404": errorResponse("Note does not exist or belongs to another user (`NOT_FOUND`)."),
          },
        },
        patch: {
          operationId: "updateNote",
          tags: ["Notes"],
          summary: "Partially update a note with optional optimistic concurrency check",
          description:
            "Requires scope: `write`. Updates one or more of `title`, `content`, or `group_id` on an active (non-trashed) note. Optimistic concurrency: pass the last known `updated_at` timestamp; if another client modified the note in the meantime and `force` is not `true`, the server returns `409 CONFLICT` containing the latest server note in `data`. Pass `force: true` to overwrite regardless of `updated_at`. Preconditions: note must not be trashed (`409 CONFLICT`), and at least one mutable field must be supplied (`400 VALIDATION`). Errors: `400 VALIDATION`, `400 BAD_JSON`, `401 UNAUTHORIZED`, `403 FORBIDDEN`, `403 INSUFFICIENT_SCOPE`, `404 NOT_FOUND`, `409 CONFLICT`.",
          parameters: [pathParam("id", "Note ID (UUID).")],
          requestBody: {
            required: true,
            content: jsonContent({
              type: "object",
              additionalProperties: false,
              properties: {
                title: {
                  type: "string",
                  minLength: 1,
                  maxLength: 120,
                  description: "Updated note title (trimmed length 1..120 characters).",
                },
                content: {
                  type: "string",
                  maxLength: 20000,
                  description: "Updated Markdown body (up to 20,000 characters).",
                },
                group_id: {
                  type: ["string", "null"],
                  minLength: 1,
                  description: "Target group ID, or `null` to move to the default `미분류` group.",
                },
                updated_at: {
                  type: "string",
                  format: "date-time",
                  description:
                    "Last observed `updated_at` ISO-8601 timestamp for optimistic locking. Triggers `409 CONFLICT` if stale unless `force: true`.",
                },
                force: {
                  type: "boolean",
                  default: false,
                  description: "Set to `true` to bypass the `updated_at` optimistic concurrency check.",
                },
              },
            }),
          },
          responses: {
            "200": {
              description: "Updated note with new `updated_at`.",
              content: jsonContent(
                dataEnvelope({ $ref: "#/components/schemas/Note" })
              ),
            },
            "400": errorResponse("Validation failure or no fields provided (`VALIDATION`, `BAD_JSON`)."),
            "401": errorResponse("Authentication required (`UNAUTHORIZED`)."),
            "403": errorResponse("Group not owned (`FORBIDDEN`) or token lacks `write` scope (`INSUFFICIENT_SCOPE`)."),
            "404": errorResponse("Note not found (`NOT_FOUND`)."),
            "409": {
              description:
                "Optimistic concurrency conflict (`CONFLICT` with latest server note in `data`) or note is currently in trash.",
              content: jsonContent({
                oneOf: [
                  { $ref: "#/components/schemas/ConflictResponse" },
                  { $ref: "#/components/schemas/ErrorResponse" },
                ],
              }),
            },
          },
        },
        delete: {
          operationId: "deleteNote",
          tags: ["Notes"],
          summary: "Soft-delete a note by moving it to the trash",
          description:
            "Requires scope: `write`. Moves the note to the trash by setting `deleted_at`. Side effects: clears `startup_note_id` if it pointed to this note and deactivates any active public share link. Idempotent when called on an already trashed note. Errors: `401 UNAUTHORIZED`, `403 INSUFFICIENT_SCOPE`, `404 NOT_FOUND`.",
          parameters: [pathParam("id", "Note ID (UUID).")],
          responses: {
            "204": {
              description: "Note moved to trash.",
            },
            "401": errorResponse("Authentication required (`UNAUTHORIZED`)."),
            "403": errorResponse("Token lacks `write` scope (`INSUFFICIENT_SCOPE`)."),
            "404": errorResponse("Note not found (`NOT_FOUND`)."),
          },
        },
      },
      "/api/notes/{id}/group": {
        patch: {
          operationId: "moveNoteGroup",
          tags: ["Notes"],
          summary: "Move an active note to another group",
          description:
            "Requires scope: `write`. Moves an active note to the specified group, or to the default `미분류` group when `group_id` is `null`. Precondition: note must not be in trash (`409 CONFLICT`). Errors: `400 VALIDATION`, `400 BAD_JSON`, `401 UNAUTHORIZED`, `403 FORBIDDEN`, `403 INSUFFICIENT_SCOPE`, `404 NOT_FOUND`, `409 CONFLICT`.",
          parameters: [pathParam("id", "Note ID (UUID).")],
          requestBody: {
            required: true,
            content: jsonContent({
              type: "object",
              required: ["group_id"],
              additionalProperties: false,
              properties: {
                group_id: {
                  type: ["string", "null"],
                  minLength: 1,
                  description: "Destination group ID, or `null` to move to `미분류`.",
                },
              },
            }),
          },
          responses: {
            "200": {
              description: "Updated note with new `group_id`.",
              content: jsonContent(
                dataEnvelope({ $ref: "#/components/schemas/Note" })
              ),
            },
            "400": errorResponse("Missing or invalid `group_id` (`VALIDATION`, `BAD_JSON`)."),
            "401": errorResponse("Authentication required (`UNAUTHORIZED`)."),
            "403": errorResponse("Group not owned (`FORBIDDEN`) or token lacks `write` scope (`INSUFFICIENT_SCOPE`)."),
            "404": errorResponse("Note not found (`NOT_FOUND`)."),
            "409": errorResponse("Cannot change group of a trashed note (`CONFLICT`)."),
          },
        },
      },
      "/api/notes/reorder": {
        post: {
          operationId: "reorderNotes",
          tags: ["Notes"],
          summary: "Reorder all active notes or notes within a single group",
          description:
            "Requires scope: `write`. Rewrites `sort_order` for active notes. When `scope` is omitted, `orderedNoteIds` must contain every active note ID owned by the user without duplicates. When `scope` is `{ type: \"group\", group_id }`, `orderedNoteIds` must contain every active note ID in that group without duplicates. Errors: `400 VALIDATION`, `400 BAD_JSON`, `401 UNAUTHORIZED`, `403 FORBIDDEN`, `403 INSUFFICIENT_SCOPE`.",
          requestBody: {
            required: true,
            content: jsonContent({
              type: "object",
              required: ["orderedNoteIds"],
              additionalProperties: false,
              properties: {
                orderedNoteIds: {
                  type: "array",
                  items: {
                    type: "string",
                    minLength: 1,
                  },
                  uniqueItems: true,
                  description: "Complete ordered list of active note IDs for the target scope.",
                },
                scope: {
                  type: "object",
                  required: ["type", "group_id"],
                  additionalProperties: false,
                  description: "Optional group scope to reorder only notes within one group.",
                  properties: {
                    type: {
                      type: "string",
                      enum: ["group"],
                    },
                    group_id: {
                      type: "string",
                      minLength: 1,
                    },
                  },
                },
              },
            }),
          },
          responses: {
            "200": {
              description: "Confirmed note ordering.",
              content: jsonContent(
                dataEnvelope({
                  type: "object",
                  required: ["orderedNoteIds"],
                  properties: {
                    orderedNoteIds: {
                      type: "array",
                      items: { type: "string" },
                    },
                    scope: {
                      type: "object",
                      required: ["type", "group_id"],
                      properties: {
                        type: { type: "string", enum: ["group"] },
                        group_id: { type: "string" },
                      },
                    },
                  },
                })
              ),
            },
            "400": errorResponse("Missing, duplicated, or out-of-scope note IDs (`VALIDATION`, `BAD_JSON`)."),
            "401": errorResponse("Authentication required (`UNAUTHORIZED`)."),
            "403": errorResponse("Group not owned (`FORBIDDEN`) or token lacks `write` scope (`INSUFFICIENT_SCOPE`)."),
          },
        },
      },
      "/api/notes/{id}/restore": {
        post: {
          operationId: "restoreNote",
          tags: ["Notes"],
          summary: "Restore a soft-deleted note from the trash",
          description:
            "Requires scope: `write`. Restores a trashed note back to the active workspace (`deleted_at = null`) and appends it to the end of `sort_order`. If its previous group no longer exists, it is assigned to `미분류`. Precondition: note must currently be in trash (`409 CONFLICT` otherwise). Errors: `401 UNAUTHORIZED`, `403 INSUFFICIENT_SCOPE`, `404 NOT_FOUND`, `409 CONFLICT`.",
          parameters: [pathParam("id", "Trashed note ID (UUID).")],
          responses: {
            "200": {
              description: "Restored active note.",
              content: jsonContent(
                dataEnvelope({ $ref: "#/components/schemas/Note" })
              ),
            },
            "401": errorResponse("Authentication required (`UNAUTHORIZED`)."),
            "403": errorResponse("Token lacks `write` scope (`INSUFFICIENT_SCOPE`)."),
            "404": errorResponse("Note not found (`NOT_FOUND`)."),
            "409": errorResponse("Note is not in trash (`CONFLICT`)."),
          },
        },
      },
      "/api/notes/{id}/permanent": {
        delete: {
          operationId: "permanentDeleteNote",
          tags: ["Notes"],
          summary: "Permanently delete a trashed note",
          description:
            "Requires scope: `write`. Irreversibly deletes a note from the database. Precondition: the note MUST already be in the trash (call `DELETE /api/notes/{id}` first); calling on an active note returns `409 CONFLICT`. Errors: `401 UNAUTHORIZED`, `403 INSUFFICIENT_SCOPE`, `404 NOT_FOUND`, `409 CONFLICT`.",
          parameters: [pathParam("id", "Trashed note ID (UUID).")],
          responses: {
            "204": {
              description: "Note permanently deleted.",
            },
            "401": errorResponse("Authentication required (`UNAUTHORIZED`)."),
            "403": errorResponse("Token lacks `write` scope (`INSUFFICIENT_SCOPE`)."),
            "404": errorResponse("Note not found (`NOT_FOUND`)."),
            "409": errorResponse("Only trashed notes can be permanently deleted (`CONFLICT`)."),
          },
        },
      },
      "/api/groups": {
        get: {
          operationId: "listGroups",
          tags: ["Groups"],
          summary: "List all note groups ordered by position",
          description:
            "Requires scope: `read`. Returns all groups owned by the authenticated user ordered by `position ASC`, including the built-in default group `미분류`. Errors: `401 UNAUTHORIZED`, `403 INSUFFICIENT_SCOPE`.",
          responses: {
            "200": {
              description: "List of groups.",
              content: jsonContent(
                dataEnvelope({
                  type: "array",
                  items: { $ref: "#/components/schemas/Group" },
                })
              ),
            },
            "401": errorResponse("Authentication required (`UNAUTHORIZED`)."),
            "403": errorResponse("Token lacks `read` scope (`INSUFFICIENT_SCOPE`)."),
          },
        },
        post: {
          operationId: "createGroup",
          tags: ["Groups"],
          summary: "Create a new note group",
          description:
            "Requires scope: `write`. Creates a new group appended to the end of `position`. Constraints: trimmed `name` must be 1..40 characters and unique per user (`409 CONFLICT`); maximum 30 groups per user (`422 LIMIT`). Errors: `400 VALIDATION`, `400 BAD_JSON`, `401 UNAUTHORIZED`, `403 INSUFFICIENT_SCOPE`, `409 CONFLICT`, `422 LIMIT`.",
          requestBody: {
            required: true,
            content: jsonContent({
              type: "object",
              required: ["name"],
              additionalProperties: false,
              properties: {
                name: {
                  type: "string",
                  minLength: 1,
                  maxLength: 40,
                  description: "Unique group name (trimmed length 1..40 characters).",
                },
              },
            }),
          },
          responses: {
            "201": {
              description: "Created group.",
              content: jsonContent(
                dataEnvelope({ $ref: "#/components/schemas/Group" })
              ),
            },
            "400": errorResponse("Validation failure (`VALIDATION`, `BAD_JSON`)."),
            "401": errorResponse("Authentication required (`UNAUTHORIZED`)."),
            "403": errorResponse("Token lacks `write` scope (`INSUFFICIENT_SCOPE`)."),
            "409": errorResponse("Duplicate group name (`CONFLICT`)."),
            "422": errorResponse("Group count limit of 30 reached (`LIMIT`)."),
          },
        },
      },
      "/api/groups/{id}": {
        put: {
          operationId: "renameGroup",
          tags: ["Groups"],
          summary: "Rename an existing note group",
          description:
            "Requires scope: `write`. Renames a user-owned group. Precondition: the default group `미분류` cannot be renamed (`403 FORBIDDEN`). Constraints: trimmed `name` must be 1..40 characters and unique per user (`409 CONFLICT`). Errors: `400 VALIDATION`, `400 BAD_JSON`, `401 UNAUTHORIZED`, `403 FORBIDDEN`, `403 INSUFFICIENT_SCOPE`, `404 NOT_FOUND`, `409 CONFLICT`.",
          parameters: [pathParam("id", "Group ID (UUID).")],
          requestBody: {
            required: true,
            content: jsonContent({
              type: "object",
              required: ["name"],
              additionalProperties: false,
              properties: {
                name: {
                  type: "string",
                  minLength: 1,
                  maxLength: 40,
                  description: "New unique group name (trimmed length 1..40 characters).",
                },
              },
            }),
          },
          responses: {
            "200": {
              description: "Renamed group.",
              content: jsonContent(
                dataEnvelope({ $ref: "#/components/schemas/Group" })
              ),
            },
            "400": errorResponse("Validation failure (`VALIDATION`, `BAD_JSON`)."),
            "401": errorResponse("Authentication required (`UNAUTHORIZED`)."),
            "403": errorResponse("Cannot rename default group `미분류` (`FORBIDDEN`) or lacks `write` scope (`INSUFFICIENT_SCOPE`)."),
            "404": errorResponse("Group not found (`NOT_FOUND`)."),
            "409": errorResponse("Duplicate group name (`CONFLICT`)."),
          },
        },
        delete: {
          operationId: "deleteGroup",
          tags: ["Groups"],
          summary: "Delete a group and move its active notes to default group",
          description:
            "Requires scope: `write`. Deletes the specified group. Side effects: all active notes in the deleted group are automatically reassigned to the default `미분류` group. Precondition: the default group `미분류` cannot be deleted (`403 FORBIDDEN`). Errors: `401 UNAUTHORIZED`, `403 FORBIDDEN`, `403 INSUFFICIENT_SCOPE`, `404 NOT_FOUND`.",
          parameters: [pathParam("id", "Group ID (UUID).")],
          responses: {
            "204": {
              description: "Group deleted and active notes moved to `미분류`.",
            },
            "401": errorResponse("Authentication required (`UNAUTHORIZED`)."),
            "403": errorResponse("Cannot delete default group `미분류` (`FORBIDDEN`) or lacks `write` scope (`INSUFFICIENT_SCOPE`)."),
            "404": errorResponse("Group not found (`NOT_FOUND`)."),
          },
        },
      },
      "/api/groups/reorder": {
        post: {
          operationId: "reorderGroups",
          tags: ["Groups"],
          summary: "Reorder all note groups",
          description:
            "Requires scope: `write`. Updates `position` for every group owned by the user. `orderedGroupIds` must include all existing group IDs owned by the user with no duplicates or missing IDs. Errors: `400 VALIDATION`, `400 BAD_JSON`, `401 UNAUTHORIZED`, `403 INSUFFICIENT_SCOPE`.",
          requestBody: {
            required: true,
            content: jsonContent({
              type: "object",
              required: ["orderedGroupIds"],
              additionalProperties: false,
              properties: {
                orderedGroupIds: {
                  type: "array",
                  items: {
                    type: "string",
                    minLength: 1,
                  },
                  uniqueItems: true,
                  description: "Complete ordered list of all group IDs owned by the user.",
                },
              },
            }),
          },
          responses: {
            "200": {
              description: "Confirmed group ordering.",
              content: jsonContent(
                dataEnvelope({
                  type: "object",
                  required: ["orderedGroupIds"],
                  properties: {
                    orderedGroupIds: {
                      type: "array",
                      items: { type: "string" },
                    },
                  },
                })
              ),
            },
            "400": errorResponse("Invalid, missing, or duplicated group IDs (`VALIDATION`, `BAD_JSON`)."),
            "401": errorResponse("Authentication required (`UNAUTHORIZED`)."),
            "403": errorResponse("Token lacks `write` scope (`INSUFFICIENT_SCOPE`)."),
          },
        },
      },
      "/api/notes/{id}/share": {
        get: {
          operationId: "getNoteShare",
          tags: ["Sharing"],
          summary: "Get the public share link status of a note",
          description:
            "Requires scope: `read`. Returns whether the note currently has an active public share link, its share token, relative share URL, expiration timestamp, and view count. Trashed or unshared notes return `is_active: false` with null token/URL. Errors: `401 UNAUTHORIZED`, `403 INSUFFICIENT_SCOPE`, `404 NOT_FOUND`.",
          parameters: [pathParam("id", "Note ID (UUID).")],
          responses: {
            "200": {
              description: "Current share link status.",
              content: jsonContent(
                dataEnvelope({ $ref: "#/components/schemas/ShareStatus" })
              ),
            },
            "401": errorResponse("Authentication required (`UNAUTHORIZED`)."),
            "403": errorResponse("Token lacks `read` scope (`INSUFFICIENT_SCOPE`)."),
            "404": errorResponse("Note not found (`NOT_FOUND`)."),
          },
        },
        post: {
          operationId: "activateNoteShare",
          tags: ["Sharing"],
          summary: "Enable or update a public read-only share link for a note",
          description:
            "Requires scope: `write`. Creates or reactivates a public read-only share token for an active note, optionally setting an ISO-8601 `expires_at` timestamp (send `{}` for no expiration). Precondition: note must not be in trash (`409 CONFLICT`). Errors: `400 VALIDATION`, `400 BAD_JSON`, `401 UNAUTHORIZED`, `403 INSUFFICIENT_SCOPE`, `404 NOT_FOUND`, `409 CONFLICT`.",
          parameters: [pathParam("id", "Note ID (UUID).")],
          requestBody: {
            required: true,
            content: jsonContent({
              type: "object",
              additionalProperties: false,
              properties: {
                expires_at: {
                  type: ["string", "null"],
                  format: "date-time",
                  description: "Optional ISO-8601 expiration timestamp, or `null` for no expiration.",
                },
              },
            }),
          },
          responses: {
            "200": {
              description: "Activated share status.",
              content: jsonContent(
                dataEnvelope({ $ref: "#/components/schemas/ShareStatus" })
              ),
            },
            "400": errorResponse("Invalid `expires_at` format (`VALIDATION`, `BAD_JSON`)."),
            "401": errorResponse("Authentication required (`UNAUTHORIZED`)."),
            "403": errorResponse("Token lacks `write` scope (`INSUFFICIENT_SCOPE`)."),
            "404": errorResponse("Note not found (`NOT_FOUND`)."),
            "409": errorResponse("Cannot share a trashed note (`CONFLICT`)."),
          },
        },
        delete: {
          operationId: "deactivateNoteShare",
          tags: ["Sharing"],
          summary: "Deactivate the public share link of a note",
          description:
            "Requires scope: `write`. Immediately disables public read-only access for the note's share link. Errors: `401 UNAUTHORIZED`, `403 INSUFFICIENT_SCOPE`, `404 NOT_FOUND`.",
          parameters: [pathParam("id", "Note ID (UUID).")],
          responses: {
            "204": {
              description: "Share link deactivated.",
            },
            "401": errorResponse("Authentication required (`UNAUTHORIZED`)."),
            "403": errorResponse("Token lacks `write` scope (`INSUFFICIENT_SCOPE`)."),
            "404": errorResponse("Note not found (`NOT_FOUND`)."),
          },
        },
      },
      "/api/shared/{shareToken}": {
        get: {
          operationId: "getSharedNote",
          tags: ["Sharing"],
          summary: "Read a publicly shared note without authentication",
          description:
            "Public endpoint (no authentication required). Returns the title, Markdown content, and `updated_at` timestamp of an actively shared, non-expired, non-trashed note. Side effect: increments the share link's `access_count` asynchronously. Errors: `404 NOT_FOUND` (invalid, inactive, expired, or trashed).",
          security: [],
          parameters: [pathParam("shareToken", "Public share token from `share_url`.")],
          responses: {
            "200": {
              description: "Publicly shared note content.",
              content: jsonContent(
                dataEnvelope({ $ref: "#/components/schemas/SharedNote" })
              ),
            },
            "404": errorResponse("Share token is invalid, expired, deactivated, or note is trashed (`NOT_FOUND`)."),
          },
        },
      },
    },
    components: {
      securitySchemes: {
        bearerAuth: {
          type: "http",
          scheme: "bearer",
          bearerFormat: "ne_<64-hex>",
          description:
            "Personal API token created in the Note Editor web UI (API button in sidebar).",
        },
      },
      schemas: {
        Note: {
          type: "object",
          required: ["id", "title", "content", "group_id", "sort_order", "updated_at", "deleted_at"],
          additionalProperties: false,
          properties: {
            id: { type: "string", format: "uuid" },
            title: { type: "string", minLength: 1, maxLength: 120 },
            content: { type: "string", maxLength: 20000 },
            group_id: { type: ["string", "null"] },
            sort_order: { type: "integer", minimum: 0 },
            updated_at: { type: "string", format: "date-time" },
            deleted_at: { type: ["string", "null"], format: "date-time" },
          },
        },
        Group: {
          type: "object",
          required: ["id", "name", "position"],
          additionalProperties: false,
          properties: {
            id: { type: "string", format: "uuid" },
            name: { type: "string", minLength: 1, maxLength: 40 },
            position: { type: "integer", minimum: 0 },
          },
        },
        ApiTokenIdentity: {
          type: "object",
          required: ["userId", "username", "authType", "scopes"],
          additionalProperties: false,
          properties: {
            userId: { type: "string", format: "uuid" },
            username: { type: "string", minLength: 2, maxLength: 40 },
            authType: { type: "string", enum: ["api_token"] },
            scopes: {
              type: "array",
              items: {
                type: "string",
                enum: ["read", "write"],
              },
            },
          },
        },
        ShareStatus: {
          type: "object",
          required: ["share_token", "is_active", "expires_at", "access_count", "share_url"],
          additionalProperties: false,
          properties: {
            share_token: { type: ["string", "null"] },
            is_active: { type: "boolean" },
            expires_at: { type: ["string", "null"], format: "date-time" },
            access_count: { type: "integer", minimum: 0 },
            share_url: { type: ["string", "null"] },
          },
        },
        SharedNote: {
          type: "object",
          required: ["title", "content", "updated_at", "shared"],
          additionalProperties: false,
          properties: {
            title: { type: "string" },
            content: { type: "string" },
            updated_at: { type: "string", format: "date-time" },
            shared: { type: "boolean", const: true },
          },
        },
        ErrorResponse: {
          type: "object",
          required: ["error"],
          additionalProperties: false,
          properties: {
            error: {
              type: "object",
              required: ["code", "message"],
              additionalProperties: false,
              properties: {
                code: {
                  type: "string",
                  enum: [
                    "UNAUTHORIZED",
                    "INSUFFICIENT_SCOPE",
                    "VALIDATION",
                    "BAD_JSON",
                    "NOT_FOUND",
                    "FORBIDDEN",
                    "CONFLICT",
                    "LIMIT",
                    "INTERNAL",
                  ],
                },
                message: { type: "string" },
              },
            },
          },
        },
        ConflictResponse: {
          type: "object",
          required: ["error", "data"],
          additionalProperties: false,
          properties: {
            error: {
              type: "object",
              required: ["code", "message"],
              additionalProperties: false,
              properties: {
                code: { type: "string", enum: ["CONFLICT"] },
                message: { type: "string" },
              },
            },
            data: { $ref: "#/components/schemas/Note" },
          },
        },
      },
    },
  };
}

export function buildMarkdownApiDocs(baseUrl: string): string {
  const normalizedBaseUrl = normalizeBaseUrl(baseUrl);

  return `# Note Editor API

- **API Version**: \`${API_VERSION}\`
- **Base URL**: \`${normalizedBaseUrl}\`
- **OpenAPI 3.1 JSON**: \`${normalizedBaseUrl}/api/openapi.json\`
- **LLM Index (\`llms.txt\`)**: \`${normalizedBaseUrl}/llms.txt\`
- **Human Docs UI**: \`${normalizedBaseUrl}/api-docs\`

All JSON responses wrap payloads in \`{ "data": ... }\` on success and \`{ "error": { "code": "...", "message": "..." } }\` on error.

## Quick Start

Set your base URL and personal API token (created in the Note Editor sidebar via the **API** button):

\`\`\`bash
export BASE_URL="${normalizedBaseUrl}"
export NOTE_API_TOKEN="ne_your_token_here"
\`\`\`

### 1. Verify token & scopes (\`GET /api/auth/me\`)

\`\`\`bash
curl -sS "$BASE_URL/api/auth/me" \\
  -H "Authorization: Bearer $NOTE_API_TOKEN"
\`\`\`

Response \`200 OK\`:

\`\`\`json
{
  "data": {
    "userId": "3f9a1c2d-0000-4000-8000-000000000001",
    "username": "alice",
    "authType": "api_token",
    "scopes": ["read", "write"]
  }
}
\`\`\`

### 2. List & search notes (\`GET /api/notes?q=...\`)

\`\`\`bash
curl -sS "$BASE_URL/api/notes?q=meeting" \\
  -H "Authorization: Bearer $NOTE_API_TOKEN"
\`\`\`

Response \`200 OK\`:

\`\`\`json
{
  "data": [
    {
      "id": "note-uuid-1",
      "title": "Weekly Meeting",
      "content": "## Agenda\\n- Roadmap review",
      "group_id": "group-uuid-1",
      "sort_order": 0,
      "updated_at": "2026-11-30T09:00:00.000Z",
      "deleted_at": null
    }
  ]
}
\`\`\`

### 3. Create a note (\`POST /api/notes\`)

\`\`\`bash
curl -sS -X POST "$BASE_URL/api/notes" \\
  -H "Authorization: Bearer $NOTE_API_TOKEN" \\
  -H "Content-Type: application/json" \\
  -d '{
    "title": "Project Ideas",
    "content": "# Ideas\\n- Build API client"
  }'
\`\`\`

Response \`201 Created\`:

\`\`\`json
{
  "data": {
    "id": "note-uuid-2",
    "title": "Project Ideas",
    "content": "# Ideas\\n- Build API client",
    "group_id": "default-group-uuid",
    "sort_order": 1,
    "updated_at": "2026-11-30T09:05:00.000Z",
    "deleted_at": null
  }
}
\`\`\`

### 4. Update a note safely (\`PATCH /api/notes/:id\`)

\`\`\`bash
curl -sS -X PATCH "$BASE_URL/api/notes/note-uuid-2" \\
  -H "Authorization: Bearer $NOTE_API_TOKEN" \\
  -H "Content-Type: application/json" \\
  -d '{
    "content": "# Ideas\\n- Build API client\\n- Ship docs",
    "updated_at": "2026-11-30T09:05:00.000Z"
  }'
\`\`\`

Response \`200 OK\`:

\`\`\`json
{
  "data": {
    "id": "note-uuid-2",
    "title": "Project Ideas",
    "content": "# Ideas\\n- Build API client\\n- Ship docs",
    "group_id": "default-group-uuid",
    "sort_order": 1,
    "updated_at": "2026-11-30T09:10:00.000Z",
    "deleted_at": null
  }
}
\`\`\`

## Authentication & Scopes

- Send \`Authorization: Bearer $NOTE_API_TOKEN\` on every authenticated request.
- Token format: \`ne_\` followed by 64 lowercase hex characters.
- Scopes:
  - \`read\`: allows \`GET\` endpoints (\`/api/auth/me\`, \`/api/notes\`, \`/api/notes/:id\`, \`/api/groups\`, \`/api/notes/:id/share\`).
  - \`write\`: allows creating, updating, reordering, moving, deleting, restoring, and sharing notes/groups. Tokens issued with \`write\` automatically include \`read\`.
- **Browser-session only endpoints**: Token management (\`/api/tokens*\`), password changes (\`/api/auth/change-password\`), account switching/logout (\`/api/auth/switch\`, \`/api/auth/logout\`, \`/api/auth/startup-note\`), and admin routes (\`/api/admin/*\`) are restricted to browser cookie sessions and cannot be called with API tokens.
- If an \`Authorization\` header is present and invalid, the server returns \`401 UNAUTHORIZED\` without falling back to cookies.

## Optimistic Concurrency Guide

\`PATCH /api/notes/:id\` supports optimistic locking via \`updated_at\`:

1. Read the note first (\`GET /api/notes/:id\`) and capture \`data.updated_at\`.
2. Include \`"updated_at": "<captured-timestamp>"\` in your \`PATCH /api/notes/:id\` body.
3. If another session updated the note first, the API returns \`409 CONFLICT\` with the latest server note in \`data\`:
   \`\`\`json
   {
     "error": {
       "code": "CONFLICT",
       "message": "다른 세션에서 먼저 저장되어 충돌이 발생했습니다."
     },
     "data": {
       "id": "note-uuid-2",
       "title": "Project Ideas",
       "content": "Latest content from server",
       "group_id": "default-group-uuid",
       "sort_order": 1,
       "updated_at": "2026-11-30T09:12:00.000Z",
       "deleted_at": null
     }
   }
   \`\`\`
4. Merge your changes against \`data\`, then retry with the new \`data.updated_at\`. Only pass \`"force": true\` when you intentionally want to overwrite server changes without checking \`updated_at\`.

## Validation Limits

| Field | Rule |
| --- | --- |
| Note \`title\` | Required on create; trimmed length **1–120** characters |
| Note \`content\` | Optional string; max **20,000** characters |
| Group \`name\` | Required; trimmed length **1–40** characters; unique per user |
| Groups per user | Max **30** groups (including default \`미분류\`) |

## Complete Endpoint Reference

### Auth

#### \`GET /api/auth/me\` — Verify token identity
- **Scope**: \`read\`
- **Response \`200\`**: \`{ "data": { "userId": "uuid", "username": "alice", "authType": "api_token", "scopes": ["read", "write"] } }\`

### Notes

#### \`GET /api/notes\` — List or search notes
- **Scope**: \`read\`
- **Query parameters**:
  - \`group_id\` (optional string): Filter active notes by group ID. Cannot be combined with \`trashed=only\`.
  - \`trashed\` (optional enum \`only\`): List soft-deleted notes ordered by \`deleted_at DESC, sort_order ASC\`.
  - \`q\` (optional string): Case-insensitive substring search in \`title\` and \`content\` (\`%\` and \`_\` matched literally).
- **Response \`200\`**: \`{ "data": [Note, ...] }\`

#### \`POST /api/notes\` — Create a note
- **Scope**: \`write\`
- **Request JSON**: \`{ "title": "string (1..120)", "content": "string (<=20000, optional)", "group_id": "uuid (optional, defaults to 미분류)" }\`
- **Response \`201\`**: \`{ "data": Note }\`

#### \`GET /api/notes/:id\` — Get a single note
- **Scope**: \`read\`
- **Response \`200\`**: \`{ "data": Note }\`

#### \`PATCH /api/notes/:id\` — Update a note
- **Scope**: \`write\`
- **Request JSON** (at least one of \`title\`, \`content\`, \`group_id\` required):
  \`{ "title": "1..120", "content": "<=20000", "group_id": "uuid | null", "updated_at": "ISO-8601", "force": false }\`
- **Notes**: Active notes only (\`409 CONFLICT\` if trashed). Setting \`group_id: null\` moves the note to \`미분류\`.
- **Response \`200\`**: \`{ "data": Note }\`

#### \`PATCH /api/notes/:id/group\` — Move a note to another group
- **Scope**: \`write\`
- **Request JSON**: \`{ "group_id": "uuid | null" }\` (\`null\` moves to \`미분류\`)
- **Response \`200\`**: \`{ "data": Note }\`

#### \`POST /api/notes/reorder\` — Reorder notes
- **Scope**: \`write\`
- **Request JSON**:
  - All active notes: \`{ "orderedNoteIds": ["id-1", "id-2"] }\`
  - Single group: \`{ "orderedNoteIds": ["id-1", "id-2"], "scope": { "type": "group", "group_id": "group-uuid" } }\`
- **Response \`200\`**: \`{ "data": { "orderedNoteIds": [...], "scope"?: { "type": "group", "group_id": "..." } } }\`

#### \`DELETE /api/notes/:id\` — Soft-delete a note (move to trash)
- **Scope**: \`write\`
- **Side effects**: Sets \`deleted_at\`, clears \`startup_note_id\` if matching, deactivates share link.
- **Response \`204\`**: Empty body.

#### \`POST /api/notes/:id/restore\` — Restore a trashed note
- **Scope**: \`write\`
- **Precondition**: Note must be in trash (\`409 CONFLICT\` otherwise).
- **Response \`200\`**: \`{ "data": Note }\`

#### \`DELETE /api/notes/:id/permanent\` — Permanently delete a trashed note
- **Scope**: \`write\`
- **Precondition**: Note must already be in trash (\`409 CONFLICT\` if active). Irreversible.
- **Response \`204\`**: Empty body.

### Groups

#### \`GET /api/groups\` — List groups
- **Scope**: \`read\`
- **Response \`200\`**: \`{ "data": [{ "id": "uuid", "name": "미분류", "position": 0 }] }\`

#### \`POST /api/groups\` — Create a group
- **Scope**: \`write\`
- **Request JSON**: \`{ "name": "string (1..40, unique, max 30 groups)" }\`
- **Response \`201\`**: \`{ "data": { "id": "uuid", "name": "Work", "position": 1 } }\`

#### \`PUT /api/groups/:id\` — Rename a group
- **Scope**: \`write\`
- **Request JSON**: \`{ "name": "string (1..40, unique)" }\`
- **Precondition**: Cannot rename default group \`미분류\` (\`403 FORBIDDEN\`).
- **Response \`200\`**: \`{ "data": { "id": "uuid", "name": "Renamed", "position": 1 } }\`

#### \`DELETE /api/groups/:id\` — Delete a group
- **Scope**: \`write\`
- **Precondition**: Cannot delete default group \`미분류\` (\`403 FORBIDDEN\`). Active notes in the group are moved to \`미분류\`.
- **Response \`204\`**: Empty body.

#### \`POST /api/groups/reorder\` — Reorder groups
- **Scope**: \`write\`
- **Request JSON**: \`{ "orderedGroupIds": ["group-1", "group-2"] }\` (must contain all user group IDs)
- **Response \`200\`**: \`{ "data": { "orderedGroupIds": ["group-1", "group-2"] } }\`

### Sharing

#### \`GET /api/notes/:id/share\` — Get note share status
- **Scope**: \`read\`
- **Response \`200\`**: \`{ "data": { "share_token": "string | null", "is_active": true, "expires_at": "ISO-8601 | null", "access_count": 0, "share_url": "/shared/<token> | null" } }\`

#### \`POST /api/notes/:id/share\` — Activate or update note share link
- **Scope**: \`write\`
- **Request JSON**: \`{}\` or \`{ "expires_at": "2026-12-31T23:59:59.000Z" }\` (\`null\` for no expiration)
- **Precondition**: Active note only (\`409 CONFLICT\` if trashed).
- **Response \`200\`**: \`{ "data": ShareStatus }\`

#### \`DELETE /api/notes/:id/share\` — Deactivate note share link
- **Scope**: \`write\`
- **Response \`204\`**: Empty body.

#### \`GET /api/shared/:shareToken\` — Read a publicly shared note
- **Scope**: Public (no authentication required)
- **Response \`200\`**: \`{ "data": { "title": "string", "content": "string", "updated_at": "ISO-8601", "shared": true } }\`

## Error Codes & Fixes

| HTTP | Code | Cause | Concrete Fix |
| --- | --- | --- | --- |
| \`400\` | \`VALIDATION\` | Missing/invalid field, out-of-range length, invalid \`trashed\`, or empty update payload | Check field types and limits (title 1–120, content <= 20,000, group name 1–40) and retry |
| \`400\` | \`BAD_JSON\` | Request body is not valid JSON | Ensure \`Content-Type: application/json\` and send a valid JSON object (use \`{}\` when optional) |
| \`401\` | \`UNAUTHORIZED\` | Missing, malformed, expired, or revoked Bearer token | Verify \`Authorization: Bearer $NOTE_API_TOKEN\` with \`GET /api/auth/me\` or create a new token in the UI |
| \`403\` | \`INSUFFICIENT_SCOPE\` | Read-only token (\`["read"]\`) attempted a write endpoint | Issue a token with \`["read", "write"]\` scope in the Note Editor UI |
| \`403\` | \`FORBIDDEN\` | Accessing another user's group, modifying/deleting \`미분류\`, or calling browser-session-only endpoints | Use a group ID from \`GET /api/groups\` (excluding \`미분류\` for rename/delete) and avoid cookie-only endpoints |
| \`404\` | \`NOT_FOUND\` | Note, group, share token, or route does not exist (or belongs to another user) | Re-fetch valid IDs from \`GET /api/notes\` or \`GET /api/groups\` |
| \`409\` | \`CONFLICT\` | Optimistic lock mismatch on \`updated_at\`, duplicate group name, or invalid trash state transition | On note update conflict, read latest \`data\` from the 409 response, merge, and retry with new \`updated_at\` (or \`force: true\`); soft-delete before permanent delete; restore before editing |
| \`422\` | \`LIMIT\` | Maximum group limit (30 groups) exceeded | Delete or reuse an existing group from \`GET /api/groups\` |
| \`500\` | \`INTERNAL\` | Unexpected server error | Retry with exponential backoff; inspect request payload if persistent |

## Recommended LLM Workflow

1. **Verify access**: Call \`GET /api/auth/me\` to confirm the token is valid and check whether \`write\` is in \`scopes\`.
2. **Discover groups**: Call \`GET /api/groups\` to map group names to \`group_id\` values.
3. **Locate notes**: Call \`GET /api/notes?q=<keyword>\` (or \`GET /api/notes?group_id=<id>\`) to find target notes without guessing IDs.
4. **Read before writing**: Call \`GET /api/notes/:id\` to obtain the full current \`content\` and \`updated_at\`.
5. **Patch safely**: Call \`PATCH /api/notes/:id\` including \`updated_at\`. If \`409 CONFLICT\` is returned, merge against the returned \`data\` and retry.
`;
}

export function buildLlmsTxt(baseUrl: string): string {
  const normalizedBaseUrl = normalizeBaseUrl(baseUrl);

  return `# Note Editor API

> Personal Markdown note-taking REST API with scoped Bearer API tokens (\`read\`, \`write\`), full-text search, group organization, trash/restore lifecycle, optimistic concurrency, and public share links.

## Docs

- [Markdown API Reference](${normalizedBaseUrl}/api/docs.md): Complete self-contained guide with working curl examples, validation rules, optimistic concurrency, and error recovery table.
- [OpenAPI 3.1 Specification](${normalizedBaseUrl}/api/openapi.json): Machine-readable OpenAPI 3.1.0 JSON schema (19 curated operations) for tool calling and client generation.
- [Interactive API Docs](${normalizedBaseUrl}/api-docs): Human-readable documentation page and copyable LLM prompt template.

## Auth

- Pass \`Authorization: Bearer $NOTE_API_TOKEN\` on authenticated requests (token format: \`ne_<64-hex>\`).
- Tokens are created and revoked in the Note Editor web UI (API button in the sidebar).
- Scopes: \`read\` (GET endpoints) and \`write\` (mutations; automatically includes \`read\`).
- Token management, password changes, and admin routes are browser-session only.

## Key Capabilities

- Search & list active or trashed notes (\`GET /api/notes?q=...&group_id=...&trashed=only\`).
- Create, read, update (with \`updated_at\` optimistic locking or \`force: true\`), reorder, soft-delete, restore, and permanently delete notes.
- Organize notes into groups (up to 30 groups, default \`미분류\`).
- Create, inspect, and deactivate public read-only note share links (\`/api/notes/:id/share\`, \`/api/shared/:shareToken\`).
`;
}
