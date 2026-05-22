import { describe, it, mock } from 'node:test';
import assert from 'node:assert/strict';
import { buildCtx } from '../lib/functions/runtime/ctx.mjs';
import { handler } from '../lib/functions/runtime/handler.mjs';

const SERVICE_ROLE_KEY = 'service-role-key-value';
const ANON_KEY = 'anon-key-value';
const JWT_SECRET = 'test-jwt-secret-key-for-signing';

const registry = {
  'scheduled-job': { visibility: 'private', timeout: 30, memory: 256 },
};

const ctxOpts = {
  jwtSecret: JWT_SECRET,
  anonKey: ANON_KEY,
  serviceRoleKey: SERVICE_ROLE_KEY,
  registry,
  functionName: 'scheduled-job',
};

describe('Schedule auth path', () => {
  it('scheduledAt event with no apikey: ctx.role is service_role', () => {
    const event = {
      _boaInternal: { name: 'scheduled-job', scheduledAt: '2026-06-01T09:00:00Z' },
      payload: {},
      headers: {},
    };

    const ctx = buildCtx(event, ctxOpts);

    assert.equal(ctx.role, 'service_role');
  });

  it('scheduledAt event with no apikey: ctx.userId is empty', () => {
    const event = {
      _boaInternal: { name: 'scheduled-job', scheduledAt: '2026-06-01T09:00:00Z' },
      payload: {},
      headers: {},
    };

    const ctx = buildCtx(event, ctxOpts);

    assert.equal(ctx.userId, '');
  });

  it('scheduledAt event with no apikey: ctx.jwt is empty', () => {
    const event = {
      _boaInternal: { name: 'scheduled-job', scheduledAt: '2026-06-01T09:00:00Z' },
      payload: {},
      headers: {},
    };

    const ctx = buildCtx(event, ctxOpts);

    assert.equal(ctx.jwt, '');
  });

  it('scheduledAt event with no apikey: ctx.email is empty', () => {
    const event = {
      _boaInternal: { name: 'scheduled-job', scheduledAt: '2026-06-01T09:00:00Z' },
      payload: {},
      headers: {},
    };

    const ctx = buildCtx(event, ctxOpts);

    assert.equal(ctx.email, '');
  });

  it('direct invoke with apikey (no scheduledAt): ctx.role is service_role', () => {
    const event = {
      _boaInternal: { name: 'scheduled-job' },
      payload: {},
      headers: { apikey: SERVICE_ROLE_KEY },
    };

    const ctx = buildCtx(event, ctxOpts);

    assert.equal(ctx.role, 'service_role');
  });

  it('direct invoke with no auth headers (no scheduledAt): ctx.role is anon', () => {
    const event = {
      _boaInternal: { name: 'scheduled-job' },
      payload: {},
      headers: {},
    };

    const ctx = buildCtx(event, ctxOpts);

    assert.equal(ctx.role, 'anon');
  });
});

