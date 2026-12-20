# Project Context

## Overview

- Version 0.1.0 (forked MediFamily baseline).
- Initial repo audit completed. Supabase Auth has been replaced in the app login and session flow with Auth.js Google OAuth backed by Prisma.
- Status: Auth.js and core database routes use Prisma/Neon. Typecheck passing. Local database and Google login testing are pending; the additive care-home schema changes must be provisioned on Neon.

## Technology

Next.js 16.1.7, React 19.2.3, TypeScript, Prisma 6.19.2, PostgreSQL (Neon), and Auth.js (`next-auth` 5.0.0-beta.32). Auth.js uses JWT sessions and the existing Prisma User table. Google Gemini supports AI, Tesseract.js supports OCR, and pdfjs-dist supports PDF processing. No charting library is listed in package.json.

Dexie handles browser storage, Zustand handles app state, Zod validates data, and jsPDF creates PDFs. The Supabase packages `@supabase/ssr` and `@supabase/supabase-js` remain listed as legacy dependencies pending cleanup.

## Environment variable names

- Google OAuth: `AUTH_GOOGLE_ID`, `AUTH_GOOGLE_SECRET`, `AUTH_SECRET`.
- Neon PostgreSQL: `DATABASE_URL`, `DIRECT_URL`.
- AI: `GOOGLE_AI_API_KEY`.
- Admin access (optional): `ADMIN_EMAILS`.
- Legacy Supabase environment names: `NEXT_PUBLIC_SUPABASE_URL`, `NEXT_PUBLIC_SUPABASE_ANON_KEY`, `SUPABASE_SERVICE_ROLE_KEY`. Migrated database routes use the Neon connection instead. No environment files were edited.

Google OAuth must have `http://localhost:3000/api/auth/callback/google` as an authorized redirect URI for local development. Auth.js uses the Google OAuth credentials and session secret from the environment. No secret values are included here.

## App areas and routes

- Authentication: `src/app/(auth)/login`, `onboarding`, `verify`, and `src/app/api/auth/[...nextauth]/route.ts`.
- Family profiles: `src/app/(app)/family` includes member details, editing, insights, emergency information, and sharing.
- Lab insights: `src/app/(app)/lab-insights/page.tsx` and `src/app/api/lab-insights/route.ts`.
- Lab extraction: `src/app/api/extract/route.ts`, `src/lib/ocr/tesseract.ts`, `src/lib/lab/normalize.ts`, `src/lib/ai/extract-prescription.ts`, and `src/lib/pdf/extract-pages.ts`.
- Other API groups include family, members, AI doctor, medicine info, and sharing.

## Database

`prisma/schema.prisma` defines User, Family, FamilyMember, Member, HealthRecord, Medicine, Reminder, ReminderLog, ShareLink, ShareAccessLog, HealthMetric, Feedback, ActiveRule, RuleCandidate, UserOverride, ApiUsage, Incident, and CareHomeShare. The shared Prisma client is in `src/lib/db/prisma.ts`.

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
| `src/lib/supabase/server.ts` | Removed after its final database callers were migrated |

Old email/password and OTP endpoints return a retired-flow response. The old Supabase callback and verify pages redirect to login. Auth.js handles OAuth callbacks and sign-out through its own API route.

## Known issues and next steps

- Apply the additive Prisma schema changes to Neon using a reviewed migration before testing. The local Prisma client was regenerated; no database schema or data was changed remotely in this step.
- If existing data is needed, transfer it from Supabase to Neon preserving user, family, member, and dependent record IDs. Include existing care-home records and admin overrides. Test Google login/logout, returning users, account switching, onboarding, family membership, push/pull sync, member deletion, resident bulk import, and public share access locally.
- Inventory PDF/image storage and existing stored URLs during the storage upgrade. No Supabase bucket calls were found in the scoped source scan.
- Continue with PDF storage and lab biomarker trend upgrades after local integration testing.

## Auth test update (version 0.1.0)

