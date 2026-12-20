# DAKPM version comparison

**Review date:** 2026-12-19  
**Current application:** `APP\New Build\DAKPM 2.2\DAKPM`  
**Previous application:** `APP\DAKPM-SUB\code`

## Recommendation

Continue development in **DAKPM 2.2 as the single canonical application**. Keep `DAKPM-SUB\code` read-only as a reference for its richer report workflow and UI; do not merge it wholesale or treat its database rules as verified security controls.

This is a development and data-compatibility recommendation, not a production security certification. DAKPM 2.2 is the smaller application and uses the known `profiles`, `projects`, and `reports` tables described for the existing deployment. The previous application has substantially more report functionality, but it uses a different generic `app_data` model, its configured Supabase target differs from DAKPM 2.2, and its local authorization rules could not be verified as enforced by the backend. Both applications still require live RLS verification before production use.

## Findings at a glance

| Area | DAKPM 2.2 | DAKPM-SUB/code |
|---|---|---|
| Architecture | Vanilla JavaScript and CSS; one primary `src/main.js`; direct Supabase queries | React 18, React Router, Vite 5, Tailwind, feature-oriented pages/hooks/components |
| Dependencies | Vite and Supabase JS | Larger dependency set, including React, routing, UI, mapping, and graphics packages |
| Data model | Direct queries to `profiles`, `projects`, and `reports`; report content in `details` JSONB | Generic `app_data` rows keyed by collection names such as `dailyReports`, `reportDrafts`, and `reportTechNotes` |
| Daily report completeness | Basic create/list/print flow; limited fields; no editor or review workflow | Much richer editor, saved drafts, submission, photo metadata, report history, filtering, print/PDF, technical comments and approval |
| Approval coverage | None in the local UI | Technical-office approval is present; manager approval and an explicit rejection/return action are not complete |
| Storage | DAKPM 2.2 now has a tested helper and prepared migration; migration is not applied | Existing shared storage helper uses the target bucket and project path pattern, but permits 25 MB and has a different reference format |
| Verification | Five helper tests and a production build passed in the prior work; live Supabase access remains unverified | No test or lint script in `package.json`; live Supabase access and RLS remain unverified |
| Supabase target | Configured | Configured to a different project target than DAKPM 2.2; values intentionally not included |

## Daily Reports: which is more complete?

**DAKPM-SUB/code contains the more complete Daily Reports implementation.**

Evidence in its local source includes:

- `src/pages/DailyReport.jsx` provides a report list with status, author and role, date filters, search, sorting, summary totals, draft actions, and responsive desktop/mobile layouts.
- `src/pages/DailyReportEditor.jsx` creates and edits reports with a dedicated editor and access checks.
- `src/components/report/ReportEditor.jsx` has autosave, submission validation, progress indicators, and a multi-section form.
- `src/hooks/reportModel.js` defines fields for weather, working hours, manpower, equipment, activities, materials, inspections, visitors, issues, HSE, communications, photos, tomorrow’s plan, and remarks. It also supplies summary calculations, completion, timelines, and revision digests.
- `src/components/report/PhotoManager.jsx` supports image upload, camera capture, optional GPS, captions, categories, stages, ordering, and links to locations, activities, issues, and inspections.
- `src/pages/DailyReportView.jsx` and `src/components/report/TechReviewPanel.jsx` provide report viewing, printing/PDF, technical comments, status history, and technical approval.
- `src/hooks/reportStore.js` separates author drafts from team-visible reports and includes retry/idempotency handling for draft publication.

Its workflow is still **not equivalent to the requested manager approval/rejection workflow**. The visible UI supports technical-office comments and approval. The source has a `returned` status, but the inspected review UI has no explicit return/reject action or required rejection-comment flow; the rules shown locally do not provide a reviewer transition to `returned`.

DAKPM 2.2 currently provides a simpler inline report form in `src/main.js`: work, notes, workers, hours, weather, equipment, materials, safety, and tomorrow’s plan, followed by listing and printing. It has no report editing, autosaved draft editor, submission transition, review, approval, rejection, or revision history.

