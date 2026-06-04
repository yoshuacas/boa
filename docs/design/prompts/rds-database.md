Add RDS for PostgreSQL as a boa init --database option.

## Context

See plans/rds-database-option.md for the full plan. Key points:

- pgrest-lambda already supports plain PG via PG_HOST/PG_PORT/PG_USER/PG_PASSWORD/PG_DATABASE/PG_SSL env vars (no runtime changes needed)
- DSQL stays the default; RDS is opt-in at `boa init --database rds`
- RDS instance is PubliclyAccessible in the account's default VPC, Lambda connects over the public endpoint (no VPC config on Lambda)
- Master password stored in SSM SecureString, resolved by CFN via {{resolve:ssm-secure:...}}
- CLI discovers default VPC + subnets and passes them as CFN parameters
- New template `backend-rds.yaml` (parallel to backend.yaml, not conditional)
- New `cli/lib/database.mjs` centralizes DSQL-vs-RDS connection logic
- migrate.mjs and auth-schema.mjs refactored to use the new resolver
- Docs/SKILL updated to cover both database options

## Goals

1. `boa init --database rds` provisions RDS PostgreSQL, wires Lambda via PG_* env vars
2. `boa init` (no flag) unchanged — DSQL default
3. `boa migrate` and auth bootstrap work with both database types
4. Developer gets a desktop connection string after init
5. Generated CLAUDE.md documents the RDS variant
6. Any region allowed for RDS (DSQL_REGIONS gate only for dsql)

## Non-goals

- No custom/private networking (future extension)
- No swapping database type after init
- No changes to pgrest-lambda
- No Aurora Serverless v2 or RDS Data API
- No Studio changes (follow-up)
