# Project Context

## Edit Member date validation (version 0.1.0)

Fixed the YYYY-MM-DD date format validation error when saving Edit Member. The form normalizes birth dates on load and before PATCH. The member validator accepts YYYY-MM-DD, DD/MM/YYYY and ISO timestamps, preserves the written calendar day and checks it in UTC. Birth dates remain optional.

- `src/app/(app)/family/[memberId]/edit/page.tsx` uses the shared helper for the date input and PATCH payload.
- `src/lib/utils/validators.ts` defines `normalizeDateToYyyyMmDd` and updates `memberSchema` and `dateStringSchema`. The member PATCH route already uses `memberSchema`.

**Status.** Version 0.1.0. Typecheck passing, ready to build and deploy. Date checks passed in Kolkata, Los Angeles and UTC.

**Next steps.** Run `npm run build`, push to GitHub for Vercel deployment and test saving Edit Vijay with the original date and a calendar-selected date. Reopen the profile to verify the date and custom Conditions, Allergies and Surgeries.

## Collapsible Records Timeline Months (version 0.1.0)

Made individual month groups collapsible in `member-timeline.tsx`. The newest month opens by default, month headers show a chevron and record count, and active search or filters expand matching groups. Month open and closed choices are tracked for the current timeline view.

| File | Changes |
| --- | --- |
| `src/app/(app)/family/[memberId]/member-timeline.tsx` | Clickable month headers, record count badges, default expansion and filtered month expansion |

**Status.** Version 0.1.0. Typecheck passing, ready to build and deploy.

**Next steps.** Build, push to GitHub/Vercel and verify collapsible months on mobile.

## Edit Member and Medical Baseline (version 0.1.0)

Edit Member and the Medical Baseline modal share custom text inputs for Chronic Conditions, Allergies and Past Surgeries. Press Enter or + Add to create a removable chip. Save also includes text still in the inputs. Conditions and allergies have quick picks, with Allergies in its own section. Both editors trim entries and deduplicate case-insensitively.

The member API combines legacy conditions with current entries and mirrors changes to both stored condition lists. Owners and Editors can update individual lists. The profile card and PDF use the authorized server profile. AI summaries consume the saved baseline through the existing clinical history flow.

- `src/app/(app)/family/[memberId]/edit/page.tsx` uses a page-local profile form and submits changed baseline lists with the profile. The owner's local copy receives the saved conditions and allergies.
- `src/app/(app)/family/[memberId]/medical-baseline.tsx` provides shared chip controls, including the existing modal suggestions and additional common presets.
- `src/app/api/members/[id]/route.ts` merges legacy values on read and saves profile details and baseline changes in one transaction.
- `src/app/api/members/[id]/baseline/fields.ts` shares list validation and legacy field updates with `src/app/api/members/[id]/baseline/route.ts`.
- `PROJECT_CONTEXT.md` records this handoff.

**Status.** Version 0.1.0. Typecheck passing, ready to build and deploy. Mocked route checks covered partial edits, legacy values, duplicate entries, removals, invalid inputs and Viewer restrictions. The original shared form was outside the requested scan scope, so its exact preset list remains unverified.

**Next steps.** Run `npm run build` and push to GitHub for Vercel deployment. Add “Enlarged Prostate” on Vijay's profile and verify the saved chip in Edit Member, Medical Baseline, the PDF export and a refreshed AI Summary. Test editing an allergy and adding “Angioplasty (2021)” from the modal.

## Member Insights health evolution (version 0.1.0)

Owned and shared profiles now show Core Health Trackers and Scan & Diagnostic Evolution between the AI Clinical Summary and the existing biomarker priorities. Diabetes Control, Lipid Profile, Thyroid and Liver & Kidney cards include normal readings, flags and changes across comparable dates. Expanded charts show multiple markers with legend toggles and separate scales for different units. Scan timelines show repeat modalities first, with chronological impressions and a View File link for each available original.

- `src/lib/lab/trends.ts` adds `groupCoreHealthTrackers`, `groupDiagnosticScanEvolution` and `diagnosticDetails`.
- `src/app/(app)/family/[memberId]/health-evolution.tsx` adds `HealthEvolution`, `CoreTrackerCard`, `TrackerReading`, `buildTrackerSeries`, `TrackerChart` and `ScanEvolution`.
- `src/app/(app)/family/[memberId]/page.tsx` and `shared-member-profile.tsx` pass authorized records to the new view. `src/app/(app)/lab-insights/trends-and-ai-insights.tsx` adds the optional `renderEvolution` callback to `MemberBiomarkerInsights` to reuse the existing trend data. AI analysis remains on demand.

**Status.** Version 0.1.0. Typecheck passing, ready to build and deploy. Synthetic checks covered normal results, mixed units, chronological scans, repeat ordering, exclusions and empty histories. Live browser checks remain pending.

**Next steps.** Run the alias script once, then run the production build and push to GitHub for Vercel deployment.

```sh
npx --yes tsx --env-file=.env scripts/normalize-biomarker-aliases.ts
npm run build
```

Verify that historical HbA1c readings share a chart, that glucose uses its own scale and that USG impressions appear oldest first. Open the original files on owned and shared profiles.

## Biomarker aliases and trend charts (version 0.1.0)

The read-only Neon audit selected distinct `BiomarkerReading.canonicalName` strings. Trend charts now combine historical aliases before selecting the latest and previous report dates. The shared chart adds 12% padding around the plotted values and reference limits so dashed lines clear the axis and flat series stay centered.

- `src/lib/lab/normalize.ts` updates `MARKER_ALIASES`, `CANONICAL_NAMES` and `stripBiomarkerNameNoise` for the 14 core markers.
- `src/lib/lab/trends.ts` merges trimmed, case-insensitive aliases in `classifyMemberBiomarkers`.
- `src/app/(app)/lab-insights/trends-and-ai-insights.tsx` applies the padded Y-axis domain in `BiomarkerTrendChart`.
- `scripts/normalize-biomarker-aliases.ts` renames existing readings in one SQL update using `normalizeBiomarkerName`. It preserves each row, including same-member, same-day readings. Rerunning it skips already normalized names.

**Status.** Version 0.1.0. Typecheck passing. Ready to run the alias script and Prompt 2. Local checks covered alias matching, grouping, chart bounds and a simulated repeat merge. The live merge is pending.

**Next steps.** Run the alias script once from the project root, then run Prompt 2 for Core Trackers & Scan Evolution.

```sh
npx --yes tsx --env-file=.env scripts/normalize-biomarker-aliases.ts
```

## Tests Advised report links (version 0.1.0)

Owners and Editors can use **Link Existing** to choose a saved report or **+ Upload Result** to start a new upload with the visit and test preselected. Review offers **Marks Advised Test Complete** chips for pending tests across visits. The save transaction links selected tests to the saved report sections. The Completed checklist and OPD visit chips open the original file through the authorized viewer or highlight the report in Timeline. Deleted reports leave a plain Completed label.

Visits store `structuredData.linkedTests` by test name with `linkedRecordId`, `linkedRecordTitle` and `linkedRecordDate` alongside the existing `completedTests` array. Unchecking a test clears its link. Viewers can open reports and have read-only access.

| File | Changes |
| --- | --- |
| `src/app/api/members/[id]/records/[recordId]/route.ts` | PATCH accepts `linkedRecordId` for linking and null for unlinking. The existing completion toggle remains supported. |
| `src/app/api/members/[id]/records/route.ts` | GET supports `pendingTests=1` for upload review and `recordId` for focused Timeline navigation. |
| `src/app/api/members/[id]/records/advised-test-links.ts` | `saveAdvisedTest`, `updateVisitTests` and `linkUploadedReportTests` validate membership, lock visits and merge links with existing checklist state. |
| `src/app/api/members/[id]/records/timeline.ts` | `readTestChecklist`, `isLinkableReport`, `advisedTestMatchScore` and `reportMatchScore` handle legacy visits, eligible reports and keyword matching. |
| `src/app/(app)/family/[memberId]/member-timeline.tsx` | `TestsAdvisedChecklist`, `saveTestCompletion`, `ExistingReportPicker` and `showReport` handle linking, upload parameters and navigation. |
| `src/app/(app)/family/[memberId]/advised-test-badge.tsx`, `src/app/(app)/family/[memberId]/member-record-card.tsx` | `AdvisedTestBadge` provides the shared report link for the checklist and `MemberRecordCard`. |
| `src/app/(app)/lab-insights/advised-test-selector.tsx`, `src/app/(app)/lab-insights/page.tsx` | `AdvisedTestSelector` and `saveReviewedReport` handle preselection, manual choices and link confirmation. |
| `src/app/api/lab-insights/save/route.ts` | POST links selected tests using actual saved IDs within the combined save transaction and returns the linked count. |

**Status.** Version 0.1.0. `npm run typecheck` passed on the first attempt. Mocked checks passed for role restrictions, cross-member and deleted targets, manual completion, unlinking, combined uploads and retries. Ready to build and deploy. Live browser and Neon checks remain pending.

**Next steps.** Run `npm run build`, push to GitHub for Vercel deployment and test linking Sparsh OPD tests with existing and newly uploaded reports. Check report viewing, unlinking, deletion and Viewer access.

## Timeline diagnosis filters (version 0.1.0)

Diagnosis pills now show short condition tags with a month, a count for repeat occurrences and a date range across months. Different grades of fatty liver share one pill. Selecting a tag matches records by diagnosis or impression, including older pages and unsynced entries. Normal findings, baseline wander and raw lab-value dumps are excluded. The row stays hidden when no tags remain.

- `src/app/(app)/family/[memberId]/member-timeline.tsx` adds `extractCleanDiagnosisTags`, `buildDiagnosisFilters` and `formatDiagnosisMarker`. `MemberTimeline` filters by matching record IDs and `FilterPills` displays the time markers.
- `src/app/api/lab-insights/route.ts` and `src/app/api/lab-insights/diagnostic/route.ts` update the Gemini prompts to request a 1–3 word condition name in `diagnosis` or null for normal findings and routine labs. The full sentence stays in `impression`. Saved scan headlines still use the existing impression-based logic.

**Status.** Version 0.1.0. `npm run typecheck` passed on the first attempt. Local helper checks passed for exclusions, canonical names, deduplication, fallback length and all three time formats. Ready for Prompt 2 or build.

**Next steps.** Run Prompt 2 for Tests Advised linking, then build and deploy.

## Daily medicine order and timing badges (version 0.1.0)

Active long-term medicines now sort by the earliest daily dose, from empty stomach or before breakfast through bedtime. Blank timing falls back to frequency. Medicines with the same rank sort alphabetically by name, with unspecified schedules last.

In `src/app/(app)/family/[memberId]/member-medicines.tsx`, `getMedicineDailySortRank` handles the daily order and `getTimingBadgeStyle` assigns amber for morning, sky blue for afternoon, orange for evening, indigo for night, teal for multiple times and slate for other instructions. `MemberMedicines` sorts the active long-term list and `medicineRow` applies the badge colors across all medicine cards.

**Status.** Version 0.1.0. `npm run typecheck` passed on the first attempt. Local checks passed for sorting, alphabetical ties, frequency fallback and badge colors. Ready to build and deploy.

**Next steps.** Run `npm run build`, push to GitHub for Vercel deployment and verify the order, badge contrast and wrapping on mobile. The earlier medicine timing schema update still requires `npx prisma db push` if it has yet to be applied to Neon.

## Medicine timing and editing (version 0.1.0)

Prescription review now lets users correct Gemini's timing for each medicine. The shared Add Medicine and Edit Medicine modal supports custom times and quick-tap chips for Morning, Afternoon, Evening, Bedtime, Empty Stomach, Before Food and After Food. Time selections combine with an ampersand. A single food instruction can follow, as in `Morning & Night • After Food`. Medicine cards show a timing pill when populated. Owners and Editors can edit medicines. Viewers have read-only access.

| File | Changes |
| --- | --- |
| `prisma/schema.prisma` | Added nullable `Medicine.timing String?`. Existing rows can retain null. |
| `src/app/api/extract/prescription/timing.ts` | Added shared `medicineTimingInstructions` for BBF, AC, PC, HS, three-part schedules and explicit times. |
| `src/app/api/extract/prescription/route.ts`, `src/app/api/extract/route.ts` | Both POST handlers request timing from Gemini and return an empty string for missing timing. |
| `src/lib/ai/extract-prescription.ts` | Updated `ExtractedMedicine`, `ReviewedPrescriptionMedicine` and `extractMemberPrescription` to carry timing and distinguish different schedules during page merging. |
| `src/app/api/members/[id]/medicines/route.ts` | GET returns timing. POST and `savePrescriptionSchema` include timing in storage and retry checks. PATCH uses `editMedicineSchema` and `updateMemberMedicine` to update supplied fields for the requested medicine. A bodyless PATCH still stops a long-term medicine. DELETE soft-deletes. Writes check `getMemberAccessRole` and return 403 for VIEWER. |
| `src/app/(app)/family/[memberId]/member-medicines.tsx` | `MemberMedicines`, `MedicineEditor`, `MedicineFields`, `MedicineTimingInput`, `TimingChip`, `openMedicineEditor` and `saveMedicineEditor` handle cards, review and modal editing. Edits send only changed fields. |

**Status.** Version 0.1.0. `npx prisma generate` passed. `npm run typecheck` passed on the second attempt after narrowing the legacy extraction response to an array. Mocked checks covered extraction, permissions, save retries, edits, stopping, deletion and chip toggling. Ready for schema sync and Vercel deployment. Live browser, Gemini and Neon checks remain pending.

**Next steps.** Run `npx prisma db push` to add the nullable timing column to Neon before deploying. Then run `npm run build` and push to GitHub for Vercel deployment. Verify prescription review, custom times, editing both course types and Viewer access. The schema push is still required.

## Family Health Hub rebrand (version 0.1.0)

Rebranded link preview and tab metadata, the PWA manifest, the login page logo alt text and sign-in copy, and home screen branding to **Family Health Hub**. The doctor brief PDF and app layout contain no visible MediFamily branding text to replace.

**Status.** Typecheck passing. Ready to build and deploy.

**Modified files.** `src/app/layout.tsx`, `public/manifest.json`, `src/app/(auth)/login/page.tsx`, `src/app/page.tsx`, `PROJECT_CONTEXT.md`.

**Next steps.** Push to GitHub/Vercel, verify the WhatsApp link preview, then proceed with Option 3 WhatsApp PDF Share if desired.

## Overview

