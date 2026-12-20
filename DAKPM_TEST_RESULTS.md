# DAKPM 2.2 test results

## Baseline and local checks

| Check | Result | Notes |
|---|---|---|
| Workspace inspection | Passed | Local project files and configuration presence checked without printing values. |
| Git status / branch | Blocked | `git` is not installed. No branch or worktree status available. |
| Production build | Passed | `vite build` completed using the installed Node.js executable directly; npm is not available on PATH. |
| Lint | Not configured | No lint script or lint configuration in the workspace. |
| Focused attachment tests | Passed | 5/5 tests passed using Node's built-in `node:test`, including mocked upload failures and pre-upload rejection. |
| Supabase schema/RLS | Not verified | No authenticated read-only database access used. |
| Storage upload/download | Not verified | Requires a staging Supabase project and authenticated project-member accounts. |
| Approval workflow | Not verified | No UI workflow exists and live report schema/policies are unavailable. |

Do not treat helper tests or SQL review as proof of production RLS behavior.
