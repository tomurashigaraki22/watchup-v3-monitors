/**
 * Collector dispatcher.
 * Routes each database connection to the right engine collector.
 */

import { collect as mysqlCollect }      from "./mysql.js";
import { collect as postgresCollect }   from "./postgresql.js";
import { collect as mongoCollect }      from "./mongodb.js";
import { collect as redisCollect }      from "./redis.js";
import { collect as mssqlCollect }      from "./mssql.js";

const COLLECTORS = {
  mysql:      mysqlCollect,
  mariadb:    mysqlCollect,   // MariaDB is wire-compatible with mysql2
  postgresql: postgresCollect,
  mongodb:    mongoCollect,
  redis:      redisCollect,
  mssql:      mssqlCollect,
};

/**
 * Run the appropriate collector for a database connection.
 *
 * @param {{ id, name, engine, dsn }} db
 * @returns {Promise<{ connections_current, connections_max, query_p99_ms, slow_queries, replication_lag_ms, error? }>}
 */
export async function probe(db) {
  const collect = COLLECTORS[db.engine];
  if (!collect) {
    return { error: `Unsupported engine: ${db.engine}` };
  }
  if (!db.dsn) {
    return { error: "No connection string available (decryption may have failed)" };
  }
  return collect(db.dsn);
}
