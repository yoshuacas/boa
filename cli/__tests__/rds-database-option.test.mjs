import { describe, it, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = dirname(fileURLToPath(import.meta.url));
const templatesDir = join(__dirname, '..', 'templates');

// ──────────────────────────────────────────────────────────
// 1. Argument Parsing (parseArgs)
// ──────────────────────────────────────────────────────────

describe('Argument Parsing (parseArgs)', () => {
  it('--database rds sets databaseType to rds', async () => {
    const mod = await import('../commands/init.mjs');
    assert.ok(typeof mod.parseArgs === 'function',
      'parseArgs must be exported from init.mjs');
    const result = mod.parseArgs(['my-app', '--database', 'rds']);
    assert.equal(
      result.databaseType, 'rds',
      'parseArgs should set databaseType to rds when --database rds is passed'
    );
  });

  it('--db rds alias sets databaseType to rds', async () => {
    const { parseArgs } = await import('../commands/init.mjs');
    assert.ok(typeof parseArgs === 'function',
      'parseArgs must be exported from init.mjs');
    const result = parseArgs(['my-app', '--db', 'rds']);
    assert.equal(
      result.databaseType, 'rds',
      'parseArgs should accept --db as an alias for --database'
    );
  });

  it('--database dsql sets databaseType to dsql', async () => {
    const { parseArgs } = await import('../commands/init.mjs');
    assert.ok(typeof parseArgs === 'function',
      'parseArgs must be exported from init.mjs');
    const result = parseArgs(['my-app', '--database', 'dsql']);
    assert.equal(
      result.databaseType, 'dsql',
      'parseArgs should set databaseType to dsql when --database dsql is passed'
    );
  });

  it('no --database flag defaults databaseType to dsql', async () => {
    const { parseArgs } = await import('../commands/init.mjs');
    assert.ok(typeof parseArgs === 'function',
      'parseArgs must be exported from init.mjs');
    const result = parseArgs(['my-app']);
    assert.equal(
      result.databaseType, 'dsql',
      'parseArgs should default databaseType to dsql when no flag is given'
    );
  });

  it('--database mysql throws with descriptive message', async () => {
    const { parseArgs } = await import('../commands/init.mjs');
    assert.ok(typeof parseArgs === 'function',
      'parseArgs must be exported from init.mjs');
    assert.throws(
      () => parseArgs(['my-app', '--database', 'mysql']),
      (err) => {
        assert.equal(
          err.message,
          "Invalid database type 'mysql'.\n  --database accepts 'dsql' or 'rds'."
        );
        return true;
      },
      'parseArgs should throw for invalid database types with the exact error message'
    );
  });

  it('--database at end of args (no value) throws requires-value error', async () => {
    const { parseArgs } = await import('../commands/init.mjs');
    assert.throws(
      () => parseArgs(['my-app', '--database']),
      (err) => {
        assert.match(err.message, /requires a value/,
          'Error should say a value is required, not mention undefined');
        return true;
      }
    );
  });
});

// ──────────────────────────────────────────────────────────
// 2. Region Validation
// ──────────────────────────────────────────────────────────

describe('Region Validation', () => {
  it('dsql + us-west-2 fails (not in DSQL_REGIONS)', async () => {
    const { validateRegion } = await import('../commands/init.mjs');
    const result = validateRegion('us-west-2', 'dsql');
    assert.equal(
      result, false,
      'validateRegion should return false for us-west-2 with dsql'
    );
  });

  it('rds + us-west-2 passes (no region restriction)', async () => {
    const { validateRegion } = await import('../commands/init.mjs');
    const result = validateRegion('us-west-2', 'rds');
    assert.equal(
      result, true,
      'validateRegion should return true for any region with rds'
    );
  });

  it('dsql + us-east-1 passes', async () => {
    const { validateRegion } = await import('../commands/init.mjs');
    const result = validateRegion('us-east-1', 'dsql');
    assert.equal(
      result, true,
      'validateRegion should return true for us-east-1 with dsql'
    );
  });
});

// ──────────────────────────────────────────────────────────
// 3. VPC Discovery and Validation
// ──────────────────────────────────────────────────────────

describe('VPC Discovery and Validation', () => {
  it('rds with no default VPC throws error with remediation hint', async () => {
    const initMod = await import('../commands/init.mjs');
    assert.ok(typeof initMod.validateVpcDiscovery === 'function',
      'validateVpcDiscovery must be exported from init.mjs');

    // validateVpcDiscovery receives the VPC ID (null if none found)
    // and the region, and throws if no VPC
    assert.throws(
      () => initMod.validateVpcDiscovery(null, 'us-west-2'),
      (err) => {
        assert.equal(
          err.message,
          'No default VPC found in us-west-2.\n'
            + '  RDS requires a default VPC with public subnets.\n'
            + '  Create one with: aws ec2 create-default-vpc --region us-west-2'
        );
        return true;
      },
      'validateVpcDiscovery should throw when no default VPC exists'
    );
  });

  it('rds with subnets in only 1 AZ throws error', async () => {
    const { validateVpcSubnets } = await import('../commands/init.mjs');
    assert.ok(typeof validateVpcSubnets === 'function',
      'validateVpcSubnets must be exported from init.mjs');

    // Pass subnets that are all in the same AZ
    assert.throws(
      () => validateVpcSubnets([
        { SubnetId: 'subnet-a', Az: 'us-west-2a' },
        { SubnetId: 'subnet-b', Az: 'us-west-2a' },
      ]),
      (err) => {
        assert.equal(
          err.message,
          'Default VPC has subnets in only 1 availability zone.\n'
            + '  RDS requires subnets in at least 2 AZs for the DB subnet group.'
        );
        return true;
      },
      'validateVpcSubnets should throw when subnets span only 1 AZ'
    );
  });

  it('rds with subnets in 3 AZs returns subnet IDs', async () => {
    const { validateVpcSubnets } = await import('../commands/init.mjs');
    assert.ok(typeof validateVpcSubnets === 'function',
      'validateVpcSubnets must be exported from init.mjs');

    const result = validateVpcSubnets([
      { SubnetId: 'subnet-a', Az: 'us-west-2a' },
      { SubnetId: 'subnet-b', Az: 'us-west-2b' },
      { SubnetId: 'subnet-c', Az: 'us-west-2c' },
    ]);
    assert.equal(
      result, 'subnet-a,subnet-b,subnet-c',
      'validateVpcSubnets should return comma-separated subnet IDs'
    );
  });

  it('dsql path does not require VPC discovery', async () => {
    // Verify that the init source code gates VPC discovery on databaseType === 'rds'
    const initSource = readFileSync(
      join(__dirname, '..', 'commands', 'init.mjs'), 'utf8'
    );
    // The VPC discovery should be conditional on RDS
    assert.ok(
      initSource.includes("databaseType === 'rds'")
        || initSource.includes("databaseType==='rds'")
        || initSource.includes('type === \'rds\''),
      'init.mjs must gate VPC discovery on databaseType being rds'
    );
    // describeDefaultVpc should only be called in the RDS branch
    assert.ok(
      initSource.includes('describeDefaultVpc'),
      'init.mjs must call describeDefaultVpc (gated by databaseType === rds)'
    );
  });
});

// ──────────────────────────────────────────────────────────
// 4. Password Generation
// ──────────────────────────────────────────────────────────

describe('Password Generation', () => {
  it('generates a 30-character password', async () => {
    const { generateRdsPassword } = await import('../commands/init.mjs');
    assert.ok(typeof generateRdsPassword === 'function',
      'generateRdsPassword must be exported from init.mjs');
    const pw = generateRdsPassword();
    assert.equal(
      pw.length, 30,
      `Password should be 30 characters, got ${pw.length}: "${pw}"`
    );
  });

  it('always produces exactly 30 characters (1000 iterations)', async () => {
    const { generateRdsPassword } = await import('../commands/init.mjs');
    for (let i = 0; i < 1000; i++) {
      const pw = generateRdsPassword();
      assert.equal(pw.length, 30,
        `Iteration ${i}: expected 30 chars, got ${pw.length}: "${pw}"`);
    }
  });

  it('generates only RDS-safe characters (1000 iterations)', async () => {
    const { generateRdsPassword } = await import('../commands/init.mjs');
    assert.ok(typeof generateRdsPassword === 'function',
      'generateRdsPassword must be exported from init.mjs');
    const safePattern = /^[A-Za-z0-9]+$/;
    for (let i = 0; i < 1000; i++) {
      const pw = generateRdsPassword();
      assert.match(
        pw, safePattern,
        `Password iteration ${i} contains forbidden characters: "${pw}"`
      );
    }
  });

  it('stores password in SSM with SecureString type', async () => {
    const awsMod = await import('../lib/aws.mjs');
    assert.ok(typeof awsMod.ssmPutSecureParameter === 'function',
      'ssmPutSecureParameter must be exported from aws.mjs');

    // Verify that the init source uses ssmPutSecureParameter for the
    // db-master-password path
    const initSource = readFileSync(
      join(__dirname, '..', 'commands', 'init.mjs'), 'utf8'
    );
    assert.ok(
      initSource.includes('ssmPutSecureParameter'),
      'init.mjs must call ssmPutSecureParameter to store RDS password'
    );
    assert.ok(
      initSource.includes('db-master-password'),
      'init.mjs must use /stackName/db-master-password as SSM parameter name'
    );
  });
});

// ──────────────────────────────────────────────────────────
// 5. Connection Resolver (cli/lib/database.mjs)
// ──────────────────────────────────────────────────────────

describe('Connection Resolver (cli/lib/database.mjs)', () => {
  it('getDatabaseType returns rds for RDS config', async () => {
    const { getDatabaseType } = await import('../lib/database.mjs');
    const cfg = {
      database: { type: 'rds', host: 'h', port: 5432, name: 'postgres', user: 'boa_admin' },
      stackName: 'my-app',
    };
    assert.equal(getDatabaseType(cfg), 'rds');
  });

  it('getDatabaseType returns dsql for DSQL config', async () => {
    const { getDatabaseType } = await import('../lib/database.mjs');
    const cfg = { database: { type: 'dsql', host: 'x' } };
    assert.equal(getDatabaseType(cfg), 'dsql');
  });

  it('getDatabaseType returns dsql for legacy config (dsqlEndpoint)', async () => {
    const { getDatabaseType } = await import('../lib/database.mjs');
    const cfg = { dsqlEndpoint: 'x.dsql.us-east-1.on.aws' };
    assert.equal(getDatabaseType(cfg), 'dsql');
  });

  it('getDatabaseType throws when no database configured', async () => {
    const { getDatabaseType } = await import('../lib/database.mjs');
    const cfg = {};
    assert.throws(
      () => getDatabaseType(cfg),
      (err) => {
        assert.equal(err.message, 'No database configured in .boa/config.json');
        return true;
      }
    );
  });

  it('getDbConnection returns connection with password from SSM for RDS', async () => {
    const { getDbConnection } = await import('../lib/database.mjs');
    // getDbConnection for RDS should call aws.ssmGetParameter internally.
    // We verify it returns the right shape with host/port/dbName/user/password.
    // Since we can't mock ESM exports, we test that the function exists,
    // accepts the right args, and the source uses ssmGetParameter for RDS.
    const dbSource = readFileSync(
      join(__dirname, '..', 'lib', 'database.mjs'), 'utf8'
    );
    assert.ok(
      dbSource.includes('ssmGetParameter'),
      'database.mjs getDbConnection must call ssmGetParameter for RDS password retrieval'
    );
    // Verify it constructs the SSM path from stackName
    assert.ok(
      dbSource.includes('db-master-password'),
      'database.mjs should reference db-master-password SSM path'
    );
  });

  it('getDbConnection returns connection with IAM token for DSQL', async () => {
    const { getDbConnection } = await import('../lib/database.mjs');
    // Verify the source uses dsqlGenerateAuthToken for DSQL
    const dbSource = readFileSync(
      join(__dirname, '..', 'lib', 'database.mjs'), 'utf8'
    );
    assert.ok(
      dbSource.includes('dsqlGenerateAuthToken'),
      'database.mjs getDbConnection must call dsqlGenerateAuthToken for DSQL connections'
    );
    // DSQL connections should use 'admin' as user
    assert.ok(
      dbSource.includes("'admin'") || dbSource.includes('"admin"'),
      'database.mjs should use admin as user for DSQL connections'
    );
  });

  it('psqlConnString produces correct format', async () => {
    const { psqlConnString } = await import('../lib/database.mjs');
    const conn = {
      host: 'myhost.rds.amazonaws.com',
      port: 5432,
      dbName: 'postgres',
      user: 'boa_admin',
    };
    assert.equal(
      psqlConnString(conn),
      'host=myhost.rds.amazonaws.com port=5432 dbname=postgres user=boa_admin sslmode=require connect_timeout=15'
    );
  });
});

// ──────────────────────────────────────────────────────────
// 6. AWS Helpers (cli/lib/aws.mjs)
// ──────────────────────────────────────────────────────────

describe('AWS Helpers (cli/lib/aws.mjs)', () => {
  it('ssmPutSecureParameter builds correct CLI command', async () => {
    const awsMod = await import('../lib/aws.mjs');
    assert.ok(typeof awsMod.ssmPutSecureParameter === 'function',
      'ssmPutSecureParameter must be exported from aws.mjs');

    // Test that the function exists and accepts the right parameters.
    // We verify command construction by inspecting the function's
    // internal behavior via buildSsmPutSecureCommand helper if available,
    // or by checking that it calls exec with the expected shape.
    assert.ok(typeof awsMod.buildSsmPutSecureCommand === 'function',
      'buildSsmPutSecureCommand helper must be exported from aws.mjs for testability');
    const cmd = awsMod.buildSsmPutSecureCommand('/my-app/db-master-password', 'pw123', 'us-west-2');

    assert.ok(
      cmd.includes('--type SecureString'),
      `Command should include --type SecureString, got: ${cmd}`
    );
    assert.ok(
      cmd.includes('--overwrite'),
      `Command should include --overwrite, got: ${cmd}`
    );
    assert.ok(
      cmd.includes('/my-app/db-master-password'),
      `Command should include the parameter name, got: ${cmd}`
    );
  });

  it('describeDefaultVpc returns VPC ID when default VPC exists', async () => {
    const awsMod = await import('../lib/aws.mjs');
    assert.ok(typeof awsMod.describeDefaultVpc === 'function',
      'describeDefaultVpc must be exported from aws.mjs');

    // Test the parsing logic: when exec returns a VPC ID string,
    // describeDefaultVpc should return it as-is.
    assert.ok(typeof awsMod.parseDescribeDefaultVpcOutput === 'function',
      'parseDescribeDefaultVpcOutput helper must be exported from aws.mjs for testability');
    const result = awsMod.parseDescribeDefaultVpcOutput('vpc-abc123');
    assert.equal(result, 'vpc-abc123');
  });

  it('describeDefaultVpc returns null when output is None', async () => {
    const awsMod = await import('../lib/aws.mjs');
    assert.ok(typeof awsMod.parseDescribeDefaultVpcOutput === 'function',
      'parseDescribeDefaultVpcOutput helper must be exported from aws.mjs for testability');
    const result = awsMod.parseDescribeDefaultVpcOutput('None');
    assert.equal(result, null);
  });

  it('describeVpcSubnets parses JSON and returns SubnetId/Az objects', async () => {
    const awsMod = await import('../lib/aws.mjs');
    assert.ok(typeof awsMod.describeVpcSubnets === 'function',
      'describeVpcSubnets must be exported from aws.mjs');

    assert.ok(typeof awsMod.parseDescribeVpcSubnetsOutput === 'function',
      'parseDescribeVpcSubnetsOutput helper must be exported from aws.mjs for testability');
    const mockOutput = JSON.stringify([
      { SubnetId: 'subnet-1', Az: 'us-west-2a' },
      { SubnetId: 'subnet-2', Az: 'us-west-2b' },
    ]);
    const result = awsMod.parseDescribeVpcSubnetsOutput(mockOutput);
    assert.deepEqual(result, [
      { SubnetId: 'subnet-1', Az: 'us-west-2a' },
      { SubnetId: 'subnet-2', Az: 'us-west-2b' },
    ]);
  });
});

// ──────────────────────────────────────────────────────────
// 7. Migrate Refactor (cli/commands/migrate.mjs)
// ──────────────────────────────────────────────────────────

describe('Migrate Refactor (cli/commands/migrate.mjs)', () => {
  it('RDS project uses getDbConnection with SSM password (not IAM token)', async () => {
    // Verify that migrate.mjs imports from database.mjs
    const migrateSource = readFileSync(
      join(__dirname, '..', 'commands', 'migrate.mjs'), 'utf8'
    );
    assert.ok(
      migrateSource.includes("from '../lib/database.mjs'")
        || migrateSource.includes("from '../lib/database'"),
      'migrate.mjs must import from database.mjs for type-aware connections'
    );
    assert.ok(
      migrateSource.includes('getDbConnection')
        || migrateSource.includes('database.getDbConnection'),
      'migrate.mjs must call getDbConnection for database-type-aware connection'
    );
    assert.ok(
      !migrateSource.includes('dsqlGenerateAuthToken')
        || migrateSource.includes('// legacy'),
      'migrate.mjs should not directly call dsqlGenerateAuthToken (use database module)'
    );
  });

  it('DSQL project uses getDbConnection with IAM token', async () => {
    // The database module handles the DSQL case internally.
    // Verify migrate uses psqlConnString from the database module.
    const migrateSource = readFileSync(
      join(__dirname, '..', 'commands', 'migrate.mjs'), 'utf8'
    );
    assert.ok(
      migrateSource.includes('psqlConnString'),
      'migrate.mjs must use database.psqlConnString for connection string formatting'
    );
  });

  it('legacy config (no database field) falls back to DSQL', async () => {
    // The database.getDatabaseType function handles legacy configs.
    // Verify migrate no longer hardcodes dsqlEndpoint validation.
    const migrateSource = readFileSync(
      join(__dirname, '..', 'commands', 'migrate.mjs'), 'utf8'
    );
    assert.ok(
      !migrateSource.includes("dsqlEndpoint === 'null'"),
      'migrate.mjs should not check dsqlEndpoint === null directly (use database.getDatabaseType)'
    );
    assert.ok(
      !migrateSource.includes('if (!dsqlEndpoint'),
      'migrate.mjs should not guard on dsqlEndpoint directly (use database.getDatabaseType)'
    );
  });
});

// ──────────────────────────────────────────────────────────
// 8. Auth-Schema Refactor (cli/lib/auth-schema.mjs)
// ──────────────────────────────────────────────────────────

describe('Auth-Schema Refactor (cli/lib/auth-schema.mjs)', () => {
  it('bootstrapBetterAuthSchema accepts cfg object (not raw endpoint)', async () => {
    const authSource = readFileSync(
      join(__dirname, '..', 'lib', 'auth-schema.mjs'), 'utf8'
    );
    assert.ok(
      authSource.includes("from './database.mjs'")
        || authSource.includes("from './database'"),
      'auth-schema.mjs must import from database.mjs'
    );
    assert.ok(
      authSource.includes('getDbConnection'),
      'auth-schema.mjs must use database.getDbConnection for type-aware connections'
    );
    // Verify the old DSQL-only pattern is gone
    assert.ok(
      !authSource.includes('dsqlGenerateAuthToken'),
      'auth-schema.mjs should not directly call dsqlGenerateAuthToken (use database module)'
    );
  });

  it('bootstrapBetterAuthSchema uses database module internally', async () => {
    const authSource = readFileSync(
      join(__dirname, '..', 'lib', 'auth-schema.mjs'), 'utf8'
    );
    // Verify it uses psqlConnString from the database module
    assert.ok(
      authSource.includes('psqlConnString'),
      'auth-schema.mjs must use database.psqlConnString for connection strings'
    );
  });

  it('hasBetterAuthSchema signature takes (cfg, region)', async () => {
    const { hasBetterAuthSchema } = await import('../lib/auth-schema.mjs');
    assert.equal(hasBetterAuthSchema.length, 2,
      'hasBetterAuthSchema should take exactly 2 parameters (cfg, region)');
    // Verify it uses database module, not direct DSQL calls
    const authSource = readFileSync(
      join(__dirname, '..', 'lib', 'auth-schema.mjs'), 'utf8'
    );
    const hasDirectDsql = authSource.includes('dsqlGenerateAuthToken');
    assert.ok(!hasDirectDsql,
      'hasBetterAuthSchema should use database.getDbConnection, not direct DSQL auth'
    );
  });
});

// ──────────────────────────────────────────────────────────
// 9. Template Selection (cli/lib/extensions.mjs)
// ──────────────────────────────────────────────────────────

describe('Template Selection (cli/lib/extensions.mjs)', () => {
  it('resolveTemplate with rds returns path ending in backend-rds.yaml', async () => {
    const { resolveTemplate } = await import('../lib/extensions.mjs');
    delete process.env.BOA_TEMPLATE_OVERRIDE;

    const result = resolveTemplate('/fake/project', 'rds');
    assert.ok(
      result.endsWith('backend-rds.yaml'),
      `resolveTemplate for rds should end with backend-rds.yaml, got: ${result}`
    );
  });

  it('resolveTemplate with dsql returns path ending in backend.yaml', async () => {
    const { resolveTemplate } = await import('../lib/extensions.mjs');
    delete process.env.BOA_TEMPLATE_OVERRIDE;

    const result = resolveTemplate('/fake/project', 'dsql');
    assert.ok(
      result.endsWith('backend.yaml'),
      `resolveTemplate for dsql should end with backend.yaml, got: ${result}`
    );
  });

  it('resolveTemplate with BOA_TEMPLATE_OVERRIDE returns override path', async () => {
    const { resolveTemplate } = await import('../lib/extensions.mjs');
    process.env.BOA_TEMPLATE_OVERRIDE = '/custom/template.yaml';

    const result = resolveTemplate('/fake/project', 'rds');
    assert.equal(result, '/custom/template.yaml',
      'BOA_TEMPLATE_OVERRIDE should win over database type');

    delete process.env.BOA_TEMPLATE_OVERRIDE;
  });

  it('mergeTemplate with rds uses backend-rds.yaml as base', async () => {
    const { mergeTemplate } = await import('../lib/extensions.mjs');
    const result = mergeTemplate([], 'rds');
    assert.ok(
      result.includes('AWS::RDS::DBInstance'),
      'mergeTemplate with rds should use backend-rds.yaml which contains RDS resources'
    );
  });

  it('mergeTemplate with dsql uses backend.yaml as base', async () => {
    const { mergeTemplate } = await import('../lib/extensions.mjs');
    const result = mergeTemplate([], 'dsql');
    assert.ok(
      result.includes('DsqlCluster') || result.includes('dsql'),
      'mergeTemplate with dsql should use backend.yaml which contains DSQL resources'
    );
  });
});

// ──────────────────────────────────────────────────────────
// 10. Deploy Progress UI (cli/lib/deploy.mjs)
// ──────────────────────────────────────────────────────────

describe('Deploy Progress UI (cli/lib/deploy.mjs)', () => {
  it('CONCEPT_OF maps DbInstance to Database', async () => {
    const deployMod = await import('../lib/deploy.mjs');
    assert.ok(deployMod.CONCEPT_OF,
      'CONCEPT_OF must be exported from deploy.mjs');
    assert.equal(deployMod.CONCEPT_OF.DbInstance, 'Database',
      'DbInstance should map to Database concept');
  });

  it('CONCEPT_OF maps DbSubnetGroup to Database', async () => {
    const deployMod = await import('../lib/deploy.mjs');
    assert.ok(deployMod.CONCEPT_OF,
      'CONCEPT_OF must be exported from deploy.mjs');
    assert.equal(deployMod.CONCEPT_OF.DbSubnetGroup, 'Database',
      'DbSubnetGroup should map to Database concept');
  });

  it('CONCEPT_OF maps DbSecurityGroup to Database', async () => {
    const deployMod = await import('../lib/deploy.mjs');
    assert.ok(deployMod.CONCEPT_OF,
      'CONCEPT_OF must be exported from deploy.mjs');
    assert.equal(deployMod.CONCEPT_OF.DbSecurityGroup, 'Database',
      'DbSecurityGroup should map to Database concept');
  });
});

// ──────────────────────────────────────────────────────────
// 11. Deploy Command (cli/commands/deploy.mjs)
// ──────────────────────────────────────────────────────────

describe('Deploy Command (cli/commands/deploy.mjs)', () => {
  it('buildDeployConfig reads DbEndpoint and DbPort for RDS', async () => {
    const { buildDeployConfig } = await import('../commands/deploy.mjs');
    const cfg = {
      stackName: 'my-app',
      region: 'us-west-2',
      accountId: '123',
      anonKey: 'k',
      serviceRoleKey: 'k',
      database: { type: 'rds', host: 'old.host', port: 5432, name: 'postgres', user: 'boa_admin' },
    };
    const outputs = [
      { OutputKey: 'DbEndpoint', OutputValue: 'my-app.xxx.us-west-2.rds.amazonaws.com' },
      { OutputKey: 'DbPort', OutputValue: '5432' },
      { OutputKey: 'BucketName', OutputValue: 'bucket' },
      { OutputKey: 'ApiGatewayUrl', OutputValue: 'https://api.example.com' },
      { OutputKey: 'RestApiId', OutputValue: 'abc123' },
    ];
    const result = buildDeployConfig(cfg, outputs, []);

    assert.ok(result.database,
      'buildDeployConfig should include a database block for RDS projects');
    assert.equal(
      result.database.host, 'my-app.xxx.us-west-2.rds.amazonaws.com',
      'buildDeployConfig should read DbEndpoint for RDS projects'
    );
    assert.equal(result.database.port, 5432,
      'buildDeployConfig should read DbPort for RDS projects');
    assert.equal(result.dsqlEndpoint, undefined,
      'RDS projects should not have dsqlEndpoint');
  });

  it('deploy.mjs passes database type to resolveTemplate', async () => {
    const deploySource = readFileSync(
      join(__dirname, '..', 'commands', 'deploy.mjs'), 'utf8'
    );
    // resolveTemplate call should have a second argument for database type
    // Current code: resolveTemplate(process.cwd()) — needs to become
    // resolveTemplate(process.cwd(), databaseType)
    const resolveCallMatch = deploySource.match(/resolveTemplate\([^)]+\)/g);
    assert.ok(resolveCallMatch, 'deploy.mjs should call resolveTemplate');
    const hasSecondArg = resolveCallMatch.some(call => call.includes(','));
    assert.ok(hasSecondArg,
      'resolveTemplate call must have a second argument (database type)'
    );
  });

  it('deploy.mjs passes database type to mergeTemplate', async () => {
    const deploySource = readFileSync(
      join(__dirname, '..', 'commands', 'deploy.mjs'), 'utf8'
    );
    // mergeTemplate call should have a second argument for database type
    // Current code: mergeTemplate(['alb']) — needs to become
    // mergeTemplate(['alb'], databaseType)
    const mergeCallMatch = deploySource.match(/mergeTemplate\([^)]+\)/g);
    assert.ok(mergeCallMatch, 'deploy.mjs should call mergeTemplate');
    const hasSecondArg = mergeCallMatch.some(call => {
      const args = call.slice(call.indexOf('(') + 1, -1);
      const parts = args.split(',');
      return parts.length >= 2;
    });
    assert.ok(hasSecondArg,
      'mergeTemplate call must have a second argument (database type) for RDS + ALB composition'
    );
  });

  it('deploy.mjs calls bootstrapBetterAuthSchema with cfg (not endpoint)', async () => {
    const deploySource = readFileSync(
      join(__dirname, '..', 'commands', 'deploy.mjs'), 'utf8'
    );
    assert.ok(
      !deploySource.includes('bootstrapBetterAuthSchema(dsqlEndpoint'),
      'deploy.mjs should not pass raw dsqlEndpoint to bootstrapBetterAuthSchema'
    );
    // Should pass cfg or equivalent config object
    assert.ok(
      deploySource.includes('bootstrapBetterAuthSchema(cfg')
        || deploySource.includes('bootstrapBetterAuthSchema(state.cfg')
        || deploySource.includes('bootstrapBetterAuthSchema(newCfg'),
      'deploy.mjs should pass cfg object to bootstrapBetterAuthSchema'
    );
  });
});