## Safety and compatibility assessment

### DAKPM-SUB/code: richer features, unresolved authorization risk

The previous app’s active `src/lib/db.js` talks directly to Supabase’s generic `app_data` table. Its local methods filter and check records in JavaScript. The calls pass options such as `visibleTo` and `groupId`, but the active insert implementation does not persist those options. Its `expect` status checks are performed after reading the row in the client, not as an atomic database transition.

The app also contains `src/rules.json` and comments that describe rules as server-side. However, no import or runtime load of that file was found in the active source, and the previous workspace has no local migration/policy SQL to establish how those rules are enforced. The remote RLS configuration may provide additional protection, but it was not inspected. Therefore, the report access rules and technical approval cannot be considered server-enforced based on the checked-out source alone.

The previous app’s `.env` is configured for a different Supabase target than the DAKPM 2.2 `.env`. No values are reproduced. Do not copy either environment file or assume the applications share data, schema, project membership, or storage policies.

Its storage helper already writes keys shaped like `projects/{projectId}/{filename}` to `report-attachments`, but `src/lib/storage.js` allows 25 MB. `src/hooks/documents.js` accepts document formats beyond the image/PDF types specified for the report bucket. This shared-bucket assumption needs resolution before adopting the old document and report upload flows.

### DAKPM 2.2: simpler path, not yet production-verified

DAKPM 2.2 maps directly to the known public-table schema and is less costly to keep aligned with existing business records. The current source still relies on Supabase RLS for data authorization, and those policies were not inspected. Its existing client-side role checks are not a substitute for RLS.

The newly added DAKPM 2.2 storage migration targets the direct `projects` and `reports` schema and the `dakpm_*` project-permission functions. It must **not** be applied to DAKPM-SUB/code without checking that app’s separate Supabase project and membership model.

## DAKPM 2.2 changes worth reusing

If report UI features are later adapted, preserve the current DAKPM 2.2 storage safeguards and test coverage:

1. Validate the configured 10 MiB limit and exact allowed MIME types before upload.
2. Use non-overwriting project-scoped object paths and persist successful private references with the report.
3. Generate short-lived signed URLs for viewing; do not make the bucket public.
4. Report per-file upload and reference-persistence failures rather than showing success when attachments failed.
5. Reuse the focused tests for validation, paths, references, and mocked upload failures as a starting point for the selected app.

The reference formats differ. DAKPM 2.2 writes references with the bucket name after `dakpm-storage://`; DAKPM-SUB/code expects the remainder after that prefix to be the object path and assumes the bucket separately. Do not copy the DAKPM 2.2 parser directly into the previous app. Any reuse must preserve old stored references or explicitly support both formats.

The prepared DAKPM 2.2 migration should also remain specific to its schema until the previous app’s database/RLS is reviewed. In particular, do not assume `dakpm_can_project(uuid)` authorizes membership represented in the previous app’s `app_data` collections.

## Work performed for this comparison

- Confirmed `APP\DAKPM-SUB\code` is accessible.
- Read-only inspection only; no source files, environment files, Supabase configuration, database data, or deployments were changed.
- Compared manifests, report pages/components/hooks, storage helpers, report rules, and local Supabase files.
- Compared whether the two configured Supabase URLs and anonymous keys match without printing either value; both pairs differ.
- Did not run builds or tests during this comparison.

## Final decision

**Canonical application: DAKPM 2.2.** Continue its report work against the existing direct-table schema. Use the previous app only as a feature reference, especially for the report editor, field organization, photo metadata, revisions, filters, and PDF presentation. Port those capabilities selectively after verifying DAKPM 2.2’s live schema and RLS; do not merge the previous data layer or approval rules as-is.

**Important gate:** Neither version is certified safe for production by this comparison. Inspect the live policies and authorization functions for the selected DAKPM 2.2 Supabase project before enabling uploads or an approval workflow in production.
