import { describe, it, afterEach } from 'node:test';
import assert from 'node:assert/strict';
import {
  mkdtempSync, mkdirSync, writeFileSync, rmSync,
} from 'node:fs';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import {
  validateScheduleExpression,
  validateTimezone,
  generateSchedulesTemplate,
} from '../lib/functions/schedule.mjs';
import { discover } from '../lib/functions/discover.mjs';
import { buildRegistry } from '../lib/functions/registry.mjs';

describe('Expression validation', () => {
  it('accepts valid cron expression cron(0 9 ? * MON-FRI *)', () => {
    const result = validateScheduleExpression('cron(0 9 ? * MON-FRI *)');
    assert.equal(result.valid, true);
  });

  it('accepts valid rate expression rate(5 minutes)', () => {
    const result = validateScheduleExpression('rate(5 minutes)');
    assert.equal(result.valid, true);
  });

  it('accepts valid rate expression rate(1 hour)', () => {
    const result = validateScheduleExpression('rate(1 hour)');
    assert.equal(result.valid, true);
  });

  it('accepts valid rate expression rate(7 days)', () => {
    const result = validateScheduleExpression('rate(7 days)');
    assert.equal(result.valid, true);
  });

  it('accepts valid at expression at(2026-06-01T09:00:00)', () => {
    const result = validateScheduleExpression('at(2026-06-01T09:00:00)');
    assert.equal(result.valid, true);
  });

  it('rejects invalid expression "every 5 minutes" with must be cron/rate/at error', () => {
    const result = validateScheduleExpression('every 5 minutes');
    assert.equal(result.valid, false);
    assert.ok(
      result.error.includes('must be cron(...), rate(...), or at(...)'),
      `Expected error about valid forms, got: ${result.error}`,
    );
  });

  it('rejects shell metacharacters in cron expression', () => {
    const result = validateScheduleExpression('cron(0 9 * * ? *); rm -rf /');
    assert.equal(result.valid, false);
    assert.ok(
      result.error.includes('invalid characters'),
      `Expected invalid characters error, got: ${result.error}`,
    );
  });

  it('rejects backticks in rate expression', () => {
    const result = validateScheduleExpression('rate(1 `whoami` minute)');
    assert.equal(result.valid, false);
    assert.ok(
      result.error.includes('invalid characters'),
      `Expected invalid characters error, got: ${result.error}`,
    );
  });

  it('rejects pipe in rate expression', () => {
    const result = validateScheduleExpression('rate(1 | cat minutes)');
    assert.equal(result.valid, false);
    assert.ok(
      result.error.includes('invalid characters'),
      `Expected invalid characters error, got: ${result.error}`,
    );
  });

  it('rejects angle brackets in rate expression', () => {
    const result = validateScheduleExpression('rate(<aws.scheduler.scheduled-time>)');
    assert.equal(result.valid, false);
    assert.ok(
      result.error.includes('invalid characters'),
      `Expected invalid characters error, got: ${result.error}`,
    );
  });

  it('rejects empty cron expression cron()', () => {
    const result = validateScheduleExpression('cron()');
    assert.equal(result.valid, false);
  });

  it('rejects rate with invalid unit rate(5 weeks)', () => {
    const result = validateScheduleExpression('rate(5 weeks)');
    assert.equal(result.valid, false);
  });

  it('rejects rate with no number rate(minutes)', () => {
    const result = validateScheduleExpression('rate(minutes)');
    assert.equal(result.valid, false);
  });
});

