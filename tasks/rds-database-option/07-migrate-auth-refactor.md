# Task 07: Migrate + Auth-Schema Refactor

**Agent:** implementer
**Design:** docs/design/rds-database-option.md

**Depends on:** Task 02

## Objective

Refactor `cli/commands/migrate.mjs` and
`cli/lib/auth-schema.mjs` to use the centralized
connection resolver from `database.mjs` instead of
hardcoded DSQL logic.

## Target Tests

From Task 01:
- Section 7: All migrate refactor tests
- Section 8: All auth-schema refactor tests

## Implementation

### 1. `cli/commands/migrate.mjs`

**Remove** the DSQL endpoint guard (around lines 19-26)
that checks `if (!dsqlEndpoint || dsqlEndpoint === 'null')`.
The connection resolver's `getDatabaseType()` handles the
missing-config case by throwing a clear error.

**Replace** the connection section (around lines 43-45):

```javascript
// Before:
const token = aws.dsqlGenerateAuthToken(dsqlEndpoint, region);
const connstr = `host=${dsqlEndpoint} port=5432 dbname=postgres user=admin sslmode=require`;
const psqlEnv = { ...process.env, PGPASSWORD: token };

// After:
import * as database from '../lib/database.mjs';
const conn = database.getDbConnection(cfg, region);
const connstr = database.psqlConnString(conn);
const psqlEnv = { ...process.env, PGPASSWORD: conn.password };
```

Add `import * as database from '../lib/database.mjs';` at
the top of the file.

The migration tracking table creation, checksum
verification, and PostgREST cache refresh are
database-agnostic — do not modify them.

### 2. `cli/lib/auth-schema.mjs`

**Change** `bootstrapBetterAuthSchema(dsqlEndpoint, region)`
signature to `bootstrapBetterAuthSchema(cfg, region)`:

```javascript
import * as database from './database.mjs';

export function bootstrapBetterAuthSchema(cfg, region) {
  const conn = database.getDbConnection(cfg, region);
  const connstr = database.psqlConnString(conn);
  const env = { ...process.env, PGPASSWORD: conn.password };
  // rest of function unchanged — runs the SQL file via psql
}
```

**Change** `hasBetterAuthSchema(dsqlEndpoint, region)` to
`hasBetterAuthSchema(cfg, region)`:

```javascript
export function hasBetterAuthSchema(cfg, region) {
  const conn = database.getDbConnection(cfg, region);
  const connstr = database.psqlConnString(conn);
  const env = { ...process.env, PGPASSWORD: conn.password };
  // rest of function unchanged — runs psql query
}
```

### 3. Update Callers

All callers of `bootstrapBetterAuthSchema()` and
`hasBetterAuthSchema()` must be updated to pass `cfg`
instead of `dsqlEndpoint`. Known callers:
- `cli/commands/init.mjs` (handled in Task 05)
- `cli/commands/deploy.mjs` (handled in Task 08)
- `cli/commands/verify.mjs` (handled in Task 09)

For this task, update the function signatures only. Caller
updates that are part of other tasks will reference the
new signature.

## Acceptance Criteria

- All Section 7 and Section 8 tests from Task 01 pass.
- Existing migrate tests still pass.
- DSQL projects produce identical behavior (IAM token auth).
- Legacy configs (no `database` field) still work via
  `getDatabaseType()` fallback.

## Conflict Criteria

If `migrate.mjs` has additional DSQL-specific logic beyond
what the design describes, ensure it is also routed through
the connection resolver. If `auth-schema.mjs` has been
refactored since the design was written, adapt to the
current structure while preserving the type-aware
connection pattern.
