# Plan: RDS for PostgreSQL as a Database Option

## Problem

BOA hardwires Aurora DSQL as the only database. DSQL is
serverless and scales to zero, but it imposes constraints
that surprise developers coming from ordinary PostgreSQL:

- No foreign keys (`REFERENCES`), no `SERIAL`, no triggers,
  stored procedures, or synchronous index creation.
- Only available in `us-east-1` / `us-east-2`.
- No way to connect a desktop tool with a stable
  username/password — every connection needs a freshly
  minted IAM auth token.

Some developers want a plain, full-featured PostgreSQL they
can also open in `psql`, TablePlus, or DataGrip from their
laptop with an ordinary username and password. This plan
adds **RDS for PostgreSQL** as an alternative database the
developer selects at `boa init` time:

```bash
boa init my-app --database rds      # RDS for PostgreSQL
boa init my-app                     # DSQL (unchanged default)
```

DSQL stays the default. RDS is opt-in and chosen once, at
project creation, because the database is foundational and
cannot be swapped after data exists.

## Key finding: pgrest-lambda already speaks plain PostgreSQL

The runtime engine needs **no changes**. `pgrest-lambda`'s
`resolveDatabase()` already falls back from `DSQL_ENDPOINT`
to standard PG connection env vars
(`cli/templates/lambda/node_modules/pgrest-lambda/src/index.mjs:36-51`):

```js
const dsql = process.env.DSQL_ENDPOINT;
if (dsql) return { dsqlEndpoint: dsql, region: process.env.REGION_NAME };
return {
  connectionString: process.env.DATABASE_URL || null,
  host: process.env.PG_HOST,
  port: process.env.PG_PORT ? parseInt(...) : undefined,
  user: process.env.PG_USER,
  password: process.env.PG_PASSWORD,
  database: process.env.PG_DATABASE,
  ssl: process.env.PG_SSL === 'true',
};
```

The better-auth provider does the same
(`.../src/auth/providers/better-auth.mjs:53-92`). So the
RDS path is purely a matter of **not** setting
`DSQL_ENDPOINT` and instead setting `PG_HOST` / `PG_PORT` /
`PG_USER` / `PG_PASSWORD` / `PG_DATABASE` / `PG_SSL`.

That collapses the work to three areas: the CloudFormation
template, the CLI (init / migrate / auth-bootstrap / config),
and the docs.

## Connectivity decision

**A `PubliclyAccessible` RDS instance in the account's
default VPC, reached over its public endpoint with a master
username/password.**

Two facts to be precise about, because the first draft of
this plan was sloppy with them:

1. **Every RDS instance lives in a VPC — there is no
   "VPC-less" RDS.** The instance always sits in subnets
   inside a VPC. `PubliclyAccessible: true` does not remove
   the VPC; it assigns the instance a **public DNS name +
   public IP** in addition to its private address. What
   actually makes it reachable from the internet is three
   things together: the instance is in a **public subnet**
   (route table → Internet Gateway), `PubliclyAccessible`
   gives it a public IP, and a **security group** allows
   inbound `5432`. The default VPC already has public subnets
   + an IGW, which is why we target it.

2. **The simplification is that the *Lambda* stays out of
   the VPC, not the database.** The Lambda has no VPC config
   and connects to RDS over the **public endpoint**, exactly
   as the developer's desktop `psql` does. That avoids ENI
   cold-start penalties and the need for NAT / VPC endpoints
   so the Lambda can still reach S3, SSM, etc. Because the
   Lambda is outside the VPC it has no stable source IP or
   security group to allow-list, so ingress is `0.0.0.0/0`
   gated by **TLS + a strong password**. The desktop-access
   requirement forces a public endpoint regardless, so this
   is not really optional given the goals.

