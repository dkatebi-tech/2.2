# DAKPM 2.2 release checklist

## Current release gate

- [x] Run the unit/invitation suite; 41 tests pass.
- [x] Add a staging build guard that accepts only `https://nxlsdfhyutohodstmnem.supabase.co` and requires an anon key.
- [x] Verify the Vercel Preview environment uses the staging URL and staging publishable/anon key; never put the service-role key in the Vite client.
- [x] Inspect the staging schema, report constraints, RLS policies, storage policies, and `dakpm_*` function definitions using explicit staging targeting.
- [x] Apply the reviewed feature migrations to staging and verify the resulting schema and RLS; see `DAKPM_DATABASE_MIGRATIONS.md`.
- [ ] Test upload, signing, retrieval, partial failure, size/MIME rejection, and cross-project denial in staging.
- [x] Implement local report editing, draft persistence, submission/review UI, rejection comments, approval workflow RPCs, and report history.
- [ ] Verify report authorization, approval, and audit history with synthetic staging accounts.
- [ ] Verify BOQ progress, additional-work decisions, and master-data behavior with synthetic staging accounts.
- [ ] Test that approved reports cannot be changed by unauthorized users and that existing reports remain readable.
- [x] Add an approved-report share action using the native share sheet or official WhatsApp link; selection and sending remain manual.
- [ ] Run the Arabic RTL flows on desktop, tablet, and mobile.
- [ ] Review all known limitations in `DAKPM_AUDIT.md` and `DAKPM_TEST_RESULTS.md`.
- [ ] Obtain explicit production migration/deployment approval; no production action is authorized by this checklist.

**Status:** User management, report workflows, BOQ import/progress, additional-work decisions, and reference lists are implemented locally. The five feature migrations are applied to staging and schema/RLS objects were verified; role-based runtime tests with synthetic staging accounts remain outstanding. Unit tests and the staging build pass. AI voice and OneDrive integrations remain unimplemented. Preview deployment remains a separate release step. Production remains untouched.