- Version 0.1.0 completes Option 2, the Visual Month-by-Month Medical Timeline. Typecheck passes. Ready for the production build and Vercel deployment.
- Version 0.1.0 adds Medical Baseline to member profiles, all Doctor Visit PDFs and AI Clinical Summary context. Run `npx prisma db push` before deploying to Vercel.
- Version 0.1.0 includes a one-time structured record backfill. Typecheck passing, ready to run locally against Neon. See the Terminal commands below.
- Version 0.1.0 now saves structured lab and diagnostic report details alongside prescription and OPD records. Typecheck passing, ready to push and test.
- Version 0.1.0 supports prescription and OPD uploads with zero medicines, structured visit details and manual file saving after extraction errors. Typecheck passing. Ready for `npx prisma db push`, GitHub/Vercel deployment and live testing.
- Version 0.1.0 (forked MediFamily baseline, with per-person Gmail sharing). Prescription uploads, specialty filters and Focused Specialty PDF Export are complete. Typecheck passing, ready for `npx prisma db push` and Vercel deployment.
- Initial repo audit completed. Supabase Auth has been replaced in the app login and session flow with Auth.js Google OAuth backed by Prisma.
- Status: Auth and database on Neon are working (as reported). Gemini model IDs have been updated using the live model catalog. Milestones 1 and 2 are complete. Structured biomarker storage, review, longitudinal charts and cached AI correlations are implemented. The Wellness section and daily mood check-in have been removed from the UI. Smart Triage Insights on each member profile now uses eleven clinical panels, marker-specific test dates, a compact cached AI summary, collapsible triage sections and panels, and tap-to-expand trend charts. Member-specific lab uploads and Gmail access roles are retained. Per-person Gmail sharing now includes Claim Your Profile, which lets an invited person take ownership of an existing profile while its creator receives Co-Manager access. Releases 1 (Polish & Trust), 2 (Home Vitals), 3 (Prescription Upload and Medicine Management), and 4 (Original Medical Files and Scan / Diagnostic Reports) are implemented. Version 0.1.0 also includes the unified medical report upload flow, with automatic lab and diagnostic extraction, shared original files and reference-checked deletion. Same-day overlap detection and smart upsert for interim and final lab and diagnostic reports are implemented. Typecheck passes. Ready to push to GitHub/Vercel and test overlapping reports, combined health checkups, pure diagnostic and pure lab PDFs with the existing Neon schema and UploadThing configuration.

## Technology

Next.js 16.1.7, React 19.2.3, TypeScript, Prisma 6.19.2, PostgreSQL (Neon), and Auth.js (`next-auth` 5.0.0-beta.32). Auth.js uses JWT sessions and the existing Prisma User table. Google Gemini supports AI, Tesseract.js supports OCR, pdfjs-dist supports PDF processing, Recharts 3.11.3 supports biomarker trend charts, and UploadThing stores original medical PDFs and images.

Dexie handles browser storage, Zustand handles app state, Zod validates data, and jsPDF creates PDFs. The Supabase packages `@supabase/ssr` and `@supabase/supabase-js` remain listed as legacy dependencies pending cleanup.

## Environment variable names

- Google OAuth: `AUTH_GOOGLE_ID`, `AUTH_GOOGLE_SECRET`, `AUTH_SECRET`.
- Neon PostgreSQL: `DATABASE_URL`, `DIRECT_URL`.
- AI: `GOOGLE_AI_API_KEY` (primary), `GOOGLE_AI_API_KEY_2` through `GOOGLE_AI_API_KEY_11` (additional keys), and optional `GOOGLE_AI_API_KEY_PAID` (preferred billing-enabled key).
- Original medical files: `UPLOADTHING_TOKEN` (server-side UploadThing SDK token).
- Admin access (optional): `ADMIN_EMAILS`.
- Legacy Supabase environment names: `NEXT_PUBLIC_SUPABASE_URL`, `NEXT_PUBLIC_SUPABASE_ANON_KEY`, `SUPABASE_SERVICE_ROLE_KEY`. Migrated database routes use the Neon connection instead. No environment files were edited.

Google OAuth must have `http://localhost:3000/api/auth/callback/google` as an authorized redirect URI for local development. Auth.js uses the Google OAuth credentials and session secret from the environment. No secret values are included here.

## App areas and routes

- Authentication: `src/app/(auth)/login`, `onboarding`, `verify`, and `src/app/api/auth/[...nextauth]/route.ts`.
- Family profiles: `src/app/(app)/family` includes member details, editing, insights, emergency information, and sharing.
- Member medicines: `src/app/api/extract/prescription/route.ts`, `src/app/api/members/[id]/medicines/route.ts`, and `src/app/(app)/family/[memberId]/member-medicines.tsx` support prescription review and medicine management.
- Home Vitals: `src/app/api/members/[id]/vitals/route.ts` and `src/app/(app)/family/[memberId]/home-vitals.tsx` provide member-specific logging and charts.
- Lab insights: `src/app/(app)/lab-insights/page.tsx`, `src/app/api/lab-insights/route.ts` (extraction, summary and comparison), `src/app/api/lab-insights/save/route.ts` (reviewed report and biomarker persistence), and `src/app/api/lab-insights/trends/route.ts` (saved biomarker trends and cached AI correlations).
- Lab extraction: `src/app/api/extract/route.ts`, `src/lib/ocr/tesseract.ts`, `src/lib/lab/normalize.ts`, `src/lib/ai/extract-prescription.ts`, and `src/lib/pdf/extract-pages.ts`.
- Other API groups include family, members, AI doctor, medicine info, and sharing.

## Database

`prisma/schema.prisma` defines User, Family, FamilyMember, Member, HealthRecord, BiomarkerReading, TrendInsight, Medicine, Reminder, ReminderLog, ShareLink, ShareAccessLog, HealthMetric, Feedback, ActiveRule, RuleCandidate, UserOverride, ApiUsage, Incident, and CareHomeShare. The shared Prisma client is in `src/lib/db/prisma.ts`.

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
- Complete live testing of the UploadThing original-file and diagnostic report flows described in Release 4. Existing local-only attachments remain available through their legacy paths.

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

## Lab Insights PDF diagnostic (version 0.1.0)

- Change made: completed a read-only diagnostic of Lab Insights and PDF extraction. Application code was untouched. Auth and DB on Neon are working per the current reported status. PDF extraction fails with `Couldn't read any markers from the report. Try a clearer scan.`
- Upload flow: `src/app/(app)/lab-insights/page.tsx` calls the browser-side `streamPdfPages` helper in `src/lib/pdf/extract-pages.ts` to render PDF pages into images. Each page is sent as a base64 image in a JSON POST to `/api/lab-insights` as soon as it is rendered. The API checks the session and quota, then sends the image to Gemini for structured marker extraction. The original PDF bytes, a PDF text layer, and Tesseract text are absent from this request. The page renderer's implementation and exact page limit were outside the approved scan scope.
- Key files: `src/app/(app)/lab-insights/page.tsx` handles upload, retries, aggregation, display and saving. `src/app/api/lab-insights/route.ts` handles extraction plus summary/comparison requests. `src/lib/ai/gemini.ts` handles model/key fallback and JSON parsing. `src/app/api/extract/route.ts` handles prescription images or OCR text separately, using the same Gemini helper. `src/lib/ocr/tesseract.ts` provides browser OCR but is unused by the Lab Insights upload flow. `src/lib/lab/normalize.ts` provides marker aliases and numeric parsing for trend matching.
- Configured Gemini models (in fallback order): image extraction uses `gemini-2.5-flash`, `gemini-2.5-flash-lite`, then `gemini-2.0-flash`. Text-only calls (including overall lab summaries and comparisons) use `gemini-2.5-flash-lite`, `gemini-2.5-flash`, then `gemini-2.0-flash`. Model availability and configured API keys were not tested.
- Exact error trigger: in `analyzePdfReport`, after every rendered page request finishes, the merged marker list is empty. Failed requests are skipped, as are responses without a marker array and rows without a name. PDF rendering exceptions and PDFs with zero readable pages have their own error messages. A successful marker extraction is displayed before the final overall summary request.
- Display and storage: extracted markers live in temporary React state initially and appear as cards with name, value, reference range, status, explanation and advice, ordered by severity. Selecting a member and clicking **Save to Records** calls `addRecord` with a `lab_report` record containing all markers and summary metadata as JSON in `notes` (`_type: lab_analysis_v1`), abnormal markers as text in `diagnosis`, and the original upload as an attachment argument. The generated `patient_summary` field is omitted from the saved JSON. The save also calls `addMetric` for matching BP, glucose, temperature, SpO2 and weight values that pass its checks. General biomarkers such as HbA1c and cholesterol are stored in the report JSON rather than as individual metric rows. The intended Neon destinations are `HealthRecord` and selected `HealthMetric` entries through the existing record/metric save and sync flow. The scoped API itself only returns analysis and the Gemini helper logs API usage. The hooks, sync implementation and live Neon persistence were outside scope, so actual remote writes are unverified. The page uses Dexie records to count saved reports and enables comparison after two reports for a member.

### Known causes to investigate and next steps

- Page-level failures (401 authentication, quota/rate limits, 400 responses, 500 AI failures or network errors) can all end up as skipped pages. Network errors, non-app-quota 429s and 5xx responses get up to three attempts. App quota errors are returned immediately for that page. The final marker-read message hides the underlying response status.
- Gemini can return an empty marker array for a page containing no results or unreadable content. The API also silently substitutes an empty array when JSON parsing fails or when the `markers` field is missing or the wrong type. Dense pages require detailed explanations as well as extraction (8,000 output tokens, up to 40 markers). Truncation or malformed responses are plausible causes. The shared parser can return an empty object if JSON repair fails, and the helper reads only the first candidate's first text part.
- Empty responses are retried up to three attempts only when both `patient_name` and `lab_name` are also absent. A response containing metadata alone can bypass retries despite having zero markers. An image data URL that fails the API's base64 image regex is silently dropped, allowing a text-only prompt with no report content to reach Gemini.
- Next diagnostic step: capture one failing page's browser Network response and server logs (`Lab AI error`, `[Gemini]`, page failures) to identify the actual failing status/model or empty/invalid output. Check API key access and quota, confirm that the rendered page image is readable and reaches Gemini, and inspect sanitized response structure for missing or truncated marker arrays. Then improve error reporting, input validation and retry handling in a subsequent code change. Verify full report and selected vital persistence through the record/metric hooks and Neon sync in a separate authorized check.
- Verification scope: static code review only. No PDF was uploaded, no Gemini request was made, and no database writes or application code changes were performed. The precise runtime cause remains unconfirmed until a failing request is inspected.

## Gemini model update (version 0.1.0)

- Updated Gemini model IDs in `src/lib/ai/gemini.ts` to live models after one successful request to Google's v1beta models endpoint using `GOOGLE_AI_API_KEY` from `.env`. All selected models advertise `generateContent` support. The old `gemini-2.0-flash` was absent from the catalog. The 2.5 Flash models were still listed, and the fallback lists now use the newer verified IDs. The API key was kept private.
- Modified constants: `VISION_MODELS` now tries `gemini-3.8-flash`, `gemini-3.6-flash`, then `gemini-3.5-flash-lite`. `TEXT_MODELS` now tries `gemini-3.5-flash-lite`, `gemini-3.8-flash`, then `gemini-3.6-flash`. Comments explain that the helper tries the models in order when a call fails. The existing `callGemini` function uses these lists for model fallback. No change to the lab-insights route or `.env` was needed.
- Status: `npm run typecheck` passed. Ready to re-test lab PDF upload. Model availability was verified through the catalog; real extraction and generation remain to be tested.
- Next steps: re-test real lab PDF extraction, then build structured biomarker storage and trend charts.

## Structured biomarker storage and review (Step 4B, version 0.1.0)

- Added the `BiomarkerReading` model, multi-lab normalization, and a review-before-save flow. Each reading links to the existing patient `Member` and optionally to `HealthRecord`. The `biomarker_readings` table stores report date, laboratory, canonical and printed names, numeric or textual result, unit, reference bounds, status and creation date. It is indexed by member, canonical name and report date, plus health record ID. Hard deletion of a parent member or linked record cascades to its readings.
- Known aliases normalize to readable names (SGPT/alanine aminotransferase → ALT, SGOT/aspartate aminotransferase → AST, glycosylated hemoglobin → HbA1c, fasting blood sugar → Fasting Glucose, TSH → TSH). Original names and printed units remain available. Numeric values go into `value`; non-numeric or qualified results such as `Negative`, `Reactive` and `<5` go into `valueText` with a null numeric value. Units are preserved for future trend comparisons across labs.
- The extraction prompt requests visible report dates, lab names, units and unambiguous reference bounds. Missing or invalid dates default to the device's current local date in review. The user can edit the date, lab name, canonical name, result and unit before saving. Edited marker statuses and AI explanations become unconfirmed, and the previous overall AI summary is cleared to avoid attaching outdated conclusions to corrected values.
- Saving retains the browser's existing `addRecord` and attachment flow and posts reviewed data to `POST /api/lab-insights/save`. The endpoint checks the Auth.js session and requires `Member.user_id` to match the authenticated Prisma identity. It creates the matching HealthRecord if its local sync is still pending and transactionally replaces that record's structured readings, preserving existing attachment URLs. The same report ID can be retried without duplicating biomarker rows. Existing report JSON and selected vital saving are retained. If the structured request fails after the local record is saved, the current review screen offers a retry using that record ID.

| File | New or modified functions / models |
| --- | --- |
| `prisma/schema.prisma` | `BiomarkerReading`, relations on `Member` and `HealthRecord` |
| `src/lib/lab/normalize.ts` | Expanded `MARKER_ALIASES` and existing `normalizeMarkerName` lookup, added `normalizeBiomarkerName`, `parseBiomarkerValue`, `splitBiomarkerResult`, `parseBiomarkerReferenceRange` |
| `src/lib/lab/review.ts` | `reviewedLabReportSchema`, `isValidReportDate`, `getReviewReportDate`, `createReviewedBiomarker`, `buildReviewedLabRecord`, `buildBiomarkerReadings` |
| `src/app/api/lab-insights/route.ts` | `LAB_SYSTEM` extraction prompt/schema |
| `src/app/(app)/lab-insights/page.tsx` | `initializeLabReview`, `updateReviewedBiomarker`, `saveReviewedReport`, `handleUpload`, `analyzeImageReport`, `analyzePdfReport`, `resetAll`, `autoSaveVitalsFromMarkers` input type and review UI |
| `src/app/api/lab-insights/save/route.ts` | `POST`, `saveLabReportSchema` |

- Verification: `npx prisma generate` passed, normalization/date/structured reading smoke checks passed, and `npm run typecheck` passed. Version 0.1.0 is ready for `npx prisma db push` and local testing. No remote database schema changes, real lab uploads or live Neon writes were performed in this step.
- Next steps: push the schema to Neon, test saving two real reports from different labs/dates for one member including review corrections, verify structured rows and existing records in Neon, then build Step 4C (Trend Charts & AI Correlation Summary). Trend charts should handle differing units and exclude unchartable textual readings from numeric plots.

## Lab Insights PDF save fix (version 0.1.0)

- Bypassed image compression for PDF files in `src/hooks/use-records.ts`. Previously, `addRecord` passed the PDF attachment to `compressImage`, where the browser's `Image()` loader rejected it before the record or structured biomarkers could be saved. PDFs identified by MIME type or a case-insensitive `.pdf` filename are now retained in their original form. JPG, PNG and WebP uploads continue through the existing image compression routine.
- Lab Insights retains the original uploaded file and recognizes PDF filenames as well as MIME types. The existing save API transaction persists the `HealthRecord` and associated `BiomarkerReading` rows to Neon once the local record save succeeds.
- Modified functions and paths: `compressImage` in `src/hooks/use-records.ts`; `LabInsightsPage` (`handleUpload`, `saveReviewedReport`) in `src/app/(app)/lab-insights/page.tsx`.
- Status: `npm run typecheck` passed. Version 0.1.0 is ready to test PDF save. Live PDF saves and Neon writes have yet to be verified.
- Next steps: test saving two lab PDFs and verify both records and their structured readings in Neon, then build Step 4C: Trend Charts & AI Correlation.

## Family member limit and extended relationships (version 0.1.0)

