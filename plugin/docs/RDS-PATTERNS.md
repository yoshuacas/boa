# RDS Patterns

RDS for PostgreSQL patterns for the BOA stack. These apply
only when the project was created with `--database rds`.

---

## Full PostgreSQL Features

RDS gives you the complete PostgreSQL feature set:

| Feature | Support | Example |
|---------|---------|---------|
| Foreign keys (`REFERENCES`) | Supported | `author_id INTEGER REFERENCES authors(id)` |
| `SERIAL` / `BIGSERIAL` | Supported | `id SERIAL PRIMARY KEY` |
| Triggers | Supported | `CREATE TRIGGER ...` |
| Stored procedures | Supported | `CREATE FUNCTION ...` |
| Synchronous `CREATE INDEX` | Supported | `CREATE INDEX idx_name ON table(col)` |
| Row-Level Security | Supported | Use Cedar policies instead (BOA convention) |
| Advisory locks | Supported | `SELECT pg_advisory_lock(...)` |
| Multi-statement queries | Supported | Multiple statements in one migration file |
| Transactional DDL | Supported | DDL inside `BEGIN`/`COMMIT` |

---

## Connection

RDS uses stable host/port/user/password credentials (not
IAM tokens).

| Property | Value |
|----------|-------|
| Host | `<project>.<id>.<region>.rds.amazonaws.com` |
| Port | `5432` |
| Database | `postgres` |
| User | `boa_admin` |
| Password | Stored in SSM (see below) |
| SSL | Required (`sslmode=require`) |

### Retrieve the password

```bash
aws ssm get-parameter \
  --name /<project>/db-master-password \
  --with-decryption \
  --query Parameter.Value \
  --output text
```

### Connect with psql

```bash
psql "host=<host> port=5432 dbname=postgres user=boa_admin sslmode=require"
```

Enter the password from SSM when prompted, or set
`PGPASSWORD` in your environment.

---

## Desktop Tool Access

RDS instances are publicly accessible, so you can connect
from any desktop tool:

- **psql** — standard PostgreSQL CLI
- **TablePlus** — add a new PostgreSQL connection with
  host/port/user/password from `.boa/config.json` and SSM
- **DataGrip** — same connection details, enable SSL
- **pgAdmin** — add server with the RDS endpoint

---

## Schema Patterns

With full PostgreSQL, use standard relational patterns:

```sql
CREATE TABLE authors (
  id SERIAL PRIMARY KEY,
  name TEXT NOT NULL,
  created_at TIMESTAMPTZ DEFAULT NOW()
);

CREATE TABLE books (
  id SERIAL PRIMARY KEY,
  title TEXT NOT NULL,
  author_id INTEGER REFERENCES authors(id),
  published_date DATE,
  created_at TIMESTAMPTZ DEFAULT NOW()
);

CREATE INDEX idx_books_author ON books(author_id);
```

### Key differences from DSQL projects

| Pattern | DSQL | RDS |
|---------|------|-----|
| Primary keys | `TEXT DEFAULT gen_random_uuid()::text` | `SERIAL` or `TEXT` with UUID |
| Foreign keys | Comments only | `REFERENCES` enforced |
| Indexes | `CREATE INDEX ASYNC` | `CREATE INDEX` (synchronous) |
| Auto-increment | Identity columns only | `SERIAL` / `BIGSERIAL` |
| Triggers | Lambda handlers | Database triggers |

---

## Migrations

Migrations work identically to DSQL projects (`boa migrate`).
The CLI reads `.boa/config.json`, resolves the connection via
the password in SSM, and runs each `.sql` file with psql.

No `ASYNC` keyword needed for indexes. Standard PostgreSQL
DDL applies.

---

## Lambda Environment

The Lambda functions connect via environment variables set
by CloudFormation:

```
PG_HOST     — RDS endpoint
PG_PORT     — 5432
PG_USER     — boa_admin
PG_PASSWORD — resolved from SSM at deploy time
PG_DATABASE — postgres
PG_SSL      — true
```

No IAM token generation. No `DSQL_ENDPOINT` variable.