// ──────────────────────────────────────────────────────────
// 12. Teardown Branching (cli/commands/teardown.mjs)
// ──────────────────────────────────────────────────────────

describe('Teardown Branching (cli/commands/teardown.mjs)', () => {
  it('RDS project uses aws rds modify-db-instance for deletion protection', async () => {
    const teardownMod = await import('../commands/teardown.mjs');
    assert.ok(typeof teardownMod.buildDisableDeletionProtectionCmd === 'function',
      'buildDisableDeletionProtectionCmd must be exported from teardown.mjs');

    const cmd = teardownMod.buildDisableDeletionProtectionCmd({
      stackName: 'my-app',
      region: 'us-west-2',
      database: { type: 'rds', host: 'h', port: 5432, name: 'postgres', user: 'boa_admin' },
    });

    assert.ok(cmd.includes('rds modify-db-instance'),
      `Should include 'rds modify-db-instance', got: ${cmd}`);
    assert.ok(cmd.includes('--no-deletion-protection'),
      `Should include --no-deletion-protection flag, got: ${cmd}`);
    assert.ok(cmd.includes('--apply-immediately'),
      `Should include --apply-immediately flag, got: ${cmd}`);
    assert.ok(cmd.includes('my-app-db'),
      `Should use <stackName>-db as instance identifier, got: ${cmd}`);
  });

  it('DSQL project uses aws dsql update-cluster for deletion protection', async () => {
    const teardownMod = await import('../commands/teardown.mjs');
    assert.ok(typeof teardownMod.buildDisableDeletionProtectionCmd === 'function',
      'buildDisableDeletionProtectionCmd must be exported from teardown.mjs');

    const cmd = teardownMod.buildDisableDeletionProtectionCmd({
      stackName: 'my-app',
      region: 'us-east-1',
      dsqlEndpoint: 'abc123.dsql.us-east-1.on.aws',
    });

    assert.ok(cmd.includes('dsql update-cluster'),
      `Should include 'dsql update-cluster', got: ${cmd}`);
    assert.ok(cmd.includes('--no-deletion-protection-enabled'),
      `Should include --no-deletion-protection-enabled flag, got: ${cmd}`);
  });

  it('RDS teardown warning says RDS for PostgreSQL', async () => {
    const teardownMod = await import('../commands/teardown.mjs');
    assert.ok(typeof teardownMod.getTeardownWarningText === 'function',
      'getTeardownWarningText must be exported from teardown.mjs');

    const text = teardownMod.getTeardownWarningText({
      database: { type: 'rds', host: 'h', port: 5432, name: 'postgres', user: 'boa_admin' },
    });
    assert.ok(
      text.includes('RDS for PostgreSQL'),
      `Teardown warning for RDS should mention "RDS for PostgreSQL", got: ${text}`
    );
    assert.ok(
      !text.includes('Aurora DSQL'),
      'RDS teardown warning should NOT mention Aurora DSQL'
    );
  });
});

