# Code Review: rds-database-option (Updated)

Previous review findings are noted with their resolution
status. New findings from this review are marked [NEW].

## Correctness

### [RESOLVED] Password generator can produce passwords shorter than 30 characters

**File:** `cli/commands/init.mjs` (line 57-62)

**Previous concern:** The generator used 24 random bytes
(32 base64 chars) and after stripping could fall below 30.

**Resolution:** The implementation now uses `randomBytes(48)`
(producing 64 base64 chars), giving ample headroom after
stripping. The test at Section 4 runs 1000 iterations and
asserts length is always 30. This is now correct.

### [RESOLVED] `parseArgs` does not guard against missing value after `--database`

**File:** `cli/commands/init.mjs` (line 78-83)

**Previous concern:** Missing value produced a confusing
"Invalid database type 'undefined'" message.

**Resolution:** The implementation now has an explicit
bounds check (`i + 1 >= args.length || args[i + 1].startsWith('--')`)
that throws `"--database requires a value."` before
reaching the validation step. A test case covers this.

### [NEW] `getTeardownWarningText` returns multi-line string passed to `row()`

**File:** `cli/commands/teardown.mjs` (lines 35-41, 91)

The RDS path of `getTeardownWarningText()` returns:
```javascript
'    • All database tables and data (RDS for PostgreSQL)\n      (a final snapshot will be created before deletion)'
```

This string contains `\n` and is passed to `row()` at
line 91:
```javascript
console.log(row(getTeardownWarningText(cfg)));
```

The `row()` function (line 78) does:
```javascript
const row = (text) => `║${text.padEnd(BOX_WIDTH, ' ')}║`;
```

`padEnd` does not handle newlines — it counts `\n` and
everything after it as part of the string's length, but
the terminal renders the `\n` as a line break. The result
is a broken box layout where the second line (`(a final
snapshot will be created before deletion)`) appears
outside the box border.

The DSQL path returns a single line without `\n`, so it
works correctly.

**Proposed test:**

> Given an RDS project config
> When `getTeardownWarningText(cfg)` is called
> Then the result either has no newlines, or each line
> fits within BOX_WIDTH when rendered independently

**Test location:** `cli/__tests__/rds-database-option.test.mjs`
**Function:** `test_teardown_warning_text_fits_box_width`

**Fix options:**
1. Return two separate strings and call `row()` on each.
2. Remove the `\n` and keep it as one line:
   `'    • All database tables and data (RDS for PostgreSQL)'`
   (the snapshot detail can be added as a separate `row()` call).

### [STILL PRESENT] teardown.mjs destructures `dsqlEndpoint` unconditionally

**File:** `cli/commands/teardown.mjs` (line 71)

The destructuring reads `dsqlEndpoint` from `cfg`
regardless of database type. For RDS projects this is
`undefined`. The variable is used inside `if (dbType ===
'dsql')` gates at lines 179 and 273, so it won't crash
on valid configs. But for a corrupted config where
`getDatabaseType()` returns `'dsql'` yet `dsqlEndpoint`
is missing, `dsqlEndpoint.split('.')[0]` at line 179
would throw.

This is defensive-only — not likely in practice — but the
original recommendation for a clear error on corrupted
configs remains valid.

**Proposed test:**

> Given a config with `database.type === 'dsql'` but
> `dsqlEndpoint` is missing (corrupted config)
> When `buildDisableDeletionProtectionCmd(cfg)` is called
> Then it throws a TypeError (dsqlEndpoint is undefined)

**Test location:** `cli/__tests__/teardown.test.mjs`
**Function:** `test_teardown_dsql_missing_endpoint_errors`

### [RESOLVED] `buildDeployConfig` stackName propagation

No issue — `stackName` lives at the top-level config and
`getDbConnection(cfg, region)` accesses it via
`cfg.stackName`. The design is sound.

### [STILL PRESENT] `resolveTemplate` returns `.boa/template.yaml` for RDS projects

**File:** `cli/lib/extensions.mjs` (line 115-117)

The local template takes priority even if it was merged
from the DSQL base. This is by design (the local template
is the merged artifact), but a mismatch scenario is
possible if an operator manually edits config.

Acceptable trade-off — no code change needed.

### [NEW] `deploy.mjs` bootstraps auth schema with *pre-deploy* config

**File:** `cli/commands/deploy.mjs` (line 291)

```javascript
bootstrapBetterAuthSchema(cfg, region);
```

On **redeploy** of an existing RDS project, `cfg` (loaded
at line 119 via `config.requireConfig()`) already has
`cfg.database.host` from the previous deployment's config
file, so `getDbConnection(cfg, region)` will resolve
correctly.

On **first deploy** via `init.mjs`, a fresh `bootstrapCfg`
is constructed from stack outputs (line 535-538), so the
host is populated from the CloudFormation output.

