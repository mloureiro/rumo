# Rows whose test is still red

Every catalogue row has a test (`e2e` or `part`), is manual, or is retired. The rows below have a test that is still listed in
`e2e/expected-red.json`, so CI skips it on pushes; the six-hourly full run (`E2E_LISTED=run`) runs it and reports when it starts
to pass. Each entry says why it is red and what turns it green. Remove the entry when the row leaves the list.

The 17 rows step 12 left red were fixed on 2026-11-26. The last one, `blackbox/matrix-refusal.test.ts`, left the list when the
matrix began to take the commit where a branch left `main` as N-1 for a part with no release tag. No row is red now.