- Raised the default family member limit from 6 to 20 active profiles per account. The member-quota API and the server-side sync creation check use the same shared constant. Existing per-user custom and unlimited quota overrides continue to apply.
- Added Mother-in-Law, Father-in-Law, Uncle and Aunt, and exposed the existing Grandfather and Grandmother options in both member forms. Self, Spouse, Mother, Father, Son, Daughter, Brother, Sister, Other and all other existing relation codes are preserved. New stored codes are `mother_in_law`, `father_in_law`, `uncle` and `aunt`.

| File | Modified constants, schemas or UI |
| --- | --- |
| `src/constants/config.ts` | `DEFAULT_MEMBER_CAP` (20), `RELATION_LABELS` |
| `src/lib/utils/validators.ts` | `memberSchema` relation enum |
| `src/lib/db/schema.ts` | `Relation` TypeScript union |
| `src/app/(app)/family/add/page.tsx` | `RELATIONSHIPS`, family quota message |
| `src/components/family/member-form.tsx` | `RELATIONSHIPS` in the shared add/edit form |
| `src/app/(app)/family/page.tsx` | Updated quota header comment |
| `src/lib/ai/quota.ts` | Updated `getMemberQuotaStatus` documentation |

- Status: `npm run typecheck` passed. Changes are backward-compatible with existing members and lab reports. Prisma already stores `Member.relation` as a string, so no database schema change, `npx prisma generate` or `npx prisma db push` is needed for this update. No Neon data was modified. Live member creation and quota testing remain pending.
- Next steps: test new relationship selections and the 20-member quota, push to GitHub for Vercel auto-deploy, then build Step 4C: Trend Charts & AI Correlation.

## Longitudinal biomarker trends and AI correlations (Step 4C, version 0.1.0)

- Added Recharts biomarker trend charts and a cached Gemini AI correlation API and UI. Lab Insights includes family member and biomarker selectors, and each member's Health Insights page includes the same trend panel. The chart shows chronological numeric results, printed names, dates, laboratories, units and the latest plotted reading's reference bounds. Results with different units are displayed separately. Textual results are listed below the chart, and empty or single-date histories have helpful messages.
- Added the `TrendInsight` model with a one-to-one member relation, JSON summary, `readingCount`, `historyHash`, and `updatedAt`. The API verifies active member ownership using the Auth.js session. It groups saved readings by canonical name in report-date order. Gemini receives structured history only, and its validated summary includes improved, worsened and stable biomarkers, possible cross-parameter patterns, limitations and 3–5 questions for a doctor. Cached analysis is reused while history matches and marked stale after a changed report or new readings. Explicit refresh generates a new summary, with existing AI quota checks.

| File | New or modified models, routes and functions |
| --- | --- |
| `package.json` | Recharts dependency (`^3.11.3`), npm lockfile updated by installation |
| `prisma/schema.prisma` | Additive `TrendInsight` model and `Member.trend_insight` relation |
| `src/app/api/lab-insights/trends/route.ts` | `GET`, `POST`, `loadOwnedMemberTrendHistory`, `hashReadingHistory`, `buildMemberTrendResponse` |
| `src/lib/lab/trends.ts` | `trendSummarySchema`, `MemberTrendData`, `SavedBiomarkerReading`, `isReadingOutsideReferenceRange` |
| `src/app/(app)/lab-insights/trends-and-ai-insights.tsx` | `TrendsAndAIInsights`, `MemberTrendHistory`, `loadMemberTrends`, `reloadMemberTrends`, `analyzeMemberTrends`, `BiomarkerTrendChart`, `BiomarkerChartTooltip`, `formatReadingValue` |
| `src/app/(app)/lab-insights/page.tsx` | `LabInsightsPage`, `saveReviewedReport` refreshes trends for the saved member |
| `src/app/(app)/family/[memberId]/insights/page.tsx` | `InsightsPage` displays the member's trend panel |

- Status: Version 0.1.0 is ready for `npx prisma db push` and local/Vercel testing. `npm install recharts` succeeded on the second attempt after an initial sandbox DNS failure. `npx prisma generate` and `npm run typecheck` both passed. npm reported 63 dependency vulnerabilities; live Neon, Gemini and browser tests have yet to be performed. No remote database schema or existing data was changed.
- Next steps: Run `npx prisma db push`, test Milestone 1 locally and on Vercel (including multiple lab reports, mixed units, member authorization, AI cache and refresh), then run Milestone 2 UI declutter.

## Dashboard UI declutter (Milestone 2, version 0.1.0)

- Removed the daily "How are you feeling?" mood and symptom check-in from the post-login home dashboard. Removed the timed popup, mood choices, dismissal state, local-storage writes and mood-triggered redirect to Symptom Tracker. Users can access family member profiles and Lab Insights immediately after the dashboard loads. Existing symptom records are preserved.
- Modified `src/app/(app)/home/page.tsx` (`HomePage`), removing the popup and its unused imports. The protected app layout, Google OAuth flow, family pages, Lab Trends UI and Prisma schema were left intact.
- Status: Version 0.1.0, Milestones 1 and 2 complete. `npm run typecheck` passed. Live browser and Neon integration testing are pending.
- Next steps: Run `npx prisma db push` to apply the additive schema to Neon, test both milestones locally (including Google login and direct access to family profiles and Lab Insights), then deploy to Vercel.

## Wellness UI removal (version 0.1.0)

- Removed the Wellness navigation tab, dashboard hydration progress card, daily water logging, check-in streak, workout screens, goals and gym routines. The shared app tour skips the retired Wellness tab. The member profile and its shared family components had no Wellness widgets to remove.
- Existing Wellness routes redirect to `/family`. The Prisma schema, stored data, Google OAuth code and Lab Insights code were preserved.

| Modified file | Change |
| --- | --- |
| `src/components/layout/bottom-nav.tsx` | Removed the Wellness navigation item and unused icon import |
| `src/app/(app)/layout.tsx` | Skip the Wellness navigation stop in the app tour |
| `src/app/(app)/home/page.tsx` | Removed the hydration and streak widget, Wellness hook and unused imports |
| `src/app/(app)/wellness/page.tsx` | Redirect to `/family` |
| `src/app/(app)/wellness/goals/page.tsx` | Redirect to `/family` |
| `src/app/(app)/wellness/workout/add/page.tsx` | Redirect to `/family` |
| `src/app/(app)/wellness/gym/page.tsx` | Redirect to `/family` |
| `src/app/(app)/wellness/gym/routine/new/page.tsx` | Redirect to `/family` |
| `src/app/(app)/wellness/gym/session/[sessionId]/page.tsx` | Redirect to `/family` |

- Status: Version 0.1.0, UI decluttered and `npm run typecheck` passed on the first attempt. Browser interaction and live OAuth, Neon and Lab Insights integration testing remain pending.
- Next steps: Build Smart Triage Insights directly on the Member Profile.

## Smart Triage Insights on Member Profile (version 0.1.0)

- Added deterministic biomarker triage with Needs Attention, Degraded, Improved and Stable buckets. Latest out-of-range or high/low/critical readings take priority. Normal numeric readings are compared against the latest reference limits using the previous distinct report date and matching recorded units. A change greater than 5% toward a boundary is classified as degraded and toward the midpoint (or away from a one-sided limit) as improved. Returning into range is an improvement. Single normal readings remain stable. Unknown reference status stays neutral and appears in a separate expandable list to avoid implying normality. Text, missing units, zero baselines and incompatible units are handled without misleading percentage calculations.
- The member profile now starts with an AI Clinical Summary using the existing cached trends endpoint, an explicit analysis/refresh button and collapsible Questions for Doctor. Priority cards display value, status, previous-report delta, compatible numeric sparklines and expandable interactive trend charts. Normal markers are collapsed by default and searchable. An empty history offers an Upload First Lab Report link. The existing member records, comparisons and health insights remain available.
- The profile header links to `/lab-insights?memberId=<id>`. Lab Insights resolves the requested ID against the available family members, displays the selected member during upload, pre-selects it during review and retains the link preference when analyzing another report. The user can still change the member before saving.

| File | New or modified functions |
| --- | --- |
| `src/lib/lab/trends.ts` | `classifyMemberBiomarkers`, `getBiomarkerReadingStatus`, `distanceTowardReferenceBoundary`, `ClassifiedBiomarker`, `BiomarkerPriority` |
| `src/app/(app)/lab-insights/trends-and-ai-insights.tsx` | `MemberBiomarkerInsights`, `ClinicalSummaryCard`, `BiomarkerPrioritySection`, `BiomarkerPriorityCard`, `BiomarkerSparkline`, `formatBiomarkerDelta`, `NormalBiomarkersSection`, updated `TrendsAndAIInsights`; reused `BiomarkerTrendChart` and existing loading/AI analysis functions |
| `src/app/(app)/family/[memberId]/page.tsx` | `MemberDetailPage` embeds the insights hub and member-specific upload CTA |
| `src/app/(app)/lab-insights/page.tsx` | `LabInsightsPage`, `LabInsightsForRequestedMember`, `LabInsightsForm`, updated `resetAll` and member selection |

- Status: Version 0.1.0, `npm run typecheck` passed on the first attempt. Deterministic triage smoke checks passed for empty and single histories, abnormal priority, meaningful change, the 5% boundary, recovery, incompatible units, zero baselines and same-date results. Ready for local testing and Vercel deployment. Live browser, Neon and Gemini integration testing remains pending. Existing trends API, Prisma schema and saved reports were preserved. The triage categories use reference-based heuristics and require clinical interpretation.
- Next steps: Test locally or push to GitHub/Vercel, including member-specific uploads, the empty state, mixed-unit charts, cached summary refresh and normal marker search. Then build Milestone 3: Prescription-to-Medicines Long-Term vs. Short-Term.

## Per-person Gmail sharing (version 0.1.0)

- Added `MemberAccess` and `MemberAccessRole` (`VIEWER`, `EDITOR`) to the existing Prisma schema. Each grant belongs to a single `Member`, records its granting user and creation date, and has a unique member/email pair. Emails are trimmed and lowercased before storage or lookup. Existing owners retain `OWNER` access and cannot grant access to their own email.
- Added server-side `OWNER`/`EDITOR`/`VIEWER` authorization using the verified Google email from the Auth.js session. Viewers can read shared profiles, saved records and attachments available in Neon, biomarker trends and cached AI insights. Co-Managers can also update the profile, rename/delete records, save reviewed lab reports and request AI trend analysis. Only owners can grant or revoke Gmail access and delete a member. Existing temporary doctor `ShareLink` functionality is preserved.
- Family / Care Circle lists owned profiles and a separate **Shared with Me** section with Viewer or Co-Manager badges and the owner's name. The owner profile includes a **Share Profile** dialog for entering a Gmail address, choosing a role, seeing existing grants and revoking access. Viewer screens hide upload, editing, deletion and AI generation controls.
- Shared profiles and records are loaded from the scoped server APIs into component state. Shared record operations and reviewed biomarker saves go directly to Neon, so shared data does not enter the existing local sync cache. The standalone `/api/lab-insights` extraction route checks role whenever a member ID is provided. Direct member-profile, report and trend requests enforce their own authorization.

| File | New or modified models, functions and UI |
| --- | --- |
| `prisma/schema.prisma` | `MemberAccess`, `MemberAccessRole`, additive `Member.member_access` relation |
| `src/lib/auth/member-access.ts` | `normalizeEmail`, `memberAccessWhere`, `getMemberAccessRole`, `canWriteMember` |
| `src/app/api/members/route.ts` | `GET` lists owned and individually shared members with access roles |
| `src/app/api/members/[id]/route.ts` | `GET` returns authorized profile and records; `PATCH` permits owner/Co-Manager edits; existing owner-only `DELETE` retained |
| `src/app/api/members/[id]/share/route.ts` | Owner-only `GET`, `POST`, `DELETE` grant management |
| `src/app/api/members/[id]/records/[recordId]/route.ts` | Authorized record `GET`, title `PATCH` and soft-delete `DELETE` |
| `src/app/api/lab-insights/route.ts`, `save/route.ts`, `trends/route.ts` | Member role checks for targeted extraction, reviewed report saves, trend reads and AI analysis/cache refresh |
| `src/app/(app)/family/use-member-access.ts` | `useAccessibleMembers`, `useAccessibleMember` |
| `src/app/(app)/family/page.tsx` | Owned profiles and Shared with Me section |
| `src/app/(app)/family/[memberId]/page.tsx`, `edit/page.tsx`, `insights/page.tsx` | Access-aware member profile, editing and insights |
| `src/app/(app)/family/[memberId]/share-profile-dialog.tsx`, `shared-member-profile.tsx` | Gmail grant modal and role-aware shared profile/report UI |
| `src/app/(app)/lab-insights/page.tsx`, `trends-and-ai-insights.tsx` | Writable-member upload selection, shared report save, Viewer trend and cached insight controls |

- Scope: The existing `/api/sync`, general record pages, and member/record/metric hooks are outside the authorized scan scope. The shared profile uses its own server-backed report view and save path. Original uploads that exist only in an owner's device cache are not remotely available. Co-Manager saves persist reviewed report content and biomarkers; original-file attachment storage and automatic vital creation for Co-Manager uploads await integration with the existing record/storage flow. General record screens and sync authorization have not been inspected or updated for per-person sharing.
- Status: Version 0.1.0. Prisma Client generated successfully and `npm run typecheck` passed. Ready for `npx prisma db push` and family testing of the scoped sharing flows. No existing Neon data was changed and no schema push was run. Live OAuth, Neon and browser testing remain pending.
- Next steps: Run `npx prisma db push` to apply the additive schema. Add family Gmail addresses to Google Cloud OAuth Test Users, test owner/Co-Manager/Viewer roles and revocation with separate accounts, then deploy to Vercel. With expanded scope, integrate MemberAccess into the existing sync, record and local storage flows and verify end-to-end original attachment access.


## Mobile-first clinical biomarker panels (version 0.1.0)

- Added nine clinical panels for biomarker insights using deterministic, case-insensitive alias matching. Headline markers sort before secondary markers within each panel and unrecognized markers fall into Other / Urine / Hormones. Each classified biomarker exposes its own latestReportDate and nullable previousReportDate, using the previous distinct report date. Existing triage categories, saved BiomarkerReading data and unit compatibility checks are retained.
- The shared member insights UI now uses three layers of progressive disclosure. A concise cached AI Clinical Summary displays its first finding, with the full clinical analysis and Questions for Doctor collapsed. Panel status pills show flagged, degraded, unknown or normal status and open and scroll to the matching panel in its highest-priority triage section.
- All four triage sections and their clinical panels are collapsible. Needs Attention starts open when populated, while other triage sections and individual panels start closed. Stable & Normal has searchable markers and explicit unknown status badges. Compact rows display each marker's own last test date, latest value and unit, status and date-specific delta. Single readings show First report. Expanded rows render the existing interactive Recharts chart with reference bounds, lab names and full dated reading history, including textual results.
- The owned and shared member profile entry points already use the shared insights component. Existing OWNER, EDITOR and VIEWER checks continue to govern upload and AI analysis. No Prisma schema or stored biomarker changes were made.

| File | New or modified functions / types |
| --- | --- |
| `src/lib/lab/trends.ts` | `getBiomarkerClinicalPanel`, `isBiomarkerHeadlineDriver`, `groupBiomarkersByClinicalPanel`, updated `classifyMemberBiomarkers` and `ClassifiedBiomarker`, new `BiomarkerClinicalPanel` and `BIOMARKER_CLINICAL_PANELS` |
| `src/app/(app)/lab-insights/trends-and-ai-insights.tsx` | Updated `MemberBiomarkerInsights`, `ClinicalSummaryCard`, `BiomarkerTrendChart`, `BiomarkerChartTooltip`, `formatBiomarkerDelta`; added `BiomarkerPanelOverview`, `CompactBiomarkerRow`, `filterBiomarkerMarkers`, `formatShortReportDate` and `formatReferenceRange`. Removed default sparklines and replaced the previous priority cards and normal-marker section. |

