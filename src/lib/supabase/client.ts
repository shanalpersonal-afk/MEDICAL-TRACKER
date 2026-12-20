"use client";

import { getSession } from "next-auth/react";

// Compatibility for existing feature callers that check access_token before
// making same-origin API requests. The marker is not a credential. Auth.js
// authenticates requests using its HttpOnly cookie, which the browser sends
// automatically. No Google access token or session secret is exposed here.
const COOKIE_SESSION_MARKER = "authjs-cookie-session";

async function getCompatibleSession() {
  const session = await getSession({ broadcast: false });
  if (!session?.user?.id || !session.user.email) {
    return { data: { session: null } };
  }

  return {
    data: {
      session: {
        access_token: COOKIE_SESSION_MARKER,
        expires_at: Math.floor(new Date(session.expires).getTime() / 1000),
        user: {
          id: session.user.id,
          email: session.user.email,
          phone: session.user.phone,
          user_metadata: { name: session.user.name || "" },
        },
      },
    },
  };
}

// Existing lab, extraction, and sync callers share this session lookup.
export function createClient() {
  return {
    auth: {
      getSession: getCompatibleSession,
      refreshSession: getCompatibleSession,
    },
  };
}
