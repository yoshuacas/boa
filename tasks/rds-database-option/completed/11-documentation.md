# Task 11: Skill Documentation and Plugin Updates

**Agent:** implementer
**Design:** docs/design/rds-database-option.md

**Depends on:** Task 05

## Objective

Update skill documentation to cover the `--database rds`
option: add RDS-PATTERNS.md, update SKILL.md with
decision guidance, update ARCHITECTURE.md and root
CLAUDE.md.

## Target Tests

No automated tests for documentation. Verification is
manual review that documentation is accurate and
consistent with the implementation.

## Implementation

### 1. Create `plugin/docs/RDS-PATTERNS.md` (new)

Agent-readable documentation covering RDS-specific
patterns for coding agents:

- Foreign keys (`REFERENCES`) are supported
- `SERIAL` / `BIGSERIAL` for auto-increment
- Triggers and stored procedures available
- Connection via host/port/user/password (not IAM token)
- Password stored in SSM at `/<project>/db-master-password`
- Desktop tool access (psql, TablePlus, DataGrip)
- Retrieve password command:
  `aws ssm get-parameter --name /<project>/db-master-password --with-decryption --query Parameter.Value --output text`

### 2. Update `plugin/skills/boa/SKILL.md`

Add a "Database options" section with decision guidance:

- **Choose DSQL when:** serverless scale-to-zero, IAM auth,
  multi-region, no need for FK/triggers
- **Choose RDS when:** need foreign keys, SERIAL, triggers,
  stored procedures, desktop tool access, or a region
  outside us-east-1/us-east-2

Include the command syntax:
```
boa init my-app --database rds
```

### 3. Update `plugin/docs/ARCHITECTURE.md`

Add RDS row to the stack table:

| Database (alt) | RDS for PostgreSQL | Full PG, stable creds, `--database rds` |

### 4. Update `plugin/docs/DSQL-PATTERNS.md`

Add a note at the top clarifying these constraints apply
only to DSQL projects:

> These patterns apply only when `database.type` is `dsql`
> (the default). RDS projects have full PostgreSQL —
> see RDS-PATTERNS.md.

### 5. Update root `CLAUDE.md`

In the AWS Stack table, add an entry or note for RDS:

| Database (alt) | RDS for PostgreSQL | Opt-in via `--database rds`, full PG |

In Critical Rules, add:
```
8. `--database rds` gives full PostgreSQL (FK, SERIAL, triggers). DSQL is the default.
```

### 6. Create `cli/skill/docs/RDS-PATTERNS.md`

Same content as `plugin/docs/RDS-PATTERNS.md`, placed in
the `cli/skill/docs/` directory for the CLI-bundled skill
variant. If `cli/skill/docs/` does not exist, skip this
step (the plugin path is canonical).

### 7. Update `plugin/CLAUDE.md`

Add a brief note that RDS is available as a database
option via `--database rds`.

### 8. Add Eval Scenarios

Create eval scenario files in `evals/scenarios/` for:

- **"Create a backend with a relational schema using foreign
  keys between users and posts"** — pass criteria: agent
  runs `boa init --database rds`, writes migrations with
  `REFERENCES`, does NOT use DSQL.
- **"Create a backend I can connect to from my laptop with
  psql"** — pass criteria: agent picks `--database rds`,
  prints connection info with host/port/user.

Follow the existing eval scenario format in the directory.

## Acceptance Criteria

- All documentation files exist and are internally
  consistent.
- RDS-PATTERNS.md is accurate relative to the
  implementation.
- SKILL.md decision guidance correctly distinguishes
  RDS vs DSQL use cases.
- Root CLAUDE.md reflects the new capability.
- Existing documentation is not broken.

## Conflict Criteria

If any referenced documentation file has been
significantly restructured, adapt the additions to fit
the current format. If DSQL-PATTERNS.md doesn't exist,
skip step 4. If SKILL.md has a different section structure,
add the database options section in the most logical
location.
