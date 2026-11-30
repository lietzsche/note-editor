export type Env = {
  DB: D1Database;
  ASSETS: Fetcher;
  AUTH_SESSION_SECRET: string;
  AUTH_SESSION_TTL_SECONDS?: string;
  ADMIN_USERNAMES?: string;
};

export type User = {
  id: string;
  username: string;
  created_at: string;
};

export type Note = {
  id: string;
  user_id: string;
  group_id: string | null;
  title: string;
  content: string;
  sort_order: number;
  created_at: string;
  updated_at: string;
  deleted_at: string | null;
};

export type Group = {
  id: string;
  user_id: string;
  name: string;
  position: number;
  created_at: string;
  updated_at: string;
};

export type SessionData = {
  sessionId: string;
  userId: string;
  username: string;
};

export type AccountSummary = {
  userId: string;
  username: string;
  isActive: boolean;
};

export type SessionContext = {
  activeSession: SessionData;
  sessions: SessionData[];
  accounts: AccountSummary[];
};

export type ApiTokenScope = "read" | "write";

export type AuthenticatedUser = {
  userId: string;
  username: string;
  authType: "session" | "api_token";
  tokenId?: string;
  scopes: ApiTokenScope[];
};

export type ApiTokenRecord = {
  id: string;
  name: string;
  token_prefix: string;
  scopes: ApiTokenScope[];
  last_used_at: string | null;
  expires_at: string | null;
  created_at: string;
};

