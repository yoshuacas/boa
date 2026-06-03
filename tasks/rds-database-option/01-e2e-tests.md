# Task 01: End-to-End Tests

**Agent:** implementer
**Design:** docs/design/rds-database-option.md

## Objective

Create the test file covering all behaviors of the
`--database rds` feature: argument parsing, validation,
VPC discovery, password generation, connection resolution,
migrate/auth-schema refactoring, deploy integration,
teardown branching, and generated CLAUDE.md content.

## Test File

`cli/__tests__/rds-database-option.test.mjs`

## Test Cases

### 1. Argument Parsing (`parseArgs`)

- **Given** args `['my-app', '--database', 'rds']`, **when**
  parsed, **then** `databaseType` is `'rds'`.
- **Given** args `['my-app', '--db', 'rds']`, **when** parsed,
  **then** `databaseType` is `'rds'` (alias).
- **Given** args `['my-app', '--database', 'dsql']`, **when**
  parsed, **then** `databaseType` is `'dsql'`.
- **Given** args `['my-app']` (no flag), **when** parsed,
  **then** `databaseType` is `'dsql'` (default).
- **Given** args `['my-app', '--database', 'mysql']`, **when**
  parsed, **then** throws with message:
  `"Invalid database type 'mysql'.\n  --database accepts 'dsql' or 'rds'."`

### 2. Region Validation

- **Given** `databaseType='dsql'` and `region='us-west-2'`,
  **when** region is validated, **then** error (not in
  DSQL_REGIONS).
- **Given** `databaseType='rds'` and `region='us-west-2'`,
  **when** region is validated, **then** no error (RDS has
  no region restriction).
- **Given** `databaseType='dsql'` and `region='us-east-1'`,
  **when** region is validated, **then** no error.

### 3. VPC Discovery and Validation

- **Given** `databaseType='rds'` and no default VPC exists,
  **when** VPC discovery runs, **then** error:
  `"No default VPC found in us-west-2.\n  RDS requires a default VPC with public subnets.\n  Create one with: aws ec2 create-default-vpc --region us-west-2"`
- **Given** `databaseType='rds'` and default VPC exists but
  subnets are in only 1 AZ, **when** AZ validation runs,
  **then** error:
  `"Default VPC has subnets in only 1 availability zone.\n  RDS requires subnets in at least 2 AZs for the DB subnet group."`
- **Given** `databaseType='rds'` and default VPC has subnets
  in 3 AZs, **when** VPC discovery runs, **then** returns
  VPC ID and comma-separated subnet IDs.
- **Given** `databaseType='dsql'`, **when** init runs,
  **then** VPC discovery is NOT called.

### 4. Password Generation

- **Given** RDS init path, **when** password is generated,
  **then** the result is 30 characters long.
- **Given** RDS init path, **when** password is generated
  1000 times, **then** every result matches `^[A-Za-z0-9]+$`
  (no `/`, `@`, `"`, `+`, `=`, space, or `'`).
- **Given** RDS init path, **when** password is stored,
  **then** `ssmPutSecureParameter` is called with
  `/${stackName}/db-master-password` and `--type SecureString`.

### 5. Connection Resolver (`cli/lib/database.mjs`)

- **Given** config `{ database: { type: 'rds', host: 'h',
  port: 5432, name: 'postgres', user: 'boa_admin' },
  stackName: 'my-app' }`, **when** `getDatabaseType(cfg)`
  is called, **then** returns `'rds'`.
- **Given** config `{ database: { type: 'dsql', host: 'x' } }`,
  **when** `getDatabaseType(cfg)` is called, **then** returns
  `'dsql'`.
- **Given** legacy config `{ dsqlEndpoint: 'x.dsql.us-east-1.on.aws' }`,
  **when** `getDatabaseType(cfg)` is called, **then** returns
  `'dsql'` (backward compat).
- **Given** config with no `database` field and no
  `dsqlEndpoint`, **when** `getDatabaseType(cfg)` is called,
  **then** throws `'No database configured in .boa/config.json'`.
- **Given** RDS config, **when** `getDbConnection(cfg, region)`
  is called, **then** returns `{ host, port, dbName, user,
  password }` where password came from SSM.