**This means the stack DOES author a small amount of
networking** — a `DBSubnetGroup` and a security group built
from the default VPC's subnets. It does **not** create the
VPC, subnets, IGW, or route tables (it reuses the default
VPC's). CloudFormation cannot enumerate the default VPC's
subnets by itself, so the CLI discovers them at init time
and passes them in as parameters (see Design §2).

Trade-offs accepted for v1, surfaced in docs:

- A public RDS endpoint is a larger attack surface than a
  private one. We mitigate with a security group, forced
  SSL, and a strong generated password in SSM (SecureString).
  A future `boa extend vpc-database` can move it to a private
  subnet + add Lambda VPC config.
- RDS does not scale to zero; the smallest instance
  (`db.t4g.micro`) runs ~24/7. This is the explicit cost
  trade for full PostgreSQL + desktop access, and the
  pricing/docs must say so plainly.

## Goals

1. `boa init --database rds` provisions an RDS for
   PostgreSQL instance (in the default VPC, publicly
   accessible) and wires the Lambda + functions to it via
   `PG_*` env vars over the public endpoint. No DSQL
   resources created; the Lambda gets no VPC config.
2. `boa init` with no flag is byte-for-byte unchanged
   (DSQL default).
3. `boa migrate` and the better-auth bootstrap connect to
   RDS with the master username/password instead of a DSQL
   IAM token.
4. The developer gets a desktop connection string
   (host, port, db, user, password) after init.
5. The generated `CLAUDE.md` documents the RDS variant
   (real foreign keys, `SERIAL`, etc. are allowed) and the
   skill docs cover both databases.
6. Any region is allowed for RDS (the `DSQL_REGIONS` gate
   only applies when `--database dsql`).

## Non-goals

- No *custom* or *private* networking — we reuse the
  account's default VPC and place the instance in its public
  subnets. A private-subnet database + Lambda VPC config is a
  future extension (`boa extend vpc-database`). (Note: an RDS
  instance always lives in a VPC; "no VPC" here means we
  don't create one.)
- No swapping an existing project's database type.
- No changes to `pgrest-lambda` (already compatible).
- No Aurora Serverless v2 or RDS Data API (explicitly chose
  instance-based RDS for cost predictability + desktop
  access).
- Studio's `dsql-client.ts` read path — tracked as a
  follow-up (see Open Questions), not blocking the CLI work.

## Design

### 1. Database type is a first-class config field

Add `database` to `.boa/config.json`:

```jsonc
{
  "database": {
    "type": "rds",              // "dsql" | "rds"
    "host": "boa-app.xxxx.us-west-2.rds.amazonaws.com",
    "port": 5432,
    "name": "postgres",
    "user": "boa_admin"
    // password is NOT written to config; it lives in SSM
  },
  // ... existing fields
}
```

For DSQL projects, `database.type` is `"dsql"` and the
existing top-level `dsqlEndpoint` field is retained for
backward compatibility. A small helper resolves either
shape so old configs keep working:

`cli/lib/database.mjs` (new):
- `getDatabaseType(cfg)` → `'dsql'` | `'rds'`
  (defaults to `'dsql'` when `database` absent — back-compat).
- `getDbConnection(cfg, region)` → `{ host, port, dbName,
  user, password }` for the CLI's psql calls. For DSQL it
  mints an IAM token as the password (today's behavior); for
  RDS it reads the master password from SSM.
- `psqlConnString(conn)` → the `host=... port=... dbname=...
  user=... sslmode=require` string both `migrate.mjs` and
  `auth-schema.mjs` build today (currently duplicated).

This centralizes the DSQL-vs-RDS branch so `migrate.mjs`,
`auth-schema.mjs`, and `status`/`verify` share one code
path.

### 2. CloudFormation: a second template, selected at deploy

The base template (`cli/templates/backend.yaml`) is DSQL.
Rather than thread CFN `Conditions` through every DSQL/RDS
divergence (the IAM policy, env vars, and the cluster
resource all differ), add a parallel template
`cli/templates/backend-rds.yaml` that is identical to the
base **except** the database section. This mirrors how the
ALB extension already swaps a whole subsystem, and keeps
each template readable.

`backend-rds.yaml` differences from `backend.yaml`:

- **Remove** `DsqlCluster`.
- **Add** parameters:
  - `DbMasterUsername` (default `boa_admin`)
  - `DbInstanceClass` (default `db.t4g.micro`)
  - `DbAllocatedStorage` (default `20`)
  - `DefaultVpcId` (`AWS::EC2::VPC::Id`) — the default VPC,
    discovered by the CLI (see below).
  - `DbSubnetIds` (`List<AWS::EC2::Subnet::Id>`) — the
    default VPC's public subnets, discovered by the CLI.
    Needed because CloudFormation cannot enumerate a VPC's
    subnets on its own.
- **Add** resources:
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
      VpcId: !Ref DefaultVpcId          # SGs are VPC-scoped
      SecurityGroupIngress:
        - IpProtocol: tcp
          FromPort: 5432
          ToPort: 5432
          CidrIp: 0.0.0.0/0    # v1: open + SSL required; tighten in docs

  DbInstance:
    Type: AWS::RDS::DBInstance
    DeletionPolicy: Snapshot          # never silently destroy data
    UpdateReplacePolicy: Snapshot
    Properties:
      Engine: postgres
      DBInstanceClass: !Ref DbInstanceClass
      AllocatedStorage: !Ref DbAllocatedStorage
      DBName: postgres
      MasterUsername: !Ref DbMasterUsername
      MasterUserPassword: !Sub '{{resolve:ssm-secure:/${ProjectName}/db-master-password}}'
      DBSubnetGroupName: !Ref DbSubnetGroup
      PubliclyAccessible: true          # public DNS/IP; still inside the VPC
      StorageEncrypted: true
      VPCSecurityGroups: [!GetAtt DbSecurityGroup.GroupId]
      DeletionProtection: true
      BackupRetentionPeriod: 7
  ```
  Reuses the account's default VPC and its public subnets —
  the template creates only the subnet group + security
  group, never the VPC/subnets/IGW. The CLI discovers
  `DefaultVpcId` and `DbSubnetIds` before deploy
  (`aws ec2 describe-vpcs --filters Name=isDefault,Values=true`
  then `aws ec2 describe-subnets --filters
  Name=vpc-id,...`) and passes them as parameters. If no
  default VPC exists, init fails early with a clear message
  (see Edge cases).
- **Replace** the Lambda env block on **both** `ApiFunction`
  and `FunctionsLambda`: drop `DSQL_ENDPOINT`, add
  ```yaml
  PG_HOST: !GetAtt DbInstance.Endpoint.Address
  PG_PORT: !GetAtt DbInstance.Endpoint.Port
  PG_USER: !Ref DbMasterUsername
  PG_PASSWORD: !Sub '{{resolve:ssm-secure:/${ProjectName}/db-master-password}}'
  PG_DATABASE: postgres
  PG_SSL: 'true'
  REGION_NAME: !Ref 'AWS::Region'   # kept; auth/SES still use it
  ```
- **Replace** the `DsqlConnect` IAM policy on both roles:
  RDS over username/password needs **no** `dsql:*` or
  `rds-db:connect` IAM permission. Drop the policy
  entirely (the roles keep `AWSLambdaBasicExecutionRole`,
  SSM read, S3, and self-invoke).
- **Replace** the `DsqlEndpoint` output with
  `DbEndpoint` (`!GetAtt DbInstance.Endpoint.Address`) and
  add `DbPort`.

Template selection in `cli/lib/extensions.mjs`
`resolveTemplate()` / `cli/lib/deploy.mjs` and the
`TEMPLATE_PATH` constant in `init.mjs`: pick
`backend-rds.yaml` when `database.type === 'rds'`, else
`backend.yaml`. The ALB merge logic in `mergeTemplate()`
operates on whichever base is chosen — verify the ALB
resource-strip list still matches (it touches only API
Gateway resources, which are identical across both
templates, so ALB + RDS compose cleanly).

Add the new RDS logical IDs to `CONCEPT_OF` in
`deploy.mjs:188` so the progress UI shows "Database" for
`DbInstance` / `DbSubnetGroup` / `DbSecurityGroup`.

### 3. CLI: `boa init --database <dsql|rds>`

`cli/commands/init.mjs`:

- `parseArgs()` gains `--database` (alias accept `--db`),
  default `dsql`. Validate it is one of `dsql` | `rds`.
- **Region validation** (`validateRegion`) only enforces
  `DSQL_REGIONS` when type is `dsql`. For `rds`, any region
  the caller is configured for is fine.
- **Default-VPC discovery** (RDS only): query the default
  VPC and its subnets, fail early if none exists:
  ```
  vpcId   = aws ec2 describe-vpcs   --filters Name=isDefault,Values=true --query 'Vpcs[0].VpcId'
  subnets = aws ec2 describe-subnets --filters Name=vpc-id,Values=<vpcId> --query 'Subnets[].SubnetId'
  ```
  Pass `DefaultVpcId` + `DbSubnetIds` as CFN parameters
  (`DbSubnetIds` joined comma-delimited). RDS needs subnets
  in ≥2 AZs for a subnet group — default VPC subnets satisfy
  this; assert ≥2 and surface a clear error otherwise.
- **Secret generation**: for RDS, generate a master
  password (e.g. `randomBytes(24)` base64, stripped to a
  charset RDS accepts — no `/@" `) and store it in SSM as a
  **SecureString** at `/${name}/db-master-password` *before*
  `deployStack` (the template resolves it via
  `{{resolve:ssm-secure:...}}`). Reuse a new
  `aws.ssmPutSecureParameter()` wrapper (`--type
  SecureString`).
- Select the template via the new resolver.
- After deploy, read outputs `DbEndpoint` / `DbPort`
  instead of `DsqlEndpoint`; build the `database` config
  block.
- **Auth bootstrap**: call the type-aware bootstrap (below).
- Write `database` into config; keep `dsqlEndpoint` only
  for the DSQL path.
- Print a desktop connection block for RDS:
  ```
  Database (PostgreSQL):
    Host:     boa-app.xxxx.us-west-2.rds.amazonaws.com
    Port:     5432
    Database: postgres
    User:     boa_admin
    Password: (stored in SSM at /boa-app/db-master-password)
    psql "host=... port=5432 dbname=postgres user=boa_admin sslmode=require"
  ```

### 4. CLI: migrate + auth bootstrap become type-aware

Both currently hardcode a DSQL token + `user=admin`
(`migrate.mjs:43-45`, `auth-schema.mjs:11-12`). Refactor
both to use `database.getDbConnection()` +
`database.psqlConnString()`:

- DSQL → `user=admin`, password = `dsqlGenerateAuthToken()`.
- RDS → `user=<master>`, password = SSM secure param read.

`migrate.mjs` currently guards on `cfg.dsqlEndpoint`; change
to guard on a resolved connection from `getDbConnection()`
so it works for both. The migration history table, checksum
logic, and PostgREST cache refresh are database-agnostic and
stay as-is.

### 5. Docs + generated CLAUDE.md

- `init.mjs` `generateClaudeMd()`: branch the "Critical
  Rules" DSQL-constraints section and the architecture
  diagram on database type. For RDS, state that foreign
  keys, `SERIAL`, triggers, and synchronous `CREATE INDEX`
  **are** supported, and that the DB is reachable from the
  desktop. Replace the `dsqlEndpoint` config bullet with the
  `database` block.
- Add `cli/skill/docs/RDS-PATTERNS.md` (mirrors
  `DSQL-PATTERNS.md` but for full PostgreSQL) and have
  `copySkill()` ship it. The DSQL-PATTERNS doc reference in
  the generated CLAUDE.md becomes conditional.
- Update `plugin/skills/boa/SKILL.md` and
  `plugin/docs/` so the skill explains the choice and the
  constraints of each database, plus the
  `boa init --database rds` invocation.
- Update root `CLAUDE.md` AWS Stack table + Critical Rules
  to note RDS is an available database option (DSQL stays
  default).

## Files to change

**New:**
- `cli/templates/backend-rds.yaml` — RDS variant of the stack.
- `cli/lib/database.mjs` — type-aware connection resolver +
  shared psql conn-string builder.
- `cli/skill/docs/RDS-PATTERNS.md` + `plugin/docs/RDS-PATTERNS.md`.

**Modified:**
- `cli/commands/init.mjs` — `--database` flag, region gate,
  master-password SSM, template selection, output parsing,
  config block, connection summary, CLAUDE.md branch.
- `cli/commands/migrate.mjs` — use `database.mjs` resolver.
- `cli/lib/auth-schema.mjs` — use `database.mjs` resolver.
- `cli/lib/aws.mjs` — add `ssmPutSecureParameter()` and
  `describeDefaultVpc()` / `describeVpcSubnets()` wrappers;
  RDS doesn't need a new token helper (uses SSM read).
- `cli/lib/deploy.mjs` — `CONCEPT_OF` entries for RDS
  resources; template selection awareness.
- `cli/lib/extensions.mjs` — `resolveTemplate()` picks base
  by database type; confirm ALB merge composes with RDS base.
- `cli/lib/constants.mjs` — keep `DSQL_REGIONS`; document it
  is DSQL-only.
- `cli/commands/status.mjs` / `verify.mjs` (if they read
  `dsqlEndpoint`) — route through `database.mjs`.
- `plugin/skills/boa/SKILL.md`, `plugin/docs/*`, root
  `CLAUDE.md` — document the option.

## Edge cases

- **No default VPC** in the account/region (many corp
  accounts delete it): subnet discovery returns nothing.
  Detect up front in `init` and fail with a clear message +
  the `aws ec2 create-default-vpc` hint, rather than a raw
  CFN rollback 8 minutes in.
- **Default VPC with subnets in only one AZ**: a
  `DBSubnetGroup` requires ≥2 AZs. Assert during discovery
  and surface a clear error.
- **Master password charset**: RDS rejects `/`, `@`, `"`,
  spaces. Generate from a safe charset.
- **`{{resolve:ssm-secure}}` requires the param to exist
  before deploy** and the deploy role to have
  `ssm:GetParameters` + KMS decrypt on the default key —
  verify in a sandbox deploy.
- **Teardown**: `DeletionPolicy: Snapshot` means teardown
  leaves a final snapshot (and the SSM password). Document
  this and that the snapshot incurs storage cost until
  deleted.
- **Provisioning time**: an RDS instance takes 5-10 min vs
  DSQL's seconds. The deploy progress UI already streams; no
  code change, but the timeout (`30 min`) comfortably covers
  it.

## Testing (per repo convention: validate manually, then eval)

1. **Manual, real deploy** (the `feedback_dev_process`
   rule — never document what isn't deployed):
   - `boa init rds-test --database rds --region us-west-2`
     (a non-DSQL region, to prove the gate lifted).
   - Confirm: instance comes up, auth tables bootstrap,
     `boa migrate` applies a migration that **uses a foreign
     key and SERIAL** (proving full PG), REST API serves the
     table, `psql` connects from the desktop with the SSM
     password.
   - `boa init dsql-test` (no flag) — confirm unchanged.
   - ALB + RDS together: `boa extend alb` on the RDS project.
2. **Eval scenario** (`evals/`): add a scenario that asks
   the agent to "create a backend with a real relational
   schema with foreign keys" and assert it picks
   `--database rds` and writes FK-using migrations. Run via
   the skill harness, not by hand.
3. Existing DSQL evals must still pass unchanged.

## Open questions / follow-ups

- **Studio** (`studio/lib/dsql-client.ts`,
  `studio/lib/boa-config.ts`, `studio/types/boa.ts`) reads
  the DB directly with the DSQL signer for its table
  browser. It will not see RDS projects until it learns the
  `database` config shape and a pg-password path. Out of
  scope for this plan (CLI-first); file as a Studio
  follow-up so the management UI supports RDS table
  browsing.
- A later `boa extend vpc-database` to make the instance
  private + add Lambda VPC config, for users who don't need
  desktop access and want a smaller attack surface.

## Execution

Per `CLAUDE.md`, run this through rring rather than editing
directly:

```bash
rring start rds-database "Add RDS for PostgreSQL as a boa init --database option"
rring design rds-database
rring task rds-database
rring work
rring review rds-database
```
