# Instructions for the agent

Read this file at the start of every session. Keep it short and correct; update it when the project changes.

## Project
<!-- One or two sentences: what the app does and for whom. Link SPEC.md. -->
Study Groups helps students discover, join, and manage study groups around subjects they want to learn, while coordinating sessions and sharing notes with peers. It is designed for university and college students who want a simple browser-based way to connect with classmates and study together. See [SPEC.md](./SPEC.md) for the project goals, non-goals, and acceptance criteria.

## Commands
<!-- How to install, run, test. Keep these exact and working. -->
- Install: npm install
- Run: node src/server.js
- Test: npm test
- Coverage: 
- MCP server: npm run --silent mcp

## Conventions
<!-- Folder layout, naming, where business rules live, how errors are returned to the client. -->
- App code lives under `src/` with feature folders and tests colocated near the code they cover.
- Business rules live in service layer modules, not route handlers or database code; errors are returned as structured domain errors and mapped to HTTP/MCP responses at the edges.

## Layers
<!-- Fill in the file or folder for each layer. -->
Requests arrive two ways and both end in the same place:

- HTTP route handler → service → data access → database
- MCP tool → **the same service** → data access → database

A route handler reads the request and turns a result into a status code. A service holds the
rules and knows nothing about HTTP or about MCP. Only the data layer writes SQL. An MCP tool
that talks to the database directly is a second, unguarded way into your data: never add one.

## The model feature
<!-- Provider, env var, and the call site. -->
- The provider is named in exactly one file: `src/services/modelService.js`.
- The key comes from an environment variable and is never committed or logged.
- Every call has a timeout and a deterministic fallback, so the app still works when the provider is down or rate-limited.
- The model's output is re-checked against real data before anything is saved or shown.
- Tests never call the provider: they pass in a fake client.

## The MCP server
<!-- Where it lives and how it authenticates. -->
- Lives in `mcp-server/`, grew out of Exercise 1.
- Every tool calls a service function; none touches the data layer or the database directly.
- It carries a user, and enforces exactly the same authorization rules as the HTTP API.
- Adding a tool means adding a row to the table in `SPEC.md` too.

## Tests and coverage
- Every acceptance criterion in `SPEC.md` has an id like `AC-3`, and a test whose title contains that id.
- The coverage gate runs in CI: 100% of the service layer, 80% overall.
- A test is evidence. Changing a test so the code passes destroys the evidence.

## Always ask before
- deleting or renaming files or folders
- editing a migration that has already run
- running a migration against the existing database
- changing existing group or membership records
- installing or removing dependencies
- anything that touches secrets or `.env`
- changing authentication or authorization rules
- changing membership eligibility, duplicate-membership, closed-group, or group-visibility rules
- changing the join-study-group endpoint or its 401, 404, or 409 behavior
- changing an existing `join_study_group` MCP tool or adding a tool that bypasses the service layer
- changing a coverage threshold
- sending student data to an external model

## Never
- commit secrets, passwords, API keys or an OAuth client secret
- weaken or delete a test to make it pass
- lower a coverage threshold or switch off a CI job to make the build green
- add an MCP tool that reaches past the service layer
- log a prompt that contains somebody's personal data