This is correct for both paths. Noting for completeness.

### [NEW] `psqlConnString` does not quote values containing spaces

**File:** `cli/lib/database.mjs` (line 29-31)

```javascript
export function psqlConnString(conn) {
  return `host=${conn.host} port=${conn.port} dbname=${conn.dbName} user=${conn.user} sslmode=require`;
}
```

If any field (e.g., `dbName`) contained a space, the
connection string would be malformed. In practice, RDS
host, port, dbName (`postgres`), and user (`boa_admin`)
never contain spaces, so this is a theoretical concern
only. The DSQL path has identical behavior (previously
hardcoded the same format). No action needed.

## Sustainability

### [STILL PRESENT] Duplicate database config construction

**Files:** `cli/commands/init.mjs` (lines 518-527) and
`cli/commands/deploy.mjs` (lines 66-75)

The RDS database config shape is constructed identically
in two places. Acceptable for now — extract a helper if
a third site appears.

### [RESOLVED] No teardown verification for RDS

**File:** `cli/commands/teardown.mjs` (lines 298-325)

**Previous concern:** No RDS cleanup verification existed.

**Resolution:** The verification section now includes an
`else if (dbType === 'rds')` branch (line 298) that calls
`aws rds describe-db-instances` and checks if the instance
status is `deleting` or gone. This matches the DSQL
verification pattern.

### [STILL PRESENT] No SSM parameter cleanup on teardown

The `/<stackName>/db-master-password` SSM parameter is not
deleted during teardown. This is consistent with other SSM
params (jwt-secret, etc.) being left behind. Low risk once
the DB is deleted, but unique in that it's a
`SecureString` credential. Consider a future cleanup step.

### [NEW] Teardown manual-command suggests `--skip-final-snapshot`

**File:** `cli/commands/teardown.mjs` (lines 315-319)

When the RDS instance still exists after stack deletion,
the manual command printed includes `--skip-final-snapshot`:
```javascript
manualCommands.push(
  `aws rds delete-db-instance`
    + ` --db-instance-identifier ${instanceId}`
    + ` --skip-final-snapshot`
    + ` --region ${region}`
);
```

This contradicts the project's "data protected by default"
philosophy and the `DeletionPolicy: Snapshot` on the
template. If the user runs this manual command, they lose
the safety net. Consider `--final-db-snapshot-identifier`
instead, or add a warning comment in the output.

**Proposed test:**

> Given an RDS project where the instance persists after
> stack deletion
> When manual cleanup commands are printed
> Then the command should include
> `--final-db-snapshot-identifier` (not
> `--skip-final-snapshot`)

**Test location:** `cli/__tests__/teardown.test.mjs`
**Function:** `test_teardown_rds_manual_cmd_preserves_snapshot`

## Idiomatic Usage

### [STILL PRESENT] Parse helpers as separate exports in `aws.mjs`

`parseDescribeDefaultVpcOutput` and
`parseDescribeVpcSubnetsOutput` break the pattern of
the other AWS wrappers which parse internally. This is a
reasonable testability trade-off and consistent within the
new functions.

### [STILL PRESENT] `validateVpcDiscovery` returns `undefined` on success

Idiomatic throw-or-pass-through pattern, consistent with
`validateStackName`. No concern.

### [NEW] `buildDisableDeletionProtectionCmd` reads `cfg.region` instead of accepting region as parameter

**File:** `cli/commands/teardown.mjs` (line 24-33)

The function reads `cfg.region` from the config object,
unlike other functions in the codebase that accept
`region` as a separate parameter (e.g.,
`getDbConnection(cfg, region)`, `bootstrapBetterAuthSchema(cfg, region)`).

This works because `cfg` always has `region` populated,
but it's inconsistent with the `database.mjs` pattern.
Not a bug — stylistic only.

## Test Quality

### [RESOLVED] Missing: `parseArgs` with `--database` at end of args

The test file now includes a test case (line 94-104) that
exercises `parseArgs(['my-app', '--database'])` and
asserts the error message matches `/requires a value/`.

### [RESOLVED] Password length assertion intermittent failure

Fixed by using 48 bytes. The test now includes a
1000-iteration stability check (line 189-195) that passes
reliably.

### [STILL RELEVANT] Missing: `getDbConnection` with RDS config missing `stackName`

**Proposed test:**

> Given a config `{ database: { type: 'rds', host: 'h',
> port: 5432, name: 'postgres', user: 'u' } }` (no
> `stackName`)
> When `getDbConnection(cfg, region)` is called
> Then it constructs SSM path as `/undefined/db-master-password`
> (which will fail at AWS with a descriptive error)

**Test location:** `cli/__tests__/rds-database-option.test.mjs`
**Function:** `test_getDbConnection_rds_requires_stackName`

### [STILL RELEVANT] Missing: `buildDeployConfig` when `DbEndpoint` output is missing

