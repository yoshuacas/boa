# Task 03: AWS Helpers

**Agent:** implementer
**Design:** docs/design/rds-database-option.md

## Objective

Add `ssmPutSecureParameter()`, `describeDefaultVpc()`, and
`describeVpcSubnets()` to `cli/lib/aws.mjs`.

## Target Tests

From Task 01, Section 6 (AWS Helpers):
- `ssmPutSecureParameter` builds correct CLI command
- `describeDefaultVpc` returns VPC ID when present
- `describeDefaultVpc` returns null for 'None' output
- `describeVpcSubnets` parses JSON array correctly

## Implementation

Add to `cli/lib/aws.mjs`, following the existing
`shellEscape()` + `exec()` pattern used by
`ssmPutParameter()`, `dsqlGenerateAuthToken()`, etc.:

```javascript
export function ssmPutSecureParameter(name, value, region) {
  exec(`aws ssm put-parameter --name ${shellEscape(name)} --value ${shellEscape(value)} --type SecureString --overwrite --region ${shellEscape(region)}`);
}

export function describeDefaultVpc(region) {
  const result = exec(`aws ec2 describe-vpcs --filters Name=isDefault,Values=true --query 'Vpcs[0].VpcId' --output text --region ${shellEscape(region)}`);
  return result === 'None' ? null : result;
}

export function describeVpcSubnets(vpcId, region) {
  const json = exec(`aws ec2 describe-subnets --filters Name=vpc-id,Values=${shellEscape(vpcId)} --query 'Subnets[].{SubnetId:SubnetId,Az:AvailabilityZone}' --output json --region ${shellEscape(region)}`);
  return JSON.parse(json);
}
```

Place these near the existing SSM and EC2/VPC helpers. The
existing `ssmPutParameter()` uses `--type String`; the new
function specifically uses `--type SecureString`.

## Acceptance Criteria

- All Section 6 tests from Task 01 pass.
- Existing tests still pass.
- All parameters are shell-escaped (no injection risk).

## Conflict Criteria

If `ssmPutSecureParameter` or `describeDefaultVpc` already
exist in `aws.mjs`, verify they match the design spec
(especially `--type SecureString` and the `'None'` -> null
handling). If they exist with different behavior, update
them to match the design.
