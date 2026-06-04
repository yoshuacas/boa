# Code Review: rds-database-option

## Correctness

### Password generator can produce passwords shorter than 30 characters

**File:** `cli/commands/init.mjs` (line 57-62)

The `generateRdsPassword()` function generates 24 random
bytes, base64-encodes them (producing 32 characters), then
strips characters matching `/[+/=@"'\s]/g` before slicing
to 30. Base64 of 24 bytes is only 32 characters, and
stripping `+`, `/`, and `=` (which occur frequently in
base64) can reduce the string below 30 characters.
Empirical testing shows ~7.5% of generated passwords are
shorter than 30 characters (minimum observed: 25).

The test at line 183 asserts `pw.length` equals 30, which
will intermittently fail. More critically, in production
the function would sometimes produce shorter passwords.

**Proposed test:**

> Given the password generator is called
> When the base64 output has many stripped characters
> (e.g., `randomBytes` returns bytes that encode to
> many `+`, `/`, `=`)
> Then the password should still be exactly 30 characters

**Test location:** `cli/__tests__/rds-database-option.test.mjs`
**Function:** `test_password_always_30_chars`

**Fix:** Generate more random bytes (e.g., 48 instead of
24, giving 64 base64 chars) to ensure the cleaned string
always exceeds 30 characters before slicing:

```javascript
export function generateRdsPassword() {
  return randomBytes(48)
    .toString('base64')
    .replace(/[+/=@"'\s]/g, '')
    .slice(0, 30);
}
```

### teardown.mjs destructures `dsqlEndpoint` unconditionally

**File:** `cli/commands/teardown.mjs` (line 71)

The destructuring at line 71 reads `dsqlEndpoint` from
`cfg` regardless of database type:

```javascript
const {
  stackName, region, bucketName, userPoolId, dsqlEndpoint,
  authProvider = userPoolId ? 'cognito' : 'better-auth',
} = cfg;
```

For RDS projects, `cfg.dsqlEndpoint` is `undefined`. This
is not an error by itself (destructuring `undefined` is
valid), but the variable is later used on line 109
(`dsqlEndpoint` passed to the display logic) when
`dbType === 'dsql'` which is correctly gated. However,
the code at line 273 uses `dsqlEndpoint.split('.')[0]`
inside the `if (dbType === 'dsql')` block, which would
crash if `dsqlEndpoint` is somehow undefined on a
project that `getDatabaseType` classifies as DSQL. This
is defensive — the config should always have it if the
type is DSQL — but it's a latent risk for corrupted
configs.

**Proposed test:**

> Given a config with `database.type === 'dsql'` but
> `dsqlEndpoint` is missing (corrupted config)
> When teardown runs
> Then it should produce a clear error before reaching
> the DSQL cluster deletion step

**Test location:** `cli/__tests__/teardown.test.mjs`
**Function:** `test_teardown_dsql_missing_endpoint_errors_clearly`

### `buildDeployConfig` does not propagate `stackName` for RDS database block

**File:** `cli/commands/deploy.mjs` (line 66-75)

The `buildDeployConfig` function writes the RDS database
block as:
```javascript
result.database = {
  type: 'rds',
  host: dbHost,
  port: parseInt(dbPort, 10),
  name: 'postgres',
  user: 'boa_admin',
};
```

This is correct — `stackName` is stored separately in the
config at the top level, so `getDbConnection(cfg, region)`
in `database.mjs` (line 14) can access it via
`cfg.stackName`. This works because the full config is
always passed to `getDbConnection`.

No issue here — noting for completeness that the design
is sound.

### `resolveTemplate` returns `.boa/template.yaml` even for RDS projects

**File:** `cli/lib/extensions.mjs` (line 112-124)

If a `.boa/template.yaml` file exists (e.g., from a
legacy ALB merge), `resolveTemplate` returns it
regardless of database type. This is intentional — the
local template is the merged result. But if a DSQL
project's `.boa/template.yaml` exists and a developer
somehow changes their config to RDS (not a supported
path, but a corruption scenario), the DSQL template
would be used for an RDS deploy.

This is an acceptable design trade-off given the "chosen
once at init" guarantee, but worth noting.

**Proposed test:**