- Status: Version 0.1.0. Clinical grouping, alias matching, primary-marker ordering, different marker dates, single readings, same-date readings and incompatible units passed targeted smoke checks. `npm run typecheck` passed on the first attempt. Ready to push and test on mobile/Vercel. Live browser, Neon and Gemini testing remains pending.
- Next steps: Push to GitHub/Vercel, test the overview, pill navigation, collapsible panels, row dates, search and expanded charts on Father's profile on mobile, then share with family members and verify Viewer and Co-Manager access.

## Claim Your Profile (version 0.1.0)

- Added nullable unique `Member.selfUserId` with a relation to `User`, plus `MemberAccess.isClaimable` with a default of false. Both schema changes are additive and existing grants start with claiming disabled.
- The profile owner can enable or disable claiming while inviting a Gmail address or updating an existing grant. Once a profile is claimed, the share dialog hides the claim toggles and the API rejects attempts to enable claiming again.
- The Claim API verifies the signed-in user's normalized email against an active claimable grant. A serializable Prisma transaction sets the existing member's `selfUserId` and transfers `user_id` to the claimant. It sets the member's relation to `self` for compatibility with existing onboarding and sync behavior, upserts the original creator's Gmail grant as `EDITOR` (Co-Manager), and disables claim invitations for that member. The member ID, existing health history and record relationships are preserved. The unique claimant field and transactional checks prevent a user from claiming multiple profiles and protect against concurrent claims.
- Care Circle shows a Claim Your Profile card with a single Claim Profile action or individual Claim actions when several eligible profiles are shared. After claiming, the chosen profile appears first under My Profile with the label You (Self). The original creator sees the profile under Shared with Me as Co-Manager, including when their device has a cached copy of it. Claiming uses the existing member row. Any legacy Self profiles that were previously created remain stored.
- Onboarding checks the authenticated member list before showing the Self setup form and again before submission. Claim invitations or a previously claimed profile route the user to Care Circle, bypassing forced Self creation. If a new user's profile check fails, onboarding offers a retry to avoid creating an unintended duplicate.

| File | New or modified models, functions, routes and UI |
| --- | --- |
| `prisma/schema.prisma` | `Member.selfUserId`, `Member.selfUser`, `User.claimedProfile`, `MemberAccess.isClaimable` |
| `src/lib/auth/member-access.ts` | `memberAccessWhere`, `getMemberAccessRole`, new `resolveMemberAccessRole` |
| `src/app/api/members/[id]/claim/route.ts` | New `POST` for transactional profile claiming |
| `src/app/api/members/[id]/share/route.ts` | `GET`, `POST`, `DELETE` and `grantSchema` for claim-aware sharing and concurrent grant changes |
| `src/app/api/members/route.ts` | `GET` exposes claim eligibility and claimant ownership |
| `src/app/api/members/[id]/route.ts` | `GET`, `PATCH`, `DELETE` use claimant-aware ownership and preserve a claimed profile's Self relation |
| `src/app/(app)/family/use-member-access.ts` | `AccessibleMember`, `useAccessibleMembers` refreshes the member list after a claim |
| `src/app/(app)/family/page.tsx` | `FamilyPage`, `claimProfile`, `MemberRow` and the Claim Your Profile / My Profile UI |
| `src/app/(app)/family/[memberId]/share-profile-dialog.tsx` | `ShareProfileDialog`, `updateProfileAccess` and claim toggles for new and existing grants |
| `src/app/(app)/family/[memberId]/page.tsx`, `edit/page.tsx` | `OwnedMemberDetail`, `EditMemberPage` display and preserve the claimed Self profile |
| `src/app/(auth)/onboarding/page.tsx` | `getExistingProfileDestination`, `verifyAndRoute`, `handleProfileSubmit`, `StepProfile` |

- Status: Version 0.1.0. `npx prisma generate` and `npm run typecheck` passed on the first attempt. Ready for `npx prisma db push` and family testing. No schema push or Neon data changes were performed. Live Google sign-in, claim transactions, browser interactions and broader local sync behavior remain to be verified. The scan and implementation stayed within the requested member, auth, family and onboarding paths.
- Next steps: Run `npx prisma db push` to apply the additive fields to Neon, push to GitHub for Vercel deployment, and test with sister, wife and dad. Verify first-time onboarding, one and multiple claim invitations, a claim toggle added to an existing share, preserved records and biomarker trends, repeat-claim rejection, claimant Owner access and the creator's Co-Manager visibility. Confirm mobile behavior and ownership transfer across devices.

## Release 1 Polish & Trust cleanup (version 0.1.0)

- Removed the automatic under-development feedback toast from the shared desktop/mobile app layout. Voluntary feedback is still accessible from More.
- Stopped the layout's automatic notification checker and removed the daily symptom-logging notification from the home bell. The bell continues to show medicine and appointment notices on demand, and the Next Medicine card remains available.
- Removed both Home ABHA links, the Soon badge, the ABHA achievement badge and the related app-tour stop. The family/member add and edit UI already had no ABHA input fields.
- Removed the monthly AI usage badge and raised the default server-side `ApiUsage` cap to `MONTHLY_AI_LIMIT = 300` in the quota helper to accommodate multi-page lab PDFs and family use. Existing explicit quota overrides and monthly reset behavior still apply.
- Moved Medicine Info off Home. More now offers **Scan Medicine Strip**, linking to the existing `/medicine` route. Home displays AI Doctor and Lab Insights in a two-column grid.
- Existing Prisma models and records are preserved, as are Google OAuth, MemberAccess sharing and claiming, and member lab insights and trend charts.

| File | Change |
| --- | --- |
| `src/app/(app)/layout.tsx` | Removed timed feedback toast and automatic notification checker; skipped ABHA tour stop |
| `src/app/(app)/home/page.tsx` | Removed AI quota chip, ABHA links and Medicine Info shortcut; adjusted tool layout |
| `src/components/home/notification-center.tsx` | Removed the daily symptom-logging notice |
| `src/components/common/ai-quota-badge.tsx` | Removed unused quota badge component |
| `src/app/(app)/badges/page.tsx` | Removed ABHA achievement and its state |
| `src/app/(app)/more/page.tsx` | Added the Scan Medicine Strip link |
| `src/lib/ai/quota.ts` | Set the backend default monthly AI limit to 300 |

- Status: Version 0.1.0, Release 1 cleanup complete. `npm run typecheck` passed on the first attempt. Ready to push to GitHub/Vercel. Live browser, OAuth, Neon and AI integration testing are pending.
- Next steps: Push to GitHub/Vercel and verify a clean mobile experience, including Home, family profiles, shared and claimed profiles, lab trends, medicine scanning and reminder behavior after disabling the automatic notification checker. Then proceed with Release 2, Home Vitals BP & Blood Sugar.

## Release 2 Home Vitals (version 0.1.0)

- Added `GET`, `POST` and `DELETE` at `/api/members/[id]/vitals` for Neon-backed home readings. The routes use the Auth.js identity and `getMemberAccessRole` within transactions. Owners, Co-Managers and Viewers can read chronological history. Owners and Co-Managers can save and soft-delete readings by ID. The API returns 401 for unauthenticated requests and 403 for unauthorized access or Viewer writes.
- Reused the existing `HealthMetric` model. Its `member_id`, `type`, JSON `value`, `recorded_at`, `notes` and `is_deleted` fields support all required data. BP is one `bp` row containing systolic, diastolic and unit (mmHg), with one recorded timestamp. Sugar types are `fasting_sugar`, `pp_sugar` and `random_sugar` (mg/dL). Weight, pulse and SpO2 use kg, bpm and percent. The JSON value carries each unit. Existing compatible metric objects are normalized for charts, and legacy sugar readings show timing unspecified. Validation rejects missing, non-finite, negative and out-of-bounds inputs, inverted BP pairs, invalid timestamps and notes over 240 characters. A stable client reading ID allows safe retry, and BP deletion removes the entire pair logically.
- Added the 10-second mobile logger next to Upload Lab Report on the owned and shared member profiles. Blood Pressure, Blood Sugar and Weight / Other chips select the appropriate numeric inputs. The local date/time defaults to now and is editable, with an optional note. Viewer profiles hide both the logger and deletion buttons.
- The Home Vitals card shows the latest BP, sugar (including timing), weight, pulse and SpO2 with their own dates. Any row expands into an interactive Recharts chart and recent readings, including timestamp, note and role-protected deletion. BP plots Systolic and Diastolic together, while sugar plots separate timing series. The existing lab biomarker insights and profile claiming flows are retained.

| File | New or modified functions / UI |
| --- | --- |
| `src/app/api/members/[id]/vitals/route.ts` | `GET`, `POST`, `DELETE`: authenticated and role-protected history, save and soft-delete |
| `src/app/api/members/[id]/vitals/vitals-model.ts` | `vitalInputSchema`, `createMetricValue`, `normalizeVitalReading`, `VITAL_CONFIG`, `VitalInput`, `VitalReading` |
| `src/app/(app)/family/[memberId]/home-vitals.tsx` | `useHomeVitals`, `LogVitalDialog`, `HomeVitalsCard`, `VitalTrendChart`, date and value formatting |
| `src/app/(app)/family/[memberId]/page.tsx` | `OwnedMemberDetail` adds header logger and Home Vitals card |
| `src/app/(app)/family/[memberId]/shared-member-profile.tsx` | `SharedMemberProfile` adds shared history and Co-Manager logging/deletion |

- Database: Existing `HealthMetric` and `Member` schema unchanged. Release 2 does not require `npx prisma db push` or Prisma Client regeneration if the prior schema is already deployed. The existing sync and legacy Insights metric flows were outside the scan scope; the new profile logger reads and writes directly through the member vitals API.
- Status: Version 0.1.0, ready to test and deploy. `npm run typecheck` passed. Mocked API and validation checks passed for authorization, numeric and timestamp validation, notes, BP pairing, retry safety, legacy metric normalization, chronological history and scoped soft deletion. Live Neon persistence, cross-device legacy sync, mobile entry time and chart interactions still need deployment testing.
- Next steps: Deploy to Vercel and verify owner, Co-Manager and Viewer profiles on mobile, including all vital types, edited timestamp, reload, same-time readings, chart expansion and deletion. Then proceed with Release 3, Prescription Upload for Long-Term vs. Short-Term Medicines.

## Release 3 Prescription Upload and Medicine Management (version 0.1.0)

- Family member profiles include Upload Prescription and Add Medicine for owners and Co-Managers. Viewers can read medicine lists. The secondary Quick Scan Medicine Strip (Read-Only) link opens the existing `/medicine` scanner.
- JPG/PNG photos are preprocessed in the browser. PDF pages are rendered with pdfjs-dist into JPEG images and submitted individually to the member-authorized extraction endpoint. It calls the existing Gemini helper and its configured live model fallback list. Each page yields doctor name, visit date, visit summary and medicines with their dosage, frequency, duration and suggested long-term or short-term course. Page results are merged, missing or invalid dates default to today for review, and empty results allow manual entry.
- The review form lets the user correct visit details, edit or add/remove medicines and confirm Long-Term Ongoing or Short-Term Visit per medicine. A serializable transaction saves the HealthRecord and the reviewed medicine rows together. A stable record ID supports safe save retries. Manual entries create a compatible record for the legacy required `record_id` link. The uploaded source file is processed transiently and the reviewed data and visit summary are saved.
- Active ongoing medicines are displayed first, with dosage, frequency and doctor/date. Short-term visits are grouped in a collapsed section and stopped long-term medicines have their own collapsed section. Owner and Co-Manager Stop and Delete actions use the member-scoped API. Stop marks a long-term medicine inactive; Delete soft-deletes the medicine. All four medicine API methods check `getMemberAccessRole`; VIEWER writes receive 403.
- Database changes are additive. `Medicine` adds `courseType` (String, default `long_term`, API accepts `long_term` or `short_term`), nullable `doctorName`, nullable `prescribedDate`, nullable `healthRecordId` (optional prescription visit foreign key, indexed), and the `healthRecord` relation. `HealthRecord.prescriptionMedicines` is the reverse relation. The existing `member_id`, `is_active` (default true), `duration`, `dosage`, `frequency`, and required `record_id` remain compatible with existing data and are exposed as memberId, isActive, durationText and healthRecordId where applicable in the new API. Existing medicines default to long-term and use their linked record's doctor/date as a fallback.

| File | New or modified functions / schema / UI |
| --- | --- |
| `prisma/schema.prisma` | Medicine `courseType`, `doctorName`, `prescribedDate`, `healthRecordId`, `healthRecord`; HealthRecord `prescriptionMedicines` |
| `src/lib/ai/extract-prescription.ts` | `extractMemberPrescription`, `renderPrescriptionPages`, `getLocalPrescriptionDate`, `isValidPrescriptionDate`, `isPrescriptionPdf`, `ReviewedPrescription`, `ReviewedPrescriptionMedicine`, `PrescriptionCourseType`; image URL cleanup and legacy PDF recognition |
| `src/app/api/extract/prescription/route.ts` | New `POST` for authorized page extraction using `callGemini`, structured response and quota handling |
| `src/app/api/members/[id]/medicines/route.ts` | New `GET`, `POST`, `PATCH`, `DELETE`, `savePrescriptionSchema`, `changeMedicineStatus` for member-scoped medicine management |
| `src/app/(app)/family/[memberId]/member-medicines.tsx` | New `MemberMedicines`, `createPrescriptionReview`, `uploadPrescription`, `updateReviewedMedicine`, `saveReviewedPrescription`, `changeMedicineStatus`; review, lists, and strip scanner link |
| `src/app/(app)/family/[memberId]/page.tsx` | `OwnedMemberDetail` integrates the medicines panel and refreshes visit history after changes |
| `src/app/(app)/family/[memberId]/shared-member-profile.tsx` | `SharedMemberProfile` integrates role-aware medicines panel and record refresh |

- Status: Version 0.1.0. Prisma Client generation passed. `npm run typecheck` passed. Ready for `npx prisma db push` and testing. No Neon schema push, reset, or data changes were performed. Live browser PDF rendering, Gemini extraction and Neon persistence are pending. Legacy sync, local storage and general record detail screens were outside the requested scan scope, so their integration with these server-backed medicines needs verification during deployment testing.
- Next steps: Run `npx prisma db push` to sync the additive schema to Neon, deploy to Vercel, and test uploading a JPG/PNG prescription and a multi-page PDF. Verify the review step, missing dates, empty extraction, manual entry, saved visit history, long-term stopping and deletion, collapsed short-term visits, and OWNER/EDITOR/VIEWER access with separate accounts.

## Release 4 Original Medical Files and Scan / Diagnostic Reports (version 0.1.0)

