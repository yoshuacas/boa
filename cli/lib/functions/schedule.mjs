const CRON_RE = /^cron\(.+\)$/;
const RATE_RE = /^rate\(\d+\s+(minute|minutes|hour|hours|day|days)\)$/;
const AT_RE = /^at\(\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\)$/;
const SHELL_META = /[;&|`$'"\\<>]/;

export function validateScheduleExpression(expr) {
  if (SHELL_META.test(expr)) {
    return { valid: false, error: 'Schedule expression contains invalid characters' };
  }
  if (CRON_RE.test(expr) || RATE_RE.test(expr) || AT_RE.test(expr)) {
    return { valid: true };
  }
  return { valid: false, error: 'Schedule expression must be cron(...), rate(...), or at(...)' };
}

export function validateTimezone(tz) {
  if (tz === 'UTC' || Intl.supportedValuesOf('timeZone').includes(tz)) {
    return { valid: true };
  }
  return { valid: false, error: 'Use an IANA timezone like "America/Los_Angeles" or "UTC"' };
}

function logicalIdFor(name) {
  return name
    .split('-')
    .map((part) => part.charAt(0).toUpperCase() + part.slice(1))
    .join('') + 'Schedule';
}

function buildInputJson(desc) {
  return JSON.stringify({
    _boaInternal: {
      name: desc.name,
      scheduledAt: '<aws.scheduler.scheduled-time>',
    },
    payload: desc.scheduleInput || {},
    headers: {},
  });
}

export function generateSchedulesTemplate(descriptors) {
  const scheduled = (descriptors || []).filter((d) => d.schedule);
  if (scheduled.length === 0) return null;

  const sorted = [...scheduled].sort((a, b) => a.name.localeCompare(b.name));

  const lines = [
    "AWSTemplateFormatVersion: '2010-09-09'",
    'Parameters:',
    '  FunctionsLambdaArn:',
    '    Type: String',
    '  FunctionsScheduleRoleArn:',
    '    Type: String',
    '  ProjectName:',
    '    Type: String',
    'Resources:',
  ];

  for (const desc of sorted) {
    const id = logicalIdFor(desc.name);
    const inputJson = buildInputJson(desc).replace(/'/g, "''");

    lines.push(`  ${id}:`);
    lines.push('    Type: AWS::Scheduler::Schedule');
    lines.push('    Properties:');
    lines.push(`      Name: !Sub '\${ProjectName}-${desc.name}'`);
    lines.push(`      ScheduleExpression: '${desc.schedule}'`);
    lines.push(`      ScheduleExpressionTimezone: '${desc.scheduleTimezone}'`);
    lines.push('      FlexibleTimeWindow:');
    lines.push("        Mode: 'OFF'");
    lines.push('      Target:');
    lines.push('        Arn: !Ref FunctionsLambdaArn');
    lines.push('        RoleArn: !Ref FunctionsScheduleRoleArn');
    lines.push(`        Input: '${inputJson}'`);
  }

  return lines.join('\n') + '\n';
}