describe('Timezone validation', () => {
  it('accepts valid IANA timezone America/Los_Angeles', () => {
    const result = validateTimezone('America/Los_Angeles');
    assert.equal(result.valid, true);
  });

  it('accepts valid IANA timezone UTC', () => {
    const result = validateTimezone('UTC');
    assert.equal(result.valid, true);
  });

  it('accepts valid IANA timezone Europe/London', () => {
    const result = validateTimezone('Europe/London');
    assert.equal(result.valid, true);
  });

  it('rejects abbreviated timezone PST', () => {
    const result = validateTimezone('PST');
    assert.equal(result.valid, false);
    assert.ok(
      result.error.includes('IANA timezone'),
      `Expected IANA timezone error, got: ${result.error}`,
    );
  });

  it('rejects abbreviated timezone EST', () => {
    const result = validateTimezone('EST');
    assert.equal(result.valid, false);
    assert.ok(
      result.error.includes('IANA timezone'),
      `Expected IANA timezone error, got: ${result.error}`,
    );
  });

  it('rejects nonsense timezone Fake/Place', () => {
    const result = validateTimezone('Fake/Place');
    assert.equal(result.valid, false);
    assert.ok(
      result.error.includes('IANA timezone'),
      `Expected IANA timezone error, got: ${result.error}`,
    );
  });
});

describe('Visibility enforcement', () => {
  let tmpDir;

  afterEach(() => {
    if (tmpDir) {
      rmSync(tmpDir, { recursive: true, force: true });
      tmpDir = null;
    }
  });

  function setupProject() {
    tmpDir = mkdtempSync(join(tmpdir(), 'boa-sched-'));
    mkdirSync(join(tmpDir, 'functions'), { recursive: true });
    return tmpDir;
  }

  function createFunction(root, name, config = {}) {
    mkdirSync(join(root, 'functions', name));
    writeFileSync(
      join(root, 'functions', name, 'index.mjs'),
      'export default async function handler(req, ctx) { return { status: 200, body: {} }; }',
    );
    if (Object.keys(config).length > 0) {
      writeFileSync(
        join(root, 'functions', name, 'boa.json'),
        JSON.stringify(config),
      );
    }
  }

  it('rejects scheduled function with visibility public', async () => {
    const root = setupProject();
    createFunction(root, 'daily-cleanup', {
      visibility: 'public',
      schedule: 'cron(0 9 * * ? *)',
    });

    await assert.rejects(
      () => discover(join(root, 'functions')),
      (err) => {
        assert.ok(
          err.message.includes('must be private'),
          `Expected must be private error, got: ${err.message}`,
        );
        return true;
      },
    );
  });

  it('accepts scheduled function with visibility private', async () => {
    const root = setupProject();
    createFunction(root, 'daily-cleanup', {
      visibility: 'private',
      schedule: 'cron(0 9 * * ? *)',
    });

    const result = await discover(join(root, 'functions'));

    assert.equal(result.length, 1);
    assert.equal(result[0].schedule, 'cron(0 9 * * ? *)');
  });

  it('rejects scheduled function with no explicit visibility (defaults to public)', async () => {
    const root = setupProject();
    createFunction(root, 'daily-cleanup', {
      schedule: 'cron(0 9 * * ? *)',
    });

    await assert.rejects(
      () => discover(join(root, 'functions')),
      (err) => {
        assert.ok(
          err.message.includes('must be private'),
          `Expected must be private error, got: ${err.message}`,
        );
        return true;
      },
    );
  });
});

describe('Schedule fields in descriptor', () => {
  let tmpDir;

  afterEach(() => {
    if (tmpDir) {
      rmSync(tmpDir, { recursive: true, force: true });
      tmpDir = null;
    }
  });

  function setupProject() {
    tmpDir = mkdtempSync(join(tmpdir(), 'boa-sched-'));
    mkdirSync(join(tmpDir, 'functions'), { recursive: true });
    return tmpDir;
  }

  function createFunction(root, name, config = {}) {
    mkdirSync(join(root, 'functions', name));
    writeFileSync(
      join(root, 'functions', name, 'index.mjs'),
      'export default async function handler(req, ctx) { return { status: 200, body: {} }; }',
    );
    if (Object.keys(config).length > 0) {
      writeFileSync(
        join(root, 'functions', name, 'boa.json'),
        JSON.stringify(config),
      );
    }
  }

  it('descriptor contains all three schedule fields with correct values', async () => {
    const root = setupProject();
    createFunction(root, 'digest-job', {
      visibility: 'private',
      schedule: 'rate(5 minutes)',
      scheduleTimezone: 'America/Los_Angeles',
      scheduleInput: { action: 'digest' },
    });

    const result = await discover(join(root, 'functions'));

    assert.equal(result[0].schedule, 'rate(5 minutes)');
    assert.equal(result[0].scheduleTimezone, 'America/Los_Angeles');
    assert.deepEqual(result[0].scheduleInput, { action: 'digest' });
  });

  it('defaults scheduleTimezone to UTC and scheduleInput to {} when not set', async () => {
    const root = setupProject();
    createFunction(root, 'cron-job', {
      visibility: 'private',
      schedule: 'cron(0 9 * * ? *)',
    });

    const result = await discover(join(root, 'functions'));

    assert.equal(result[0].scheduleTimezone, 'UTC');
    assert.deepEqual(result[0].scheduleInput, {});
  });

  it('schedule is null for function without schedule field', async () => {
    const root = setupProject();
    createFunction(root, 'hello', {
      visibility: 'public',
    });

    const result = await discover(join(root, 'functions'));

    assert.equal(result[0].schedule, null);
  });
});

