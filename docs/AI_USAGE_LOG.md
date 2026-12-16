# AI usage log

This records actual AI-assisted work, not an independent review or a claim that generated changes are correct.

## Copilot

- **2026-12-16 — GitHub Copilot app:** assisted with implementation, debugging, test creation, and repository documentation for the local LogLens 2.0 workflow, including the Architecture & Demo page and technical defense. Verified `npm ci` in an isolated copy, `npm run dev:infra`, `npm run test:e2e` (1 test), `npm run typecheck`, `npm test` (79 server and 3 client tests after the latest UI changes), `npm run build`, `npm run lint`, `npm run format:check`, `npm run test:integration` (4 tests, including MongoDB/Redis worker retry), and `git diff --check`. The optional provider adapter used mocked fetch responses; no external provider call was made. No real log data or `.env` values were supplied to the model.

## Code0

The user performed the three Code0 checkpoints below on 2026-12-16. These are separate from Copilot-assisted implementation. Detailed prompts, decisions, independent verification, and outcomes are recorded in [CODE0_USAGE_LOG.md](CODE0_USAGE_LOG.md).