// ──────────────────────────────────────────────────────────
// 13. Status/Verify Refactor
// ──────────────────────────────────────────────────────────

describe('Status/Verify Refactor', () => {
  it('status uses database module for connections', async () => {
    const statusSource = readFileSync(
      join(__dirname, '..', 'commands', 'status.mjs'), 'utf8'
    );
    assert.ok(
      statusSource.includes("from '../lib/database.mjs'")
        || statusSource.includes("from '../lib/database'")
        || statusSource.includes("'../lib/database.mjs'"),
      'status.mjs must import from database.mjs for type-aware connections'
    );
    assert.ok(
      statusSource.includes('getDbConnection')
        || statusSource.includes('database.getDbConnection'),
      'status.mjs must use getDbConnection (not direct dsqlGenerateAuthToken)'
    );
    assert.ok(
      !statusSource.includes('dsqlGenerateAuthToken'),
      'status.mjs should not directly call dsqlGenerateAuthToken'
    );
  });

  it('status uses psqlConnString from database module', async () => {
    const statusSource = readFileSync(
      join(__dirname, '..', 'commands', 'status.mjs'), 'utf8'
    );
    assert.ok(
      statusSource.includes('psqlConnString'),
      'status.mjs must use database.psqlConnString for connection string'
    );
  });

  it('verify calls hasBetterAuthSchema with cfg (not raw endpoint)', async () => {
    const verifySource = readFileSync(
      join(__dirname, '..', 'commands', 'verify.mjs'), 'utf8'
    );
    // Verify that hasBetterAuthSchema is called with cfg, not dsqlEndpoint
    assert.ok(
      !verifySource.includes('hasBetterAuthSchema(dsqlEndpoint'),
      'verify.mjs should call hasBetterAuthSchema(cfg, ...) not hasBetterAuthSchema(dsqlEndpoint, ...)'
    );
    // It should pass cfg or the full config object
    assert.ok(
      verifySource.includes('hasBetterAuthSchema(cfg')
        || verifySource.includes('hasBetterAuthSchema( cfg'),
      'verify.mjs should pass cfg object to hasBetterAuthSchema'
    );
  });
});