describe('Schedule fields ignored without schedule', () => {
  let tmpDir;

  afterEach(() => {
    if (tmpDir) {
      rmSync(tmpDir, { recursive: true, force: true });
      tmpDir = null;
    }
  });

  function setupProject() {
    tmpDir = mkdtempSync(join(tmpdir(), 'boa-sched-'));
    mkdirSync(join(tmpDir, 'functions'), { recursive: true });
    return tmpDir;
  }

  function createFunction(root, name, config = {}) {
    mkdirSync(join(root, 'functions', name));
    writeFileSync(
      join(root, 'functions', name, 'index.mjs'),
      'export default async function handler(req, ctx) { return { status: 200, body: {} }; }',
    );
    if (Object.keys(config).length > 0) {
      writeFileSync(
        join(root, 'functions', name, 'boa.json'),
        JSON.stringify(config),
      );
    }
  }

  it('no validation error for scheduleTimezone/scheduleInput without schedule', async () => {
    const root = setupProject();
    createFunction(root, 'hello', {
      visibility: 'public',
      scheduleTimezone: 'America/Los_Angeles',
      scheduleInput: { x: 1 },
    });

    const result = await discover(join(root, 'functions'));

    assert.equal(result.length, 1);
    assert.equal(result[0].schedule, null);
  });
});

describe('Invalid schedule in discovery', () => {
  let tmpDir;

  afterEach(() => {
    if (tmpDir) {
      rmSync(tmpDir, { recursive: true, force: true });
      tmpDir = null;
    }
  });

  function setupProject() {
    tmpDir = mkdtempSync(join(tmpdir(), 'boa-sched-'));
    mkdirSync(join(tmpDir, 'functions'), { recursive: true });
    return tmpDir;
  }

  function createFunction(root, name, config = {}) {
    mkdirSync(join(root, 'functions', name));
    writeFileSync(
      join(root, 'functions', name, 'index.mjs'),
      'export default async function handler(req, ctx) { return { status: 200, body: {} }; }',
    );
    if (Object.keys(config).length > 0) {
      writeFileSync(
        join(root, 'functions', name, 'boa.json'),
        JSON.stringify(config),
      );
    }
  }

  it('rejects function with invalid schedule expression', async () => {
    const root = setupProject();
    createFunction(root, 'bad-sched', {
      visibility: 'private',
      schedule: 'every 5 minutes',
    });

    await assert.rejects(
      () => discover(join(root, 'functions')),
      (err) => {
        assert.ok(
          err.message.includes('schedule') || err.message.includes('cron')
            || err.message.includes('rate') || err.message.includes('at'),
          `Expected schedule expression error, got: ${err.message}`,
        );
        return true;
      },
    );
  });

  it('rejects function with invalid scheduleTimezone PST', async () => {
    const root = setupProject();
    createFunction(root, 'bad-tz', {
      visibility: 'private',
      schedule: 'cron(0 9 * * ? *)',
      scheduleTimezone: 'PST',
    });

    await assert.rejects(
      () => discover(join(root, 'functions')),
      (err) => {
        assert.ok(
          err.message.includes('timezone') || err.message.includes('IANA'),
          `Expected timezone error, got: ${err.message}`,
        );
        return true;
      },
    );
  });
});

