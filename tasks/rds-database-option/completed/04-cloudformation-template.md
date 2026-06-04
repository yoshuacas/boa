# Task 04: CloudFormation Template

**Agent:** implementer
**Design:** docs/design/rds-database-option.md

## Objective

Create `cli/templates/backend-rds.yaml` — the full
CloudFormation template for RDS-backed projects, parallel
to `backend.yaml`.

## Target Tests

From Task 01, Section 15 (CloudFormation Template):
- Contains `AWS::RDS::DBInstance` with `StorageEncrypted: true`
  and `DeletionProtection: true`
- Has `DeletionPolicy: Snapshot` on the DB instance
- Security group allows only TCP port 5432
- Lambda env contains PG_* vars, does NOT contain DSQL_ENDPOINT
- IAM policies do NOT contain `dsql:DbConnectAdmin`
- Outputs include `DbEndpoint` and `DbPort`

## Implementation

Copy `cli/templates/backend.yaml` to
`cli/templates/backend-rds.yaml`, then make these changes:

### 1. Add Parameters

Add after existing parameters:
```yaml
DbMasterUsername:
  Type: String
  Default: boa_admin
DbInstanceClass:
  Type: String
  Default: db.t4g.micro
DbAllocatedStorage:
  Type: Number
  Default: 20
DefaultVpcId:
  Type: AWS::EC2::VPC::Id
DbSubnetIds:
  Type: List<AWS::EC2::Subnet::Id>
```

### 2. Replace Database Resources

Remove `DsqlCluster` resource. Add:
```yaml
DbSubnetGroup:
  Type: AWS::RDS::DBSubnetGroup
  Properties:
    DBSubnetGroupDescription: !Sub '${ProjectName} DB subnets'
    SubnetIds: !Ref DbSubnetIds

DbSecurityGroup:
  Type: AWS::EC2::SecurityGroup
  Properties:
    GroupDescription: !Sub '${ProjectName} RDS public access'
    VpcId: !Ref DefaultVpcId
    SecurityGroupIngress:
      - IpProtocol: tcp
        FromPort: 5432
        ToPort: 5432
        CidrIp: 0.0.0.0/0

DbInstance:
  Type: AWS::RDS::DBInstance
  DeletionPolicy: Snapshot
  UpdateReplacePolicy: Snapshot
  Properties:
    DBInstanceIdentifier: !Sub '${ProjectName}-db'
    Engine: postgres
    EngineVersion: '16.4'
    DBInstanceClass: !Ref DbInstanceClass
    AllocatedStorage: !Ref DbAllocatedStorage
    DBName: postgres
    MasterUsername: !Ref DbMasterUsername
    MasterUserPassword: !Sub '{{resolve:ssm-secure:/${ProjectName}/db-master-password}}'
    DBSubnetGroupName: !Ref DbSubnetGroup
    PubliclyAccessible: true
    StorageEncrypted: true
    VPCSecurityGroups:
      - !GetAtt DbSecurityGroup.GroupId
    DeletionProtection: true
    BackupRetentionPeriod: 7
    Tags:
      - Key: Project
        Value: !Ref ProjectName
```

### 3. Update Lambda Environment (ApiFunction)

Replace `DSQL_ENDPOINT` with:
```yaml
PG_HOST: !GetAtt DbInstance.Endpoint.Address
PG_PORT: !GetAtt DbInstance.Endpoint.Port
PG_USER: !Ref DbMasterUsername
PG_PASSWORD: !Sub '{{resolve:ssm-secure:/${ProjectName}/db-master-password}}'
PG_DATABASE: postgres
PG_SSL: 'true'
```

### 4. Update Lambda Environment (FunctionsLambda)

Replace `DSQL_ENDPOINT` with the same PG_* vars. Match
the existing FunctionsLambda env block from `backend.yaml`
(lines 259-266) but replace `DSQL_ENDPOINT` with PG_*
vars. FunctionsLambda has different env vars than
ApiFunction — preserve the differences (STACK_NAME,
API_URL, ANON_KEY, SERVICE_ROLE_KEY instead of
BUCKET_NAME, AUTH_PROVIDER, POLICIES_PATH).

### 5. Remove DSQL IAM Policy

Remove `DsqlConnect` policy from both `ApiFunctionRole`
and `FunctionsLambdaRole`. RDS password auth requires no
IAM database permissions.

### 6. Update Outputs

Remove `DsqlEndpoint`. Add:
```yaml
DbEndpoint:
  Value: !GetAtt DbInstance.Endpoint.Address
DbPort:
  Value: !GetAtt DbInstance.Endpoint.Port
```

### Validation

After creating the template, verify structure is valid
YAML. The ALB extension resource-strip list (`Api`,
`ApiDeployment`, `ApiprodStage`, etc.) should exist
identically in both templates — verify this.

## Acceptance Criteria

- All Section 15 tests from Task 01 pass.
- Template is valid YAML (parseable).
- Non-database resources (S3, API Gateway, WAF, Lambda
  code) are identical to `backend.yaml`.
- Existing tests still pass.

## Conflict Criteria

If `backend.yaml` has changed significantly since the
design was written (e.g., new resources, different line
numbers), adapt the RDS template to match the current
state of `backend.yaml` rather than the design's
references. The key invariant is: RDS template = current
backend.yaml minus DSQL resources plus RDS resources.