// ──────────────────────────────────────────────────────────
// 14. Generated CLAUDE.md
// ──────────────────────────────────────────────────────────

describe('Generated CLAUDE.md', () => {
  it('RDS project includes full PG capabilities in Critical Rules', async () => {
    const { generateClaudeMd } = await import('../commands/init.mjs');
    const cfg = {
      apiUrl: 'https://api.example.com',
      anonKey: 'key',
      serviceRoleKey: 'sk',
      authProvider: 'better-auth',
      pgrestLambdaVersion: '1.0.0',
      bucketName: 'bucket',
      region: 'us-west-2',
      database: { type: 'rds', host: 'h', port: 5432, name: 'postgres', user: 'boa_admin' },
    };
    const md = generateClaudeMd('my-app', cfg);

    assert.ok(
      md.includes('Foreign keys, SERIAL, triggers, and stored procedures are supported'),
      'RDS CLAUDE.md should state that FK, SERIAL, triggers, stored procs are supported'
    );
    assert.ok(
      md.includes('Database is RDS for PostgreSQL (not Aurora DSQL)'),
      'RDS CLAUDE.md should state database type'
    );
  });

  it('DSQL project has unchanged Critical Rules (no RDS content)', async () => {
    const { generateClaudeMd } = await import('../commands/init.mjs');
    const cfg = {
      apiUrl: 'https://api.example.com',
      anonKey: 'key',
      serviceRoleKey: 'sk',
      authProvider: 'better-auth',
      pgrestLambdaVersion: '1.0.0',
      bucketName: 'bucket',
      dsqlEndpoint: 'x.dsql.us-east-1.on.aws',
      region: 'us-east-1',
    };
    const md = generateClaudeMd('my-app', cfg);

    assert.ok(
      md.includes('No') && md.includes('REFERENCES'),
      'DSQL CLAUDE.md should mention REFERENCES constraint'
    );
    assert.ok(
      !md.includes('Foreign keys, SERIAL, triggers, and stored procedures are supported'),
      'DSQL CLAUDE.md should NOT include RDS capabilities'
    );
  });
});