> Given a project with `.boa/template.yaml` that contains
> DSQL resources and `database.type === 'rds'` in config
> When `resolveTemplate(projectDir, 'rds')` is called
> Then it returns the `.boa/template.yaml` path (local
> template wins, even if it doesn't match database type)

**Test location:** `cli/__tests__/extensions.test.mjs`
**Function:** `test_resolve_template_local_overrides_database_type`

### `parseArgs` does not guard against missing value after `--database`

**File:** `cli/commands/init.mjs` (line 78-85)

If the user passes `--database` as the last argument with
no value, `args[++i]` will be `undefined`, and
`valid.includes(undefined)` returns `false`, throwing
`"Invalid database type 'undefined'."`. This is
technically handled (throws an error) but the error
message is confusing — it says `'undefined'` is invalid
rather than indicating that a value is required.

**Proposed test:**

> Given args `['my-app', '--database']` (no value after flag)
> When parsed
> Then throws an error indicating a value is required
> (not "Invalid database type 'undefined'")

**Test location:** `cli/__tests__/rds-database-option.test.mjs`
**Function:** `test_parseArgs_database_flag_missing_value`

## Sustainability

### Duplicate database config construction in `init.mjs` and `deploy.mjs`

**Files:** `cli/commands/init.mjs` (lines 514-522) and
`cli/commands/deploy.mjs` (lines 66-75)

The RDS database config shape (`{ type: 'rds', host, port,
name: 'postgres', user: 'boa_admin' }`) is constructed
identically in two places. If the shape changes (e.g., a
new field is added), both must be updated.

This is acceptable for now given the simplicity, but if a
third place emerges, extract a helper.

### No teardown verification for RDS

**File:** `cli/commands/teardown.mjs` (lines 272-298)

The verification section (step 17) checks whether the
DSQL cluster was deleted, but there is no corresponding
check for RDS projects. After stack deletion with
`DeletionPolicy: Snapshot`, the DB instance should be
gone (a snapshot remains). The verification section
could confirm the DB instance no longer exists.

**Proposed test:**

> Given an RDS project that was torn down
> When the verification step runs
> Then it checks whether the RDS instance still exists
> (via `aws rds describe-db-instances`)

**Test location:** `cli/__tests__/teardown.test.mjs`
**Function:** `test_teardown_rds_verifies_instance_deleted`

### No SSM parameter cleanup on teardown

**File:** `cli/commands/teardown.mjs`

When tearing down an RDS project, the SSM parameter
`/<stackName>/db-master-password` is not deleted. It
remains in the account as an orphan. DSQL has the same
issue with other SSM params (jwt-secret, etc.), so this
may be intentional, but the RDS password is uniquely
sensitive since it was the sole credential for database
access.

This is not a bug (the parameter is harmless once the DB
is deleted), but noting for future cleanup consideration.

## Idiomatic Usage

### `parseDescribeDefaultVpcOutput` and `parseDescribeVpcSubnetsOutput` as separate exports

**File:** `cli/lib/aws.mjs` (lines 69-84)

Extracting parsing logic into separate functions for
testability is a valid pattern, but in this codebase the
other AWS wrappers (e.g., `stsGetCallerIdentity`,
`cfnDescribeStacks`) parse internally and test by calling
the full function. The parse helpers break the pattern
slightly but improve unit testability without AWS calls.
This is a reasonable trade-off.

### `validateVpcDiscovery` returns `undefined` on success

**File:** `cli/commands/init.mjs` (line 36-44)

The function throws on failure but returns nothing on
success. This is a "validation" function style (throw or
pass-through), which is consistent with
`validateStackName` in the same file. Idiomatic for this
codebase.

### Template literal with conditional block in `generateClaudeMd`

**File:** `cli/commands/init.mjs` (line 167+)

The `generateClaudeMd` function uses a template literal
with an inline ternary that spans multiple lines:

```javascript
${cfg.database?.type === 'rds' ? `6. **Foreign keys...` : `6. **DSQL auth**...`}
```

This is readable given the context (each branch is a
multi-line string of markdown rules). The alternative
(pre-computing the string) would add more code without
improving clarity.

## Test Quality

### Missing: `parseArgs` with `--database` at end of args (no value)

**Proposed test:**

> Given args `['my-app', '--database']`
> When parsed
> Then throws (currently says "Invalid database type
> 'undefined'" — should be a bounds check)

**Test location:** `cli/__tests__/rds-database-option.test.mjs`
**Function:** `test_parseArgs_database_flag_at_end_of_args`

### Missing: Password length assertion may intermittently fail

The test at Section 4 (`generates a 30-character password`)
will fail ~7.5% of the time due to the generator bug
described in Correctness. Once the generator is fixed
(use more random bytes), this test becomes reliable.

**Proposed test (for the fix):**

> Given the password generator is called 10000 times
> When each result is measured
> Then every result is exactly 30 characters

**Test location:** `cli/__tests__/rds-database-option.test.mjs`
**Function:** `test_password_length_always_30`

### Missing: `getDbConnection` with RDS config missing `stackName`

**Proposed test:**

> Given a config `{ database: { type: 'rds', host: 'h',
> port: 5432, name: 'postgres', user: 'u' } }` (no
> `stackName`)
> When `getDbConnection(cfg, region)` is called
> Then it constructs SSM path as `/undefined/db-master-password`
> (which will fail at runtime)

This is a defensive edge case — `stackName` should always
exist in a valid config. But the test documents the
implicit contract.

**Test location:** `cli/__tests__/rds-database-option.test.mjs`
**Function:** `test_getDbConnection_rds_requires_stackName`

### Missing: `buildDeployConfig` when `DbEndpoint` output is missing

**Proposed test:**

> Given an RDS project config and stack outputs that do
> NOT include `DbEndpoint`
> When `buildDeployConfig(cfg, outputs, [])` is called
> Then `result.database.host` is `undefined` (or null)

This tests the behavior when a CloudFormation stack
somehow doesn't produce expected outputs (e.g., the DB
instance failed to create but other resources succeeded).

**Test location:** `cli/__tests__/rds-database-option.test.mjs`
**Function:** `test_buildDeployConfig_rds_missing_db_output`

### Missing: `validateVpcSubnets` with empty array

**Proposed test:**

> Given an empty subnets array `[]`
> When `validateVpcSubnets([])` is called
> Then it throws the "only 1 availability zone" error
> (since `Set([]).size === 0 < 2`)

**Test location:** `cli/__tests__/rds-database-option.test.mjs`
**Function:** `test_validateVpcSubnets_empty_array`

### Tests rely heavily on source code inspection rather than behavior

Multiple tests (Sections 7, 8, 13) read source files with
`readFileSync` and assert on string patterns (e.g.,
`source.includes('getDbConnection')`). These tests verify
that the code *references* certain functions but not that
it *behaves* correctly. A refactor could change variable
names and break these tests even though behavior is
correct.

This is an acknowledged trade-off in this codebase's test
infrastructure — mocking ESM modules without a test
framework like vitest is difficult with `node:test`. The
approach is acceptable but brittle.

### Missing: Negative test for `mergeTemplate` with RDS + ALB

**Proposed test:**

> Given `databaseType='rds'` and `extensions=['alb']`
> When `mergeTemplate(['alb'], 'rds')` is called
> Then the result contains RDS resources AND does NOT
> contain API Gateway resources (ALB strip works on RDS
> base)

**Test location:** `cli/__tests__/rds-database-option.test.mjs`
**Function:** `test_mergeTemplate_rds_with_alb_strips_api_gateway`

## Test Harness Gaps

### No mechanism to mock `aws.ssmGetParameter` for RDS integration tests

**Needed by:** `test_getDbConnection_rds_returns_ssm_password`,
any future integration test that calls `getDbConnection`
for RDS

**Description:** The `getDbConnection` function for RDS
calls `aws.ssmGetParameter()` which executes
`aws ssm get-parameter` as a child process. The test
suite cannot run this without AWS credentials. The
current test approach (Section 5) works around this by
checking source patterns rather than calling the function.
A proper harness would either:
- Export a DI point (pass `aws` module as parameter)
- Use `node:test` `mock.module()` (available in Node 20+)
- Provide a `BOA_TEST_SSM_VALUE` env var override in the
  function

### No testability helper for `buildDisableDeletionProtectionCmd` with region from config

**Needed by:** `test_rds_teardown_deletion_protection`

**Description:** The `buildDisableDeletionProtectionCmd`
function reads `cfg.region` internally. The test must
construct a full config object including `region` to
exercise it. This is working correctly today (the test
does pass `region` in the config), but if the function
signature changes to accept region separately, the test
pattern would need to change. Currently adequate.

### No fake binary or subprocess harness for `psql` calls

**Needed by:** Any future test that validates end-to-end
`migrate` or `bootstrapBetterAuthSchema` behavior for RDS

**Description:** Both `migrate.mjs` and `auth-schema.mjs`
call `psql` via the exec helper. There is no fake `psql`
binary in the test harness. Integration testing of the
full migrate flow requires either a real database or a
fake psql that validates the connection string and returns
expected output. This gap exists for both DSQL and RDS
paths.

## Documentation

### `cli/skill/docs/DSQL-PATTERNS.md` — updated correctly

The file now includes a note directing RDS users to
`RDS-PATTERNS.md`. No issues.

### `plugin/skills/boa/SKILL.md` — decision guidance added

The "Database Options" section provides clear guidance on
when to choose RDS vs DSQL. The comparison table is
accurate.

### RDS teardown behavior not documented in user-facing output

The teardown command's warning box says "This will
PERMANENTLY DESTROY: All database tables and data (RDS
for PostgreSQL)" but does not mention that `DeletionPolicy:
Snapshot` means a final snapshot is created. Users may not
realize their data is recoverable from the snapshot. The
design document notes this difference but it's not
surfaced in the CLI output. Consider adding a line like
"(a final snapshot will be created)" to the RDS teardown
warning.

### No `.kiro/` skill or steering files appear to need updates

The diff does not reference any `.kiro/` directory changes
and the feature is CLI-only.

### `AGENTS.md` — no changes needed

The `plugin/AGENTS.md` file (if it exists) would only need
updates if the external agent interface changed. This
feature is additive to `boa init` and doesn't change the
agent interaction contract.