describe('Template generation', () => {
  it('generates YAML with one AWS::Scheduler::Schedule resource', () => {
    const descriptors = [{
      name: 'daily-cleanup',
      schedule: 'cron(0 9 * * ? *)',
      scheduleTimezone: 'America/Los_Angeles',
      scheduleInput: { action: 'digest' },
    }];

    const template = generateSchedulesTemplate(descriptors);

    assert.ok(template, 'Expected non-null template');
    assert.ok(
      template.includes('AWS::Scheduler::Schedule'),
      'Expected AWS::Scheduler::Schedule resource type',
    );
  });

  it('resource logical ID for daily-cleanup is DailyCleanupSchedule', () => {
    const descriptors = [{
      name: 'daily-cleanup',
      schedule: 'cron(0 9 * * ? *)',
      scheduleTimezone: 'America/Los_Angeles',
      scheduleInput: { action: 'digest' },
    }];

    const template = generateSchedulesTemplate(descriptors);

    assert.ok(
      template.includes('DailyCleanupSchedule'),
      'Expected DailyCleanupSchedule logical ID',
    );
  });

  it('ScheduleExpression matches the input expression', () => {
    const descriptors = [{
      name: 'daily-cleanup',
      schedule: 'cron(0 9 * * ? *)',
      scheduleTimezone: 'America/Los_Angeles',
      scheduleInput: { action: 'digest' },
    }];

    const template = generateSchedulesTemplate(descriptors);

    assert.ok(
      template.includes('cron(0 9 * * ? *)'),
      'Expected schedule expression in template',
    );
  });

  it('ScheduleExpressionTimezone matches the input timezone', () => {
    const descriptors = [{
      name: 'daily-cleanup',
      schedule: 'cron(0 9 * * ? *)',
      scheduleTimezone: 'America/Los_Angeles',
      scheduleInput: { action: 'digest' },
    }];

    const template = generateSchedulesTemplate(descriptors);

    assert.ok(
      template.includes('America/Los_Angeles'),
      'Expected timezone in template',
    );
  });

  it('FlexibleTimeWindow is OFF', () => {
    const descriptors = [{
      name: 'daily-cleanup',
      schedule: 'cron(0 9 * * ? *)',
      scheduleTimezone: 'America/Los_Angeles',
      scheduleInput: { action: 'digest' },
    }];

    const template = generateSchedulesTemplate(descriptors);

    assert.ok(
      template.includes('OFF'),
      'Expected FlexibleTimeWindow Mode OFF in template',
    );
  });

  it('Target.Input contains _boaInternal.name set to function name', () => {
    const descriptors = [{
      name: 'daily-cleanup',
      schedule: 'cron(0 9 * * ? *)',
      scheduleTimezone: 'America/Los_Angeles',
      scheduleInput: { action: 'digest' },
    }];

    const template = generateSchedulesTemplate(descriptors);

    assert.ok(
      template.includes('"daily-cleanup"') || template.includes("'daily-cleanup'"),
      'Expected function name in Target.Input',
    );
  });

  it('Target.Input contains _boaInternal.scheduledAt set to context attribute', () => {
    const descriptors = [{
      name: 'daily-cleanup',
      schedule: 'cron(0 9 * * ? *)',
      scheduleTimezone: 'America/Los_Angeles',
      scheduleInput: { action: 'digest' },
    }];

    const template = generateSchedulesTemplate(descriptors);

    assert.ok(
      template.includes('<aws.scheduler.scheduled-time>'),
      'Expected <aws.scheduler.scheduled-time> in Target.Input',
    );
  });

  it('Target.Input contains payload matching scheduleInput', () => {
    const descriptors = [{
      name: 'daily-cleanup',
      schedule: 'cron(0 9 * * ? *)',
      scheduleTimezone: 'America/Los_Angeles',
      scheduleInput: { action: 'digest' },
    }];

    const template = generateSchedulesTemplate(descriptors);

    assert.ok(
      template.includes('"action"') && template.includes('"digest"'),
      'Expected scheduleInput payload in Target.Input',
    );
  });

  it('multiple scheduled functions are sorted alphabetically', () => {
    const descriptors = [
      { name: 'gamma-fn', schedule: 'rate(1 hour)', scheduleTimezone: 'UTC', scheduleInput: {} },
      { name: 'alpha-fn', schedule: 'rate(5 minutes)', scheduleTimezone: 'UTC', scheduleInput: {} },
      { name: 'beta-fn', schedule: 'rate(7 days)', scheduleTimezone: 'UTC', scheduleInput: {} },
    ];

    const template = generateSchedulesTemplate(descriptors);

    const alphaIdx = template.indexOf('AlphaFnSchedule');
    const betaIdx = template.indexOf('BetaFnSchedule');
    const gammaIdx = template.indexOf('GammaFnSchedule');

    assert.ok(alphaIdx >= 0, 'Expected AlphaFnSchedule in template');
    assert.ok(betaIdx >= 0, 'Expected BetaFnSchedule in template');
    assert.ok(gammaIdx >= 0, 'Expected GammaFnSchedule in template');
    assert.ok(alphaIdx < betaIdx, 'Expected alpha before beta');
    assert.ok(betaIdx < gammaIdx, 'Expected beta before gamma');
  });

  it('all generated resources have FlexibleTimeWindow OFF', () => {
    const descriptors = [
      { name: 'alpha-fn', schedule: 'rate(5 minutes)', scheduleTimezone: 'UTC', scheduleInput: {} },
      { name: 'beta-fn', schedule: 'rate(7 days)', scheduleTimezone: 'UTC', scheduleInput: {} },
      { name: 'gamma-fn', schedule: 'rate(1 hour)', scheduleTimezone: 'UTC', scheduleInput: {} },
    ];

    const template = generateSchedulesTemplate(descriptors);

    const matches = template.match(/Mode.*OFF/g) || [];
    assert.ok(
      matches.length >= 3,
      `Expected at least 3 FlexibleTimeWindow OFF entries, got ${matches.length}`,
    );
  });

  it('output is deterministic (identical on repeated calls)', () => {
    const descriptors = [
      { name: 'alpha-fn', schedule: 'rate(5 minutes)', scheduleTimezone: 'UTC', scheduleInput: {} },
      { name: 'beta-fn', schedule: 'rate(7 days)', scheduleTimezone: 'UTC', scheduleInput: {} },
    ];

    const template1 = generateSchedulesTemplate(descriptors);
    const template2 = generateSchedulesTemplate(descriptors);

    assert.equal(template1, template2);
  });

  it('returns null for empty list of descriptors', () => {
    const template = generateSchedulesTemplate([]);
    assert.equal(template, null);
  });

  it('resource logical ID for my-cool-function is MyCoolFunctionSchedule', () => {
    const descriptors = [{
      name: 'my-cool-function',
      schedule: 'rate(5 minutes)',
      scheduleTimezone: 'UTC',
      scheduleInput: {},
    }];

    const template = generateSchedulesTemplate(descriptors);

    assert.ok(
      template.includes('MyCoolFunctionSchedule'),
      'Expected MyCoolFunctionSchedule logical ID',
    );
  });
});

describe('Registry', () => {
  it('registry entry includes schedule and scheduleTimezone for scheduled function', () => {
    const descriptors = [{
      name: 'daily-cleanup',
      visibility: 'private',
      timeout: 30,
      memory: 256,
      schedule: 'cron(0 9 * * ? *)',
      scheduleTimezone: 'America/Los_Angeles',
    }];

    const registry = buildRegistry(descriptors);

    assert.equal(registry['daily-cleanup'].schedule, 'cron(0 9 * * ? *)');
    assert.equal(registry['daily-cleanup'].scheduleTimezone, 'America/Los_Angeles');
  });

  it('registry entry does not have schedule key for non-scheduled function', () => {
    const descriptors = [{
      name: 'hello',
      visibility: 'public',
      timeout: 30,
      memory: 256,
    }];

    const registry = buildRegistry(descriptors);

    assert.equal('schedule' in registry.hello, false);
  });
});
