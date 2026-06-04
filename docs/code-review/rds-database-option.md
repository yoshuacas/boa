# Code Review: rds-database-option (Third Review)

Previous review findings are noted with their resolution
status. New findings from this review are marked [NEW].

## Correctness

### [RESOLVED] Password generator can produce passwords shorter than 30 characters

**File:** `cli/commands/init.mjs` (line 57-62)

**Resolution:** Uses `randomBytes(48)` (64 base64 chars),
ample headroom. Test confirms 1000 iterations all produce
exactly 30 chars.

### [RESOLVED] `parseArgs` does not guard against missing value after `--database`

**File:** `cli/commands/init.mjs` (line 78-83)

**Resolution:** Explicit bounds check throws
`"--database requires a value."` before reaching
validation. Test covers this case.

### [RESOLVED] `getTeardownWarningText` returns multi-line string passed to `row()`

**File:** `cli/commands/teardown.mjs` (lines 35-41, 91-93)

**Previous concern:** The function returned a string with
`\n` that broke the box layout.

**Resolution:** The function now returns a single line
(`'    • All database tables and data (RDS for PostgreSQL)'`)
and the snapshot note is rendered via a separate `row()`
call at line 93. The box renders correctly.

### [RESOLVED] Teardown manual-command suggests `--skip-final-snapshot`

**File:** `cli/commands/teardown.mjs` (lines 318-323)

**Previous concern:** Manual command used
`--skip-final-snapshot`, contradicting the "data protected
by default" philosophy.

**Resolution:** The code now uses
`--final-db-snapshot-identifier ${instanceId}-final`,
which preserves data as a snapshot before manual deletion.

### [STILL PRESENT] teardown.mjs destructures `dsqlEndpoint` unconditionally

**File:** `cli/commands/teardown.mjs` (line 70)

```javascript
const {
  stackName, region, bucketName, userPoolId, dsqlEndpoint,
  ...
} = cfg;
```

For RDS projects, `dsqlEndpoint` is `undefined`. It's used
inside `if (dbType === 'dsql')` gates (lines 176, 276),
so it won't crash on valid configs. But
`buildDisableDeletionProtectionCmd(cfg)` at line 29-31
directly accesses `cfg.dsqlEndpoint` without checking for
`undefined`:

```javascript
const dsqlEndpoint = cfg.dsqlEndpoint;
const dsqlClusterId = dsqlEndpoint.split('.')[0];
```

For a corrupted config where `getDatabaseType()` returns
`'dsql'` yet `dsqlEndpoint` is missing, this throws a
`TypeError`. Low probability but worth a guard.

**Proposed test:**

> Given a config with `database.type` absent and
> `dsqlEndpoint` undefined (corrupted config)
> When `buildDisableDeletionProtectionCmd(cfg)` is called
> Then it throws a clear error (not a raw TypeError on
> `undefined.split`)

**Test location:** `cli/__tests__/rds-database-option.test.mjs`
**Function:** `test_buildDisableDeletionProtectionCmd_dsql_no_endpoint`

### [RESOLVED] `buildDeployConfig` stackName propagation

No issue. The design is sound.

### [STILL PRESENT] `resolveTemplate` returns `.boa/template.yaml` for RDS projects

**File:** `cli/lib/extensions.mjs` (line 109-112)

The local template takes priority over the database-type-
specific base. This is by design — the local template is
the merged artifact from `mergeTemplate()`. Acceptable
trade-off, no code change needed.

### [RESOLVED] `deploy.mjs` bootstraps auth schema with pre-deploy config

**File:** `cli/commands/deploy.mjs` (line 291)

On redeploy of an existing RDS project, `cfg` already has
`cfg.database.host` from the previous config. On first
deploy via `init.mjs`, a fresh `bootstrapCfg` is built
from stack outputs. Both paths are correct.

### [STILL PRESENT — low risk] `psqlConnString` does not quote values containing spaces

**File:** `cli/lib/database.mjs` (line 29-31)

In practice, all values (host, port, dbName, user) are
controlled internally and never contain spaces. No action
needed.

### [NEW] `deploy.mjs` omits `stackName` from `buildDeployConfig` result when RDS branch runs

**File:** `cli/commands/deploy.mjs` (lines 66-75)

The RDS branch in `buildDeployConfig()` constructs:
```javascript
result.database = {
  type: 'rds',
  host: dbHost,
  port: parseInt(dbPort, 10),
  name: 'postgres',
  user: 'boa_admin',
};
```

The `result` object (line 48) already includes `stackName`
from `cfg.stackName`, so `getDbConnection()` will have
access to it when reading the saved config. This is
correct — noting for completeness only.

### [NEW] `getDbConnection` silently produces `/undefined/db-master-password` when `stackName` is missing

**File:** `cli/lib/database.mjs` (lines 13-14)

