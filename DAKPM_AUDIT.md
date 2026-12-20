# DAKPM 2.2 audit

## Scope and limits

Inspected the local `DAKPM` workspace: the Vite entry point, stylesheet, HTML shell, package manifest, employee-invitation Edge Function, existing storage SQL, and project setup notes. The submitted brief describes React modules and shared storage files that are not present in this workspace. The actual app is a small vanilla-JavaScript page in `src/main.js`.

Git is not installed, so a worktree status could not be obtained and no branch could be created. The live Supabase schema, constraints, RLS policies, bucket configuration, and data were not queried. Production database changes were not run. Configuration values were checked only for presence; none are reproduced here.

## Architecture and existing behavior

- Vite serves `index.html`; `src/main.js` handles authentication, profiles, projects, reports, company branding, invitations, and printing.
- Supabase JS is instantiated in the browser using `VITE_SUPABASE_URL` and `VITE_SUPABASE_ANON_KEY`. The service-role key appears only in the Edge Function environment.
- The app checks `profiles.active`, loads projects/reports through Supabase, and relies on server-side RLS for data access.
- The app has no React/router, shared storage service, test suite, or explicit Vite configuration in the workspace.
- Reports are created with JSONB `details`; project visibility, report mutations, and policy guarantees cannot be confirmed without the remote schema.

## Findings

### HIGH — Report attachments target the wrong bucket and have no durable references

- **Affected files:** `src/main.js`, `STORAGE_SETUP.sql`
- **Root cause:** The application and setup SQL use `dakpm-attachments`, while the requested private bucket is `report-attachments`. Upload paths are `{projectId}/{reportId}/{filename}` instead of `projects/{projectId}/{filename}`. Uploaded objects are not stored in `reports.details`; retrieval relies on listing the legacy directory.
- **Business impact:** Attachments can fail to upload against the configured bucket, can fail the intended path-based policy, and cannot be reliably associated with saved report data.
- **Correction:** Use a shared bucket/size/MIME/path helper, persist private references in `details.attachments`, sign URLs only when viewing, and install restrictive project-scoped storage policies.
- **Verification:** Focused helper tests; browser testing with a non-production Supabase project is still required. A non-production migration is prepared at `supabase/migrations/20261219_report_attachments.sql`.

### HIGH — Daily report lifecycle stops at creation

- **Affected file:** `src/main.js`
- **Root cause:** The UI creates a report and prints it, but provides no edit, submit, manager review, approval, rejection, rejection comment, or review-history behavior. Creation does not explicitly set `status`; the database default is unknown.
- **Business impact:** Users cannot complete the requested approval process, and the application cannot prove approved-report immutability or reviewer authorization.
- **Correction:** Add database-authorized transitions and audit history only after verifying current `reports` constraints, RLS, and authorization functions. Then wire UI operations to those server-side interfaces.
- **Verification:** Not verifiable locally or safely implementable without the actual schema/policies. No client-only authorization workaround was added.

### HIGH — Existing storage setup policy assumes a different path shape

- **Affected file:** `STORAGE_SETUP.sql`
- **Root cause:** Policies cast the first path segment to a UUID, while the required path starts with `projects/`. The policy comment also defers report-level validation; live policy state is unknown.
- **Business impact:** The required path convention cannot pass the documented policy as written; unauthorized or malformed object paths have not been verified against deployed policies.
- **Correction:** A reviewed, non-destructive migration is prepared for the new bucket, exact `projects/{projectId}/{filename}` shape, project reads, and project-write uploads. Do not run until tested in a non-production Supabase project.
- **Verification:** SQL review only; the helpers and RLS functions must be checked against the live database before deployment.

### MEDIUM — File validation uses extensions rather than MIME types

- **Affected file:** `src/main.js`
- **Root cause:** The client checks a 10 MiB size and filename suffix, not the file MIME type configured on Storage.
- **Business impact:** Mislabelled files are submitted to Storage and fail late with opaque errors.
- **Correction:** Validate exact allowed MIME types and size before creating the report.
- **Verification:** Focused tests cover the limit and accepted/rejected MIME types.

### MEDIUM — Upload failures are not sufficiently actionable

- **Affected file:** `src/main.js`
- **Root cause:** A report is saved before attachments are checked; individual errors are collapsed into an alert count and no attachment metadata is persisted.
- **Business impact:** Users can believe a report is complete while its selected files are missing.
- **Correction:** Validate before saving, prevent duplicate submissions, persist successful references, and present explicit partial/final errors.
- **Verification:** Helper tests run locally when Node.js is available; upload and failure paths need Supabase-backed manual testing.

### MEDIUM — Approval, schema, and authorization guarantees are unverified

- **Affected files:** `src/main.js`, `STORAGE_SETUP.sql`
- **Root cause:** No migrations for the base schema or reports RLS are present in this workspace. The live database could not be inspected.
- **Business impact:** Adding status values or policies blindly could break existing reports or weaken security.
- **Correction:** Export and review the live table constraints, RLS policies, and `dakpm_*` function definitions before preparing approval migrations.
- **Verification:** Blocked pending read-only database/schema access.

### LOW — Report listing is capped

- **Affected file:** `src/main.js`
- **Root cause:** The reports query selects only the latest 200 rows and does not provide pagination or date/project filtering.
- **Business impact:** Older reports may be invisible in the application.
- **Correction:** Add pagination after the core report workflow and authorization behavior are verified.
- **Verification:** Confirm with a dataset exceeding 200 reports.

### LOW — Local-date default can differ from the user’s calendar date

- **Affected file:** `src/main.js`
- **Root cause:** The report date is initialized from `new Date().toISOString()`, which uses UTC.
- **Business impact:** Users near a UTC date boundary can get the previous/next local date.
- **Correction:** Derive the default using local date components.
- **Verification:** Test dates near UTC/local midnight in browser time zones.

## Other checks

- **Build/runtime:** The production build passed using the installed Node.js executable directly. The npm command is not available through PATH.
- **Lint/tests:** No lint or test scripts existed at baseline. A focused Node built-in test file and `test` script were added; all five focused tests passed using the installed Node.js executable directly.
- **Dependencies:** `package.json` lists Vite and `@supabase/supabase-js`; no unused dependency conclusion is possible from this minimal manifest.
- **Security:** The local client uses the anonymous key; the invitation function checks the caller’s user/profile and requires an active admin before using its server-side service key. Database-side RLS and storage policy security remain unverified. The retired SQL setup applied project helper functions but did not validate the requested new path shape.
- **Responsive/accessibility:** The UI uses a single responsive max-width layout with basic focus-visible styling and Arabic RTL document defaults. No systematic mobile/tablet or accessibility test was available.