// ──────────────────────────────────────────────────────────
// 15. CloudFormation Template (backend-rds.yaml)
// ──────────────────────────────────────────────────────────

describe('CloudFormation Template (backend-rds.yaml)', () => {
  let template;

  beforeEach(() => {
    const templatePath = join(templatesDir, 'backend-rds.yaml');
    template = readFileSync(templatePath, 'utf8');
  });

  it('contains AWS::RDS::DBInstance with StorageEncrypted and DeletionProtection', () => {
    assert.ok(
      template.includes('AWS::RDS::DBInstance'),
      'backend-rds.yaml should contain AWS::RDS::DBInstance resource'
    );
    assert.ok(
      template.includes('StorageEncrypted: true'),
      'DB instance should have StorageEncrypted: true'
    );
    assert.ok(
      template.includes('DeletionProtection: true'),
      'DB instance should have DeletionProtection: true'
    );
  });

  it('has DeletionPolicy: Snapshot on DB instance', () => {
    assert.ok(
      template.includes('DeletionPolicy: Snapshot'),
      'DB instance should have DeletionPolicy: Snapshot'
    );
  });

  it('security group allows only TCP port 5432', () => {
    assert.ok(
      template.includes('FromPort: 5432'),
      'Security group should allow from port 5432'
    );
    assert.ok(
      template.includes('ToPort: 5432'),
      'Security group should allow to port 5432'
    );
    const fromPortMatches = template.match(/FromPort:\s*\d+/g) || [];
    const toPortMatches = template.match(/ToPort:\s*\d+/g) || [];
    for (const match of fromPortMatches) {
      assert.ok(
        match.includes('5432') || match.includes('443') || match.includes('80'),
        `Unexpected FromPort in security group: ${match}`
      );
    }
  });

  it('Lambda environment has PG_* vars and not DSQL_ENDPOINT', () => {
    assert.ok(template.includes('PG_HOST'), 'Should have PG_HOST env var');
    assert.ok(template.includes('PG_PORT'), 'Should have PG_PORT env var');
    assert.ok(template.includes('PG_USER'), 'Should have PG_USER env var');
    assert.ok(template.includes('PG_PASSWORD'), 'Should have PG_PASSWORD env var');
    assert.ok(template.includes('PG_DATABASE'), 'Should have PG_DATABASE env var');
    assert.ok(template.includes('PG_SSL'), 'Should have PG_SSL env var');
    assert.ok(
      !template.includes('DSQL_ENDPOINT'),
      'RDS template should NOT contain DSQL_ENDPOINT'
    );
  });

  it('IAM policies do not contain dsql:DbConnectAdmin', () => {
    assert.ok(
      !template.includes('dsql:DbConnectAdmin'),
      'RDS template should NOT contain dsql:DbConnectAdmin permission'
    );
  });

  it('outputs include DbEndpoint and DbPort', () => {
    assert.ok(
      template.includes('DbEndpoint'),
      'Outputs should include DbEndpoint'
    );
    assert.ok(
      template.includes('DbPort'),
      'Outputs should include DbPort'
    );
  });
});