```javascript
const password = aws.ssmGetParameter(
  `/${cfg.stackName}/db-master-password`, region
);
```

If `cfg.stackName` is `undefined` (e.g., a hand-edited
config file), the SSM path becomes
`/undefined/db-master-password`. This will fail at AWS
with "ParameterNotFound" rather than a clear local error.
Low risk since `config.requireConfig()` ensures stackName
is present in normal flows, but a defensive check would
improve the error path.

**Proposed test:**

> Given a config `{ database: { type: 'rds', host: 'h',
> port: 5432, name: 'postgres', user: 'u' } }` (no
> `stackName`)
> When `getDbConnection(cfg, region)` is called
> Then the SSM path will be `/undefined/db-master-password`
> (documenting the behavior; a guard could throw a clearer
> error)

**Test location:** `cli/__tests__/rds-database-option.test.mjs`
**Function:** `test_getDbConnection_rds_requires_stackName`

## Sustainability

### [STILL PRESENT] Duplicate database config construction

**Files:** `cli/commands/init.mjs` (lines 518-527) and
`cli/commands/deploy.mjs` (lines 66-75)

The `{ type: 'rds', host, port: parseInt(...), name:
'postgres', user: 'boa_admin' }` shape is constructed
identically in two places. Acceptable for now — extract a
helper if a third site appears.

### [RESOLVED] No teardown verification for RDS

The verification section at line 301 includes an `else if
(dbType === 'rds')` branch that calls
`aws rds describe-db-instances` and checks the instance
status. Matches the DSQL pattern.

### [STILL PRESENT — but mitigated] No SSM parameter cleanup on teardown

The `/<stackName>/db-master-password` SSM parameter is now
cleaned up as part of the general SSM parameter sweep at
lines 232-253, which deletes all parameters under
`/<stackName>/`. This resolves the concern about orphaned
credentials.

### [STILL PRESENT] No explicit RDS resource deletion in teardown

For DSQL projects, teardown explicitly calls
`aws dsql delete-cluster` (line 180) to remove the
retained DSQL cluster after stack deletion. For RDS
projects, no analogous step exists — the RDS instance is
deleted by CloudFormation (via `DeletionPolicy: Snapshot`).
This is correct behavior: CloudFormation handles RDS
deletion and creates a final snapshot. No manual delete
step is needed because unlike DSQL's `DeletionPolicy:
Retain`, RDS uses `DeletionPolicy: Snapshot` which does
delete the instance.

## Idiomatic Usage

### [STILL PRESENT] Parse helpers as separate exports in `aws.mjs`

`parseDescribeDefaultVpcOutput` and
`parseDescribeVpcSubnetsOutput` break the pattern of the
other AWS wrappers which parse internally. Reasonable
testability trade-off.

### [STILL PRESENT] `validateVpcDiscovery` returns `undefined` on success

Idiomatic throw-or-pass-through pattern. Consistent with
`validateStackName`.

### [STILL PRESENT] `buildDisableDeletionProtectionCmd` reads `cfg.region`

Unlike `getDbConnection(cfg, region)`, this function reads
`cfg.region` directly. Works because `cfg` always has
`region` populated. Stylistic inconsistency only.

### [NEW] `describeDefaultVpc` has a stray closing brace indentation

**File:** `cli/lib/aws.mjs` (line 76)

```javascript
export function describeDefaultVpc(region) {
  const result = exec(`...`);
  return parseDescribeDefaultVpcOutput(result);
  }   // <-- indented as if nested, but this is the function close
