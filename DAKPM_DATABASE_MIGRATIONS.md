# DAKPM 2.2 database migrations

## Prepared migration

`supabase/migrations/20261219_report_attachments.sql` configures the private `report-attachments` bucket to 10 MiB and the permitted MIME types. It adds project-scoped read and upload policies for object keys shaped as `projects/{projectId}/{filename}` using the existing `dakpm_can_project(uuid)` and `dakpm_can_write_project(uuid)` functions.

The migration is idempotent for bucket configuration and its two named policies. It does not remove data or modify the legacy buckets. It has not been executed.

## Preconditions before applying

1. Verify the live bucket and policy state; check whether same-named policies already exist and whether function definitions match the expected active-user/project-membership semantics.
2. Apply only to a staging project first and exercise reads and uploads as an authorized member, an unrelated project member, and an inactive user.
3. Ensure the application release that uses this bucket/path is ready before migrating.
4. Obtain explicit approval before applying to production.

## Approval workflow migration

No approval migration is prepared. The local workspace has no source migration describing the `reports` status constraint or RLS. The live constraints, triggers, policies, and helper function definitions could not be inspected. Adding states, history, RPCs, or policy changes without those facts could break existing data or authorize improper transitions. Provide a read-only schema/policy export before proceeding.
