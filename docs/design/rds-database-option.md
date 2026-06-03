# RDS for PostgreSQL Database Option

## Overview

Add `--database rds` to `boa init` so developers can choose
RDS for PostgreSQL instead of Aurora DSQL. RDS gives full
PostgreSQL (foreign keys, `SERIAL`, triggers, synchronous
`CREATE INDEX`) and a stable username/password for desktop
tools like psql, TablePlus, and DataGrip. The instance is
`PubliclyAccessible` in the account's default VPC; Lambda
connects over the public endpoint with no VPC config.

DSQL remains the default. RDS is opt-in, chosen once at
project creation, and cannot be swapped after data exists.

## Current CX / Concepts

### Database Today

BOA hardwires Aurora DSQL as the only database. The init
flow (`cli/commands/init.mjs:327-332`) validates the region
against `DSQL_REGIONS` (`cli/lib/constants.mjs:3`), deploys
`cli/templates/backend.yaml` which creates a `DsqlCluster`
resource (line 41-49), and stores the endpoint in
`.boa/config.json` as `dsqlEndpoint`.

DSQL limitations that motivate the RDS option:

- No foreign keys (`REFERENCES`), no `SERIAL`, no triggers,
  no stored procedures, no synchronous index creation.
- Available only in `us-east-1` / `us-east-2`.
- No stable username/password -- every connection requires a
  freshly minted IAM auth token.

### Connection Patterns

**Lambda runtime** (`pgrest-lambda/src/index.mjs:36-51`):
Already supports both DSQL (via `DSQL_ENDPOINT`) and plain
PG (via `PG_HOST`/`PG_PORT`/`PG_USER`/`PG_PASSWORD`/
`PG_DATABASE`/`PG_SSL`). No runtime changes needed.

**CLI migrations** (`cli/commands/migrate.mjs:43-45`):
```javascript
const token = aws.dsqlGenerateAuthToken(dsqlEndpoint, region);
const connstr = `host=${dsqlEndpoint} port=5432 dbname=postgres user=admin sslmode=require`;
const psqlEnv = { ...process.env, PGPASSWORD: token };
```

**Auth bootstrap** (`cli/lib/auth-schema.mjs:10-18`):
Same pattern -- generates a DSQL IAM token and runs psql
against the cluster endpoint. Also has `hasBetterAuthSchema()`
(line 20-32) which is used by `cli/commands/verify.mjs`.

Both are hardcoded to DSQL. They need a type-aware branch.

### Template Structure

`cli/templates/backend.yaml` (443 lines) defines the full
stack: DSQL cluster, S3 bucket, API Lambda, API Gateway,
WAF, Functions Lambda. The ApiFunction environment block
(lines 145-154) sets `DSQL_ENDPOINT` and a `DsqlConnect`
IAM policy (lines 94-102) allows `dsql:DbConnectAdmin`.
The FunctionsLambda (line 246-266) has its own
`DSQL_ENDPOINT` env var and `DsqlConnect` policy.

### Extension Composition

`cli/lib/extensions.mjs` provides `resolveTemplate()`
(lines 109-118) which picks the base template, and
`mergeTemplate()` (lines 30-103) which overlays extension
fragments (e.g., ALB strips API Gateway resources). The
ALB extension touches only API Gateway resources, so it
composes cleanly with a different database backend.

**Note:** `init.mjs` does NOT currently use
`resolveTemplate()` -- it uses a local `TEMPLATE_PATH`
constant (line 24-25) that is either the env override or
`backend.yaml`. The `resolveTemplate()` function is used
by `deploy.mjs` for redeployments.

**Note:** `mergeTemplate()` has a hardcoded
`BASE_TEMPLATE` constant pointing to `backend.yaml`
(line 8). For ALB + RDS composition to work, this function
must be made database-type-aware (see Technical Design).

### Deploy Progress UI

`cli/lib/deploy.mjs` maps CloudFormation logical IDs to
user-facing concepts via the `CONCEPT_OF` object
(lines 188-230). `DsqlCluster` maps to `'Database'`.

## Proposed CX / CX Specification

### Command Syntax

```bash
boa init my-app --database rds      # RDS for PostgreSQL
boa init my-app --db rds            # alias
boa init my-app                     # DSQL (unchanged default)
boa init my-app --database dsql     # explicit DSQL
```

`--database` accepts exactly `dsql` or `rds`. Any other
value is rejected before AWS calls.

### Validation Rules

