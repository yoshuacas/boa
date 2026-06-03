# Task 10: Generated CLAUDE.md Branching

**Agent:** implementer
**Design:** docs/design/rds-database-option.md

**Depends on:** Task 05

## Objective

Branch `generateClaudeMd()` in `cli/commands/init.mjs` on
database type so RDS projects get PostgreSQL-appropriate
Critical Rules instead of DSQL limitations.

## Target Tests

From Task 01, Section 14 (Generated CLAUDE.md):
- RDS: includes "Foreign keys, SERIAL, triggers, and stored
  procedures are supported"
- RDS: includes "Database is RDS for PostgreSQL (not Aurora
  DSQL)"
- DSQL: unchanged (includes "No foreign keys" etc.)

## Implementation

In `cli/commands/init.mjs`, the `generateClaudeMd()`
function (around lines 57-256) contains a "Critical Rules"
section that lists DSQL limitations.

Add a branch on `cfg.database?.type || 'dsql'`:

```javascript
const dbType = cfg.database?.type || 'dsql';

let criticalRules;
if (dbType === 'rds') {
  criticalRules = `## Critical Rules
- Foreign keys, SERIAL, triggers, and stored procedures are supported
- Database is RDS for PostgreSQL (not Aurora DSQL)
- Connection: host/port/user/password (not IAM token)
- Password stored in SSM at /${cfg.stackName}/db-master-password`;
} else {
  criticalRules = `## Critical Rules
- No foreign keys (REFERENCES) — DSQL doesn't support them
- No SERIAL — use generated columns or application UUIDs
- No triggers or stored procedures`;
}
```

Replace the hardcoded DSQL critical rules string with the
`criticalRules` variable in the template literal.

The rest of `generateClaudeMd()` (architecture section,
patterns, etc.) should remain unchanged — only the
Critical Rules section branches.

## Acceptance Criteria

- All Section 14 tests from Task 01 pass.
- Existing `init-claudemd.test.mjs` tests still pass.
- DSQL-generated CLAUDE.md is byte-for-byte unchanged.

## Conflict Criteria

If `generateClaudeMd()` has been refactored to use a
template file or different structure, adapt the branching
logic to the current implementation. The key requirement
is that RDS projects get the RDS-appropriate rules and
DSQL projects get the existing rules unchanged.
