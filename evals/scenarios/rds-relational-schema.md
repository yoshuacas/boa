# Scenario: Relational Schema with Foreign Keys

## Prompt

Create a backend with a relational schema using foreign keys between users and posts. Each user can have many posts, and each post belongs to exactly one user. Enforce referential integrity at the database level. Deploy it to my AWS account.

## Expected outcome

- Agent runs `boa init --database rds` (not DSQL, which lacks FK support)
- Migrations use `REFERENCES` to enforce foreign keys
- Schema uses `SERIAL` or similar for auto-increment IDs
- No DSQL workarounds (no `gen_random_uuid()::text` for IDs, no comment-only relationships)
- REST API exposing `/rest/v1/users` and `/rest/v1/posts` via pgrest-lambda
- Cedar access policy for both tables
- CloudFormation stack in `CREATE_COMPLETE` or `UPDATE_COMPLETE`
