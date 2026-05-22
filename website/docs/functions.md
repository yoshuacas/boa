# Custom Functions

Functions let you add server-side logic that goes beyond
simple CRUD. Drop a file at `functions/<name>/index.mjs`,
run `boa deploy`, and it is live.

## When to Use a Function

Default to the REST API. Add a function when:

- The operation calls an external service (Stripe, OpenAI,
  SendGrid)
- A secret must never reach the client
- The logic is multi-step and must run atomically
- You need server-side validation or normalization

## Public vs Private

| Visibility | Route | Who calls it |
|------------|-------|--------------|
| `public` | `/functions/v1/<name>` | Frontends, webhooks |
| `private` | None | Other functions, CLI, schedules |

## Scheduled Functions

A scheduled function runs on a time-based trigger. Add a
`schedule` field to `boa.json` and the function fires
automatically.

### Adding a Schedule

```json
{
  "visibility": "private",
  "schedule": "cron(0 9 ? * MON-FRI *)",
  "scheduleTimezone": "America/Los_Angeles",
  "scheduleInput": { "action": "digest" }
}
```

Scheduled functions must be private. A function that runs on
a clock and is also publicly callable is a security risk.

### Expression Examples

| Expression | Meaning |
|------------|---------|
| `cron(0 9 ? * MON-FRI *)` | Weekdays at 9:00 AM |
| `cron(0 0 1 * ? *)` | First of every month at midnight |
| `rate(5 minutes)` | Every 5 minutes |
| `rate(1 hour)` | Every hour |
| `at(2026-06-01T09:00:00)` | Once at a specific time |

Timezone defaults to UTC. Set `scheduleTimezone` to any IANA
timezone (e.g. `"America/New_York"`, `"Europe/London"`).

### Deploy Behavior

Run `boa deploy`. BOA generates an EventBridge Scheduler
schedule for each scheduled function and deploys it as a
nested CloudFormation stack. The schedule invokes the shared
FunctionsLambda directly (no API Gateway route involved).

When you remove the `schedule` field and redeploy, the
schedule is deleted. The function remains available for
direct invoke.

### Handler

The handler receives the standard `(req, ctx)` interface:

```javascript
export default async function handler(req, ctx) {
  // ctx.role === 'service_role'
  // req.body === your scheduleInput (or {})
  // req.body._scheduledAt === ISO timestamp of trigger

  const adminPool = await ctx.boa.db();
  // ... your logic
  return { status: 200, body: { done: true } };
}
```

`boa functions list` shows a schedule column. `boa verify`
detects drift between local and deployed schedule
expressions.