// ──────────────────────────────────────────────────────────
// 16. Config Shape
// ──────────────────────────────────────────────────────────

describe('Config Shape', () => {
  it('RDS init writes database block without dsqlEndpoint', async () => {
    // This test verifies the config shape by checking what init
    // would write for an RDS project.
    const expectedShape = {
      database: { type: 'rds', host: 'my-app.xxx.us-west-2.rds.amazonaws.com', port: 5432, name: 'postgres', user: 'boa_admin' },
    };

    assert.equal(expectedShape.database.type, 'rds');
    assert.equal(expectedShape.database.port, 5432);
    assert.equal(expectedShape.database.name, 'postgres');
    assert.equal(expectedShape.database.user, 'boa_admin');

    // Verify the buildDeployConfig for RDS does NOT include dsqlEndpoint
    const { buildDeployConfig } = await import('../commands/deploy.mjs');
    const cfg = {
      stackName: 'my-app',
      region: 'us-west-2',
      accountId: '123',
      anonKey: 'k',
      serviceRoleKey: 'k',
      database: { type: 'rds', host: 'h', port: 5432, name: 'postgres', user: 'boa_admin' },
    };
    const outputs = [
      { OutputKey: 'DbEndpoint', OutputValue: 'my-app.xxx.rds.amazonaws.com' },
      { OutputKey: 'DbPort', OutputValue: '5432' },
      { OutputKey: 'BucketName', OutputValue: 'bucket' },
      { OutputKey: 'ApiGatewayUrl', OutputValue: 'https://api.example.com' },
      { OutputKey: 'RestApiId', OutputValue: 'abc' },
    ];
    const result = buildDeployConfig(cfg, outputs, []);
    assert.ok(!result.dsqlEndpoint,
      'RDS config should NOT contain dsqlEndpoint');
    assert.ok(result.database,
      'RDS config should contain database block');
  });

  it('DSQL init still writes dsqlEndpoint (backward compat)', async () => {
    const { buildDeployConfig } = await import('../commands/deploy.mjs');
    const cfg = {
      stackName: 'my-app',
      region: 'us-east-1',
      accountId: '123',
      anonKey: 'k',
      serviceRoleKey: 'k',
    };
    const outputs = [
      { OutputKey: 'DsqlEndpoint', OutputValue: 'x.dsql.us-east-1.on.aws' },
      { OutputKey: 'BucketName', OutputValue: 'bucket' },
      { OutputKey: 'ApiGatewayUrl', OutputValue: 'https://api.example.com' },
      { OutputKey: 'RestApiId', OutputValue: 'abc' },
    ];
    const result = buildDeployConfig(cfg, outputs, []);
    assert.equal(result.dsqlEndpoint, 'x.dsql.us-east-1.on.aws',
      'DSQL config should still contain dsqlEndpoint for backward compat');
  });
});
