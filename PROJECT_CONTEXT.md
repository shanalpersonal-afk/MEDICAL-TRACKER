# Project Context

## Overview

- Version 0.1.0 (forked MediFamily baseline).
- Initial repo audit completed. Supabase Auth has been replaced in the app login and session flow with Auth.js Google OAuth backed by Prisma.
- Status: Typecheck passing, ready for local Google Login test once Neon and Google credentials are configured. The application has not been run locally in this step.

## Technology

Next.js 16.1.7, React 19.2.3, TypeScript, Prisma 6.19.2, PostgreSQL (Neon), and Auth.js (`next-auth` 5.0.0-beta.32). Auth.js uses JWT sessions and the existing Prisma User table. Google Gemini supports AI, Tesseract.js supports OCR, and pdfjs-dist supports PDF processing. No charting library is listed in package.json.

Dexie handles browser storage, Zustand handles app state, Zod validates data, and jsPDF creates PDFs. The Supabase packages `@supabase/ssr` and `@supabase/supabase-js` remain listed for the existing integration.

## Environment variable names

- Google OAuth: `AUTH_GOOGLE_ID`, `AUTH_GOOGLE_SECRET`, `AUTH_SECRET`.
- Neon PostgreSQL: `DATABASE_URL`, `DIRECT_URL`.
- AI: `GOOGLE_AI_API_KEY`.
- Admin access (optional): `ADMIN_EMAILS`.
- Remaining Supabase database integration: `NEXT_PUBLIC_SUPABASE_URL`, `NEXT_PUBLIC_SUPABASE_ANON_KEY`, `SUPABASE_SERVICE_ROLE_KEY`. The old `JWT_SECRET` and Supabase anonymous key are no longer needed for app login.

Google OAuth must have `http://localhost:3000/api/auth/callback/google` as an authorized redirect URI for local development. Auth.js uses the Google OAuth credentials and session secret from the environment. No secret values are included here.

## App areas and routes

- Authentication: `src/app/(auth)/login`, `onboarding`, `verify`, and `src/app/api/auth/[...nextauth]/route.ts`.
- Family profiles: `src/app/(app)/family` includes member details, editing, insights, emergency information, and sharing.
- Lab insights: `src/app/(app)/lab-insights/page.tsx` and `src/app/api/lab-insights/route.ts`.
- Lab extraction: `src/app/api/extract/route.ts`, `src/lib/ocr/tesseract.ts`, `src/lib/lab/normalize.ts`, `src/lib/ai/extract-prescription.ts`, and `src/lib/pdf/extract-pages.ts`.
- Other API groups include family, members, AI doctor, medicine info, and sharing.

## Database

`prisma/schema.prisma` defines User, Family, FamilyMember, Member, HealthRecord, Medicine, Reminder, ReminderLog, ShareLink, ShareAccessLog, HealthMetric, Feedback, ActiveRule, RuleCandidate, UserOverride, and ApiUsage. The shared Prisma client is in `src/lib/db/prisma.ts`.

On Google sign-in, an existing User is matched using a verified Gmail or Google Workspace email. The original User ID is preserved, including its family and member relationships in the connected database. New users are created in the existing User table. There are no schema changes, so this auth migration does not require `npx prisma generate` or `npx prisma db push`. If Neon has an empty database, the existing schema must first be provisioned (for example, with `npx prisma db push`).

## Authentication handoff

| File | New or modified functions |
| --- | --- |
| `src/lib/auth/config.ts` | `findOrCreateGoogleUser`, Auth.js `signIn`, `jwt` and `session` callbacks, exported `auth`, `handlers`, `signIn` and `signOut` |
| `src/lib/auth/session.ts` | `getAuthenticatedUser` returns the signed-in Prisma identity |
| `src/lib/auth/jwt.ts` | `getAuthUser` reads the Auth.js session |
| `src/lib/auth/admin.ts` | `requireAdmin`, `isAdminEmail` check the session and admin email list |
| `src/lib/supabase/auth-cache.ts` | `getUserFromRequest` keeps the existing API helper interface and reads the Auth.js session cookie |
| `src/lib/supabase/client.ts` | `getCompatibleSession`, `createClient` adapt existing feature callers to Auth.js. The legacy access token field carries a session marker. Actual API authentication uses the HttpOnly session cookie. |
| `src/hooks/use-auth.ts` | `useAuth` synchronizes Auth.js session state; `signOut` ends the session and clears cached identity |
| `src/hooks/use-family-group.ts`, `src/hooks/use-members.ts` | Existing family and member API calls now use session cookies |
| `src/stores/auth-store.ts` | `setUser`, `logout` reset onboarding for a different or signed-out user |
| `src/app/(auth)/login/page.tsx` | `handleGoogleSignIn` opens Google OAuth |
| `src/app/page.tsx`, `src/app/(auth)/onboarding/page.tsx` | `go`, `verifyAndRoute` confirm the session before restoring local identity |
| `src/app/(app)/layout.tsx` | `ProtectedAppLayout`, `AuthenticatedApp` gate app access and start user-specific features |
| `src/app/admin/page.tsx` | `checkAdminSession`, `handleLogin`, `handleLogout` use Google authentication |
| `src/app/api/auth/me/route.ts` | `GET` returns the authenticated database user |
| `src/middleware.ts` | `getRateLimitConfig` allows routine session requests at the general API limit |
| `src/lib/supabase/server.ts` | `getSupabaseAdminClient` initializes remaining database access only when requested |

Old email/password and OTP endpoints return a retired-flow response. The old Supabase callback and verify pages redirect to login. Auth.js handles OAuth callbacks and sign-out through its own API route.

## Known issues and next steps

- Test Google login, logout, returning users, account switching, and onboarding locally.
- As agreed, only authentication moved to Neon in this step. Family, member deletion, sync, onboarding lookup, sharing, and other database API routes still use Supabase data access. They need a separate Neon migration and existing data must retain its original IDs. The legacy admin override user directory still queries Supabase Auth.
- Supabase database calls require the Supabase configuration until that migration is complete. Cloud family and health records cannot be considered fully supported on a Neon-only setup yet. Lab and extraction API authentication uses Auth.js through the shared helper, but end-to-end feature behavior has not been tested.
- Inventory existing PDF storage integrations during the storage upgrade. No upload or storage code was migrated in this step.
- After local Google login testing, migrate the remaining data access to Neon, then handle PDF storage and lab biomarker trend upgrades.

## Auth test update (version 0.1.0)

- Legacy Supabase auth test updated for Auth.js in `src/__tests__/auth-flow.test.ts`. Removed obsolete `onAuthStateChange`, password signup/login, and simulated redirect tests; added brief comments explaining the replacement coverage. No application auth code changed.
- New test groups: `Auth.js server session helpers` and `Auth.js client session compatibility` (12 passing cases). They verify identity mapping, missing sessions or required identity fields, optional profile defaults, and client session lookup/refresh.
- Functions covered: `getAuthenticatedUser` in `src/lib/auth/session.ts`, `getAuthUser` in `src/lib/auth/jwt.ts`, and `createClient` / internal `getCompatibleSession` in `src/lib/supabase/client.ts`.
- Verification: `npx vitest run src/__tests__/auth-flow.test.ts` passed (12 tests); `npm run typecheck` passed. Typecheck passing, ready for local Google Login test. Live OAuth has not been tested by these unit tests.
- Next steps: Test Google login locally, then migrate remaining Supabase database APIs to Neon.
