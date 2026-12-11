# Agent log

One entry per agent session, newest at the bottom. Be honest: what went wrong is the useful part.

<!-- Copy this block for each session:

## YYYY-MM-DD · <short title>
- Goal:
- Delegated:
- Checkpoints:
- Went wrong:
- Changed by hand:

-->

## 2026-11-10 · Fix sign-in and study-group endpoints
- Goal: Make AC-14 through AC-16 endpoint tests pass.
- Delegated: No.
- Checkpoints: Read the project instructions and Slice 1 criteria; ran `npm test` and reproduced the login failure; corrected the seeded account hash; reran `npm test` successfully (4/4).
- Went wrong: The seeded account used a placeholder hash, causing login to throw instead of returning a response.
- Changed by hand: Updated `src/db/database.js` to seed and repair the known placeholder account hash, and `src/services/authService.js` to reject malformed stored hashes safely.

## 2026-11-10 · Slice 2 autonomy
- Goal: Set autonomy boundaries for the study-group joining feature.
- Autonomy: The agent may complete only one step from a plan I have reviewed. It must stop for my review before writing code and after each step; I review every diff and make all commits.
- Checkpoints: Approve the written plan before implementation; run `npm test` and inspect the diff after each step; stop and ask before any action listed under "Always ask before" in `AGENTS.md`.
- Went wrong: Nothing; this entry records boundaries before implementation.
- Changed by hand: Added the Slice 2 autonomy and review checkpoints to the agent log.

## 2026-23-11 · Exercise 3 plan
Goal: a written plan for the booking feature, no code
Autonomy: the agent works alone within one step of the plan; I read the diff before every commit
Checkpoints: plan review before any code, npm test green before each commit, a permission prompt for everything in "Always ask before"

## 2026-11-23 · Exercise 3 checks and collaboration slice
- Goal: Pass the Exercise 3 structural checks with real tests for group creation, scheduling, collaboration, MCP service reuse, and provider fallback.
- Delegated: No.
- Checkpoints: Added a forward-only collaboration migration and service-backed HTTP routes; tested group membership access for messages, notes, sessions, and calls; exposed the features in the browser UI; updated SPEC traceability.
- Went wrong: The first full test run used the default database path, so the new migration may have been applied to the existing `data/app.db`. After noticing, I asked and received permission to run all remaining validation with `STUDY_GROUP_DB_PATH=:memory:` only.
- Changed by hand: Added `003_group_collaboration.sql`, collaboration services/routes/UI and tests, extracted the MCP request handler for tests, injected a fake model client, and documented that AC-2 OAuth linking remains unimplemented.

## 2026-12-08 · Fix Exercise 3 test and migration checks
- Goal: Restore the two failed Exercise 3 checks and verify all 18/18.
- Delegated: No.
- Checkpoints: Updated the npm test and coverage scripts to load `.env`, increased migration discovery depth to reach nested PostgreSQL migrations, ran all tests against an isolated disposable PostgreSQL database, and reran the Exercise 3 check.
- Went wrong: The test script did not load test database configuration, and the migration finder stopped before reaching `src/db/migrations/postgres/`.
- Changed by hand: Updated [package.json](./package.json) and [checks/ex3.mjs](./checks/ex3.mjs).

## 2026-12-08 · Isolate the Exercise 3 test database
- Goal: Fix the remaining test-suite failure without touching the configured application database.
- Delegated: No.
- Checkpoints: Removed implicit `.env` loading from tests, added a disposable PostgreSQL fallback when no test URL is supplied, and reran the full suite and Exercise 3 check.
- Went wrong: `.env` pointed the test suite at a database whose existing tables were not tracked by the current migrations.
- Changed by hand: Added [checks/run-tests.mjs](./checks/run-tests.mjs) and updated the test scripts in [package.json](./package.json).

## 2026-12-10 · Make PostgreSQL startup migrations repeat-safe
- Goal: Fix `npm start` and Render startup when database tables exist without migration records.
- Delegated: No.
- Checkpoints: Added a regression test using an isolated PostgreSQL schema; `npm test` passed (43/43).
- Went wrong: Startup reapplied non-idempotent `CREATE TABLE` migrations and failed on existing relations.
- Changed by hand: Made PostgreSQL migration table creation idempotent and added coverage for an existing untracked schema.

## 2026-12-11 · Implement Google OAuth sign-in
- Goal: Explain the missing provider button and implement Google sign-in after approval.
- Delegated: No.
- Checkpoints: Added OAuth callback and browser-bound state, stable Google identity linking, and migration/UI tests; `npm test` passed (56/56); `npm run coverage` passed (100% services, 92.43% overall lines).
- Went wrong: Initial test runs found stale migration expectations and an invalid PostgreSQL test ID; final review added browser-bound state-cookie validation.
- Changed by hand: Added Google OAuth service/routes and account mapping, fixed browser auth-helper scope, sanitized `.env.example`, and updated OAuth setup/spec documentation.