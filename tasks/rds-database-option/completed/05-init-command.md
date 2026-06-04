# Task 05: Init Command Changes

**Agent:** implementer
**Design:** docs/design/rds-database-option.md

**Depends on:** Task 02, Task 03, Task 04, Task 06

## Objective

Add `--database` flag to `boa init`, implement conditional
region validation, VPC discovery, password generation, SSM
storage, template selection, RDS output parsing, config
writing, and connection summary display.

## Target Tests

From Task 01:
- Section 1: All argument parsing tests
- Section 2: All region validation tests
- Section 3: All VPC discovery and validation tests
- Section 4: All password generation tests
- Section 16: Config shape tests

## Implementation

### 1. `parseArgs()` — Add `--database` / `--db` Flag

In `cli/commands/init.mjs`, modify `parseArgs()` (around
line 41-55) to recognize `--database` and `--db`:

```javascript
let databaseType = 'dsql';
// In the args loop:
if (arg === '--database' || arg === '--db') {
  databaseType = args[++i];
  const valid = ['dsql', 'rds'];
  if (!valid.includes(databaseType)) {
    throw new Error(
      `Invalid database type '${databaseType}'.\n  --database accepts 'dsql' or 'rds'.`
    );
  }
}
```

Return `databaseType` from `parseArgs()`.

### 2. Conditional Region Validation

Replace the unconditional `validateRegion(region)` call
(around line 32-34) with:

```javascript
if (databaseType === 'dsql') validateRegion(region);
```

### 3. VPC Discovery (RDS only)

After region validation, before deploy, add RDS-specific
steps:

```javascript
if (databaseType === 'rds') {
  status('Discovering default VPC...');
  const vpcId = aws.describeDefaultVpc(region);
  if (!vpcId) {
    error(`No default VPC found in ${region}.\n  RDS requires a default VPC with public subnets.\n  Create one with: aws ec2 create-default-vpc --region ${region}`);
  }
  const subnets = aws.describeVpcSubnets(vpcId, region);
  const azs = new Set(subnets.map(s => s.Az));
  if (azs.size < 2) {
    error('Default VPC has subnets in only 1 availability zone.\n  RDS requires subnets in at least 2 AZs for the DB subnet group.');
  }
  const subnetIds = subnets.map(s => s.SubnetId).join(',');
}
```

### 4. Password Generation + SSM Storage (RDS only)

```javascript
if (databaseType === 'rds') {
  status('Generating master password...');
  const password = randomBytes(24)
    .toString('base64')
    .replace(/[+/=@"'\s]/g, '')
    .slice(0, 30);
  status('Storing password in SSM...');
  aws.ssmPutSecureParameter(
    `/${stackName}/db-master-password`, password, region
  );
}
```

Add `import { randomBytes } from 'node:crypto';` at top.

### 5. Template Selection

Replace the hardcoded `TEMPLATE_PATH` constant with a
call to the updated `resolveTemplate()`:

```javascript
import { resolveTemplate } from '../lib/extensions.mjs';
const templatePath = resolveTemplate(projectDir, databaseType);
```

### 6. CFN Parameters (RDS)

When calling `deployStack()`, conditionally add:
```javascript
if (databaseType === 'rds') {
  params.DefaultVpcId = vpcId;
  params.DbSubnetIds = subnetIds;
}
```

### 7. Output Parsing + Config Writing (RDS)

After stack deploy, branch on database type for outputs:

```javascript
if (databaseType === 'rds') {
  const dbHost = getOutputValue(outputs, 'DbEndpoint');
  const dbPort = getOutputValue(outputs, 'DbPort');
  cfg.database = {
    type: 'rds',
    host: dbHost,
    port: parseInt(dbPort, 10),
    name: 'postgres',
    user: 'boa_admin'
  };
} else {
  cfg.dsqlEndpoint = getOutputValue(outputs, 'DsqlEndpoint');
}
```

### 8. Connection Summary (RDS)

After stack deploy, print RDS connection info:
```javascript
if (databaseType === 'rds') {
  console.log(`\nDatabase (PostgreSQL):`);
  console.log(`  Host:     ${cfg.database.host}`);
  console.log(`  Port:     ${cfg.database.port}`);
  console.log(`  Database: postgres`);
  console.log(`  User:     boa_admin`);
  console.log(`  Password: (stored in SSM at /${stackName}/db-master-password)`);
  console.log(`\n  psql "host=${cfg.database.host} port=5432 dbname=postgres user=boa_admin sslmode=require"`);
  console.log(`\n  Retrieve password:`);
  console.log(`    aws ssm get-parameter --name /${stackName}/db-master-password --with-decryption --query Parameter.Value --output text`);
}
```

### 9. Auth Bootstrap

Update the `bootstrapBetterAuthSchema()` call to pass
`cfg` instead of the raw endpoint:

```javascript
bootstrapBetterAuthSchema(cfg, region);
```

### 10. Init Output Header

Add database type to the pre-deploy summary (RDS only):
```
  Database: RDS for PostgreSQL
```

### 11. Constants Comment

In `cli/lib/constants.mjs`, add a comment above or beside
the `DSQL_REGIONS` array documenting that it applies only
to DSQL (not RDS):

```javascript
// DSQL-only: RDS has no region restriction
export const DSQL_REGIONS = ['us-east-1', 'us-east-2'];
```

## Acceptance Criteria

- All Sections 1, 2, 3, 4, and 16 tests from Task 01 pass.
- DSQL init path is byte-for-byte unchanged in behavior.
- Existing init tests still pass.

## Conflict Criteria

If `parseArgs()` structure has changed significantly from
what the design describes (line 41-55), adapt to the
current structure. The key requirement is that `--database`
/ `--db` is parsed and validated before any AWS calls. If
`resolveTemplate` import already exists, verify it accepts
the database type parameter (from Task 06).
