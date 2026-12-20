# DAKPM 2.2 release checklist

## Current release gate

- [x] Run focused attachment tests and a production Vite build with the installed Node.js runtime (npm is not on PATH).
- [ ] Verify `VITE_SUPABASE_URL` and `VITE_SUPABASE_ANON_KEY` are set for the intended environment; never put the service-role key in the Vite client.
- [ ] Inspect live schema, report constraints, RLS policies, storage policies, and `dakpm_*` function definitions using read-only access.
- [ ] Apply the prepared storage migration to staging only after the preconditions in `DAKPM_DATABASE_MIGRATIONS.md` are met.
- [ ] Test upload, signing, retrieval, partial failure, size/MIME rejection, and cross-project denial in staging.
- [ ] Implement and test report editing, draft persistence, submission, manager review, rejection comments, approval, and auditable history using database-side authorization.
- [ ] Test that approved reports cannot be changed by unauthorized users and that existing reports remain readable.
- [ ] Run the Arabic RTL flows on desktop, tablet, and mobile.
- [ ] Review all known limitations in `DAKPM_AUDIT.md` and `DAKPM_TEST_RESULTS.md`.
- [ ] Obtain explicit production migration/deployment approval; no production action is authorized by this checklist.

**Status:** The attachment implementation is ready for staging verification. Daily Reports are not complete end-to-end: report editing and the secure approval workflow remain unimplemented pending live schema/RLS review. Not ready for production deployment.
