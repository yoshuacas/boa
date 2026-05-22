# BOA Glossary — Canonical Nomenclature

Use these terms consistently across all BOA materials: website, CLI output, skill instructions, docs, README, and agent communication.

## Product

| Term | Usage | Notes |
|------|-------|-------|
| **BOA** | The product name | Always uppercase |
| **Backend on AWS** | The tagline | Used once for explanation, then just BOA |
| **backend** | What lives in the developer's AWS account | "your backend is live", "deploy your backend" |
| **project** | The developer's local directory | Where migrations/, policies/, .boa/ live |

## The Four Pillars

| Term | Usage | Notes |
|------|-------|-------|
| **the BOA CLI** | The tool | "install the BOA CLI" |
| **`boa`** | The command | "run `boa init`" |
| **`boa-cli`** | npm package name only | Never in developer-facing prose |
| **the BOA skill** | What the agent learns | "install the BOA skill" |
| **plugin** | Only for Claude Code's directory mechanism | Never in developer-facing language |
| **guardrails** | The safety opinions | "BOA's guardrails prevent X" |
| **Safe by Default** | Section heading / principle name | |

## Keys & Tokens

| Term | Usage | Notes |
|------|-------|-------|
| **anon key** | The public-facing key for frontends | Config field: `anonKey`. 90-day lifetime. |
| **service role key** | The backend-only key that bypasses authorization | Config field: `serviceRoleKey`. 90-day lifetime. Never embed in browsers. |
| **access token** | What sign-in returns | "the user's access token" |
| **`boa rotate-keys`** | Rotate anon and service role keys in place | Runs without redeploy. `--rotate-secret` also invalidates every user session. |

## Authorization

| Term | Usage | Notes |
|------|-------|-------|
| **access policies** | What developers write for access control | "write access policies for your tables" |
| **deny by default** | No access policy = 403 | "tables deny all requests by default" |
| **roles** | The concept of request identity levels | Three values: anon, authenticated, service role |
| **Cedar** | The implementation engine | Technical docs only, never developer-facing |

## Database

| Term | Usage | Notes |
|------|-------|-------|
| **database** | The developer-facing term | "your database", "create a table in your database" |
| **PostgreSQL** | Only when explaining technical details | "your database is PostgreSQL under the hood" |
| **Aurora DSQL** | Only in the architecture document | Never in getting-started, tutorials, or general docs |
| **DSQL** | Never in developer-facing text | Internal/technical docs only |

## Schema & Data

| Term | Usage | Notes |
|------|-------|-------|
| **migrations** | SQL files in `migrations/` | "write a migration", "run your migrations" |
| **migration history** | The tracking system | "BOA tracks your migration history" |
| **the REST API** | Auto-generated endpoints for tables | "your tables are available through the REST API" |
| **PostgREST-compatible** | Technical detail | Only in docs explaining @supabase/supabase-js compatibility |
| **resource embedding** | Fetching related data in one request | `select('*, posts(*)')` |

## Auth

| Term | Usage | Notes |
|------|-------|-------|
| **the auth API** | The `/auth/v1/*` endpoints | "the auth API handles signup and sign-in" |
| **GoTrue-compatible** | Technical detail | Only in docs explaining @supabase/supabase-js compatibility |
| **sign up** / **signup** | Creating an account | Verb (two words) / noun (one word) |
| **sign in** / **signin** | Getting a session | Verb (two words) / noun (one word) |

## People

| Term | Usage | Notes |
|------|-------|-------|
| **developer** | The human building the app | Never "user" (ambiguous with end users) |
| **agent** | The AI (Claude Code, Kiro, Copilot, etc.) | "your agent deploys the backend" |

## Extensions

| Term | Usage | Notes |
|------|-------|-------|
| **extension** | Optional infrastructure added via `boa extend` | "add ALB with `boa extend alb`" |
| **API Gateway REST + WAF** | The default traffic layer (API Gateway REST with AWS WAF) | HTTPS, rate limiting |
| **ALB** | Optional extension for long-running requests, streaming, or high throughput | `boa extend alb --certificate-arn <acm-arn>` (HTTPS required) |
| **`boa extend <name>`** | Add an extension | "run `boa extend alb --certificate-arn ...`" |
| **`boa remove <name>`** | Remove an extension | "run `boa remove alb`" |
| **`boa extensions`** | List available and enabled extensions | |

## Functions

| Term | Usage | Notes |
|------|-------|-------|
| **function** | Custom server-side code at `functions/<name>/index.mjs` | "add a function", "deploy your functions" |
| **FunctionsLambda** | Shared Lambda running all user functions | Technical docs only, never developer-facing |
| **ctx** | Context object passed to function handlers | Contains role, userId, db, boa, logger, env |
| **private function** | Function only callable via direct Lambda invoke or `ctx.boa.functions.invoke()` | No API Gateway route; returns 404 if called via HTTP |
| **scheduled function** | A BOA function with a `schedule` field that runs on a time-based trigger | Must be private. Uses EventBridge Scheduler. |
| **EventBridge Scheduler** | AWS service that triggers scheduled function invocations | One schedule per function, IAM-scoped to FunctionsLambda |
| **schedule expression** | A `cron(...)`, `rate(...)`, or `at(...)` string defining invocation cadence | Validated at discovery; full field validation at deploy time |

## Technical (internal docs only)

| Term | Usage | Notes |
|------|-------|-------|
| **pgrest-lambda** | The npm package that powers Lambda | Developer-facing: just say "your REST API" |
| **stack** | CloudFormation stack | Ok in CLI output and technical docs, not developer-facing |
| **infrastructure** | AWS resources | Ok internally, developer-facing: "your backend" |

## Anti-patterns

- Never say "user" when you mean the developer (ambiguous with end users)
- Never say "plugin" when you mean the BOA skill
- Never say "token" when you mean the anon key or service role key
- Never say "login" — use "sign in"
- Never say "registration" — use "sign up"
- Never say "Cedar" in developer-facing language — use "access policies"
- Never say "stack" in developer-facing language — use "backend"
- Never say "infrastructure" in developer-facing language — use "backend"
