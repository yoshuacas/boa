export const REPO_URL = 'https://github.com/yoshuacas/boa';

// DSQL-only: RDS has no region restriction
export const DSQL_REGIONS = ['us-east-1', 'us-east-2'];

export const TOOLS = [
  { name: 'aws',  cmd: 'aws --version' },
  { name: 'node', cmd: 'node --version' },
  { name: 'psql', cmd: 'psql --version' },
  { name: 'jq',   cmd: 'jq --version' },
  { name: 'zip',  cmd: 'zip --version' },
];

export function getOutputValue(outputs, key) {
  const entry = outputs.find((o) => o.OutputKey === key);
  return entry ? entry.OutputValue : null;
}
