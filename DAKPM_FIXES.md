# DAKPM 2.2 fixes

## Implemented locally

- Added a shared report attachment helper for the private `report-attachments` bucket, exact MIME validation, 10 MiB limit, project-scoped paths, and `dakpm-storage://` references.
- Wired report creation to validate files before saving, upload to the configured private bucket, persist successful references in `reports.details.attachments`, prevent duplicate submissions, and show partial failures.
- Updated report attachment retrieval to create short-lived signed URLs and retain a legacy-bucket lookup for reports that predate stored references.
- Replaced the obsolete storage setup SQL with a pointer to the reviewed migration, so the old bucket/path policy is not accidentally reused.
- Added focused tests for attachment validation, path generation, private-reference round trips, and malformed input.
- Prepared a non-production-only Supabase migration for the private bucket and project-scoped read/upload policies.

## Not yet implemented

Report editing, submission, review, approval/rejection, comments, and review history need the deployed report constraints, RLS policies, and permission function definitions. Those were not available locally; wiring an assumed RPC/policy would be unsafe. The attachment integration is ready for verification against a staging Supabase project, but has not been tested against Supabase.

The installed Node.js executable ran the five focused tests and Vite production build successfully. No live database change, data deletion, or deployment was performed.