- **Given** DSQL config, **when** `getDbConnection(cfg, region)`
  is called, **then** returns connection with IAM auth token
  as password.
- **Given** a connection object, **when** `psqlConnString(conn)`
  is called, **then** returns
  `"host=<host> port=<port> dbname=<dbName> user=<user> sslmode=require"`.

### 6. AWS Helpers (`cli/lib/aws.mjs`)

- **Given** name and value, **when**
  `ssmPutSecureParameter(name, value, region)` is called,
  **then** the constructed CLI command includes
  `--type SecureString`, `--overwrite`, and the shell-escaped
  name and value.
- **Given** a region where default VPC exists, **when**
  `describeDefaultVpc(region)` is called, **then** returns
  the VPC ID string.
- **Given** a region with no default VPC (output is `'None'`),
  **when** `describeDefaultVpc(region)` is called, **then**
  returns `null`.
- **Given** a VPC ID and region, **when**
  `describeVpcSubnets(vpcId, region)` is called, **then**
  parses the JSON output and returns an array of
  `{ SubnetId, Az }` objects.

### 7. Migrate Refactor (`cli/commands/migrate.mjs`)

- **Given** an RDS project config, **when** `boa migrate`
  runs, **then** it uses `database.getDbConnection()` to
  get the password from SSM (not an IAM token).
- **Given** a DSQL project config, **when** `boa migrate`
  runs, **then** it uses `database.getDbConnection()` to
  get an IAM auth token (unchanged behavior).
- **Given** a legacy config (no `database` field, has
  `dsqlEndpoint`), **when** `boa migrate` runs, **then** it
  falls back to DSQL behavior.

### 8. Auth-Schema Refactor (`cli/lib/auth-schema.mjs`)

- **Given** an RDS config, **when**
  `bootstrapBetterAuthSchema(cfg, region)` is called,
  **then** it connects using the SSM password (not IAM token).
- **Given** a DSQL config, **when**
  `bootstrapBetterAuthSchema(cfg, region)` is called,
  **then** it connects using an IAM auth token.
- **Given** an RDS config, **when**
  `hasBetterAuthSchema(cfg, region)` is called, **then** it
  connects using the SSM password.

### 9. Template Selection (`cli/lib/extensions.mjs`)

- **Given** `databaseType='rds'`, **when**
  `resolveTemplate(projectDir, 'rds')` is called, **then**
  returns path ending in `backend-rds.yaml`.
- **Given** `databaseType='dsql'` (or undefined), **when**
  `resolveTemplate(projectDir, 'dsql')` is called, **then**
  returns path ending in `backend.yaml`.
- **Given** `BOA_TEMPLATE_OVERRIDE` env var is set, **when**
  `resolveTemplate()` is called with any database type,
  **then** returns the override path (override wins).
- **Given** `databaseType='rds'`, **when**
  `mergeTemplate(extensions, 'rds')` is called, **then**
  it uses `backend-rds.yaml` as the base template.
- **Given** `databaseType='dsql'`, **when**
  `mergeTemplate(extensions, 'dsql')` is called, **then**
  it uses `backend.yaml` as the base template (unchanged).

### 10. Deploy Progress UI (`cli/lib/deploy.mjs`)

- **Given** the `CONCEPT_OF` mapping, **when** `DbInstance`
  event fires, **then** it maps to concept `'Database'`.
- **Given** the `CONCEPT_OF` mapping, **when**
  `DbSubnetGroup` event fires, **then** it maps to concept
  `'Database'`.
- **Given** the `CONCEPT_OF` mapping, **when**
  `DbSecurityGroup` event fires, **then** it maps to concept
  `'Database'`.

### 11. Deploy Command (`cli/commands/deploy.mjs`)

- **Given** an RDS project, **when** `buildDeployConfig()`
  processes stack outputs, **then** it reads `DbEndpoint`
  and `DbPort` (not `DsqlEndpoint`).
- **Given** an RDS project, **when** deploy calls
  `resolveTemplate()`, **then** it passes the database type
  from config.
- **Given** an RDS project, **when** deploy calls
  `mergeTemplate()`, **then** it passes the database type.