| Rule | Applies to | Behavior |
|------|-----------|----------|
| Region must be in `DSQL_REGIONS` | `--database dsql` only | Error with region suggestion |
| Region is any configured region | `--database rds` | No region restriction |
| Default VPC must exist | `--database rds` only | Early error with remediation hint |
| Default VPC subnets in >= 2 AZs | `--database rds` only | Early error |
| Stack name format | Both | Existing regex check (unchanged) |

### Error Messages

**Invalid database type:**
```
Error: Invalid database type 'mysql'.
  --database accepts 'dsql' or 'rds'.
```

**No default VPC:**
```
Error: No default VPC found in us-west-2.
  RDS requires a default VPC with public subnets.
  Create one with: aws ec2 create-default-vpc --region us-west-2
```

**Insufficient AZs:**
```
Error: Default VPC has subnets in only 1 availability zone.
  RDS requires subnets in at least 2 AZs for the DB subnet group.
```

**DSQL region with RDS (no error):** Unlike DSQL, RDS does
not restrict regions. A developer can use `us-west-2`,
`eu-west-1`, etc.

### Init Output (RDS path)

```
Checking prerequisites...            done
Validating AWS credentials...        done

  Account:  123456789012
  Region:   us-west-2
  Database: RDS for PostgreSQL

Discovering default VPC...           done
Generating master password...        done
Storing password in SSM...           done
Packaging artifacts...               done
Deploying stack...

  ████████████████████ 100%

  Database        complete
  File storage    complete
  API             complete
  Firewall        complete

Stack deployed.

  API:        https://xxx.execute-api.us-west-2.amazonaws.com/prod
  Service key: boa_sk_xxx...

Database (PostgreSQL):
  Host:     my-app.xxxx.us-west-2.rds.amazonaws.com
  Port:     5432
  Database: postgres
  User:     boa_admin
  Password: (stored in SSM at /my-app/db-master-password)

  psql "host=my-app.xxxx.us-west-2.rds.amazonaws.com port=5432 dbname=postgres user=boa_admin sslmode=require"

  Retrieve password:
    aws ssm get-parameter --name /my-app/db-master-password --with-decryption --query Parameter.Value --output text

Bootstrapping auth schema...         done
Project ready.
```

### Init Output (DSQL path, unchanged)

Byte-for-byte identical to today. No database type line
appears (preserves backward compatibility of output
parsing by automation).

### Migrate Behavior

`boa migrate` works identically for both database types.
The command reads `.boa/config.json`, resolves the
connection via the type-aware helper, and runs migrations
with psql. No flag needed -- the config carries the
database type.

For RDS, the password comes from SSM (not an IAM token).
The migration tracking table, checksum verification, and
PostgREST cache refresh are database-agnostic.

### Generated CLAUDE.md Differences (RDS)

The generated CLAUDE.md (`cli/commands/init.mjs`
`generateClaudeMd()`) branches on database type:

**DSQL variant (unchanged):**
```markdown
## Critical Rules
- No foreign keys (REFERENCES) — DSQL doesn't support them
- No SERIAL — use generated columns or application UUIDs
- No triggers or stored procedures
```

**RDS variant:**
```markdown
## Critical Rules
- Foreign keys, SERIAL, triggers, and stored procedures are supported
- Database is RDS for PostgreSQL (not Aurora DSQL)
- Connection: host/port/user/password (not IAM token)
- Password stored in SSM at /<project>/db-master-password
```

### Config Shape

`.boa/config.json` for an RDS project:

```json
{
  "stackName": "my-app",
  "region": "us-west-2",
  "database": {
    "type": "rds",
    "host": "my-app.xxxx.us-west-2.rds.amazonaws.com",
    "port": 5432,
    "name": "postgres",
    "user": "boa_admin"
  },
  "apiUrl": "https://xxx.execute-api.us-west-2.amazonaws.com/prod",
  "bucketName": "my-app-storage-123456789012",
  "serviceRoleKey": "boa_sk_xxx..."
}
```

For DSQL projects, `database.type` is `"dsql"` and the
existing `dsqlEndpoint` field is retained for backward
compatibility. When `database` is absent (old projects),
the helper defaults to `"dsql"` and reads `dsqlEndpoint`.

## Technical Design

### 1. Connection Resolver (`cli/lib/database.mjs`, new)

Central module that eliminates DSQL-vs-RDS branches from
every command:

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
  return { host: endpoint, port: 5432, dbName: 'postgres', user: 'admin', password: token };
}