describe('_scheduledAt injection', () => {
  it('req.body._scheduledAt equals the scheduledAt value from _boaInternal', async () => {
    let capturedReq;
    const userHandler = mock.fn(async (req, ctx) => {
      capturedReq = req;
      return { status: 200, body: {} };
    });

    const event = {
      _boaInternal: { name: 'scheduled-job', scheduledAt: '2026-06-01T09:00:00Z' },
      payload: { action: 'digest' },
      headers: {},
    };

    await handler(event, {
      registry,
      handlers: { 'scheduled-job': userHandler },
      ctxOpts: { jwtSecret: JWT_SECRET, anonKey: ANON_KEY, serviceRoleKey: SERVICE_ROLE_KEY },
    });

    assert.equal(capturedReq.body._scheduledAt, '2026-06-01T09:00:00Z');
  });

  it('original payload fields are preserved alongside _scheduledAt', async () => {
    let capturedReq;
    const userHandler = mock.fn(async (req, ctx) => {
      capturedReq = req;
      return { status: 200, body: {} };
    });

    const event = {
      _boaInternal: { name: 'scheduled-job', scheduledAt: '2026-06-01T09:00:00Z' },
      payload: { action: 'digest' },
      headers: {},
    };

    await handler(event, {
      registry,
      handlers: { 'scheduled-job': userHandler },
      ctxOpts: { jwtSecret: JWT_SECRET, anonKey: ANON_KEY, serviceRoleKey: SERVICE_ROLE_KEY },
    });

    assert.equal(capturedReq.body.action, 'digest');
  });

  it('BOA overwrites user-provided _scheduledAt in payload', async () => {
    let capturedReq;
    const userHandler = mock.fn(async (req, ctx) => {
      capturedReq = req;
      return { status: 200, body: {} };
    });

    const event = {
      _boaInternal: { name: 'scheduled-job', scheduledAt: '2026-06-01T09:00:00Z' },
      payload: { _scheduledAt: 'user-value', action: 'digest' },
      headers: {},
    };

    await handler(event, {
      registry,
      handlers: { 'scheduled-job': userHandler },
      ctxOpts: { jwtSecret: JWT_SECRET, anonKey: ANON_KEY, serviceRoleKey: SERVICE_ROLE_KEY },
    });

    assert.equal(capturedReq.body._scheduledAt, '2026-06-01T09:00:00Z');
  });

  it('empty payload results in body with only _scheduledAt', async () => {
    let capturedReq;
    const userHandler = mock.fn(async (req, ctx) => {
      capturedReq = req;
      return { status: 200, body: {} };
    });

    const event = {
      _boaInternal: { name: 'scheduled-job', scheduledAt: '2026-06-01T09:00:00Z' },
      headers: {},
    };

    await handler(event, {
      registry,
      handlers: { 'scheduled-job': userHandler },
      ctxOpts: { jwtSecret: JWT_SECRET, anonKey: ANON_KEY, serviceRoleKey: SERVICE_ROLE_KEY },
    });

    assert.deepEqual(capturedReq.body, { _scheduledAt: '2026-06-01T09:00:00Z' });
  });

  it('req.method is POST for scheduled event', async () => {
    let capturedReq;
    const userHandler = mock.fn(async (req, ctx) => {
      capturedReq = req;
      return { status: 200, body: {} };
    });

    const event = {
      _boaInternal: { name: 'scheduled-job', scheduledAt: '2026-06-01T09:00:00Z' },
      payload: {},
      headers: {},
    };

    await handler(event, {
      registry,
      handlers: { 'scheduled-job': userHandler },
      ctxOpts: { jwtSecret: JWT_SECRET, anonKey: ANON_KEY, serviceRoleKey: SERVICE_ROLE_KEY },
    });

    assert.equal(capturedReq.method, 'POST');
  });

  it('req.headers is empty object for scheduled event', async () => {
    let capturedReq;
    const userHandler = mock.fn(async (req, ctx) => {
      capturedReq = req;
      return { status: 200, body: {} };
    });

    const event = {
      _boaInternal: { name: 'scheduled-job', scheduledAt: '2026-06-01T09:00:00Z' },
      payload: {},
      headers: {},
    };

    await handler(event, {
      registry,
      handlers: { 'scheduled-job': userHandler },
      ctxOpts: { jwtSecret: JWT_SECRET, anonKey: ANON_KEY, serviceRoleKey: SERVICE_ROLE_KEY },
    });

    assert.deepEqual(capturedReq.headers, {});
  });
});

describe('Direct invoke unchanged', () => {
  it('direct invoke without scheduledAt does not inject _scheduledAt into body', async () => {
    let capturedReq;
    const userHandler = mock.fn(async (req, ctx) => {
      capturedReq = req;
      return { status: 200, body: {} };
    });

    const event = {
      _boaInternal: { name: 'scheduled-job' },
      payload: { data: 'test' },
      headers: { apikey: SERVICE_ROLE_KEY },
    };

    await handler(event, {
      registry,
      handlers: { 'scheduled-job': userHandler },
      ctxOpts: { jwtSecret: JWT_SECRET, anonKey: ANON_KEY, serviceRoleKey: SERVICE_ROLE_KEY },
    });

    assert.equal('_scheduledAt' in capturedReq.body, false);
  });

  it('direct invoke without scheduledAt still routes correctly', async () => {
    const userHandler = mock.fn(async (req, ctx) => ({
      status: 200,
      body: { ok: true },
    }));

    const event = {
      _boaInternal: { name: 'scheduled-job' },
      payload: { data: 'test' },
      headers: { apikey: SERVICE_ROLE_KEY },
    };

    const result = await handler(event, {
      registry,
      handlers: { 'scheduled-job': userHandler },
      ctxOpts: { jwtSecret: JWT_SECRET, anonKey: ANON_KEY, serviceRoleKey: SERVICE_ROLE_KEY },
    });

    assert.equal(result.statusCode, 200);
    assert.equal(userHandler.mock.calls.length, 1);
    const body = JSON.parse(result.body);
    assert.deepEqual(body, { ok: true });
  });
});
