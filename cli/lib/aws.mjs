import { execSync, spawnSync } from 'node:child_process';

// Shell-escape a value to prevent command injection.
// Wraps in single quotes and escapes any embedded single quotes.
export function shellEscape(val) {
  return "'" + String(val).replace(/'/g, "'\\''") + "'";
}

// Run a command and return stdout (for queries)
export function exec(cmd, opts = {}) {
  return execSync(cmd, {
    encoding: 'utf8',
    stdio: ['pipe', 'pipe', 'pipe'],
    ...opts,
  }).trim();
}

// Run a command with inherited stdio (for interactive/long output)
export function run(cmd, opts = {}) {
  const result = spawnSync(cmd, {
    shell: true,
    stdio: 'inherit',
    ...opts,
  });
  if (result.status !== 0) {
    throw new Error(`Command failed with exit code ${result.status}: ${cmd}`);
  }
}

// Specific AWS wrappers — all parameters are shell-escaped
export function stsGetCallerIdentity() {
  return JSON.parse(exec('aws sts get-caller-identity'));
}

export function cfnDescribeStacks(stackName, region) {
  const json = exec(
    `aws cloudformation describe-stacks --stack-name ${shellEscape(stackName)} --region ${shellEscape(region)} --query 'Stacks[0].Outputs' --output json`
  );
  return JSON.parse(json);
}

export function ssmPutParameter(name, value, region) {
  exec(
    `aws ssm put-parameter --name ${shellEscape(name)} --value ${shellEscape(value)} --type String --overwrite --region ${shellEscape(region)}`
  );
}

export function ssmGetParameter(name, region) {
  const out = exec(
    `aws ssm get-parameter --name ${shellEscape(name)} --region ${shellEscape(region)} --with-decryption --query 'Parameter.Value' --output text`
  );
  return out;
}

export function dsqlGenerateAuthToken(endpoint, region) {
  return exec(
    `aws dsql generate-db-connect-admin-auth-token --hostname ${shellEscape(endpoint)} --region ${shellEscape(region)}`
  );
}

export function buildSsmPutSecureCommand(name, value, region) {
  return `aws ssm put-parameter --name ${shellEscape(name)} --value ${shellEscape(value)} --type SecureString --overwrite --region ${shellEscape(region)}`;
}

export function ssmPutSecureParameter(name, value, region) {
  exec(buildSsmPutSecureCommand(name, value, region));
}

export function parseDescribeDefaultVpcOutput(output) {
  return output === 'None' ? null : output;
}

export function describeDefaultVpc(region) {
  const result = exec(`aws ec2 describe-vpcs --filters Name=isDefault,Values=true --query 'Vpcs[0].VpcId' --output text --region ${shellEscape(region)}`);
  return parseDescribeDefaultVpcOutput(result);
}

export function parseDescribeVpcSubnetsOutput(json) {
  return JSON.parse(json);
}

export function describeVpcSubnets(vpcId, region) {
  const json = exec(`aws ec2 describe-subnets --filters Name=vpc-id,Values=${shellEscape(vpcId)} --query 'Subnets[].{SubnetId:SubnetId,Az:AvailabilityZone}' --output json --region ${shellEscape(region)}`);
  return parseDescribeVpcSubnetsOutput(json);
}
