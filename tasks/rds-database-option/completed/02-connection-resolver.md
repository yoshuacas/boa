# Task 02: Connection Resolver

**Agent:** implementer
**Design:** docs/design/rds-database-option.md

## Objective

Create `cli/lib/database.mjs` with the centralized
connection resolver that eliminates DSQL-vs-RDS branching
from every command.

## Target Tests

From Task 01, Section 5 (Connection Resolver):
- `getDatabaseType()` returns 'rds' for RDS config
- `getDatabaseType()` returns 'dsql' for explicit DSQL config
- `getDatabaseType()` returns 'dsql' for legacy config
- `getDatabaseType()` throws for empty config
- `getDbConnection()` returns SSM password for RDS
- `getDbConnection()` returns IAM token for DSQL
- `psqlConnString()` produces correct format

## Implementation

Create `cli/lib/database.mjs` with three exported functions:

```javascript
import * as aws from './aws.mjs';

export function getDatabaseType(cfg) {
  if (cfg.database?.type) return cfg.database.type;
  if (cfg.dsqlEndpoint) return 'dsql';
  throw new Error('No database configured in .boa/config.json');
}

export function getDbConnection(cfg, region) {
  const type = getDatabaseType(cfg);
  if (type === 'rds') {
    const { host, port, name, user } = cfg.database;
    const password = aws.ssmGetParameter(
      `/${cfg.stackName}/db-master-password`, region
    );
    return { host, port, dbName: name, user, password };
  }
  const endpoint = cfg.database?.host || cfg.dsqlEndpoint;
  const token = aws.dsqlGenerateAuthToken(endpoint, region);
  return {
    host: endpoint,
    port: 5432,
    dbName: 'postgres',
    user: 'admin',
    password: token
  };
}

export function psqlConnString(conn) {
  return `host=${conn.host} port=${conn.port} dbname=${conn.dbName} user=${conn.user} sslmode=require`;
}
```

Note: `aws.ssmGetParameter(name, region)` already exists
in `cli/lib/aws.mjs` (line 48). It uses `--with-decryption`
and returns the parameter value. No new function needed
for the read path.

## Acceptance Criteria

- All Section 5 tests from Task 01 pass.
- Existing tests still pass (no regressions).
- Module exports are importable by other CLI commands.

## Conflict Criteria

If `aws.ssmGetParameter()` does not exist in `aws.mjs`,
add it following the existing pattern rather than
escalating. If `getDatabaseType()` tests pass before
implementation (because the function already exists
elsewhere), investigate the existing implementation and
verify it matches the design spec.