- **Given** an RDS project, **when** deploy calls
  `bootstrapBetterAuthSchema()`, **then** it passes `cfg`
  (not raw `dsqlEndpoint`).

### 12. Teardown Branching (`cli/commands/teardown.mjs`)

- **Given** an RDS project, **when** teardown disables
  deletion protection, **then** it calls
  `aws rds modify-db-instance --db-instance-identifier
  <stackName>-db --no-deletion-protection
  --apply-immediately`.
- **Given** a DSQL project, **when** teardown disables
  deletion protection, **then** it calls
  `aws dsql update-cluster --no-deletion-protection-enabled`
  (unchanged).
- **Given** an RDS project, **when** the teardown warning is
  shown, **then** text says "RDS for PostgreSQL" (not
  "Aurora DSQL").

### 13. Status/Verify Refactor

- **Given** an RDS project config, **when** `boa status`
  runs, **then** it connects via `database.getDbConnection()`
  with SSM password.
- **Given** an RDS project config, **when** `boa status`
  checks the database, **then** it uses the RDS connection
  (host/port/user/password) to query tables and migrations
  (same queries as DSQL, different connection path).
- **Given** an RDS project config, **when** `boa verify`
  runs, **then** `hasBetterAuthSchema()` is called with
  `cfg` (not raw endpoint).

### 14. Generated CLAUDE.md

- **Given** `database.type === 'rds'`, **when**
  `generateClaudeMd()` runs, **then** Critical Rules section
  includes "Foreign keys, SERIAL, triggers, and stored
  procedures are supported" and "Database is RDS for
  PostgreSQL (not Aurora DSQL)".
- **Given** `database.type === 'dsql'` (or absent), **when**
  `generateClaudeMd()` runs, **then** Critical Rules section
  is unchanged (includes "No foreign keys" etc.).

### 15. CloudFormation Template (`backend-rds.yaml`)

- **Given** `backend-rds.yaml` exists, **then** it contains
  `AWS::RDS::DBInstance` resource with `StorageEncrypted: true`
  and `DeletionProtection: true`.
- **Given** `backend-rds.yaml`, **then** it has
  `DeletionPolicy: Snapshot` on the DB instance.
- **Given** `backend-rds.yaml`, **then** the security group
  allows only TCP port 5432 (not a range).
- **Given** `backend-rds.yaml`, **then** Lambda environment
  contains `PG_HOST`, `PG_PORT`, `PG_USER`, `PG_PASSWORD`,
  `PG_DATABASE`, `PG_SSL` and does NOT contain
  `DSQL_ENDPOINT`.
- **Given** `backend-rds.yaml`, **then** IAM policies do NOT
  contain `dsql:DbConnectAdmin`.
- **Given** `backend-rds.yaml`, **then** outputs include
  `DbEndpoint` and `DbPort`.

### 16. Config Shape

- **Given** an RDS init completes, **when** config is written,
  **then** `.boa/config.json` contains
  `{ database: { type: 'rds', host, port: 5432, name: 'postgres', user: 'boa_admin' } }`
  and does NOT contain `dsqlEndpoint`.
- **Given** a DSQL init completes, **when** config is written,
  **then** `.boa/config.json` still contains `dsqlEndpoint`
  (backward compat, no breaking change).

## Setup Notes

- Use Node.js built-in `node:test` and `node:assert/strict`.
- Mock `cli/lib/aws.mjs` functions to avoid real AWS calls.
- Mock `child_process` or the `exec`/`run` helpers for
  commands like psql.
- Use `mock.fn()` from `node:test` for tracking calls.
- Tests should be runnable with `node --test cli/__tests__/rds-database-option.test.mjs`.
- Group tests by `describe()` blocks matching the sections above.

## Acceptance Criteria

- All tests compile and run without import errors.
- All tests fail with clear assertion messages indicating
  what behavior is missing (not cryptic stack traces).
- No test should pass before implementation begins.
- Tests exercise the exact error messages specified in the
  design document.

## Conflict Criteria

If any test that is expected to fail instead passes, first
diagnose why by following the "Unexpected test results"
steps: investigate the code path, verify the assertion
targets the right behavior, and attempt to rewrite the test
to isolate the intended path. Only escalate if you cannot
construct a well-formed test that targets the desired
behavior.
