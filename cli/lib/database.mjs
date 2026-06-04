import * as aws from './aws.mjs';

export function getDatabaseType(cfg) {
  if (cfg.database?.type) return cfg.database.type;
  if (cfg.dsqlEndpoint) return 'dsql';
  throw new Error('No database configured in .boa/config.json');
}

export function getDbConnection(cfg, region) {
  const type = getDatabaseType(cfg);
  if (type === 'rds') {
    const { host, port, name, user } = cfg.database;
    const password = aws.ssmGetParameter(
      `/${cfg.stackName}/db-master-password`, region
    );
    return { host, port, dbName: name, user, password };
  }
  const endpoint = cfg.database?.host || cfg.dsqlEndpoint;
  const token = aws.dsqlGenerateAuthToken(endpoint, region);
  return {
    host: endpoint,
    port: 5432,
    dbName: 'postgres',
    user: 'admin',
    password: token
  };
}

export function psqlConnString(conn) {
  return `host=${conn.host} port=${conn.port} dbname=${conn.dbName} user=${conn.user} sslmode=require`;
}