- Installed `uploadthing` 7.7.4 and `@uploadthing/react` 7.3.3. The UploadThing route reads the server-side `UPLOADTHING_TOKEN` through the SDK. The route accepts one original PDF up to 16 MB or one image up to 8 MB. Upload initiation checks the Auth.js session and returns 401 for unauthenticated requests. The file router middleware checks `getMemberAccessRole` and allows OWNER and EDITOR uploads, with 403 for VIEWER or inaccessible members. UploadThing verifies its own callback signatures. The upload callback signs the file metadata for the authenticated uploader, member and intended HealthRecord ID. Save routes validate this receipt before persisting it.
- Lab Report and Prescription review saves now upload the original file to UploadThing and persist the four attachment fields on the existing HealthRecord. Lab biomarker rows still save in the existing transaction, and the owner's existing local record flow and automatic vital extraction are retained. Prescription saves still create the reviewed medicines and visit record together. Manual medicine entry does not require an attachment. The current review retains completed upload metadata for save retries.
- Lab Insights now offers **Lab Blood/Urine Report** and **Scan / Diagnostic Report (USG, ECG, Echo, X-Ray)**. Owned and Co-Manager profiles open the same mode selector with their member preselected. The diagnostic flow reuses the existing PDF page renderer, or compresses a single image, and submits each page to the member-authorized Gemini extraction route using the configured live vision models. It merges printed report type, date, facility, key findings and impression for an editable review. Supported report types include Ultrasound, ECG, Echocardiogram, X-Ray, CT/MRI and Other diagnostic report. Missing dates require entry in review. The existing PDF page limit is retained, with the full original PDF stored. Diagnostic records use the compatible HealthRecord type `other`, a `diagnostic_report` tag and structured `diagnostic_report_v1` notes so existing record type consumers remain compatible. Diagnostic report saves do not create biomarker rows.
- Owned and shared member profiles show Records & Timeline with the report type badge, date, report findings/impression, and **View Original File** when a file URL is present. The button opens a new tab with `rel="noopener noreferrer"`. The record GET route checks active member access before redirecting to a five-minute signed UploadThing URL. OWNER, EDITOR and VIEWER can view the file. Owners and Co-Managers can delete records, with `UTApi.deleteFiles` removing the stored original and the record attachment fields cleared after successful storage deletion. Owned member deletion also removes associated UploadThing files. The owner timeline uses server attachment values and filters server-deleted record IDs out of the local cache display.
- Storage access configuration: medical uploads originally requested UploadThing's private ACL. The free plan rejected that setting, so the user approved public-read storage in the ingest 400 fix below. New uploads use the app's default public-read ACL. Anyone with the direct file URL can access the original. See [UploadThing access controls](https://docs.uploadthing.com/concepts/regions-acl).
- Database changes are additive. `HealthRecord` gains four nullable String fields: `fileUrl`, `fileKey`, `fileName`, and `fileMimeType`. Existing records remain readable with null attachment fields, and the existing HealthRecord, BiomarkerReading, Medicine and MemberAccess relationships are preserved.

| File | New or modified functions, routes, schema and UI |
| --- | --- |
| `package.json`, `package-lock.json` | UploadThing SDK and React dependency installation |
| `prisma/schema.prisma` | HealthRecord `fileUrl`, `fileKey`, `fileName`, `fileMimeType` |
| `src/app/api/uploadthing/core.ts`, `route.ts` | `medicalFileRouter.medicalReport`, authenticated middleware, storage callback, `GET` and `POST` at /api/uploadthing |
| `src/app/api/uploadthing/medical-file.ts` | `uploadedMedicalFileSchema`, `createMedicalFileReceipt`, `verifyMedicalFileReceipt`, `getMedicalFileViewUrl`, `deleteMedicalFiles` |
| `src/app/api/lab-insights/save/route.ts` | `POST` validates and persists the original file with the reviewed lab report and BiomarkerReading rows |
| `src/app/api/lab-insights/diagnostic/route.ts`, `diagnostic-report.ts` | `POST` at /api/lab-insights/diagnostic, diagnostic extraction prompt, report types and validation schemas |
| `src/app/api/lab-insights/diagnostic/save/route.ts` | `POST` at /api/lab-insights/diagnostic/save, member-authorized reviewed record persistence |
| `src/app/api/members/[id]/medicines/route.ts` | `POST` and `savePrescriptionSchema` persist the original prescription attachment |
| `src/app/api/members/[id]/records/[recordId]/route.ts` | `GET?original=1` for authenticated original viewing, `DELETE` for storage cleanup |
| `src/app/api/members/[id]/route.ts` | `GET` exposes attachment fields and deleted record IDs, `DELETE` cleans up member originals |
| `src/app/(app)/lab-insights/page.tsx` | `LabInsightsForm`, `saveReviewedReport`, upload mode selector |
| `src/app/(app)/lab-insights/upload-original-file.ts` | `validateMedicalFile`, `uploadOriginalMedicalFile`, shared `compressDataUrl` |
| `src/app/(app)/lab-insights/diagnostic-report-upload.tsx` | `DiagnosticReportUpload`, `readDiagnosticReport`, `extractDiagnosticPage`, `saveDiagnosticReport` |
| `src/app/(app)/family/use-member-access.ts` | `MemberHealthRecord` attachment metadata and deleted record IDs |
| `src/app/(app)/family/[memberId]/page.tsx`, `shared-member-profile.tsx` | `OwnedMemberDetail`, `SharedMemberProfile` report upload and Records & Timeline integration |
| `src/app/(app)/family/[memberId]/member-record-card.tsx` | `MemberRecordCard`, `readDiagnosticDetails`, `changeRecord`, type badges and original-file viewing |
| `src/app/(app)/family/[memberId]/member-medicines.tsx` | `uploadPrescription`, `saveReviewedPrescription` retain and upload the original file |

- Status: Version 0.1.0, Release 4 implemented. `npx prisma generate` succeeded. `npm run typecheck` passed after resolving the initial TypeScript errors. Ready for `npx prisma db push` and testing. The first npm installation attempt failed with registry DNS networking restrictions; the authorized network retry succeeded. npm reported 67 dependency audit findings (1 low, 29 moderate, 33 high, 4 critical). No database schema push, destructive database operation or environment file edit was performed.
- Scope and verification: Live UploadThing upload, callback, private-file access, deletion, Gemini extraction, browser and Neon tests remain pending. The existing Gemini model configuration was reused. Legacy general record pages and the sync implementation are outside the authorized scan scope. Their deletion paths and cross-device cache behavior still need integration verification. If a storage upload completes but its unsaved review is abandoned, the uploaded file can remain unreferenced and may need storage cleanup.
- Next steps: Run `npx prisma db push` to sync the additive fields to Neon. Enable the private ACL override in UploadThing, configure `UPLOADTHING_TOKEN` on Vercel, and deploy. Test a USG or ECG PDF, a Lab PDF and a prescription image/PDF. Verify extraction, edited date/facility/findings/impression, saving, biomarker trends, Home Vitals, medicines, original viewing in a new tab for OWNER/EDITOR/VIEWER, 401 and 403 upload responses, and record deletion and file cleanup. Test on separate accounts and mobile browsers, including a multi-page report and a failed save retry.

## Unified Medical Report Upload (version 0.1.0)

- Lab Insights and the owned/Co-Manager Member Profile now offer a single **+ Upload Report** flow for PDFs and images. Select a writable member first. Gemini examines each page for both lab biomarkers and written imaging, cardiac, eye and other diagnostic sections. The extraction response contains normalized `biomarkers`, report date and lab name, and `diagnosticSections`. Pure lab reports have an empty diagnostic array, pure diagnostic reports have an empty biomarker array, and combined checkups can have both. Existing lab marker explanations and longitudinal insights are retained.
- The scoped PDF renderer processes the complete document with PDF.js and caps concurrent Gemini page requests at three. Page results are combined in document order. Diagnostic continuations are merged when explicitly identified and matched to an adjacent examination, and distinct examinations are retained for review. A failed extraction page is flagged in the review. Gemini complete-response checking reduces silent truncation of dense mixed pages.
- The same Review Report screen includes **Lab Markers Found** and **Diagnostic / Scan Reports Found** wherever present, with editable dates, lab/facility names, marker names, results, units, report types, findings and impressions. Supported diagnostic types include Ultrasound, ECG, Echocardiogram, X-Ray, CT/MRI, Eye Checkup and Other diagnostic report. The user can remove diagnostic sections or omit the lab section from a mixed review.
- The original is uploaded once through the existing private UploadThing flow. The authenticated combined save endpoint verifies the signed upload receipt against the first record ID, then transactionally saves the lab HealthRecord and BiomarkerReading rows when markers exist plus one HealthRecord per confirmed diagnostic section. All saved records share `fileUrl`, `fileKey`, `fileName`, and `fileMimeType`. Stable record IDs and cached upload metadata support save retries. The owner's local lab cache and automatic vital extraction run after the server save succeeds.
- Records & Timeline continues to display separate report cards with **View Original File**, which opens the same uploaded PDF or image through the member-authorized original-file route. Record deletion checks for every other HealthRecord referencing the file key in Neon before deleting it through the existing UploadThing UTApi helper. The deleted record's attachment fields are cleared, and whole-member deletion also deduplicates keys and checks remaining record references. Deletion runs in a serializable transaction. Member upload, extraction, save and record deletion are restricted to OWNER/EDITOR access through the existing authorization checks. Member profile deletion retains its owner-only authorization.
- No Prisma schema or environment file changes were needed, and no live Neon data or UploadThing files were changed during implementation.

| File | Modified functions / UI |
| --- | --- |
| `src/lib/ai/gemini.ts` | `callGemini` supports complete-response enforcement and reads non-thought text parts |
| `src/app/api/lab-insights/route.ts` | `POST`, `COMBINED_REPORT_SYSTEM`: combined extraction, normalized biomarkers and diagnostic sections |
| `src/app/api/lab-insights/save/route.ts` | `POST`, `saveCombinedReportSchema`: transactional multi-record save, receipt verification and stable IDs |
| `src/app/api/lab-insights/diagnostic/diagnostic-report.ts` | `DIAGNOSTIC_REPORT_TYPES`, `diagnosticReportSchema`, `extractedDiagnosticReportSchema`: Eye Checkup and continuation metadata |
| `src/app/api/lab-insights/diagnostic/route.ts` | Legacy diagnostic extraction prompt recognizes Eye Checkup |
| `src/app/api/members/[id]/records/[recordId]/route.ts` | `DELETE`: shared file-key reference check before storage deletion |
| `src/app/api/members/[id]/route.ts` | `DELETE`: deduplicated attachment cleanup and remaining-reference checks |
| `src/app/(app)/lab-insights/page.tsx` | `LabInsightsForm`, `initializeCombinedReview`, `handleUpload`, `analyzeImageReport`, `analyzePdfReport`, `saveReviewedReport`, `resetAll`: unified upload, combined review and save |
| `src/app/(app)/lab-insights/render-report-pages.ts` | `renderCombinedReportPages`: complete PDF rendering |
| `src/app/(app)/lab-insights/diagnostic-report-upload.tsx` | `createDiagnosticReview`, `DiagnosticSectionsReview`: editable diagnostic sections alongside lab markers |
| `src/app/(app)/family/[memberId]/page.tsx`, `shared-member-profile.tsx` | `OwnedMemberDetail`, `SharedMemberProfile`: unified Upload Report action |
| `src/app/(app)/family/[memberId]/member-record-card.tsx` | `MemberRecordCard`, `changeRecord`: confirmation text reflects shared-file deletion |

- Status: Version 0.1.0. `npm run typecheck` passed, including the final verification after the full-document PDF renderer was added. Ready to push and test with a combined checkup PDF. Live browser PDF worker loading, Gemini, Neon and UploadThing integration remain to be verified. Legacy general record routes and sync paths were outside the authorized scan scope.
- Next steps: Push to GitHub/Vercel, then test uploading a combined master health checkup PDF, pure USG/ECG PDF, and pure lab PDF (plus an image). Verify both review sections, edits, multiple diagnostic records, lab trends, a single shared file key and original-file viewing. Delete one record from a combined upload and verify the other originals still open, then delete its last referencing record and verify storage cleanup. Test OWNER/EDITOR upload/save/delete, VIEWER read-only access and save retries on separate accounts.


## Same-day report overlap and smart upsert (version 0.1.0)

- Added same-day duplicate and overlap detection and smart upsert for interim vs. final lab and diagnostic reports. The review checks Neon for the selected member and each reviewed report date, shows overlap counts and existing marker values, and offers Update existing & add new (Recommended) or Skip existing, only add new markers. The choice applies to diagnostics as well. The preview refreshes when dates, marker names or diagnostic types change.
- The combined save and legacy diagnostic save routes enforce OWNER/EDITOR access, verify upload receipts and recheck overlaps inside serializable transactions. Biomarkers match case-insensitively by canonical name and the existing UTC calendar-day convention. New markers are inserted, matching rows are updated in place with the reviewed values and new lab record ID, or left untouched in skip mode. Previous source lab records and their original attachments remain available. A fully skipped lab section creates no new lab record. Repeated canonical marker names in one upload use the final reviewed occurrence. Trend history selects the newest stored reading per marker/day for legacy duplicates without deleting historical rows.
- Diagnostics match on member, date and report type. Update mode changes the existing record's findings, impression and file metadata. Multiple sections of the same diagnostic type and date in a single upload combine their findings and impressions. Replaced original file keys are checked globally for remaining HealthRecord references after the save commits before storage cleanup. Existing shared originals remain available to other record cards. As with abandoned review uploads, an original uploaded for an entirely skipped report may remain unreferenced. Save responses and the review confirmation show the total added, updated and skipped marker/diagnostic counts. Only newly added lab markers feed the existing automatic vital extraction.
- No Prisma schema or environment changes were required.

| File | New or modified API routes, functions and UI |
| --- | --- |
| `src/app/api/lab-insights/check-duplicates/route.ts` | New authenticated `POST /api/lab-insights/check-duplicates` returns existing canonical marker values and diagnostic report types for the requested member/date |
| `src/lib/lab/overlap.ts` | `sameDayCheckSchema`, `duplicateModeSchema`, `SameDayCheck`, `SameDayDuplicates`, `ReportSaveSummary` |
| `src/lib/lab/same-day-reports.ts` | `findSameDayDuplicates`, `getReportDayRange`, `uniqueReviewedBiomarkers`, `upsertBiomarkerReadingsForDate`, `upsertDiagnosticReportForDate`, `deleteUnreferencedReportFiles` |
| `src/app/api/lab-insights/save/route.ts` | `POST /api/lab-insights/save`, `saveCombinedReportSchema`: smart upsert, duplicate mode, counts and actual saved record IDs |
| `src/app/api/lab-insights/diagnostic/save/route.ts` | `POST /api/lab-insights/diagnostic/save`, `saveDiagnosticReportSchema`: same-day diagnostic update/skip and shared-file cleanup |
| `src/app/api/lab-insights/trends/route.ts` | `loadMemberTrendHistory`: one reading per canonical marker and UTC date for charts and AI history |
| `src/app/(app)/lab-insights/page.tsx` | `LabInsightsForm`, `saveReviewedReport`, `resetAll`: overlap preview, mode selector, save summary, local cache refresh and new-only automatic vitals |

- Status: Version 0.1.0, typecheck passing, ready to push and test. Final `npm run typecheck` completed with exit code 0. Live Neon, browser, Gemini and UploadThing integration testing is pending.
- Next steps: Push to GitHub/Vercel and test an interim report with five biomarkers followed by a final report with ten on the same date. Verify five updated and five added in Update mode, five skipped and five added in Skip mode on a separate equivalent member/date, ten trend points across the ten distinct markers with one per marker for that date, and unchanged readings on other dates. Repeat with diagnostic and combined reports, verify current file viewing and shared-file safety, and test OWNER/EDITOR/VIEWER access and save retries.

## Multi-page report extraction and audit trail (version 0.1.0)

- PDF extraction now sends two numbered rendered images in each sequential Gemini request, with a final single-page request when needed. The extraction API returns each original page's result separately. The client automatically retries outstanding pages up to three attempts on 429, transient server/network failures, and missing or invalid results using exponential backoff and available Retry-After guidance. The existing app quota and MemberAccess checks remain in place. Cover sheets, receipts, disclaimers and blank pages with no medical findings return empty arrays. Raw ECG waveforms without typed interpretation or metrics request the impression “Raw ECG tracing detected without typed interpretation — please consult a cardiologist”.
- Review retains rendered page images and successful page results, lists the exact 1-based failed page numbers and provides **Retry Failed Pages**. Retries submit only failed pages and reuse rendered images when available. Newly extracted markers and diagnostic continuations merge into the review while retaining user corrections. An amber warning explains that the full original file will remain attached when saving a partial extraction. Users can save available findings or save the original file alone, including when all pages fail.
- The additive nullable `HealthRecord.extractionMeta Json?` field stores `{ totalPages, extractedPages, noMedicalDataPages, failedPages, status: "complete" | "partial" }`. The audit covers the complete original file and is transactionally persisted with each saved lab or diagnostic record and attachment-only record. Same-day Update/Skip behavior and UploadThing receipt verification are retained. Completely skipped partial uploads retain their original file through an attachment-only record. Skipped existing diagnostic records retain their own original-file audit. Older records with null metadata display normally.
- Owned and shared member Records & Timeline cards display an amber **⚠️ Partial read: Pages X, Y not extracted** badge or a subtle **✓ All N pages read** indicator next to View Original File. Pages with no medical data are also identified. A member-authorized audit lookup under Lab Insights supplies the metadata within the requested scan scope.

| File | New or modified schema, functions and UI |
| --- | --- |
| `prisma/schema.prisma` | Added nullable HealthRecord `extractionMeta Json?` |
| `src/lib/ai/gemini.ts` | `GeminiRequestError`, `callGemini` preserve upstream 429 status and retry guidance |
| `src/app/api/lab-insights/route.ts` | `POST`, `COMBINED_REPORT_SYSTEM`, `extractReportPageBatch`, `normalizeExtractedPage`, `reportPageBatchSchema` |
| `src/app/api/lab-insights/extraction-meta.ts` | `extractionMetaSchema`, `ExtractionMeta` validate the complete page partition and status |
| `src/app/api/lab-insights/extraction-meta/route.ts` | Member-authorized `GET` returns per-record audit metadata |
| `src/app/api/lab-insights/save/route.ts` | `saveCombinedReportSchema`, `POST` persist audit metadata, reviewed findings and attachment-only records |
| `src/app/api/lab-insights/diagnostic/route.ts`, `diagnostic/save/route.ts` | Legacy ECG prompt and audit cleanup when replacing an original file |
| `src/app/(app)/lab-insights/render-report-pages.ts` | `RenderedReportPage`, `renderCombinedReportPages` support independent page-render failures and targeted rendering retries |
| `src/app/(app)/lab-insights/page.tsx` | `extractReportPagesWithRetry`, `buildExtractionMeta`, `aggregateReportPages`, `readReportPages`, `retryFailedPages`, `mergeRetriedReview`, `saveReviewedReport`, Review and attachment-only save UI |
| `src/app/(app)/family/use-member-access.ts`, `[memberId]/member-record-card.tsx` | `MemberHealthRecord`, `useAccessibleMember`, `MemberRecordCard` retrieve and display page audit metadata for every permitted member access role |

- Status: Version 0.1.0. Prisma Client generation passed. Typecheck passing, ready for `npx prisma db push` and testing. No Neon schema push, reset or environment file edit was performed. Live Gemini, PDF browser rendering, Neon and UploadThing integration remain to be tested.
- Next steps: Run `npx prisma db push` to sync the additive field to Neon, deploy to Vercel, and test a multi-page PDF containing lab tables, diagnostic sections, a cover sheet, raw ECG and failed pages. Verify rate-limit recovery, targeted retries, partial and attachment-only saves, same-day overlap modes, and the Timeline audit and original-file link for OWNER/EDITOR/VIEWER. Then add diagnostic HealthRecord summaries into AI Trend & Correlation.

## Fail-forward PDF extraction timeouts (version 0.1.0)

- Each browser PDF page has a 15-second `Promise.race` deadline covering page loading and rendering. A stalled render is cancelled, the exact original 1-based page is recorded with reason “Render timed out”, and the renderer continues to the next page. PDF opening is also bounded to 15 seconds. Worker destruction starts asynchronously so a stuck cleanup cannot prevent review of the remaining results.
- Each sequential extraction batch now shares a 35-second AbortController deadline across its initial fetch, response body and retry. Timeout/abort or upstream 408/504 marks the outstanding original page numbers “Request timed out” and immediately advances to the next batch. Automatic 429, transient and missing-result retries are capped at one retry after 2.5 seconds, within the same batch deadline. The optional holistic summary and duplicate preview also have bounded requests, so review and Save can recover from stalled requests.
- `callGemini` now applies a 15-second `AbortSignal.timeout` to each upstream fetch and returns 504 immediately on timeouts. The interactive Lab Insights API limits model/key fallback to two attempts for other errors and returns 429 directly to the browser, which owns the single short retry. Existing app quota and member permission checks remain in place.
- Review progress names the actual page being rendered or batch being extracted, including nonconsecutive retry pages. The amber partial-read warning displays individual failure reasons. The existing numeric `extractionMeta.failedPages` contract remains compatible; an optional `failedPageReasons` JSON map stores the reasons for the pages still missing. Successful targeted retries clear those reasons when the audit is rebuilt. The existing original-file attachment and duplicate upsert save paths continue to support partial and attachment-only saves.

| File | Modified functions and types |
| --- | --- |
| `src/app/(app)/lab-insights/render-report-pages.ts` | `renderReportPageWithTimeout`, `renderCombinedReportPages`, page progress and failure callbacks |
| `src/app/(app)/lab-insights/page.tsx` | `extractReportPagesWithRetry`, `buildExtractionMeta`, `analyzePdfReport`, `analyzeImageReport`, `readReportPages`, `retryFailedPages`, duplicate-preview effect and progress/failed-page warning UI |
| `src/app/api/lab-insights/extraction-meta.ts` | `extractionMetaSchema`, `pageFailureReasonSchema`, `PageFailureReason`; optional validated failure-reason map compatible with existing records |
| `src/app/api/lab-insights/route.ts` | `POST`, `extractReportPageBatch`, `generateHolisticSummary`, `generateTrendSummary` pass bounded Gemini options; batch API reports upstream timeouts |
| `src/lib/ai/gemini.ts` | `callGemini`, `GeminiOptions` enforce upstream fetch timeout and the Lab Insights fallback cap |

- Status: Version 0.1.0. Typecheck passing, ready to push and re-test the multi-page PDF. Mock checks with accelerated timers passed for stalled PDF page rendering/loading, continued rendering, worker teardown, batch timeout and fail-forward behavior, single 429 retry, targeted retry, metadata compatibility, and Gemini timeout/fallback caps. Live PDF/Gemini/Vercel testing remains pending. No Prisma schema or environment file edit or database change was required for this update.
- Next steps: Push to GitHub/Vercel and test the PDF that previously hung on Page 2. Verify the progress label, subsequent pages, exact timeout reasons, Retry Failed Pages, partial and attachment-only saves, and persisted Timeline audit. Then add **Retry Missing Pages** on saved partial records in Timeline.

## Hybrid Text-First + Image-Fallback PDF extraction (version 0.1.0)

- Lab Insights now reads each PDF page's text layer with PDF.js, groups nearby Y coordinates into rows and sorts items by X coordinate within each row to preserve laboratory table order. Pages with at least 80 trimmed characters are submitted as text in sequential batches of up to four pages. Text-poor and scanned pages are rendered individually at approximately 1.5 scale with JPEG quality 0.75, with an encoded image limit of 1.9 MB. Standalone JPG/PNG uploads use the single-image path.
- The authenticated extraction endpoint accepts numbered `pagesText` entries and `images` entries, as well as legacy `pages`, single `image` and `text` input. Gemini Flash-Lite handles text first and Gemini Flash handles images first using the existing model lists. Each response preserves the original page numbers. The route exports `maxDuration = 60`. The Gemini helper now allows 35 seconds per upstream request, with Lab Insights' total model/key attempt budget capped at 45 seconds and a 65-second browser deadline per extraction attempt.
- Requests are sent sequentially with a 2-second pause between batches and before the holistic summary. A batch receiving 429 waits 8 seconds and retries once. Any pages still missing are recorded in `failedPages` and extraction continues. Transient failures and incomplete results retain one retry after 2 seconds. The inspected route and imported quota helper have a monthly AI quota of 300 and no internal per-minute limit. Existing member permissions, quota overrides, targeted retries using cached page data, partial report and attachment-only saves all continue to use the existing flow.

| File | New or modified functions and configuration |
| --- | --- |
| `src/app/(app)/lab-insights/render-report-pages.ts` | `extractReportPageText`, `prepareReportPageWithTimeout`, `prepareCombinedReportPages`, `PreparedReportPage` |
| `src/app/(app)/lab-insights/page.tsx` | `createReportPageBatches`, `createReportPagePayload`, `waitForReportRequestDelay`, `extractReportPagesWithRetry`, `analyzeImageReport`, `analyzePdfReport`, `readReportPages`, `retryFailedPages`, `handleUpload`, `resetAll` |
| `src/app/api/lab-insights/route.ts` | `maxDuration`, `LAB_GEMINI_OPTIONS`, `POST`, `reportTextPageBatchSchema`, `reportImagePageBatchSchema`, `extractReportPageBatch`, `generateHolisticSummary`, `generateTrendSummary` |
| `src/lib/ai/gemini.ts` | `callGemini`, `GeminiOptions` (35-second request timeout and optional total attempt budget) |

- Status: Version 0.1.0, typecheck passing. `npm run typecheck` passed on the first attempt. Mocked checks passed for text row ordering, the 80-character threshold, image rendering and encoding, four-page batching, the 8-second 429 retry, 2-second pacing, exact failed page numbers, text and image API inputs, and legacy image batches. Ready to push and re-test the multi-page PDF on Vercel. Live browser, Gemini and Vercel verification is pending.
- Next steps: Push to GitHub/Vercel, test the previously failing multi-page PDF again, including mixed text and scanned pages, single JPG/PNG upload, partial-save and targeted retry behavior, then add **Retry Missing Pages** from Timeline if still needed.

## UploadThing CSP, Save errors and batch pacing (version 0.1.0)

- Added `https://*.uploadthing.com`, `https://*.ingest.uploadthing.com`, `https://utfs.io` and `https://*.ufs.sh` to the CSP `connect-src` allowlist. The file-viewing domains are allowed by the existing HTTPS image policy and the new explicit `frame-src` policy.
- Fixed the empty Save error banner. Validation, UploadThing and Save API failures display a readable message in the Save card until the next save attempt or report reset. Empty or missing error messages fall back to "Failed to save report. Try again." Non-JSON API error responses also use this fallback.
- Increased the sequential PDF extraction batch delay and the pause before the holistic summary from 2 to 3.5 seconds. The existing 8-second rate-limit retry and 2-second transient retry intervals are preserved.

| File | Change |
| --- | --- |
| `src/middleware.ts` | UploadThing CSP connection and frame allowances |
| `src/app/(app)/lab-insights/page.tsx` | Persistent Save error banner, error fallback and 3.5-second request pacing |
| `PROJECT_CONTEXT.md` | This handoff |

- Status: Version 0.1.0, typecheck passing. `npm run typecheck` passed on the first attempt. Ready to push and test the full UploadThing and Neon save flow on Vercel. Live upload, save, extraction pacing and original-file viewing remain to be verified.
- Next steps: Push to GitHub/Vercel, test uploading and saving `report2.pdf`, check for 429 retries, and verify **View Original File** opens the saved PDF.

## UploadThing ingest 400 fix and Gemini key configuration (version 0.1.0)

- Confirmed the root cause from the actual ingest response supplied by the user. The UploadThing app is on the free plan, while `src/app/api/uploadthing/core.ts` previously specified `acl: "private"` for PDFs and images. The ingest service returned "Private files are not allowed for free apps. Upgrade your app to a paid tier to enable private files." Private files require a paid plan per [UploadThing's ACL documentation](https://docs.uploadthing.com/concepts/regions-acl).
- The user explicitly chose public-read storage. Removed both per-route private ACL overrides from `core.ts`, allowing PDFs and images to inherit the free plan's default public-read ACL. Anyone with a direct uploaded file URL can read the original medical file.
- The original browser file already reaches the standard `@uploadthing/react` `uploadFiles` helper, which handles the multipart upload and signed request. Added an explanatory comment and error handling that includes the SDK message and any readable ingest response in the persistent Save error banner. The route's Auth.js and MemberAccess checks and receipt callback continue to protect the upload flow.
- Gemini reads `GOOGLE_AI_API_KEY`, `GOOGLE_AI_API_KEY_2`, `GOOGLE_AI_API_KEY_3` and additional numbered keys through `GOOGLE_AI_API_KEY_11`. It also supports `GOOGLE_AI_API_KEY_PAID`, which takes priority when configured. The key names were verified in `src/lib/ai/gemini.ts` and documented above.

| File | Change |
| --- | --- |
| `src/app/api/uploadthing/core.ts` | Removed private ACL overrides for PDF and image uploads to fix the free-plan ingest rejection |
| `src/app/(app)/lab-insights/upload-original-file.ts` | Original-file upload protocol comment and readable SDK/ingest errors |
| `PROJECT_CONTEXT.md` | Confirmed root cause and Gemini environment variable names |

- Status: Version 0.1.0. Public-read ACL fix applied. `npm run typecheck` passed on the first attempt after the ACL change. Ready to push and test Save. Live UploadThing upload and Neon save are pending verification.
- Next steps: Push to GitHub/Vercel, then test saving `report2.pdf` and opening its original file.

## Comprehensive AI Trend & Correlation (Step 1, version 0.1.0)

- Upgraded `POST /api/lab-insights/trends` to synthesize laboratory biomarkers, the latest 10 saved diagnostic reports (including USG, Echo, ECG and X-Ray findings and impressions), 90 days of Home Vitals, and active long-term medicines. Diagnostic fields are extracted from the existing structured HealthRecord notes. Raw notes, OCR, original file contents and attachment URLs are excluded from the Gemini context.
- Home Vitals are summarized by compatible measurement type and unit with the latest value/date, first date, count, minimum, maximum and average. BP systolic and diastolic and fasting, post-meal and random sugar are tracked separately. Medicine context includes name and dosage for active, non-deleted long-term courses.
- The Gemini prompt requests evidence-based correlations across the available sources and comparisons of multiple diagnostic reports of the same type over time. It accounts for missing sources and distinguishes observed associations from causation. Members with only labs, scans, vitals or active medicines can generate analysis. The existing summary JSON format and OWNER/EDITOR generation permissions are retained.
- The cached TrendInsight fingerprint includes all supplied clinical context. Existing lab-only caches become stale and the refresh action upserts the comprehensive analysis after rechecking permissions and clinical history. GET returns a clinical-data availability flag, allowing the shared profile AI Clinical Summary to display even with zero lab biomarkers. Viewers can read cached insights.
- The profile summary subtitle now reads **Labs, Scans, Home Vitals & Active Medicines**. Refresh keeps the previous summary visible until the new result arrives, and the stale notice covers changes to any supplied clinical data.

| File | New or modified functions and UI |
| --- | --- |
| `src/app/api/lab-insights/trends/route.ts` | `buildComprehensiveMemberContext`, `summarizeDiagnosticReport`, `summarizeRecentHomeVitals`, `hasClinicalData`, `hashMemberClinicalHistory`, `buildMemberTrendResponse`, `GET`, `POST`, `trendSystemInstruction` |
| `src/app/(app)/lab-insights/trends-and-ai-insights.tsx` | `MemberBiomarkerInsights`, `analyzeMemberTrends`, `ClinicalSummaryCard`, `MemberClinicalTrendData` |

- Status: Version 0.1.0, typecheck passing, ready for Step 2. `npm run typecheck` passed on the first attempt. Live Neon, Gemini and browser testing remain pending.
- Next steps: Implement **Retry Missing Pages** on partial Timeline records.

## Retry Missing Pages from Records & Timeline (Step 2, version 0.1.0)

- Added **Retry Missing Pages (X, Y)** to saved partial PDF cards in owned and shared member profiles. The action is available to OWNER and EDITOR users when the original PDF and a valid partial-read audit are present. Viewers can still view the original file and audit. Images, missing originals and completed reports have no retry button.
- The new authenticated PDF stream endpoint checks member access for OWNER, EDITOR and VIEWER, verifies the active record belongs to the member, validates the stored UploadThing HTTPS hostname and each redirect, and streams the PDF through the app origin with private, no-store headers. Browser PDF.js can read the original without an UploadThing CORS request.
- The retry dialog downloads the saved PDF, verifies its page count against the saved audit, and prepares only the failed original page numbers using the Hybrid Text-First + Image-Fallback extractor. Upload and Timeline retry share the same text batching, image fallback, pacing, timeout and missing-page retry logic. The dialog shows progress, recovered markers and diagnostic sections for review, pages with no medical data and any remaining failures, including their reasons.
- A member-authorized retry-save endpoint rechecks OWNER/EDITOR access, original identity and the saved audit in a serializable Neon transaction. It uses the existing same-day biomarker and diagnostic upsert helpers. It extends compatible same-file lab notes, creates a linked record for newly discovered lab/diagnostic sections where necessary, merges diagnostic findings and impressions, preserves other original attachments, and allows existing lab values to be kept or updated. No duplicate trend points are introduced by the same-day upsert.
- Successful retries move pages into extracted or no-medical-data categories, retain failures with reasons, and mark the audit complete when no pages remain. Valid audits for active cards referencing the same PDF are reconciled without regressing successful pages. The original file stays attached, with no new UploadThing upload required. Conflicting or stale reviews require a Timeline reload. Successful saves update existing owner cache entries and reload the member profile, including its clinical trend data.

| File | New or modified API routes, functions and UI |
| --- | --- |
| `src/app/api/members/[id]/records/[recordId]/file/route.ts` | New authenticated `GET`, `fetchSavedPdf`, `isUploadThingFileUrl` |
| `src/app/api/members/[id]/records/[recordId]/retry-pages/route.ts` | New `POST`, `retryMissingPagesSchema`, `readStoredLabNotes`, `readStoredDiagnosticReport`, `mergeDiagnosticFindings` |
| `src/app/api/lab-insights/extraction-meta.ts` | `mergeRetriedExtractionMeta` preserves page history and combines retry results |
| `src/app/(app)/lab-insights/report-page-extraction.ts` | Shared `createReportPageBatches`, `extractReportPagesWithRetry`, `extractPreparedReportPages`, `buildExtractionMeta`, `aggregateReportPages` and related helpers moved from the upload page |
| `src/app/(app)/lab-insights/page.tsx` | `readReportPages` uses the shared extraction helpers for upload and preview retries |
| `src/app/(app)/lab-insights/render-report-pages.ts` | `prepareCombinedReportPages` supports an expected original PDF page count in addition to targeted page numbers |
| `src/app/(app)/family/[memberId]/member-record-card.tsx` | `MemberRecordCard` validates the audit and displays the PDF-only, role-gated retry action |
| `src/app/(app)/family/[memberId]/retry-missing-pages-dialog.tsx` | `RetryMissingPagesDialog`, `downloadSavedPdf`, `retryMissingPages`, `saveRecoveredPages`, editable review and audit progress |

- Status: Version 0.1.0, typecheck passing, ready to deploy to Vercel. Inline smoke checks passed for nonconsecutive target-page batching, missing-only request retries, image fallback, partial and complete audit transitions, preservation of previously successful pages, and mocked save behavior for Viewer denial, existing lab/diagnostic merges, shared-file audit updates and stale-save rejection. No schema change, environment change, live Neon write or UploadThing deletion was performed. Live PDF streaming, Gemini extraction and browser/Neon integration remain pending.
- Next steps: Push to GitHub/Vercel, then test **Refresh AI Analysis** and **Retry Missing Pages** on the live app. Verify OWNER/EDITOR/VIEWER eligibility, a saved partial PDF with mixed text/image pages, inspection and saving of recovered findings, page-audit completion, still-failing pages, and the absence of duplicate chart points.

## Pass 1 UX: Member Profile (version 0.1.0)

- Reorganized owned and shared Member Profiles into four mobile-friendly sections: **Insights** (default), **Vitals**, **Medicines**, and **Records**. Existing clinical summary, panel overview, biomarker priorities, vital trends, medicine management, record search, original-file viewing and missing-page retries are retained in their respective sections. Sections remain mounted when switching to preserve in-progress work.
- Compacted the profile header with wrapping upload/log actions and compact Share, Doctor Link, Export and Edit controls where existing permissions allow. Identity shows the full member name, Owner or shared access role, blood group and record count. VIEWER users retain read-only access and Share remains owner-only.
- Constrained the main app shell and profiles with `max-w-5xl mx-auto`. Removed the overlapping floating **Scan a document** pill; existing bottom navigation Scan access remains available.
- Modified paths: `src/app/(app)/layout.tsx`, `src/app/(app)/family/[memberId]/page.tsx`, `src/app/(app)/family/[memberId]/shared-member-profile.tsx`, `src/app/(app)/family/[memberId]/member-profile-tabs.tsx` (new), `src/app/(app)/family/[memberId]/home-vitals.tsx`, `src/app/(app)/family/[memberId]/share-profile-dialog.tsx`, and `PROJECT_CONTEXT.md`.
- Current version/status: Version 0.1.0. Typecheck passing, ready for Pass 2. Browser visual and live integration checks remain pending. No schema, environment or data changes.
- Next steps: **Run Pass 2: Home Screen Redesign**.

## Pass 2 UX: Care Circle Command Center (version 0.1.0)

- Redesigned Home into the Care Circle Command Center with a compact greeting, Upload Report and Add Member actions, and existing global search. Removed MediFamily branding, the notification bell, AI Doctor and Lab Insights hero tiles, health tip banner, All Features accordion and the inherited medicine/appointment dashboard widgets.
- Pinned the claimed or owned Self profile under My Profile. Family & Shared with Me uses responsive member cards with avatar, name, relation, shared Co-Manager/View Only badges, latest distinct biomarker status/counts, active long-term medicine count, most recent valid BP or sugar reading and last report date. The cards open the existing default Insights tab of each profile. Unknown biomarker status is presented explicitly.
- Added a conditional Pending actions banner linking eligible Claim Your Profile invites to Family Management and saved partial reports to the relevant member profile for review in Records. The summary endpoint checks authenticated MemberAccess, excludes unresolved roles and soft-deleted health rows, and calculates snapshots within a consistent read transaction. The existing member-list and claim endpoints continue to serve their existing callers.
- Simplified family navigation to Home (Care Circle), Upload Report and More. The More menu includes the signed-in Gmail account, Sign Out, Family Management, Quick Scan Medicine Strip and a link to the existing additional settings/tools page. The dedicated care-home workspace retains its resident and round navigation. Retired tour targets are skipped.

| File | Modified functions and UI |
| --- | --- |
| `src/app/(app)/home/page.tsx` | `HomePage`, `MemberHealthCard`, `SnapshotChip`, `PendingActionsBanner`, `formatReportDate` |
| `src/app/api/members/summary/route.ts` | New authenticated `GET /api/members/summary`, `CareCircleMember`, `formatLatestVital` |
| `src/components/layout/bottom-nav.tsx` | `BottomNav`, `AccountMenu`, `handleSignOut`, three-item family navigation |
| `src/app/(app)/layout.tsx` | `AppTourController` skips retired Home and family navigation targets |
| `PROJECT_CONTEXT.md` | Pass 2 handoff |

- Current version/status: Version 0.1.0, typecheck passing, ready for Pass 3. The first typecheck flagged a nullable MemberAccess role; the summary now excludes unresolved roles before querying health data and the second `npm run typecheck` passed. Live browser, Google OAuth and Neon integration checks remain pending.
- Next steps: **Run Pass 3: Fix `Other (20)` clinical panel grouping.**


## Pass 3: Clinical panel mapping and normalization (version 0.1.0)

- Audited uncategorized `canonicalName` strings using a Node/Prisma transaction set to READ ONLY. The query selected only distinct `canonicalName` strings, with no member identifiers, names, dates or values. Neon returned 357 distinct names, of which 296 previously mapped to Other / Urine / Hormones. The first sandbox connection failed; the authorized network retry succeeded.
- Added Urine Routine & Microscopy, Hormones & Special Tests and Other / Miscellaneous as separate panels. Retaining the eight existing core panels produces **11 panels**, resolving the specification's conflicting 10-panel comment request in favor of the requested separate categories.
- Expanded Indian lab alias and prefix/suffix matching for specimen labels, calculated/assay annotations, common abbreviations and observed OCR misspellings. Covered CBC indices and absolute counts, lipids and ratios, liver enzymes and proteins, kidney/electrolytes, thyroid, iron/vitamins and inflammation. Kept urine context in normalization and checked it before blood panel matching. Meaningful parenthesized qualifiers are preserved. BUN and urea have distinct normalization keys.
- Reclassified the same 357-name snapshot after the change. **287 distinct names moved out of the old catch-all**, reducing miscellaneous from 296 to 9. Final distribution is CBC 118, urine 64, liver 43, lipids 37, kidney/electrolytes 25, vitamins/minerals 21, glycemic 13, thyroid 11, inflammation/autoimmune 9, hormones/special tests 7 and miscellaneous 9.
- Remaining miscellaneous names are `blood`, `others`, `parasite`, `protein`, `p/qrs/t axes`, `pr interval`, `qrs duration`, `qt/qtc interval` and `vent. rate`. Ambiguous specimen-free labels and ECG measurements retain the miscellaneous fallback. Existing database rows were untouched.

| File | Modified helpers and definitions |
| --- | --- |
| `src/lib/lab/normalize.ts` | `MARKER_ALIASES`, `CANONICAL_NAMES`, alias lookup construction, new `stripBiomarkerNameNoise`, `normalizeMarkerName`, `normalizeBiomarkerName` |
| `src/lib/lab/trends.ts` | `clinicalPanelDefinitions`, `getBiomarkerClinicalPanel`, expanded clinical panel names and mapping comments |
| `PROJECT_CONTEXT.md` | Current panel count and Pass 3 handoff |

- Current version/status: Version 0.1.0. Typecheck passing, ready to deploy UX overhaul to Vercel. `npm run typecheck` passed on the first attempt. Inline regression checks passed for specimen prefixes, urine/blood separation, BUN/urea separation, PCT/procalcitonin distinction, thyroid, lipids, liver, vitamins and serum/urine protein classification. Live browser verification remains pending.
- Next steps: **Push to GitHub/Vercel and test the redesigned Home + 4-tab Member Profile + refined clinical panels on mobile and laptop.**

## Member Profile Doctor Visit Brief (version 0.1.0)

- Removed the Doctor Link action from the owned Member Profile and replaced its JSON export with **Export PDF**. Owners, Editors and Viewers can download the jsPDF brief from their profile header. Share and Edit retain their existing permissions.
- The brief includes patient details, active long-term medicines, latest home vitals, flagged labs by clinical panel with previous readings, a compact normal-panel list, the five most recent matching diagnostic reports and the cached AI summary when available. Stale summaries carry a notice. The filename uses the member name and local export date.
- The layout targets one or two pages. Long records continue onto additional pages to preserve clinical text.

| File | Export functions and changes |
| --- | --- |
| `src/app/(app)/family/[memberId]/page.tsx` | `OwnedMemberDetail` replaces `handleDownloadReport` and Doctor Link with `ExportPdfButton` |
| `src/app/(app)/family/[memberId]/shared-member-profile.tsx` | `SharedMemberProfile` exposes the button to Editors and Viewers |
| `src/app/(app)/family/[memberId]/export-pdf-button.tsx` | `ExportPdfButton`, `fetchBriefData`, `downloadDoctorBrief` load current member data and save the PDF |
| `src/lib/export/doctor-brief-pdf.ts` | `classifyBriefMarkers`, `createDoctorBriefPdf`, `ensurePageSpace`, `writeText` and `writeRow` classify, wrap and paginate the brief |
| `src/lib/export/diagnostic-details.ts` and `src/app/(app)/family/[memberId]/member-record-card.tsx` | Extracted `readDiagnosticDetails` for use by both the PDF and Timeline |

- Current status: Version 0.1.0. Typecheck passing on the second run after correcting two field names. PDF smoke checks with sample data passed for an empty profile, a two-page brief and a long impression spanning additional pages. Ready to push and test PDF export.
- Next steps: Push to GitHub/Vercel and test exporting a PDF on mobile and laptop with Owner, Editor and Viewer access. Check the downloaded filename, clinical data and page layout against the profile.

## Step 1. Prescription uploads and specialty filters (version 0.1.0)

- Prescription JPG and PNG photos use Gemini vision. PDFs use the lab report text-first pdfjs helper. Scanned pages and text pages with no detected medicines use rendered JPEGs. The client combines distinct medicines across pages and keeps the first specialty identified beyond Other.
- Review & Edit lets the user change the suggested specialty, doctor, visit date and each medicine's Long-Term or Short-Term course. The original file goes through the existing public-read UploadThing medicalReport route on save. OWNER and EDITOR access is required. The save endpoint verifies the signed receipt and saves fileUrl, fileKey, fileName, fileMimeType and specialty on HealthRecord with the reviewed specialty on each Medicine.
- Medicines and Records show horizontal specialty pills for populated categories on owned and shared profiles. Counts cover medicine rows or records, including legacy untagged rows under All. Badges appear on long-term medicines, short-term visits and record cards.

| File | Fields, routes and functions |
| --- | --- |
| `prisma/schema.prisma` | Added nullable `specialty String?` to Medicine and HealthRecord |
| `src/app/api/extract/prescription/specialties.ts` | New shared `prescriptionSpecialties`, `PrescriptionSpecialty` and `normalizePrescriptionSpecialty` |
| `src/app/api/extract/prescription/route.ts` | `POST /api/extract/prescription` accepts text or image, requests a specialty and sets `maxDuration = 60`. Uses the existing Gemini 3.x lists through `callGemini` in `src/lib/ai/gemini.ts` |
| `src/lib/ai/extract-prescription.ts` | `ReviewedPrescription`, `extractMemberPrescription`, `extractPrescriptionPage` and `mergePrescriptionPage` |
| `src/app/(app)/lab-insights/render-report-pages.ts` | `prepareCombinedReportPages` and `prepareReportPageWithTimeout` support an optional image retry |
| `src/app/api/members/[id]/medicines/route.ts` | `GET` and `POST /api/members/[id]/medicines` return, validate and persist specialty. Save retries compare specialty and signed file metadata |
| `src/app/(app)/family/use-member-access.ts` | `MemberHealthRecord` includes optional specialty |
| `src/app/(app)/family/[memberId]/specialty-filters.tsx` | New `useSpecialtyFilter` and `SpecialtyBadge` |
| `src/app/(app)/family/[memberId]/member-medicines.tsx` | `MemberMedicines` and `createPrescriptionReview` support specialty review, filtering and badges. `saveReviewedPrescription` uses the existing `uploadOriginalMedicalFile` in `src/app/(app)/lab-insights/upload-original-file.ts` |
| `src/app/(app)/family/[memberId]/page.tsx`, `shared-member-profile.tsx`, `member-record-card.tsx` | `OwnedMemberDetail`, `SharedMemberProfile` and `MemberRecordCard` integrate specialty filtering and badges with record search |

- Current status. Version 0.1.0. Typecheck passing, ready for Step 2 Focused PDF Export. `npx prisma generate` and `npm run typecheck` passed on the first attempt. Mocked checks passed for specialty normalization, PDF fallback, page merging and medicine deduplication. Live Gemini, UploadThing and browser checks remain pending.
- Database. **Run `npx prisma db push`** against Neon before deploying to apply the two nullable columns. Only the local Prisma client was regenerated. Existing Neon data was untouched.
- Next steps. **Run Step 2: Focused Specialty PDF Export.** Verify photo and PDF uploads, original file links, edited specialties and role permissions with test profiles after the schema update.

## Step 2. Focused Specialty PDF Export (version 0.1.0)

- **Export PDF** opens a modal with Full Doctor Visit Brief selected by default. Focused Specialty Brief offers specialties from the member's visits, prescriptions, diagnostics and medicines. Include Flagged Lab Panels starts unchecked. With no tagged specialties, the modal offers the full brief. A medicine-only specialty shows a message when there are no matching visit or diagnostic records.
- The focused jsPDF header and filename identify the specialty. A compact safety box lists every active long-term medication, including untagged medicines and those from other specialties. The box repeats its heading across page breaks. The history lists matching visits, prescriptions and diagnostics newest first. Optional labs include Needs Attention and Degraded markers. The full brief retains its existing sections and filename.

| File | Modified export functions |
| --- | --- |
| `src/app/(app)/family/[memberId]/export-pdf-button.tsx` | `ExportPdfButton`, `openExportOptions`, `loadSpecialties`, `fetchBriefMedicines` and `downloadDoctorBrief` manage the modal, refresh medicines and fetch labs on request |
| `src/lib/export/doctor-brief-pdf.ts` | `BriefMedicine`, `BriefRecord`, `DoctorBrief`, `isVisitRecord`, `getBriefSpecialties` and `createDoctorBriefPdf` support both modes. `writeMedicationSafetyBox`, `writeFocusedHistory`, `writeFlaggedLabPanels` and `writeFullBrief` render the sections |

- Current status. Version 0.1.0. Typecheck passing, ready for `npx prisma db push` and Vercel deployment. `npm run typecheck` passed on the first attempt. Sample jsPDF checks with mocked diagnostic details covered both modes, newest-first ordering, lab opt-in, medicine-only specialties and a multi-page safety box. Browser and live integration checks remain pending.
- Next steps. Run `npx prisma db push` for Step 1's two nullable specialty columns, push to GitHub and deploy to Vercel. Test prescription photo and PDF uploads, then export full and focused briefs with labs off and on. Verify that the focused history matches the chosen specialty and the safety box includes all active long-term medicines.

## Member Record Card production build fix (version 0.1.0)

- Moved `"use client";` to line 1 of `src/app/(app)/family/[memberId]/member-record-card.tsx`, above the `readDiagnosticDetails` import.
- Version 0.1.0 is ready to push to Vercel. `npm run build` exited with code 0 on the network-enabled retry after the first attempt could not fetch Fraunces and Inter from Google Fonts.
- Next steps. Push to GitHub and verify that the Vercel deployment succeeds.

## Prescription and outpatient consultation uploads (version 0.1.0)

The prescription flow now accepts OPD slips with no medicines. A doctor, diagnosis, advised test or instruction is enough to review a visit. The review form shows the consultation banner and lets the user edit the visit details and add or remove medicines. When extraction fails, the form displays the error and **Save File Manually Anyway** opens manual entry with the original PDF or photo retained.

Both paths upload the original to UploadThing on save. The server checks OWNER or EDITOR access and verifies the signed receipt before saving the visit and any medicines together in Neon. A zero-medicine visit uses the existing prescription record type, the title Outpatient Consultation and the `outpatient_consultation` tag. The server skips medicine insertion for that visit.

| File | Changes |
| --- | --- |
| `prisma/schema.prisma` | Added nullable `HealthRecord.doctorName String?`, `facilityName String?` and `structuredData Json?`. Reused existing nullable `diagnosis` and `specialty`. The JSON stores `chiefComplaints`, `clinicalNotes`, `diagnosis`, `testsAdvised`, `instructions` and `followUpDate`. |
| `src/app/api/extract/prescription/route.ts` | `POST /api/extract/prescription` requests structured OPD and prescription data, normalizes lists in `readClinicalList` and returns Gemini errors with their status. The 60-second route uses the shared Gemini 3.x model lists through `callGemini` in `src/lib/ai/gemini.ts`. |
| `src/app/api/extract/prescription/specialties.ts` | Added Urology, Nephrology and Pulmonology to `prescriptionSpecialties` with Other as the fallback. |
| `src/lib/ai/extract-prescription.ts` | Expanded `ReviewedPrescription`, `extractMemberPrescription`, `extractPrescriptionPage` and `mergePrescriptionPage`. `hasReadableVisitDetails` lets the existing text-first pdfjs flow accept readable consultations and request a rendered page when text yields no visit details. |
| `src/app/(app)/family/[memberId]/member-medicines.tsx` | `createPrescriptionReview`, `uploadPrescription` and `saveReviewedPrescription` support editable structured fields, manual entry, zero medicines and the original file. |
| `src/app/api/members/[id]/medicines/route.ts` | `POST /api/members/[id]/medicines` validates the reviewed visit, stores the structured fields and mirrors doctor and facility into `doctor_name` and `hospital_name`. Saves `fileUrl`, `fileKey`, `fileName` and `fileMimeType`. `matchesStoredVisitDetails` checks retries against the saved JSON. |

**Status.** Version 0.1.0. `npx prisma generate` and `npm run typecheck` passed on the first attempt. Mocked checks passed for zero-medicine extraction, PDF text and image fallback, error propagation, structured saves, receipt validation, access roles, manual entry and retries. Live Gemini, UploadThing, Neon and browser testing remain pending.

**Next steps.** Run `npx prisma db push` to apply the three new nullable columns to Neon. Push to GitHub and deploy to Vercel. Test the Sparsh Hospital PDF, a scanned PDF and a prescription photo. Verify the consultation banner, saved fields, original file link and zero medicine rows. Exercise manual file saving after an extraction error.

## Structured lab and diagnostic reports (version 0.1.0)

Lab and radiology uploads now share the structured HealthRecord storage used by OPD visits. Lab records copy the reviewed lab name to `facilityName` and store `{ labName, reportDate, markerCount, flaggedCount, panelNames }` in `structuredData`. Counts and distinct clinical panels reflect the markers saved after same-day duplicate handling. High, low and critical results count as flagged.

Diagnostic records save `facilityName`, the inferred or selected `specialty`, and a concise `diagnosis` headline based on the report impression or available findings. The full `structuredData` contains `{ reportType, facilityName, specialty, keyFindings, impression, measurements }`. Each measurement has a name, numeric value and unit. Review supports specialty changes and removal of incorrect measurements. Existing notes, original file metadata and extraction audits remain available. Older records with null structured data continue to use the existing notes renderers.

| File | Changes |
| --- | --- |
| `src/app/api/lab-insights/route.ts` | `POST /api/lab-insights` requests specialties and measurements for single pages and batches. `normalizeExtractedPage` retains measurement-only sections and uses the page facility when needed. |
| `src/app/api/lab-insights/diagnostic/route.ts` | `POST /api/lab-insights/diagnostic` uses the same Gemini instructions for standalone images. |
| `src/app/api/lab-insights/diagnostic/diagnostic-report.ts` | Shared extraction instructions, measurement validation, `inferDiagnosticSpecialty` and `mergeDiagnosticMeasurements`. |
| `src/app/api/lab-insights/diagnostic/structured-record.ts` | `buildStructuredDiagnosticFields` and `diagnosticHeadline` prepare the diagnostic columns for both save routes. |
| `src/app/api/lab-insights/save/route.ts` | `POST /api/lab-insights/save` stores lab summaries and merged diagnostic details within the existing transaction. |
| `src/app/api/lab-insights/diagnostic/save/route.ts` | `POST /api/lab-insights/diagnostic/save` saves structured details on diagnostic inserts and updates. |
| `src/app/(app)/lab-insights/diagnostic-report-upload.tsx`, `report-page-extraction.ts`, `page.tsx` | Diagnostic review, page continuation merging and retries carry specialties and measurements through to save. |

**Status.** Version 0.1.0. `npm run typecheck` passed on the first attempt. Mocked checks covered both extraction routes, specialty inference, PDF continuation merging, mixed saves, skipped duplicates and preservation of notes, files and audits. Ready to push and test. This update requires no additional schema changes. Live integration testing remains pending.

**Next steps.** Confirm the previous OPD schema update is applied to Neon, then push to GitHub and deploy to Vercel. Test Lab, USG/ECG and OPD slip uploads, including a mixed PDF. Verify the saved fields, original file links and rendering of older records.

## One-time structured record backfill (version 0.1.0)

Added `scripts/backfill-structured-records.ts` to populate missing structured data on older active HealthRecord rows. Linked readings produce lab summaries locally. Gemini extracts scan, prescription and OPD details from saved titles and notes with a three-second pause between calls. The script fills only null metadata fields and checks for concurrent edits before saving. Records already structured, deleted or marked as lab reports without linked readings are excluded from updates.

**Status.** Typecheck passing, ready to run locally against Neon. Run both commands from the project root in Terminal. Node loads `.env` before the script starts.

1. Preview the planned counts and actions. This reads Neon and skips Gemini and all writes.

   ```sh
   npx --yes tsx --env-file=.env scripts/backfill-structured-records.ts --dry-run
   ```

2. Review the counts, then run the live backfill.

   ```sh
   npx --yes tsx --env-file=.env scripts/backfill-structured-records.ts
   ```

The summary reports `updatedLabCount`, `updatedOtherCount`, `skippedCount` and `failedCount`. A rerun selects only rows still missing structured data.

## Medical Baseline (version 0.1.0)

Owned and shared profiles show allergies, chronic conditions and past surgeries at the top of Insights. Owners and Editors can add custom entries, select common suggestions and remove entries in the modal. Empty profiles show a single Add button for writers. Viewers see saved entries only.

| File | Changes |
| --- | --- |
| `prisma/schema.prisma` | Added `Member.chronicConditions` and `Member.pastSurgeries` as `String[] @default([])`. Reused the existing `Member.allergies` with the same type and default. Retained `chronic_conditions` for existing profiles. |
| `src/app/api/members/medical-baseline.ts` | `readMedicalBaseline` reads legacy conditions when the new list is empty. `normalizeBaselineEntries` trims entries, removes blanks and deduplicates case-insensitively. |
| `src/app/api/members/[id]/baseline/route.ts` | New `PATCH /api/members/[id]/baseline` checks `getMemberAccessRole` inside the write transaction. OWNER and EDITOR can update individual lists. VIEWER receives 403. |
| `src/app/api/members/[id]/route.ts` | The existing GET includes the new fields. Both PATCH routes keep `chronicConditions` and `chronic_conditions` synchronized. |
| `src/app/(app)/family/[memberId]/medical-baseline.tsx` | `MedicalBaselineStrip`, `openBaselineEditor` and `saveMedicalBaseline` handle display, editing and saving. |
| `src/app/(app)/family/[memberId]/page.tsx` and `src/app/(app)/family/[memberId]/shared-member-profile.tsx` | Use the authorized server profile for the strip and export and refresh Insights after a baseline change. |
| `src/lib/export/doctor-brief-pdf.ts` | `createDoctorBriefPdf` calls `writeMedicalBaseline` directly below the patient header in full and focused briefs. Allergies appear in red or show “No known allergies reported”. Empty conditions and surgeries are omitted. |
| `src/app/api/lab-insights/trends/route.ts` | `loadMemberTrendHistory` selects the baseline. `buildComprehensiveMemberContext` includes all three lists for Gemini and `hashMemberClinicalHistory` detects changes to cached inputs. |

**Status.** Version 0.1.0. `npx prisma generate` and `npm run typecheck` passed on the first attempt. Ready for `npx prisma db push` and Vercel deployment. Mocked API checks covered permissions, validation, normalization and partial updates. Local checks verified both PDF formats and the AI context and cache hash.

**Next steps.** Run `npx prisma db push` to add the two columns to Neon, then push to GitHub and deploy to Vercel. Test adding and editing baseline entries, verify Viewer access, export both PDF formats and refresh the AI Clinical Summary. Live browser, Neon and Gemini testing remain pending.

## Option 2. Visual Month-by-Month Medical Timeline (version 0.1.0)

The Records tab groups visits, labs and scans by month on owned and shared profiles. Visit cards include nested medicines. Search and Diagnosis, Type and Specialty filters cover the full history. The Pending Tests Advised checklist links to result uploads and keeps completed tests in a collapsed section. Owners and Editors can mark tests done or undone. Viewers have read-only access.

| File | Changes |
| --- | --- |
| `src/app/api/members/[id]/records/route.ts` | New `GET /api/members/[id]/records` filters before pagination and returns newest-first records, linked medicines and `nextOffset`. |
| `src/app/api/members/[id]/records/[recordId]/route.ts` | Extended `PATCH` to accept `{ test, completed }` and persist `structuredData.completedTests` after checking write access. |
| `src/app/api/members/[id]/records/timeline.ts` | Shared `timelineCategory`, `recordDate`, `readStructuredData` and `readClinicalList` helpers. |
| `src/app/(app)/family/[memberId]/member-timeline.tsx` | `MemberTimeline`, `groupRecordsByMonth`, `FilterPills`, `TestsAdvisedChecklist` and `saveTestCompletion` handle filtering, pagination and checklist updates. |
| `src/app/(app)/family/[memberId]/member-record-card.tsx` | `MemberRecordCard`, `ClinicalChips` and `VisitMedicines` display clinical summaries and nested medicines. |
| `src/app/(app)/family/[memberId]/page.tsx` and `src/app/(app)/family/[memberId]/shared-member-profile.tsx` | `OwnedMemberDetail` and `SharedMemberProfile` use the shared timeline. |
| `src/app/(app)/family/use-member-access.ts` | Fixed `MemberHealthRecord` typing by adding optional structured clinical data, doctor and facility names, and linked medicines. |

**Status.** Version 0.1.0. `npm run typecheck` passed with zero errors on the first attempt after the typing fix. Ready to run `npm run build` and deploy to Vercel after it passes.

**Performance.** The timeline endpoint returns 20 records per page. The initial profile request still fetches the full record list for filter options, the checklist and PDF export. This is acceptable for now. Revisit the initial payload at 100+ records.

**Next steps.** Run the production build, push to GitHub and deploy to Vercel. Test the timeline with Sparsh Hospital OPD and lab reports, then proceed to Option 3, WhatsApp PDF Share.
