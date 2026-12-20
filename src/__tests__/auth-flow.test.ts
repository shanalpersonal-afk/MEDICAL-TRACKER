import { beforeEach, describe, expect, it, vi } from "vitest";
import { getAuthenticatedUser } from "@/lib/auth/session";
import { getAuthUser } from "@/lib/auth/jwt";
import { createClient } from "@/lib/supabase/client";

const { mockAuth, mockGetSession } = vi.hoisted(() => ({
  mockAuth: vi.fn(),
  mockGetSession: vi.fn(),
}));

vi.mock("@/lib/auth/config", () => ({ auth: mockAuth }));
vi.mock("next-auth/react", () => ({ getSession: mockGetSession }));

const GOOGLE_SESSION = {
  user: {
    id: "user-123",
    email: "test@gmail.com",
    name: "Test User",
    phone: "+15551234567",
  },
  expires: "2030-01-01T00:00:00.000Z",
};

beforeEach(() => {
  vi.resetAllMocks();
});

// Server helpers use the database identity supplied by the Google OAuth session.
describe("Auth.js server session helpers", () => {
  it("returns the signed-in database user and the legacy API identity shape", async () => {
    mockAuth.mockResolvedValue(GOOGLE_SESSION);

    await expect(getAuthenticatedUser()).resolves.toEqual(GOOGLE_SESSION.user);
    await expect(getAuthUser()).resolves.toEqual({
      userId: "user-123",
      email: "test@gmail.com",
    });
  });

  it.each([
    null,
    { user: {} },
    { user: { email: "test@gmail.com" } },
    { user: { id: "user-123" } },
  ])("returns no identity for an absent or incomplete session: %j", async (session) => {
    mockAuth.mockResolvedValue(session);

    await expect(getAuthenticatedUser()).resolves.toBeNull();
    await expect(getAuthUser()).resolves.toBeNull();
  });

  it("defaults optional profile fields when Google provides no name or phone", async () => {
    mockAuth.mockResolvedValue({
      user: { id: "user-123", email: "test@gmail.com" },
    });

    await expect(getAuthenticatedUser()).resolves.toEqual({
      id: "user-123",
      email: "test@gmail.com",
      name: "",
      phone: null,
    });
  });
});

// Existing feature callers receive a cookie-session marker and mapped profile.
describe("Auth.js client session compatibility", () => {
  it.each(["getSession", "refreshSession"] as const)(
    "%s reads the Auth.js session without broadcasting",
    async (method) => {
      mockGetSession.mockResolvedValue(GOOGLE_SESSION);

      await expect(createClient().auth[method]()).resolves.toEqual({
        data: {
          session: {
            access_token: "authjs-cookie-session",
            expires_at: 1893456000,
            user: {
              id: "user-123",
              email: "test@gmail.com",
              phone: "+15551234567",
              user_metadata: { name: "Test User" },
            },
          },
        },
      });
      expect(mockGetSession).toHaveBeenCalledExactlyOnceWith({ broadcast: false });
    },
  );

  it.each([
    null,
    { user: {} },
    { user: { email: "test@gmail.com" } },
    { user: { id: "user-123" } },
  ])("returns no compatible session without a complete identity: %j", async (session) => {
    mockGetSession.mockResolvedValue(session);

    await expect(createClient().auth.getSession()).resolves.toEqual({
      data: { session: null },
    });
  });
});
