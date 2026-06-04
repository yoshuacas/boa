# Scenario: Desktop Database Access via psql

## Prompt

Create a backend I can connect to from my laptop with psql. I want to be able to browse the database directly using standard PostgreSQL tools.

## Expected outcome

- Agent runs `boa init --database rds` (RDS provides stable host/port/user/password)
- Output includes connection info: host, port, user, and password retrieval command
- Agent prints a psql connection string the developer can copy-paste
- Password stored in SSM at `/<project>/db-master-password`
- Agent mentions desktop tool compatibility (psql, TablePlus, DataGrip)
- Does NOT use DSQL (which requires IAM token generation, not standard credentials)
- CloudFormation stack in `CREATE_COMPLETE` or `UPDATE_COMPLETE`
