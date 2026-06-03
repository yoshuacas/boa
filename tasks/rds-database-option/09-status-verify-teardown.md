# Task 09: Status, Verify, and Teardown Refactor

**Agent:** implementer
**Design:** docs/design/rds-database-option.md

**Depends on:** Task 02

## Objective

Route database checks in `status.mjs`, `verify.mjs`, and
`teardown.mjs` through the centralized `database.mjs`
resolver, and add RDS-specific teardown logic.

## Target Tests

From Task 01:
- Section 12: Teardown branching tests
- Section 13: Status/verify refactor tests

## Implementation

### 1. `cli/commands/status.mjs`

Replace direct `dsqlEndpoint` usage with the connection
resolver:

```javascript
import * as database from '../lib/database.mjs';

// Replace DSQL-specific connection logic with:
const conn = database.getDbConnection(cfg, region);
const connstr = database.psqlConnString(conn);
const psqlEnv = { ...process.env, PGPASSWORD: conn.password };
```

### 2. `cli/commands/verify.mjs`

Update the `hasBetterAuthSchema()` call (around line 129)
to pass `cfg` instead of raw `dsqlEndpoint`:

```javascript
import * as database from '../lib/database.mjs';

// Before:
const hasAuth = hasBetterAuthSchema(cfg.dsqlEndpoint, region);

// After:
const hasAuth = hasBetterAuthSchema(cfg, region);
```

Also update any other direct `cfg.dsqlEndpoint` reads to
use `database.getDatabaseType(cfg)` for type-aware logic.

### 3. `cli/commands/teardown.mjs`

The teardown command (around line 110) currently extracts
the DSQL cluster ID from `dsqlEndpoint` and calls
`aws dsql update-cluster --no-deletion-protection-enabled`.

Add a database-type branch:

```javascript
import * as database from '../lib/database.mjs';

const dbType = database.getDatabaseType(cfg);

if (dbType === 'rds') {
  // Disable RDS deletion protection
  const instanceId = `${cfg.stackName}-db`;
  aws.exec(`aws rds modify-db-instance --db-instance-identifier ${aws.shellEscape(instanceId)} --no-deletion-protection --apply-immediately --region ${aws.shellEscape(region)}`);
} else {
  // Existing DSQL logic (unchanged)
  const clusterId = dsqlEndpoint.split('.')[0];
  aws.exec(`aws dsql update-cluster --identifier ${clusterId} --no-deletion-protection-enabled --region ${region}`);
}
```

Note: `shellEscape` must be used for the RDS path. Verify
the existing DSQL path also uses it (or add it if missing).

### 4. Warning Text

Update the teardown warning message (around line 71) to
be database-type-aware:

```javascript
const dbLabel = dbType === 'rds'
  ? 'RDS for PostgreSQL'
  : 'Aurora DSQL';
// Use dbLabel in the warning text where it currently says "Aurora DSQL"
```

Also note the behavioral difference: RDS with
`DeletionPolicy: Snapshot` creates a final snapshot on
deletion (data is NOT irrecoverably lost). This could be
mentioned in the teardown confirmation text for RDS
projects.

## Acceptance Criteria

- All Section 12 and Section 13 tests from Task 01 pass.
- Existing teardown, status, and verify tests still pass.
- DSQL projects behave identically to before.
- RDS teardown calls `aws rds modify-db-instance` with
  the correct instance identifier.

## Conflict Criteria

If `teardown.mjs` has been restructured or the DSQL
deletion-protection logic is at different line numbers,
adapt to the current code. The key requirement is that
RDS projects use `aws rds modify-db-instance` and DSQL
projects continue using `aws dsql update-cluster`. If
`shellEscape` is not exported from `aws.mjs`, use the
existing pattern for shell-safe command construction.
