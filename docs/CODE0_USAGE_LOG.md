# Code0 usage log

This log records the user's Code0 reviews separately from Copilot-assisted implementation. All entries are dated 2026-12-16; test results below are the independent local verification run after the reviews.

## 1. Fingerprint timestamp and UUID normalization

- **Task:** Review fingerprint normalization claims and tests.
- **Prompt:** `Explain one existing request-ID or UUID normalization case in the fingerprinting implementation and what its test proves. Do not edit files or infer behavior beyond the code and test.`
- **Code0 suggestion:** The test name claimed timestamp and UUID normalization, but its assertions did not explicitly cover those cases.
- **Decision:** Add a focused regression test demonstrating that changing timestamp and UUID values in an otherwise equivalent message leaves its canonical text and fingerprint unchanged. No production code change was needed.
- **Independent verification:** Before: `npm run test --workspace=@loglens/server -- src/fingerprinting/fingerprint.test.ts` — 1 file passed, 3 tests passed. After: the same command — 1 file passed, 4 tests passed.
- **Outcome:** The new test explicitly asserts timestamp/UUID canonical forms and fingerprint equality for changed values.

## 2. Deployment edge semantics

- **Task:** Review whether deployment graph relationships express temporal association rather than causation.
- **Prompt:** `Inspect the deployment-related graph rule and its test. Explain why the resulting edge describes temporal association rather than causation. Do not edit files or suggest changing the rule.`
- **Code0 suggestion:** No finding reported.
- **Decision:** No implementation change.
- **Independent verification:** `npm run test --workspace=@loglens/server -- src/correlation/buildGraph.test.ts` — 1 file passed, 2 tests passed.
- **Outcome:** Existing graph behavior and tests remain unchanged.

## 3. Snapshot citation rejection

- **Task:** Trace rejection of unknown event references in investigation output.
- **Prompt:** `Trace how an unknown event reference is rejected during investigation-output validation. Explain which test demonstrates the rejection. Do not edit files or treat an unverified reference as acceptable.`
- **Code0 suggestion:** No finding reported.
- **Decision:** No implementation change.
- **Independent verification:** `npm run test --workspace=@loglens/server -- src/investigation/validateOutput.test.ts` — 1 file passed, 2 tests passed.
- **Outcome:** Existing validation behavior and tests remain unchanged.
