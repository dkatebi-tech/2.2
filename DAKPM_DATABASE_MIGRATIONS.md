# DAKPM 2.2 prepared database migrations

The staging project `nxlsdfhyutohodstmnem` records the baseline, report-workflow, report-attachment, and all five feature migrations as applied. The baseline file is retained locally to keep migration history aligned; its presence does not mean it should be replayed.

## Migration order

1. `20261219000000_dakpm_base_schema.sql` — historical schema baseline; already recorded on staging.
2. `20261219143600_report_workflow.sql` — report review history, RLS, immutable approved reports, and authenticated workflow RPCs; already applied on staging.
3. `20261219143700_report_attachments.sql` — private `report-attachments` bucket and project-scoped read/upload policies; already applied on staging.
4. `20261221230000_admin_user_management.sql` — management audit table, restricted profile/project-membership writes, and service-role-only admin RPC; applied on staging.
5. `20261221231000_daily_report_foundation.sql` — project coordinates and report-language preference; applied on staging.
6. `20261221232000_boq_progress.sql` — project BOQ items, duplicate-code protection, audit history, and quantities captured only when a report is approved; applied on staging.
7. `20261221233000_additional_work_approval.sql` — manager review, separate admin contractual decisions, and an append-only audit trail for additional work; applied on staging.
8. `20261221234000_reference_master_data.sql` — searchable equipment/material/subcontractor reference data with admin-only maintenance and audit history; applied on staging.

The BOQ migration requires the report workflow migration and existing DAKPM authorization helpers. Its `boq_progress` view is security-invoker; direct quantity writes are not granted to authenticated users. Approved quantities are captured transactionally and keyed by report and entry index to prevent the same entry being counted twice. Additional-work entries are not included in contractual progress.

The additional-work migration creates review records only for entries explicitly marked `additional_unapproved`. A manager may review/reject the work; only an active administrator may approve/reject its separate contractual status, and a manager review is required first. Approving the daily report does not approve the additional work financially.

## Staging preflight and application status

Read-only inspection and migration commands explicitly targeted staging with `--remote=nxlsdfhyutohodstmnem`; no link or implicit target was used. The live schema had the required `profiles`, `projects`, `project_members`, and `reports` columns/types; expected report statuses and workflow history; required DAKPM authorization helpers; and RLS enabled on the existing core tables. The private attachment bucket had the expected settings.

The staging dry-run listed exactly the five pending feature migrations. They were applied with `supabase db push --remote=nxlsdfhyutohodstmnem --skip-vault --yes --password <staging password>` after explicit approval. The post-migration history matches all local migration versions. Catalog checks confirmed the feature tables, constraints, functions, triggers, grants, RLS policies, project language/coordinate fields, and security-invoker BOQ views. The user-management RPC is executable by `service_role`, not `authenticated`; protected user/project-membership mutations are restricted to the service role. No migration was sent to production.

The schema-only recovery dump could not run because Docker Desktop's Linux engine was unavailable; no checkpoint file was retained. Applying the migrations did not drop tables or delete existing rows; the additional-work migration can add derived review records from approved report entries. The service-only user-management RPC contains a guarded delete operation, but it was not invoked. Resolve the Docker limitation before future database changes that require a rollback snapshot. Runtime role-based workflow tests were not run because no synthetic staging test accounts were configured.

## Operational constraints

- All five feature migrations have been applied to staging and verified in migration history.
- User deletion preserves audit rows and rejects accounts with report/review history; deactivation is preferred.
- BOQ rows with approved report quantities cannot be edited or reassigned.
- Obtain separate explicit authorization before any live deployment or production operation. Production remains out of scope.
