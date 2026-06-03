# Task 08: Deploy Command + Progress UI

**Agent:** implementer
**Design:** docs/design/rds-database-option.md

**Depends on:** Task 02, Task 06, Task 07

## Objective

Update `cli/commands/deploy.mjs` to handle RDS projects
(output parsing, template resolution, auth bootstrap call)
and add RDS logical IDs to the progress UI in
`cli/lib/deploy.mjs`.

## Target Tests

From Task 01:
- Section 10: Deploy progress UI (CONCEPT_OF mappings)
- Section 11: Deploy command (buildDeployConfig, template
  calls, auth bootstrap)

## Implementation

### 1. `cli/lib/deploy.mjs` — CONCEPT_OF Additions

Add to the `CONCEPT_OF` object (around lines 188-230):

```javascript
DbInstance: 'Database',
DbSubnetGroup: 'Database',
DbSecurityGroup: 'Database',
```

These map to the same `'Database'` concept as the existing
`DsqlCluster` entry, so the progress UI shows the same
label regardless of database type.

### 2. `cli/commands/deploy.mjs` — `buildDeployConfig()`

The function reads stack outputs and builds the config.
Add RDS output handling:

```javascript
if (cfg.database?.type === 'rds') {
  const dbHost = getOutputValue(outputs, 'DbEndpoint');
  const dbPort = getOutputValue(outputs, 'DbPort');
  if (dbHost) {
    newCfg.database = {
      ...cfg.database,
      host: dbHost,
      port: parseInt(dbPort, 10)
    };
  }
} else {
  newCfg.dsqlEndpoint = getOutputValue(outputs, 'DsqlEndpoint') || cfg.dsqlEndpoint;
}
```

### 3. `cli/commands/deploy.mjs` — Template Calls

Update the `resolveTemplate()` call (around line 141) to
pass database type:

```javascript
const databaseType = database.getDatabaseType(cfg);
const templatePath = resolveTemplate(process.cwd(), databaseType);
```

Update the `mergeTemplate()` call (around line 133):

```javascript
const merged = mergeTemplate(extensions, databaseType);
```

Add import:
```javascript
import * as database from '../lib/database.mjs';
```

### 4. `cli/commands/deploy.mjs` — Auth Bootstrap

Update the `bootstrapBetterAuthSchema()` call (around
line 279-280) to pass `cfg` instead of `cfg.dsqlEndpoint`:

```javascript
// Before:
bootstrapBetterAuthSchema(cfg.dsqlEndpoint, region);

// After:
bootstrapBetterAuthSchema(cfg, region);
```

### 5. Summary Output

The summary section that displays the endpoint (around
line 320) must show the correct endpoint for RDS projects:

```javascript
if (cfg.database?.type === 'rds') {
  console.log(`  Database: ${cfg.database.host}`);
} else {
  console.log(`  Database: ${cfg.dsqlEndpoint}`);
}
```

## Acceptance Criteria

- All Section 10 and Section 11 tests from Task 01 pass.
- Existing deploy tests still pass.
- DSQL projects deploy identically to before.
- RDS projects correctly read DbEndpoint/DbPort from
  stack outputs.

## Conflict Criteria

If `buildDeployConfig()` has been restructured or
`resolveTemplate()`/`mergeTemplate()` callers don't match
the line numbers in the design, adapt to the current code.
The key requirement is that database type flows through to
both template functions and the auth bootstrap call.