```

The extra indentation on the closing `}` is cosmetic but
may confuse readers into thinking there's a missing block.
Not a functional issue.

## Test Quality

### [RESOLVED] Missing: `parseArgs` with `--database` at end of args

Test case at line 94-104 covers this.

### [RESOLVED] Password length assertion intermittent failure

Fixed by using 48 bytes. 1000-iteration stability test
passes reliably.

### [STILL RELEVANT] Missing: `getDbConnection` with RDS config missing `stackName`

**Proposed test:**

> Given a config `{ database: { type: 'rds', host: 'h',
> port: 5432, name: 'postgres', user: 'u' } }` (no
> `stackName`)
> When `getDbConnection(cfg, region)` is called
> Then it constructs SSM path as
> `/undefined/db-master-password`

**Test location:** `cli/__tests__/rds-database-option.test.mjs`
**Function:** `test_getDbConnection_rds_requires_stackName`

### [STILL RELEVANT] Missing: `buildDeployConfig` when `DbEndpoint` output is missing

**Proposed test:**

> Given an RDS project config and stack outputs that do
> NOT include `DbEndpoint`
> When `buildDeployConfig(cfg, outputs, [])` is called
> Then `result.database.host` is `undefined` (silent
> failure)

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

Sections 7, 8, and 13 use `readFileSync` +
`source.includes()` assertions. Acknowledged limitation
of testing ESM modules with `node:test` without a mocking
framework. Acceptable but brittle — a rename of an import
path could break these tests without any behavioral
change.

### [STILL RELEVANT] Missing: `mergeTemplate` with RDS + ALB composition

**Proposed test:**

> Given `databaseType='rds'` and `extensions=['alb']`
> When `mergeTemplate(['alb'], 'rds')` is called
> Then the result contains `AWS::RDS::DBInstance` AND does
> NOT contain `AWS::ApiGateway::RestApi`

**Test location:** `cli/__tests__/rds-database-option.test.mjs`
**Function:** `test_mergeTemplate_rds_with_alb_strips_api_gateway`

### [NEW] Missing: `generateRdsPassword` can theoretically produce fewer than 30 chars after stripping

While 48 bytes → 64 base64 chars provides ample headroom,
the function does not guard against the case where the
stripped result is shorter than 30 chars. The 1000-
iteration test gives strong empirical confidence but not
a mathematical guarantee.

**Proposed test (property-based):**

> Given `randomBytes` is mocked to return worst-case input
> (all base64-special chars like `++++/////====...`)
> When `generateRdsPassword()` is called
> Then it either returns a 30-char string OR throws an
> error (currently it would return an empty string)

**Test location:** `cli/__tests__/rds-database-option.test.mjs`
**Function:** `test_generateRdsPassword_worst_case_input`

Note: This is extremely unlikely with 48 random bytes
(odds of having fewer than 30 alphanumeric chars after
stripping from 64 base64 chars are astronomically low),
but the function doesn't assert or retry. A `while` loop
or assertion would make it provably correct.

### [NEW] Missing: `buildDeployConfig` propagates `cfg.database` fields on redeploy

**Proposed test:**

> Given an RDS project config with existing
> `database.type === 'rds'` and stack outputs including
> `DbEndpoint` and `DbPort`
> When `buildDeployConfig(cfg, outputs, [])` is called
> Then `result.database.type` is 'rds' AND
> `result.database.name` is 'postgres' AND
> `result.database.user` is 'boa_admin'

**Test location:** `cli/__tests__/rds-database-option.test.mjs`
**Function:** `test_buildDeployConfig_rds_preserves_database_shape`

Note: This is already tested by the existing Section 11
test, but that test doesn't assert on `type`, `name`, or
`user` explicitly — only on `host` and `port`.

## Test Harness Gaps

### [STILL PRESENT] No mechanism to mock `aws.ssmGetParameter` for RDS integration tests

**Needed by:** `test_getDbConnection_rds_returns_ssm_password`,
any future integration test that calls `getDbConnection`
for RDS

**Description:** `getDbConnection` for RDS calls
`aws.ssmGetParameter()` which executes a child process.
The test suite works around this by checking source
patterns. A proper harness would need `node:test`
`mock.module()` or a DI point.

### [STILL PRESENT] No fake binary or subprocess harness for `psql` calls

**Needed by:** Any future test that validates end-to-end
`migrate` or `bootstrapBetterAuthSchema` behavior

**Description:** Both paths call `psql` via exec. No fake
binary exists. This gap is shared with DSQL.

## Documentation

### [RESOLVED] RDS teardown behavior documented in user-facing output

The teardown box at line 93 adds
`'      (a final snapshot will be created)'` for RDS
projects, properly rendered as a separate `row()` call.

### [STILL PRESENT] No `.kiro/` skill or steering files need updates

The feature is CLI-only and doesn't change any `.kiro/`
conventions.

### [STILL PRESENT] `AGENTS.md` — no changes needed

The external agent interface is unchanged.

### [STILL PRESENT] `cli/skill/docs/RDS-PATTERNS.md` duplicated in two locations

Same content at `cli/skill/docs/RDS-PATTERNS.md` and
`plugin/docs/RDS-PATTERNS.md`. Intentional per repo
structure (plugin is self-contained). Pre-existing pattern
(DSQL-PATTERNS.md is also duplicated). No action needed.

### [NEW] Generated CLAUDE.md references `boa migrate` as "Apply pending SQL migrations to DSQL"

**File:** `cli/commands/init.mjs` (line 158)

The generated CLAUDE.md commands table includes:
```
| `boa migrate` | Apply pending SQL migrations to DSQL |
```

For RDS projects, this should say "...to RDS" or simply
"...to the database". This line is not branched on database
type, so RDS projects get a misleading command description.

**Proposed test:**

> Given `database.type === 'rds'`
> When `generateClaudeMd()` runs
> Then the output does NOT contain "migrations to DSQL"

**Test location:** `cli/__tests__/rds-database-option.test.mjs`
**Function:** `test_generateClaudeMd_rds_no_dsql_in_migrate_description`
