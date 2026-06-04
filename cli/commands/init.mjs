import { randomBytes } from 'node:crypto';
import {
  copyFileSync, existsSync, mkdirSync, readdirSync, writeFileSync,
} from 'node:fs';
import { basename, join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import * as aws from '../lib/aws.mjs';
import * as deployLib from '../lib/deploy.mjs';
import * as config from '../lib/config.mjs';
import { generateKeys } from '../lib/keys.mjs';
import { ok, header } from '../lib/output.mjs';
import {
  TOOLS, DSQL_REGIONS, getOutputValue, REPO_URL,
} from '../lib/constants.mjs';
import {
  ensureLambdaDepsInstalled,
  getPinnedPgrestLambdaVersion,
} from '../lib/lambda-deps.mjs';
import { copySkill } from '../lib/skill.mjs';
import { bootstrapBetterAuthSchema } from '../lib/auth-schema.mjs';
import { resolveTemplate } from '../lib/extensions.mjs';

const __dirname = dirname(fileURLToPath(import.meta.url));
const templatesDir = join(__dirname, '..', 'templates');

export function validateStackName(name) {
  if (name.length === 1) return /^[a-z0-9]$/.test(name);
  return /^[a-z][a-z0-9-]*[a-z0-9]$/.test(name);
}

export function validateRegion(region, databaseType = 'dsql') {
  if (databaseType === 'rds') return true;
  return DSQL_REGIONS.includes(region);
}

export function validateVpcDiscovery(vpcId, region) {
  if (!vpcId) {
    throw new Error(
      `No default VPC found in ${region}.\n`
        + `  RDS requires a default VPC with public subnets.\n`
        + `  Create one with: aws ec2 create-default-vpc --region ${region}`
    );
  }
}

export function validateVpcSubnets(subnets) {
  const azs = new Set(subnets.map(s => s.Az));
  if (azs.size < 2) {
    throw new Error(
      'Default VPC has subnets in only 1 availability zone.\n'
        + '  RDS requires subnets in at least 2 AZs for the DB subnet group.'
    );
  }
  return subnets.map(s => s.SubnetId).join(',');
}

export function generateRdsPassword() {
  return randomBytes(48)
    .toString('base64')
    .replace(/[+/=@"'\s]/g, '')
    .slice(0, 30);
}

function extractVersion(output) {
  const match = output.match(/(\d+\.\d+(\.\d+)?)/);
  return match ? match[1] : 'installed';
}

export function parseArgs(args) {
  let name = null;
  let region = null;
  let databaseType = 'dsql';

  for (let i = 0; i < args.length; i++) {
    if (args[i] === '--region' && i + 1 < args.length) {
      region = args[i + 1];
      i++;
    } else if (args[i] === '--database' || args[i] === '--db') {
      if (i + 1 >= args.length || args[i + 1].startsWith('--')) {
        throw new Error(
          `--database requires a value.\n  --database accepts 'dsql' or 'rds'.`
        );
      }
      databaseType = args[++i];
      const valid = ['dsql', 'rds'];
      if (!valid.includes(databaseType)) {
        throw new Error(
          `Invalid database type '${databaseType}'.\n  --database accepts 'dsql' or 'rds'.`
        );
      }
    } else if (!args[i].startsWith('--') && name === null) {
      name = args[i];
    }
  }

  return { name, region, databaseType };
}

export function generateClaudeMd(stackName, cfg) {
  return `# BOA Backend — ${stackName}

This project has a BOA backend deployed on AWS. Use the \`boa\` CLI for all backend operations.

## Full Skill Reference

The complete BOA skill and docs are bundled locally in \`.boa/skill/\`. Load these on demand when you need detailed patterns:

- **Skill**: .boa/skill/SKILL.md — Full skill instructions (start here)
- **REST API**: .boa/skill/docs/REST-API.md
- **Access Policies**: .boa/skill/docs/POLICIES.md
- **Auth Patterns**: .boa/skill/docs/AUTH-PATTERNS.md
- **DSQL Patterns**: .boa/skill/docs/DSQL-PATTERNS.md
- **Migrations**: .boa/skill/docs/MIGRATIONS.md
- **Storage**: .boa/skill/docs/STORAGE-PATTERNS.md
- **Functions**: .boa/skill/docs/FUNCTIONS.md
- **Architecture**: .boa/skill/docs/ARCHITECTURE.md
- **Pitfalls**: .boa/skill/docs/PITFALLS.md

These are updated whenever you run \`boa deploy\`.

## Communication Style

You are a confident backend engineer pair-programming with the developer.
- **Narrate, don't dump.** Before running a command, explain what you're doing in one plain sentence. After it finishes, summarize the outcome.
- **Use the developer's language.** Say "creating your database" not "provisioning an Aurora DSQL cluster."
- **Hide backend plumbing.** Show outcomes, not IAM tokens or CloudFormation IDs.
- **Be brief and direct.** One sentence before an action, one sentence after.
- **When something fails, explain the fix — not the internals.**
- **Never open HTML via \`file://\`.** Always start a local dev server (\`npx vite\`, \`npx serve\`).

## Architecture

\`\`\`
Client App (React/Next.js/Vue)  ──  @supabase/supabase-js (drop-in client)
    │
    ▼
API Gateway REST + WAF (HTTPS, rate limiting)
    │
    ▼
Lambda (direct invoke) ─── pgrest-lambda engine (handles JWT + CORS + routing)
    │
    ├──▶ Aurora DSQL ─── PostgreSQL (PostgREST-compatible REST API)
    ├──▶ Amazon S3 ─── File storage (presigned URLs only)
    └──▶ better-auth ─── User management (GoTrue-compatible auth)
\`\`\`

Everything is serverless. No servers to manage. Scales to zero, scales to millions.

The REST API and auth engine are provided by [\`pgrest-lambda\`](${REPO_URL.replace('boa', 'pgrest-lambda')}) — an npm library that introspects your database schema at runtime and auto-generates a full PostgREST-compatible REST API with GoTrue-compatible auth. \`@supabase/supabase-js\` works as a drop-in client.

## BOA CLI

All operations go through the \`boa\` CLI. The developer can also run these commands directly.

| Command | What it does |
|---------|-------------|
| \`boa deploy\` | Rebuild + redeploy (SAM build/deploy, bundle policies) |
| \`boa migrate\` | Apply pending SQL migrations to the database |
| \`boa verify\` | Check all backend components are correct |
| \`boa status\` | Show backend info, tables, pending migrations |
| \`boa check\` | Check required tools + AWS credentials |
| \`boa extend <name>\` | Add an optional extension (e.g., alb) |
| \`boa remove <name>\` | Remove an extension |
| \`boa teardown\` | Destroy everything (with confirmation) |

## Critical Rules

These come from hundreds of real AI-built backends. Every rule prevents a real failure.

1. **Auth provider**: New projects use \`AUTH_PROVIDER=better-auth\`; do not add Cognito unless the developer explicitly asks for a legacy provider.
2. **Lambda runtime**: Always Node.js 20.x — never Python (binary dependency failures)
3. **Reserved env vars**: Never set \`AWS_REGION\` as Lambda env var — use \`REGION_NAME\`
4. **S3 security**: Never make buckets public — always use presigned URLs
5. **Amplify redirects**: Never use \`/<*>\` as SPA redirect — use regex excluding static assets
${cfg.database?.type === 'rds' ? `6. **Foreign keys, SERIAL, triggers, and stored procedures are supported**
7. **Database is RDS for PostgreSQL (not Aurora DSQL)**
8. **Connection: host/port/user/password (not IAM token)**
9. **Password stored in SSM at /${stackName}/db-master-password**` : `6. **DSQL auth**: Always use IAM authentication tokens — never hardcode credentials
7. **No foreign keys (REFERENCES)** — DSQL doesn't support them
8. **No SERIAL** — use generated columns or application UUIDs
9. **No triggers or stored procedures**`}
10. **Access policies required with tables**: When creating tables, always write access policies too — tables without policies return 403 on all requests
11. **Never tear down to fix a problem**: Diagnose and fix the specific issue. \`boa teardown\` destroys the database, user accounts, and uploaded files — all irreplaceable.
12. **Extensions are optional**: The default backend works without any extensions.

## Adding Tables and Policies

### Write migrations in \`migrations/\`

${cfg.database?.type === 'rds' ? `**Full PostgreSQL features available:**
- Foreign keys (\`REFERENCES\`) — use them freely
- \`SERIAL\` / \`BIGSERIAL\` — auto-increment IDs
- Triggers, stored procedures, and functions
- Standard \`CREATE INDEX\` (synchronous)
- Name foreign key columns with \`_id\` suffix for automatic resource embedding

\`\`\`sql
-- migrations/001_create_todos.sql
CREATE TABLE IF NOT EXISTS todos (
  id SERIAL PRIMARY KEY,
  user_id INTEGER NOT NULL REFERENCES users(id),
  title TEXT NOT NULL,
  completed BOOLEAN DEFAULT FALSE,
  created_at TIMESTAMPTZ DEFAULT NOW()
);
\`\`\`` : `**DSQL constraints:**
- No \`REFERENCES\` (foreign keys) — document relationships in comments
- No \`SERIAL\` / \`BIGSERIAL\` — use \`TEXT DEFAULT gen_random_uuid()::text\`
- \`CREATE INDEX ASYNC\` — DSQL requires ASYNC for all index creation
- No triggers, stored procedures, or functions
- Name foreign key columns with \`_id\` suffix for automatic resource embedding

\`\`\`sql
-- migrations/001_create_todos.sql
CREATE TABLE IF NOT EXISTS todos (
  id TEXT PRIMARY KEY DEFAULT gen_random_uuid()::text,
  user_id TEXT NOT NULL,  -- references users(id)
  title TEXT NOT NULL,
  completed BOOLEAN DEFAULT FALSE,
  created_at TIMESTAMPTZ DEFAULT NOW()
);
\`\`\``}

### Write access policies in \`policies/\`

**Every table needs an access policy.** Without one, all requests return 403.

\`\`\`cedar
// policies/default.cedar — standard ownership-based access
permit(
    principal is PgrestLambda::User,
    action in [PgrestLambda::Action::"select", PgrestLambda::Action::"update", PgrestLambda::Action::"delete"],
    resource is PgrestLambda::Row
) when { resource has user_id && resource.user_id == principal };

permit(principal is PgrestLambda::User, action == PgrestLambda::Action::"insert", resource is PgrestLambda::Table);
permit(principal is PgrestLambda::ServiceRole, action, resource);
\`\`\`

### Deploy changes

\`\`\`bash
boa deploy    # bundles policies into Lambda and applies pending migrations
\`\`\`

## REST API

Every table is automatically available after deploying migrations:

\`\`\`
GET    /rest/v1/<table>                — list rows (with filtering, ordering, pagination)
POST   /rest/v1/<table>                — insert rows
PATCH  /rest/v1/<table>?id=eq.<value>  — update rows
DELETE /rest/v1/<table>?id=eq.<value>  — delete rows
\`\`\`

All requests require an \`apikey\` header. Authenticated requests also include \`Authorization: Bearer <token>\`.

**Resource embedding** — fetch related data in one request using \`select\` with parentheses (works automatically with \`_id\` columns):

\`\`\`javascript
const { data } = await supabase
  .from('games')
  .select('*, game_stats(goals, assists, players(name, position))');
\`\`\`

## Authentication

Auth endpoints work immediately — no tables or policies needed.

\`\`\`
POST /auth/v1/signup                         — sign up
POST /auth/v1/token?grant_type=password      — sign in
POST /auth/v1/token?grant_type=refresh_token — refresh
GET  /auth/v1/user                           — current user
POST /auth/v1/logout                         — sign out
\`\`\`

## Frontend Configuration

\`\`\`bash
npm install @supabase/supabase-js
\`\`\`

\`\`\`javascript
import { createClient } from '@supabase/supabase-js';

const supabase = createClient(
  '${cfg.apiUrl}',
  '${cfg.anonKey}'
);

// Auth
await supabase.auth.signUp({ email, password });
await supabase.auth.signInWithPassword({ email, password });

// Data
const { data } = await supabase.from('todos').select('*');
await supabase.from('todos').insert({ title: 'Buy milk', user_id: userId });
\`\`\`

## Configuration

Backend configuration is in \`.boa/config.json\`:
- **apiUrl**: ${cfg.apiUrl} (API Gateway endpoint, primary entry point)
- **apiGateway**: REST API ID, stage name
- **anonKey**: Public key for client-side access
- **serviceRoleKey**: Admin key (server-side only, bypasses authorization)
- **authProvider**: ${cfg.authProvider}
- **pgrestLambdaVersion**: ${cfg.pgrestLambdaVersion}
- **bucketName**: ${cfg.bucketName}
${cfg.database?.type === 'rds' ? `- **database**: ${cfg.database.host}:${cfg.database.port} (RDS for PostgreSQL)` : `- **dsqlEndpoint**: ${cfg.dsqlEndpoint}`}
- **region**: ${cfg.region}

## Repository

BOA source, templates, and docs: ${REPO_URL}
`;
}

export async function scaffoldFunctions(projectRoot) {
  const functionsDir = join(projectRoot, 'functions');
  const helloDir = join(functionsDir, 'hello');

  if (!existsSync(functionsDir)) {
    mkdirSync(functionsDir, { recursive: true });
    mkdirSync(helloDir);
    copyFileSync(
      join(templatesDir, 'functions/hello/index.mjs'),
      join(helloDir, 'index.mjs'),
    );
    copyFileSync(
      join(templatesDir, 'functions/hello/boa.json'),
      join(helloDir, 'boa.json'),
    );
  }
}

export default async function init(args) {
  const parsed = parseArgs(args);
  let name = parsed.name || basename(process.cwd());
  const regionFlag = parsed.region;
  const databaseType = parsed.databaseType;

  // 1. Check prerequisites
  console.log('Checking prerequisites...');
  for (const { name: toolName, cmd } of TOOLS) {
    try {
      const output = aws.exec(cmd);
      const version = extractVersion(output);
      ok(`${toolName} ${version}`);
    } catch {
      console.error(`Error: ${toolName} is not installed.`);
      process.exit(1);
    }
  }

  console.log('');

  // 2. Check AWS credentials
  console.log('Verifying AWS credentials...');
  let accountId;
  try {
    const identity = aws.stsGetCallerIdentity();
    accountId = identity.Account;
    ok(`Authenticated as account ${accountId}`);
  } catch {
    console.error(
      'Error: AWS credentials are not configured or are invalid.'
    );
    console.error("Run 'aws configure' or 'aws sso login' first.");
    process.exit(1);
  }

  // 3. Resolve and validate region
  let region = regionFlag;
  if (!region) {
    try {
      region = aws.exec('aws configure get region');
    } catch {
      console.error(
        'Error: No region specified and none found in AWS config.'
      );
      console.error(
        "Use --region <region> or run 'aws configure' first."
      );
      process.exit(1);
    }
  }

  if (!validateRegion(region, databaseType)) {
    console.error(
      `Error: Aurora DSQL requires us-east-1 or us-east-2. Got: ${region}`
    );
    process.exit(1);
  }
  ok(`Region: ${region}`);
  if (databaseType === 'rds') {
    console.log('  Database: RDS for PostgreSQL');
  }
  console.log('');

  // 4. Validate stack name
  if (!validateStackName(name)) {
    console.error(
      'Error: Stack name must contain only lowercase letters,' +
      ' numbers, and hyphens.'
    );
    process.exit(1);
  }

  // 5. Create project directory if name was provided
  if (parsed.name) {
    mkdirSync(parsed.name, { recursive: true });
    process.chdir(parsed.name);
  }

  // 6. Scaffold directories and .gitignore
  mkdirSync('migrations', { recursive: true });
  mkdirSync('policies', { recursive: true });
  mkdirSync('.boa', { recursive: true });
  if (!existsSync('.gitignore')) {
    writeFileSync('.gitignore', '.boa/\nnode_modules/\n');
  }

  // 6b. Scaffold functions/hello/ example
  await scaffoldFunctions(process.cwd());

  // 6c. RDS-specific: VPC discovery, password generation, SSM storage
  let vpcId;
  let subnetIds;
  if (databaseType === 'rds') {
    console.log('Discovering default VPC...');
    vpcId = aws.describeDefaultVpc(region);
    validateVpcDiscovery(vpcId, region);
    const subnets = aws.describeVpcSubnets(vpcId, region);
    subnetIds = validateVpcSubnets(subnets);
    ok(`Default VPC: ${vpcId} (${subnets.length} subnets)`);

    console.log('Generating master password...');
    const password = generateRdsPassword();
    ok('Password generated (30 chars, alphanumeric)');
    console.log('Storing password in SSM...');
    aws.ssmPutSecureParameter(
      `/${name}/db-master-password`, password, region
    );
    ok(`Password stored at /${name}/db-master-password`);
    console.log('');
  }

  // 7. Generate JWT secret
  console.log('Generating secrets...');
  const jwtSecret = randomBytes(32).toString('base64');
  const betterAuthSecret = randomBytes(48).toString('base64');

  // 8. Store in SSM
  aws.ssmPutParameter(`/${name}/jwt-secret`, jwtSecret, region);
  ok(`JWT secret stored at /${name}/jwt-secret`);
  aws.ssmPutParameter(
    `/${name}/better-auth-secret`, betterAuthSecret, region
  );
  ok(`better-auth secret stored at /${name}/better-auth-secret`);

  // 8b. Generate anon + service-role keys and store in SSM. The CFN
  // template references these via `{{resolve:ssm:...}}`, so they
  // must exist before deployStack runs.
  const { anonKey, serviceRoleKey } = generateKeys(jwtSecret);
  aws.ssmPutParameter(`/${name}/anon-key`, anonKey, region);
  ok(`Anon key stored at /${name}/anon-key`);
  aws.ssmPutParameter(`/${name}/service-role-key`, serviceRoleKey, region);
  ok(`Service role key stored at /${name}/service-role-key`);
  console.log('');

  // 9. Ensure lambda dependencies match the pinned pgrest-lambda version
  ensureLambdaDepsInstalled();

  // 10. Package Lambda and upload artifacts
  console.log('Packaging Lambda...');
  const templatePath = resolveTemplate(process.cwd(), databaseType);
  const { lambdaKey, functionsKey, templateUrl } = await deployLib.packageArtifacts({
    projectDir: process.cwd(),
    templatePath,
    region,
    stackName: name,
  });

  console.log('');

  // 11. Deploy CloudFormation stack
  console.log(`Deploying stack '${name}' to ${region}...`);
  const parameters = { ProjectName: name, LambdaS3Key: lambdaKey };
  if (functionsKey) {
    parameters.FunctionsLambdaS3Key = functionsKey;
  }
  if (databaseType === 'rds') {
    parameters.DefaultVpcId = vpcId;
    parameters.DbSubnetIds = subnetIds;
  }
  const accountIdForBucket = accountId;
  parameters.LambdaS3Bucket =
    deployLib.artifactsBucketName(accountIdForBucket, region);
  await deployLib.deployStack({
    stackName: name, region, templateUrl, parameters,
  });

  // 12. Extract CloudFormation outputs
  console.log('');
  console.log('Extracting stack outputs...');
  const outputs = aws.cfnDescribeStacks(name, region);
  const apiGatewayUrl = getOutputValue(
    outputs, 'ApiGatewayUrl'
  );
  const restApiId = getOutputValue(outputs, 'RestApiId');
  const bucketName = getOutputValue(outputs, 'BucketName');

  let dsqlEndpoint;
  let databaseConfig;
  if (databaseType === 'rds') {
    const dbHost = getOutputValue(outputs, 'DbEndpoint');
    const dbPort = getOutputValue(outputs, 'DbPort');
    databaseConfig = {
      type: 'rds',
      host: dbHost,
      port: parseInt(dbPort, 10),
      name: 'postgres',
      user: 'boa_admin',
    };
  } else {
    dsqlEndpoint = getOutputValue(outputs, 'DsqlEndpoint');
  }
  const apiUrl = apiGatewayUrl;

  // 12b. Bootstrap better-auth's private schema.
  console.log('Creating auth tables...');
  const bootstrapCfg = {
    stackName: name,
    ...(databaseType === 'rds' ? { database: databaseConfig } : { dsqlEndpoint }),
  };
  bootstrapBetterAuthSchema(bootstrapCfg, region);
  ok('better-auth schema ready');

  // 13. Keys already generated and stored in SSM at step 8b.
  const pgrestLambdaVersion = getPinnedPgrestLambdaVersion();

  // 14. Write config
  const cfgToWrite = {
    stackName: name,
    region,
    accountId,
    apiUrl,
    apiGateway: restApiId ? {
      restApiId,
      stage: 'prod',
    } : undefined,
    anonKey,
    serviceRoleKey,
    authProvider: 'better-auth',
    pgrestLambdaVersion,
    bucketName,
    deployedAt: new Date().toISOString(),
    extensions: [],
  };
  if (databaseType === 'rds') {
    cfgToWrite.database = databaseConfig;
  } else {
    cfgToWrite.dsqlEndpoint = dsqlEndpoint;
  }
  config.write(cfgToWrite);
  console.log('');
  console.log('Configuration written to .boa/config.json');

  // 15. Run migrations if any .sql files exist
  const migrationsDir = join(process.cwd(), 'migrations');
  if (existsSync(migrationsDir)) {
    const sqlFiles = readdirSync(migrationsDir).filter(
      (f) => f.endsWith('.sql')
    );
    if (sqlFiles.length > 0) {
      console.log('');
      console.log('Running database migrations...');
      const migrate = await import('./migrate.mjs');
      await migrate.default([]);
    }
  }

  // 16. Bundle skill and docs into .boa/skill/
  copySkill(process.cwd());
  ok('Skill and docs bundled in .boa/skill/');

  // 17. Write CLAUDE.md for Claude Code skill discovery
  if (!existsSync('CLAUDE.md')) {
    const claudeMdCfg = {
      apiUrl, anonKey, serviceRoleKey,
      authProvider: 'better-auth', pgrestLambdaVersion,
      bucketName, region,
    };
    if (databaseType === 'rds') {
      claudeMdCfg.database = databaseConfig;
    } else {
      claudeMdCfg.dsqlEndpoint = dsqlEndpoint;
    }
    writeFileSync('CLAUDE.md', generateClaudeMd(name, claudeMdCfg));
    ok('CLAUDE.md written (Claude Code will load the BOA skill automatically)');
  }

  // 18. Write .claude/settings.json for auto-approved tools
  const claudeSettingsDir = join(process.cwd(), '.claude');
  const claudeSettingsPath = join(claudeSettingsDir, 'settings.json');
  if (!existsSync(claudeSettingsPath)) {
    mkdirSync(claudeSettingsDir, { recursive: true });
    writeFileSync(claudeSettingsPath, JSON.stringify({
      permissions: {
        allow: [
          'Bash(boa *)',
          'Bash(npm install*)',
          'Bash(npx vite*)',
          'Bash(npx serve*)',
        ],
        deny: [
          'Bash(boa teardown*)',
        ],
      },
    }, null, 2) + '\n');
    ok('.claude/settings.json written (boa commands auto-approved, teardown requires human approval)');
  }

  // 19. Print summary
  console.log('');
  header('BOA deployment complete');
  console.log('');
  console.log(`  API URL:      ${apiUrl}`);
  console.log(`  Anon Key:         ${anonKey.slice(0, 20)}...`);
  console.log(
    `  Service Role Key: ${serviceRoleKey.slice(0, 20)}...`
  );
  console.log('  Auth Provider:    better-auth');
  console.log(`  pgrest-lambda:    ${pgrestLambdaVersion}`);
  console.log(`  S3 Bucket:        ${bucketName}`);
  if (databaseType === 'rds') {
    console.log(`  Database:         RDS for PostgreSQL`);
  } else {
    console.log(`  DSQL Endpoint:    ${dsqlEndpoint}`);
  }
  console.log('');

  if (databaseType === 'rds') {
    console.log(`Database (PostgreSQL):`);
    console.log(`  Host:     ${databaseConfig.host}`);
    console.log(`  Port:     ${databaseConfig.port}`);
    console.log(`  Database: postgres`);
    console.log(`  User:     boa_admin`);
    console.log(`  Password: (stored in SSM at /${name}/db-master-password)`);
    console.log(`\n  psql "host=${databaseConfig.host} port=5432 dbname=postgres user=boa_admin sslmode=require"`);
    console.log(`\n  Retrieve password:`);
    console.log(`    aws ssm get-parameter --name /${name}/db-master-password --with-decryption --query Parameter.Value --output text`);
    console.log('');
  }

  console.log(`  API Docs:     ${apiUrl}/rest/v1/_docs`);
  console.log(
    '  Your API documentation is live. Add tables and policies, then'
  );
  console.log(
    '  run `boa deploy` to see your endpoints in the docs.'
  );
  console.log('');
  console.log('  IMPORTANT — service role key');
  console.log(
    '  The service role key in .boa/config.json bypasses Cedar'
  );
  console.log(
    '  authorization. Never embed it in browsers or mobile apps.'
  );
  console.log(
    '  Store it in SSM or a secrets manager for production.'
  );
  console.log(
    '  Keys expire in 90 days — run `boa rotate-keys` before then.'
  );
}