- Legacy Supabase auth test updated for Auth.js in `src/__tests__/auth-flow.test.ts`. Removed obsolete `onAuthStateChange`, password signup/login, and simulated redirect tests; added brief comments explaining the replacement coverage. No application auth code changed.
- New test groups: `Auth.js server session helpers` and `Auth.js client session compatibility` (12 passing cases). They verify identity mapping, missing sessions or required identity fields, optional profile defaults, and client session lookup/refresh.
- Functions covered: `getAuthenticatedUser` in `src/lib/auth/session.ts`, `getAuthUser` in `src/lib/auth/jwt.ts`, and `createClient` / internal `getCompatibleSession` in `src/lib/supabase/client.ts`.
- Verification: `npx vitest run src/__tests__/auth-flow.test.ts` passed (12 tests); `npm run typecheck` passed. Typecheck passing, ready for local Google Login test. Live OAuth has not been tested by these unit tests.
- Next steps from that test update: Test Google login locally and migrate database APIs (code migration recorded below).

## Core database migration (version 0.1.0)

Migrated family/member/sync database queries from Supabase to Prisma/Neon, including onboarding, sharing, admin statistics, feedback, resident import, and care-home OTP access. Auth.js provides the signed-in Prisma identity through the existing session helper. Public share routes retain token/OTP authorization. Existing success payload keys, including sync `data`, `pushed`, `errors`, `failedIds` and `permanentFailedIds`, are retained.

| File | Functions changed |
| --- | --- |
| `src/app/api/family/route.ts` | `GET`, `POST`: list, create, join and leave families; creator membership and leaving are transactional |
| `src/app/api/members/[id]/route.ts` | `DELETE`: owner-only deletion of the member and dependent rows in one transaction |
| `src/app/api/sync/route.ts` | `GET`, `POST`, `getSyncModel`, `visibleMembers`, `writeSyncRow`, `sanitizeItem`: allowlisted Prisma models, family visibility, parent ownership checks, quota checks and individual row failure reporting |
| `src/lib/db/sync.ts` | `getAuthToken`: existing Auth.js compatibility session lookup clarified |
| `src/app/api/check-onboarding/route.ts` | `GET`: find active self profile by signed-in user ID |
| `src/app/api/share/[token]/route.ts` | `GET`: active share, scoped records/medicines and access logging |
| `src/app/api/care-share/[token]/otp/route.ts`, `src/app/api/care-share/[token]/verify/route.ts` | `POST`: token/OTP share lookup, resident data and access timestamp |
| `src/app/api/residents/bulk/route.ts` | `POST`: validated resident creation and transactional cap check |
| `src/app/api/admin/route.ts` | `GET`, `PATCH`: dashboard statistics, related row shape mapping and feedback updates |
| `src/app/api/admin/overrides/route.ts` | `GET`: search Prisma users by email |
| `src/app/api/feedback/route.ts` | `GET`, `POST`, `PATCH`: feedback storage and admin operations; signed-in identity from session |
| `src/app/api/keep-alive/route.ts` | `GET`: database health check using Prisma |
| `prisma/schema.prisma` | Added resident profile fields, Incident and CareHomeShare models and member relations; existing tables retained |
| `src/lib/supabase/server.ts` | Removed unused Supabase SDK server client |

Remaining references: `src/lib/supabase/client.ts` and `src/lib/supabase/auth-cache.ts` are Auth.js adapters retained for the feature callers and auth tests. Client adapter callers include sync, AI extraction, quota badge, family/add, medicine/checker, AI doctor, health risk, lab insights/compare, visit prep, admin rules and resident bulk pages. Server adapter callers include family, members, sync, onboarding, admin/overrides, feedback, resident bulk, member and AI quota, visit prep, extract, AI doctor, lab insights and medicine info APIs. No SDK database imports or direct bucket calls remain in the scoped source. Legacy dependency declarations, Supabase CSP host, and historical comments are cleanup items for a later step.

Status: Auth.js and core DB code now target Neon; Prisma Client generated successfully. `npm run typecheck` passed (single final verification check). Live Google OAuth and Neon queries have not been exercised. Apply the additive schema and migrate existing data with original IDs before treating the migration as live. Then test locally and address PDF/image storage.