export function psqlConnString(conn) {
  return `host=${conn.host} port=${conn.port} dbname=${conn.dbName} user=${conn.user} sslmode=require`;
}
```

### 2. AWS Helpers (`cli/lib/aws.mjs`, additions)

Three new functions following the existing `shellEscape()`
+ `exec()` pattern:

```javascript
export function ssmPutSecureParameter(name, value, region) {
  exec(`aws ssm put-parameter --name ${shellEscape(name)} --value ${shellEscape(value)} --type SecureString --overwrite --region ${shellEscape(region)}`);
}

export function describeDefaultVpc(region) {
  const json = exec(`aws ec2 describe-vpcs --filters Name=isDefault,Values=true --query 'Vpcs[0].VpcId' --output text --region ${shellEscape(region)}`);
  return json === 'None' ? null : json;
}

export function describeVpcSubnets(vpcId, region) {
  const json = exec(`aws ec2 describe-subnets --filters Name=vpc-id,Values=${shellEscape(vpcId)} --query 'Subnets[].{SubnetId:SubnetId,Az:AvailabilityZone}' --output json --region ${shellEscape(region)}`);
  return JSON.parse(json);
}
```

### 3. Init Flow Changes (`cli/commands/init.mjs`)

**`parseArgs()`** (line 41-55): Add `--database` / `--db`
flag with default `'dsql'`. Validate value is `'dsql'` or
`'rds'`; error otherwise.

**Region validation** (line 32-34): Conditional on
database type:
```javascript
if (databaseType === 'dsql') validateRegion(region);
// RDS: any region is valid
```

**New RDS-specific steps** (after region validation,
before deploy):

1. Discover default VPC:
   ```javascript
   const vpcId = aws.describeDefaultVpc(region);
   if (!vpcId) error('No default VPC found...');
   ```

2. Discover subnets and validate AZ coverage:
   ```javascript
   const subnets = aws.describeVpcSubnets(vpcId, region);
   const azs = new Set(subnets.map(s => s.Az));
   if (azs.size < 2) error('Default VPC has subnets in only 1 AZ...');
   const subnetIds = subnets.map(s => s.SubnetId).join(',');
   ```

3. Generate master password:
   ```javascript
   const password = randomBytes(24).toString('base64')
     .replace(/[+/=@"'\s]/g, '').slice(0, 30);
   ```
   Charset restriction: RDS rejects `/`, `@`, `"`, and
   spaces in master passwords. Base64 also produces `+`,
   `/`, and `=` which must be stripped (see Section 10
   for the canonical charset logic).

4. Store password in SSM:
   ```javascript
   aws.ssmPutSecureParameter(`/${stackName}/db-master-password`, password, region);
   ```

**Template selection:** Replace the hardcoded
`TEMPLATE_PATH` constant (line 24-25) with a call to
the updated `resolveTemplate(projectDir, databaseType)`
from `extensions.mjs`. This picks `backend-rds.yaml`
when database type is `'rds'`, else `backend.yaml`.

**CFN parameters (RDS):** Add `DefaultVpcId` and
`DbSubnetIds` to the parameter set passed to
`deployStack()`.

**Output parsing (RDS):** Read `DbEndpoint` and `DbPort`
from stack outputs instead of `DsqlEndpoint`.

**Config writing (RDS):** Write the `database` block
instead of `dsqlEndpoint`.

**Connection summary:** Print the desktop connection
block shown in the Proposed CX section.

**Auth bootstrap:** Call via the new connection resolver
instead of directly with `dsqlEndpoint`.

**`generateClaudeMd()`** (line 57-256): Branch the
"Critical Rules" section on `cfg.database?.type || 'dsql'`.

### 4. Migrate Refactor (`cli/commands/migrate.mjs`)

Remove the `dsqlEndpoint` guard (lines 19-26) that checks
`if (!dsqlEndpoint || dsqlEndpoint === 'null')`. The
connection resolver's `getDatabaseType()` handles the
missing-config case by throwing a clear error.

Replace lines 43-45:

```javascript
// Before (DSQL-only):
const token = aws.dsqlGenerateAuthToken(dsqlEndpoint, region);
const connstr = `host=${dsqlEndpoint} port=5432 dbname=postgres user=admin sslmode=require`;
const psqlEnv = { ...process.env, PGPASSWORD: token };

// After (type-aware):
const conn = database.getDbConnection(cfg, region);
const connstr = database.psqlConnString(conn);
const psqlEnv = { ...process.env, PGPASSWORD: conn.password };
```

The migration tracking table, checksum logic, and
PostgREST cache refresh remain unchanged -- they are
database-agnostic SQL.

### 5. Auth Bootstrap Refactor (`cli/lib/auth-schema.mjs`)

Change `bootstrapBetterAuthSchema(dsqlEndpoint, region)` to
`bootstrapBetterAuthSchema(cfg, region)`:

```javascript
export function bootstrapBetterAuthSchema(cfg, region) {
  const conn = database.getDbConnection(cfg, region);
  const connstr = database.psqlConnString(conn);
  const env = { ...process.env, PGPASSWORD: conn.password };
  // rest of function unchanged -- runs the SQL file via psql
}
```

Similarly update `hasBetterAuthSchema()`.

The auth SQL file
(`cli/templates/auth/001_better_auth_dsql.sql`) uses
standard DDL that works on both DSQL and RDS. Despite the
filename containing "dsql", the SQL is PostgreSQL-standard.

### 6. CloudFormation Template (`cli/templates/backend-rds.yaml`, new)

A parallel template to `backend.yaml`. Identical except
the database section. Key differences:

**Parameters (additions):**
```yaml
DbMasterUsername:
  Type: String
  Default: boa_admin
DbInstanceClass:
  Type: String
  Default: db.t4g.micro
DbAllocatedStorage:
  Type: Number
  Default: 20
DefaultVpcId:
  Type: AWS::EC2::VPC::Id
DbSubnetIds:
  Type: List<AWS::EC2::Subnet::Id>
```

**Resources (replace DsqlCluster with):**
```yaml
DbSubnetGroup:
  Type: AWS::RDS::DBSubnetGroup
  Properties:
    DBSubnetGroupDescription: !Sub '${ProjectName} DB subnets'
    SubnetIds: !Ref DbSubnetIds

DbSecurityGroup:
  Type: AWS::EC2::SecurityGroup
  Properties:
    GroupDescription: !Sub '${ProjectName} RDS public access'
    VpcId: !Ref DefaultVpcId
    SecurityGroupIngress:
      - IpProtocol: tcp
        FromPort: 5432
        ToPort: 5432
        CidrIp: 0.0.0.0/0

DbInstance:
  Type: AWS::RDS::DBInstance
  DeletionPolicy: Snapshot
  UpdateReplacePolicy: Snapshot
  Properties:
    DBInstanceIdentifier: !Sub '${ProjectName}-db'
    Engine: postgres
    EngineVersion: '16.4'
    DBInstanceClass: !Ref DbInstanceClass
    AllocatedStorage: !Ref DbAllocatedStorage
    DBName: postgres
    MasterUsername: !Ref DbMasterUsername
    MasterUserPassword: !Sub '{{resolve:ssm-secure:/${ProjectName}/db-master-password}}'
    DBSubnetGroupName: !Ref DbSubnetGroup
    PubliclyAccessible: true
    StorageEncrypted: true
    VPCSecurityGroups:
      - !GetAtt DbSecurityGroup.GroupId
    DeletionProtection: true
    BackupRetentionPeriod: 7
    Tags:
      - Key: Project
        Value: !Ref ProjectName
```

`DBInstanceIdentifier` is explicit so teardown can
reference it deterministically (`{stackName}-db`). The
`Tags` mirror the base template's tagging pattern.

**Lambda environment — ApiFunction:**
```yaml
Environment:
  Variables:
    PG_HOST: !GetAtt DbInstance.Endpoint.Address
    PG_PORT: !GetAtt DbInstance.Endpoint.Port
    PG_USER: !Ref DbMasterUsername
    PG_PASSWORD: !Sub '{{resolve:ssm-secure:/${ProjectName}/db-master-password}}'
    PG_DATABASE: postgres
    PG_SSL: 'true'
    REGION_NAME: !Ref 'AWS::Region'
    BUCKET_NAME: !Ref StorageBucket
    JWT_SECRET: !Sub '{{resolve:ssm:/${ProjectName}/jwt-secret}}'
    BETTER_AUTH_SECRET: !Sub '{{resolve:ssm:/${ProjectName}/better-auth-secret}}'
    AUTH_PROVIDER: better-auth
    POLICIES_PATH: ./policies
    ALLOWED_ORIGINS: !Join [',', !Ref AllowedOrigins]
```

**Lambda environment — FunctionsLambda:**
```yaml
Environment:
  Variables:
    PG_HOST: !GetAtt DbInstance.Endpoint.Address
    PG_PORT: !GetAtt DbInstance.Endpoint.Port
    PG_USER: !Ref DbMasterUsername
    PG_PASSWORD: !Sub '{{resolve:ssm-secure:/${ProjectName}/db-master-password}}'
    PG_DATABASE: postgres
    PG_SSL: 'true'
    REGION_NAME: !Ref 'AWS::Region'
    STACK_NAME: !Ref ProjectName
    JWT_SECRET: !Sub '{{resolve:ssm:/${ProjectName}/jwt-secret}}'
    API_URL: !Sub 'https://${Api}.execute-api.${AWS::Region}.amazonaws.com/prod'
    ANON_KEY: !Sub '{{resolve:ssm:/${ProjectName}/anon-key}}'
    SERVICE_ROLE_KEY: !Sub '{{resolve:ssm:/${ProjectName}/service-role-key}}'
```

Note: FunctionsLambda has different env vars than
ApiFunction (no `BUCKET_NAME`/`AUTH_PROVIDER`/`POLICIES_PATH`,
but adds `STACK_NAME`/`API_URL`/`ANON_KEY`/`SERVICE_ROLE_KEY`).
Match the existing `backend.yaml` FunctionsLambda env block
(lines 259-266) with `PG_*` vars replacing `DSQL_ENDPOINT`.

**IAM policy:** Remove `DsqlConnect` policy from both
roles entirely. RDS with password auth requires no IAM
database permissions. `ApiFunctionRole` keeps
`AWSLambdaBasicExecutionRole` and `StorageBucketCrud`.
`FunctionsLambdaRole` keeps `AWSLambdaBasicExecutionRole`,
`SsmRead`, and `LambdaInvokeSelf`.

**Outputs (replace DsqlEndpoint with):**
```yaml
DbEndpoint:
  Value: !GetAtt DbInstance.Endpoint.Address
DbPort:
  Value: !GetAtt DbInstance.Endpoint.Port
```

### 7. Template Selection (`cli/lib/extensions.mjs`)

Update `resolveTemplate()` to accept a database type:

```javascript
export function resolveTemplate(projectDir, databaseType) {
  if (process.env.BOA_TEMPLATE_OVERRIDE) {
    return process.env.BOA_TEMPLATE_OVERRIDE;
  }
  const localTemplate = join(projectDir, '.boa', 'template.yaml');
  if (existsSync(localTemplate)) return localTemplate;
  const templateFile = databaseType === 'rds'
    ? 'backend-rds.yaml'
    : 'backend.yaml';
  return join(__dirname, '..', 'templates', templateFile);
}
```

**Critical:** `mergeTemplate()` (line 30-103) currently
hardcodes `BASE_TEMPLATE = backend.yaml` (line 8). For
ALB + RDS composition, `mergeTemplate()` must accept the
database type and select the correct base template:

```javascript
export function mergeTemplate(extensions, databaseType = 'dsql') {
  const baseFile = databaseType === 'rds'
    ? join(__dirname, '..', 'templates', 'backend-rds.yaml')
    : BASE_TEMPLATE;
  const baseText = readFileSync(baseFile, 'utf8');
  // ... rest unchanged
}
```

The ALB resource-strip list (`Api`, `ApiDeployment`,
`ApiprodStage`, etc.) exists identically in both base
templates -- verify during implementation.

### 8. Deploy Progress UI (`cli/lib/deploy.mjs`)

Add RDS logical IDs to `CONCEPT_OF`:

```javascript
DbInstance: 'Database',
DbSubnetGroup: 'Database',
DbSecurityGroup: 'Database',
```

These map to the same `'Database'` concept as
`DsqlCluster`, so the progress UI shows the same label
regardless of database type.

### 9. Status/Verify/Teardown Commands

`cli/commands/status.mjs` and `cli/commands/verify.mjs`
currently read `cfg.dsqlEndpoint`. Refactor to use
`database.getDatabaseType(cfg)` and
`database.getDbConnection(cfg, region)`. For RDS, the
status check confirms the instance is available; for DSQL,
behavior is unchanged.

`cli/commands/teardown.mjs` (line 110) extracts the DSQL
cluster ID from `dsqlEndpoint` and calls
`aws dsql update-cluster --no-deletion-protection-enabled`.
For RDS, the teardown must instead:
1. Resolve the DB instance identifier from config or stack
   resources (e.g., `{stackName}-db` or from CFN outputs).
2. Disable deletion protection:
   `aws rds modify-db-instance --db-instance-identifier <id> --no-deletion-protection --apply-immediately`
3. Allow CloudFormation to delete the instance (which will
   create a final snapshot per `DeletionPolicy: Snapshot`).
4. Update the warning text to say "RDS for PostgreSQL"
   instead of "Aurora DSQL".

Note: The RDS `DeletionPolicy: Snapshot` means teardown
does NOT destroy data irrecoverably -- a final snapshot
is created. Document this difference from DSQL (which uses
`DeletionPolicy: Retain` and leaves the cluster intact).

### 10. Password Generation Charset

RDS master password constraints (from AWS documentation):

- Printable ASCII characters except `/`, `@`, `"`, space
- Minimum 8 characters, maximum 128

Generation:
```javascript
const RAW_BYTES = 24;
const password = randomBytes(RAW_BYTES)
  .toString('base64')
  .replace(/[+/=@"'\s]/g, '')
  .slice(0, 30);
```

The `replace` strips base64 `+`, `/`, `=` plus the RDS-
forbidden characters. Slicing to 30 gives ample entropy
(~144 bits before stripping).

## Code Architecture / File Changes

### New Files

```
cli/templates/backend-rds.yaml
  - Full CloudFormation template for the RDS database path.
  - Parallel to backend.yaml; shares all non-database resources.

cli/lib/database.mjs
  - getDatabaseType(cfg) -> 'dsql' | 'rds'
  - getDbConnection(cfg, region) -> { host, port, dbName, user, password }
  - psqlConnString(conn) -> string

cli/skill/docs/RDS-PATTERNS.md
  - Agent-readable doc covering RDS-specific patterns:
    foreign keys, SERIAL, triggers, connection, desktop access.

plugin/docs/RDS-PATTERNS.md
  - Same content, bundled with the plugin.
```

### Modified Files

| File | Change |
|------|--------|
| `cli/commands/init.mjs` | `--database` flag, conditional region validation, VPC discovery, password generation + SSM store, template selection, output parsing, config block, connection summary, `generateClaudeMd()` branch. |
| `cli/commands/deploy.mjs` | `buildDeployConfig()` must preserve `database` config for RDS projects (not just `dsqlEndpoint`). `bootstrapBetterAuthSchema()` call (line 279-280) must pass `cfg` instead of raw endpoint. `mergeTemplate()` call (line 133) must pass database type. Summary output (line 320) must show RDS endpoint for RDS projects. `resolveTemplate()` call (line 141) must pass database type. |
| `cli/commands/migrate.mjs` | Replace DSQL token + connection string with `database.getDbConnection()` + `database.psqlConnString()`. |
| `cli/lib/auth-schema.mjs` | Change signature to accept `cfg` instead of `dsqlEndpoint`; use connection resolver. |
| `cli/lib/aws.mjs` | Add `ssmPutSecureParameter()`, `describeDefaultVpc()`, `describeVpcSubnets()`. |
| `cli/lib/deploy.mjs` | Add `DbInstance`, `DbSubnetGroup`, `DbSecurityGroup` to `CONCEPT_OF`. |
| `cli/lib/extensions.mjs` | `resolveTemplate()` accepts `databaseType` parameter; returns `backend-rds.yaml` when `'rds'`. `mergeTemplate()` accepts `databaseType` to select the correct base template for ALB + RDS composition. |
| `cli/lib/constants.mjs` | Add comment documenting `DSQL_REGIONS` is DSQL-only. |
| `cli/commands/status.mjs` | Route database checks through `database.mjs`. |
| `cli/commands/verify.mjs` | Route database checks through `database.mjs`. `hasBetterAuthSchema()` call (line 129) must pass `cfg` instead of raw `dsqlEndpoint`. |
| `cli/commands/teardown.mjs` | Uses `dsqlEndpoint` directly (line 51, 86, 110) and has DSQL-specific deletion-protection-disable logic via `aws dsql update-cluster`. For RDS, must branch: disable deletion protection via `aws rds modify-db-instance --db-instance-identifier ... --no-deletion-protection` before stack deletion. Warning text (line 71) must show "RDS for PostgreSQL" instead of "Aurora DSQL" for RDS projects. Note: RDS with `DeletionPolicy: Snapshot` will create a final snapshot on deletion. |
| `plugin/skills/boa/SKILL.md` | Document `--database rds` option, when to recommend RDS vs DSQL. |
| `plugin/docs/ARCHITECTURE.md` | Add RDS row to stack table. |
| `plugin/docs/DSQL-PATTERNS.md` | Add note that these constraints apply only to DSQL projects. |
| `plugin/CLAUDE.md` | Note RDS as an available option. |

### Documentation (last)

| File | Change |
|------|--------|
| `plugin/skills/boa/SKILL.md` | "Database options" section with decision guidance. |
| `plugin/docs/RDS-PATTERNS.md` | Full-PG patterns doc (new). |
| `plugin/docs/ARCHITECTURE.md` | RDS in stack table. |
| Root `CLAUDE.md` | Note RDS in AWS Stack table + Critical Rules. |

## Testing Strategy

### Unit Tests

| Area | What it asserts |
|------|-----------------|
| `database.mjs` | `getDatabaseType()` returns `'dsql'` for legacy configs (no `database` field, has `dsqlEndpoint`). Returns `'rds'` when `database.type === 'rds'`. Throws when neither present. `psqlConnString()` produces correct format for both types. |
| `init.mjs` (parse) | `--database rds` accepted. `--database mysql` rejected with exact error message. `--db` alias works. Default is `'dsql'`. |
| `init.mjs` (region) | `--database rds --region us-west-2` passes (no region restriction). `--database dsql --region us-west-2` fails (not in DSQL_REGIONS). |
| `init.mjs` (VPC) | No default VPC -> error with `create-default-vpc` hint. Only 1 AZ in subnets -> error. 2+ AZ -> proceeds. |
| `aws.mjs` | `ssmPutSecureParameter` builds correct CLI command with `--type SecureString`. `describeDefaultVpc` returns null for `'None'` output. `describeVpcSubnets` parses JSON array. |
| `migrate.mjs` | Works with RDS config (password from SSM, not IAM token). Works with DSQL config (unchanged). Works with legacy config (no `database` field). |
| `auth-schema.mjs` | `bootstrapBetterAuthSchema(cfg, region)` uses connection resolver. |
| `teardown.mjs` | RDS path disables deletion protection via `aws rds modify-db-instance`. DSQL path unchanged. Warning text branch works for both types. |
| `deploy.mjs` (command) | `buildDeployConfig()` reads `DbEndpoint`/`DbPort` for RDS projects. `resolveTemplate()` and `mergeTemplate()` receive database type from config. |

### Negative / Security Tests

- Password generation produces only RDS-safe characters
  (no `/`, `@`, `"`, `+`, `=`, space). Run 1000 iterations,
  assert regex `^[A-Za-z0-9]*$` (only alphanumeric remains
  after stripping base64 specials and RDS-forbidden chars).
- `ssmPutSecureParameter` uses `--type SecureString`, never
  `--type String`.
- Template `backend-rds.yaml` has `StorageEncrypted: true`,
  `DeletionProtection: true`, `DeletionPolicy: Snapshot`.
- Security group allows only port 5432 (not a range).
- Lambda environment in `backend-rds.yaml` does NOT contain
  `DSQL_ENDPOINT`.
- Lambda roles in `backend-rds.yaml` do NOT contain
  `dsql:DbConnectAdmin` permission.

### Integration Test (live deploy)

1. `boa init rds-test --database rds --region us-west-2`
   (a non-DSQL region, proving the region gate is lifted).
2. Confirm: RDS instance comes up (`Available` status),
   SSM parameter exists, stack outputs contain `DbEndpoint`.
3. Connect via psql from the test machine using the SSM
   password. Run `SELECT 1` to verify connectivity.
4. Create a migration using a foreign key and `SERIAL`
   column (proving full PG features work):
   ```sql
   CREATE TABLE authors (
     id SERIAL PRIMARY KEY,
     name TEXT NOT NULL
   );
   CREATE TABLE books (
     id SERIAL PRIMARY KEY,
     title TEXT NOT NULL,
     author_id INTEGER REFERENCES authors(id)
   );
   ```
5. `boa migrate` -- confirm migration applies and tracking
   table records it.
6. Call the REST API: `POST /rest/v1/authors` with
   `{"name": "Test"}` -- confirm pgrest-lambda writes via
   the PG_* env vars.
7. `boa init dsql-test` (no flag, in `us-east-1`) --
   confirm byte-for-byte unchanged DSQL behavior.
8. ALB + RDS composition: on the RDS project, run
   `boa extend alb` and redeploy -- confirm API works via
   the ALB endpoint.
9. `boa teardown` on both projects -- confirm RDS instance
   creates a final snapshot (check for snapshot in AWS).

### Manual Test Entries

- "RDS init: happy path" -- full init in `us-west-2`,
  verify psql connects, migrate with FK, REST API works.
- "RDS init: no default VPC" -- delete default VPC first,
  confirm early error with hint.
- "DSQL init unchanged" -- confirm no behavioral change
  to default path.
- "RDS + ALB composition" -- extend with ALB, verify API
  serves from ALB endpoint.
- "RDS teardown creates snapshot" -- teardown and verify
  final snapshot exists.

### Eval Scenario

| Scenario | Pass criteria |
|----------|---------------|
| "Create a backend with a relational schema using foreign keys between users and posts" | Agent runs `boa init --database rds`, writes migrations with `REFERENCES`, does NOT use DSQL. |
| "Create a backend I can connect to from my laptop with psql" | Agent picks `--database rds`, prints connection info with host/port/user. |

Existing DSQL evals must pass unchanged.

## Implementation Order

1. **Connection resolver + tests.** Create
   `cli/lib/database.mjs` with `getDatabaseType()`,
   `getDbConnection()`, `psqlConnString()`. Write unit
   tests for all three functions covering DSQL, RDS, and
   legacy config shapes. No AWS calls yet.

2. **AWS helpers.** Add `ssmPutSecureParameter()`,
   `describeDefaultVpc()`, `describeVpcSubnets()` to
   `cli/lib/aws.mjs`. Test command construction.

3. **CloudFormation template.** Create
   `cli/templates/backend-rds.yaml` by copying
   `backend.yaml` and replacing the database section.
   Validate with `aws cloudformation validate-template`.

4. **Init command changes.** Add `--database` flag,
   conditional region validation, VPC discovery, password
   generation + SSM storage, template selection, RDS output
   parsing, config writing, connection summary display.

5. **Migrate + auth-schema refactor.** Switch both to use
   `database.mjs`. Verify DSQL path is unchanged, RDS path
   uses SSM password. Update `auth-schema.mjs` signature.

6. **Template selection in extensions.mjs.** Update
   `resolveTemplate()` to accept and route on database
   type. Update `mergeTemplate()` to accept database type
   and select the correct base template. Verify ALB
   extension composes with RDS base.

7. **Deploy command + progress UI.** Update
   `cli/commands/deploy.mjs`: `buildDeployConfig()` must
   handle RDS outputs (`DbEndpoint`/`DbPort` instead of
   `DsqlEndpoint`), preserve the `database` config block,
   pass database type to `resolveTemplate()` and
   `mergeTemplate()`, and update the
   `bootstrapBetterAuthSchema()` call to use the new
   signature. Add RDS logical IDs to `CONCEPT_OF` in
   `cli/lib/deploy.mjs`.

8. **Status/verify/teardown refactor.** Route database
   checks through `database.mjs` in status and verify.
   Branch teardown logic for RDS (disable RDS deletion
   protection, update warning text).

9. **Generated CLAUDE.md.** Branch `generateClaudeMd()`
   on database type. RDS variant documents full PG
   capabilities and connection info.

10. **Live integration test.** Deploy RDS in `us-west-2`,
    run the full integration test sequence, verify ALB
    composition, teardown.

11. **Skill + docs.** Update `SKILL.md`, add
    `RDS-PATTERNS.md`, update `ARCHITECTURE.md` and root
    `CLAUDE.md`. Add eval scenario. Docs last per the
    project rule.

## Open Questions

1. **Engine version pinning.** The template specifies
   `EngineVersion: '16.4'`. Should this be parameterized
   or left as a sensible default that tracks the latest
   stable? Pinning avoids surprise upgrades; a parameter
   adds complexity for no immediate user value. Recommend:
   pin to latest stable at time of implementation, document
   in the template comment.

2. **Studio support.** `studio/lib/dsql-client.ts` and
   `studio/lib/boa-config.ts` read the database via the
   DSQL IAM signer. They will not see RDS projects until
   they learn the `database` config shape and a pg-password
   path. This is a follow-up, not blocking the CLI work.

3. **`boa extend vpc-database` (future).** Moving the
   instance to a private subnet + adding Lambda VPC config
   is a natural follow-up for security-conscious users.
   Not designed here; noted for roadmap.

4. **Multi-AZ / read replicas.** The v1 instance is
   single-AZ for cost. A future extension could add
   `--database rds-ha` with Multi-AZ. Not designed here.

5. **Existing `dsqlEndpoint` consumers.** As of this
   writing, the following files read `cfg.dsqlEndpoint` or
   `dsqlEndpoint` directly: `cli/commands/init.mjs`,
   `cli/commands/deploy.mjs`, `cli/commands/migrate.mjs`,
   `cli/commands/status.mjs`, `cli/commands/verify.mjs`,
   `cli/commands/teardown.mjs`, `cli/lib/auth-schema.mjs`,
   plus test files (`cli/__tests__/init-claudemd.test.mjs`,
   `cli/__tests__/rotate-keys.test.mjs`). All must be
   routed through `database.mjs` or updated to handle
   the `database` config shape.