**Proposed test:**

> Given an RDS project config and stack outputs that do
> NOT include `DbEndpoint`
> When `buildDeployConfig(cfg, outputs, [])` is called
> Then `result.database.host` is `undefined`

**Test location:** `cli/__tests__/rds-database-option.test.mjs`
**Function:** `test_buildDeployConfig_rds_missing_db_output`

### [STILL RELEVANT] Missing: `validateVpcSubnets` with empty array

**Proposed test:**

> Given an empty subnets array `[]`
> When `validateVpcSubnets([])` is called
> Then it throws the "only 1 availability zone" error
> (since `Set([]).size === 0 < 2`)

**Test location:** `cli/__tests__/rds-database-option.test.mjs`
**Function:** `test_validateVpcSubnets_empty_array`

### [STILL RELEVANT] Tests rely heavily on source code inspection

Sections 7, 8, and 13 still use `readFileSync` +
`source.includes()` assertions. This is an acknowledged
limitation of testing ESM modules with `node:test` without
a mocking framework. Acceptable but brittle.

### [STILL RELEVANT] Missing: `mergeTemplate` with RDS + ALB composition

**Proposed test:**

> Given `databaseType='rds'` and `extensions=['alb']`
> When `mergeTemplate(['alb'], 'rds')` is called
> Then the result contains `AWS::RDS::DBInstance` AND does
> NOT contain `AWS::ApiGateway::RestApi`

**Test location:** `cli/__tests__/rds-database-option.test.mjs`
**Function:** `test_mergeTemplate_rds_with_alb_strips_api_gateway`

### [NEW] Missing: `getTeardownWarningText` output format validation

**Proposed test:**

> Given an RDS config
> When `getTeardownWarningText(cfg)` is returned
> Then the string does not contain `\n` (or if it does,
> it's handled by the caller with multiple `row()` calls)

**Test location:** `cli/__tests__/rds-database-option.test.mjs`
**Function:** `test_getTeardownWarningText_single_line`

### [NEW] Missing: `buildDisableDeletionProtectionCmd` with DSQL config missing `dsqlEndpoint`

**Proposed test:**

> Given a config where `getDatabaseType()` returns 'dsql'
> but `cfg.dsqlEndpoint` is undefined
> When `buildDisableDeletionProtectionCmd(cfg)` is called
> Then it throws (cannot call `.split()` on undefined)

**Test location:** `cli/__tests__/rds-database-option.test.mjs`
**Function:** `test_buildDisableDeletionProtectionCmd_dsql_no_endpoint`

## Test Harness Gaps

### [STILL PRESENT] No mechanism to mock `aws.ssmGetParameter` for RDS integration tests

**Needed by:** `test_getDbConnection_rds_returns_ssm_password`,
any future integration test that calls `getDbConnection`
for RDS

**Description:** The `getDbConnection` function for RDS
calls `aws.ssmGetParameter()` which executes a child
process. The test suite works around this by checking
source patterns. A proper harness would need
`node:test` `mock.module()` or a DI point.

### [STILL PRESENT] No fake binary or subprocess harness for `psql` calls

**Needed by:** Any future test that validates end-to-end
`migrate` or `bootstrapBetterAuthSchema` behavior

**Description:** Both paths call `psql` via exec. No fake
binary exists. This gap is shared with DSQL.

### [NEW] No test for `row()` interaction with multi-line strings

**Needed by:** `test_getTeardownWarningText_single_line`

**Description:** The `row()` function in `teardown.mjs`
assumes its input is a single line. There is no assertion
or guard ensuring inputs don't contain newlines. If
`getTeardownWarningText` is fixed to return a single line
(recommended), this gap becomes moot. Otherwise, `row()`
needs to handle multi-line inputs by splitting and
wrapping each line.

## Documentation

### [RESOLVED] RDS teardown behavior documented in user-facing output

**Previous concern:** The teardown warning didn't mention
the final snapshot.

**Resolution:** `getTeardownWarningText()` for RDS now
includes "(a final snapshot will be created before
deletion)" in the text. However, this text is broken by
the multi-line/`row()` rendering issue noted in
Correctness above.

### [STILL PRESENT] No `.kiro/` skill or steering files need updates

The feature is CLI-only and doesn't change any `.kiro/`
conventions.

### [STILL PRESENT] `AGENTS.md` — no changes needed

The external agent interface is unchanged.

### [NEW] `cli/skill/docs/RDS-PATTERNS.md` duplicated in two locations

The same content exists at both `cli/skill/docs/RDS-PATTERNS.md`
and `plugin/docs/RDS-PATTERNS.md`. This is intentional
per the repository structure (plugin is self-contained,
skill is CLI-bundled), but if one is updated the other
must be too. Consider a symlink or build step to keep
them in sync, though this is a pre-existing pattern
(DSQL-PATTERNS.md is also duplicated).
