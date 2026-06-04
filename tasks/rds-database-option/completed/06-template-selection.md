# Task 06: Template Selection in extensions.mjs

**Agent:** implementer
**Design:** docs/design/rds-database-option.md

## Objective

Update `resolveTemplate()` and `mergeTemplate()` in
`cli/lib/extensions.mjs` to accept a database type
parameter and select the correct base template.

## Target Tests

From Task 01, Section 9 (Template Selection):
- `resolveTemplate(projectDir, 'rds')` returns path to
  `backend-rds.yaml`
- `resolveTemplate(projectDir, 'dsql')` returns path to
  `backend.yaml`
- `BOA_TEMPLATE_OVERRIDE` env var takes precedence
- `mergeTemplate(extensions, 'rds')` uses `backend-rds.yaml`
  as base
- `mergeTemplate(extensions, 'dsql')` uses `backend.yaml`
  as base

## Implementation

### 1. `resolveTemplate()`

Update the function signature and logic (currently around
lines 109-118):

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

Note: If `__dirname` is not available (ESM), use the
existing pattern in the file for resolving paths relative
to the module (e.g., `fileURLToPath(import.meta.url)`).

### 2. `mergeTemplate()`

Update the function signature (currently around line 30)
to accept `databaseType`:

```javascript
export function mergeTemplate(extensions, databaseType = 'dsql') {
  const baseFile = databaseType === 'rds'
    ? join(__dirname, '..', 'templates', 'backend-rds.yaml')
    : BASE_TEMPLATE;
  const baseText = readFileSync(baseFile, 'utf8');
  // ... rest unchanged
}
```

The existing `BASE_TEMPLATE` constant (line 8) remains
for the DSQL default path. The new parameter only
overrides when explicitly `'rds'`.

### 3. Verify ALB Composition

The ALB extension's resource-strip list (`Api`,
`ApiDeployment`, `ApiprodStage`, etc.) must exist
identically in `backend-rds.yaml`. Verify this by
checking that the ALB fragment references only resources
that are present in the RDS template. If any referenced
resource is missing from the RDS template, that indicates
a problem with Task 04's template creation.

## Acceptance Criteria

- All Section 9 tests from Task 01 pass.
- Existing ALB extension tests still pass.
- `resolveTemplate()` callers in `deploy.mjs` and
  `init.mjs` work with the new signature.
- No breaking change to existing callers that pass only
  `projectDir` (the `databaseType` parameter defaults to
  `undefined` which resolves to `backend.yaml`).

## Conflict Criteria

If `resolveTemplate()` already has a second parameter or
different signature, adapt the implementation to extend
rather than replace the existing interface. If
`mergeTemplate()` has been refactored since the design was
written, ensure the database-type routing is integrated
into the current structure.
