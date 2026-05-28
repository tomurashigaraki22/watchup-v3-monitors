/**
 * MySQL / MariaDB collector.
 *
 * Metrics collected:
 *   - connections_current  (Threads_connected)
 *   - connections_max      (max_connections variable)
 *   - query_p99_ms         (timing of a lightweight SELECT 1 — proxy for response time)
 *   - slow_queries         (Slow_queries global status counter delta)
 *   - replication_lag_ms   (Seconds_Behind_Master × 1000 from SHOW REPLICA STATUS)
 */

import mysql from "mysql2/promise";

const TIMEOUT = parseInt(process.env.PROBE_TIMEOUT_MS || "5000", 10);

export async function collect(dsn) {
  let conn;
  const t0 = Date.now();

  try {
    conn = await mysql.createConnection({
      uri:            dsn,
      connectTimeout: TIMEOUT,
      ssl:            dsn.includes("ssl=true") ? { rejectUnauthorized: false } : undefined,
    });

    // Lightweight ping for p99 proxy
    const pingStart = Date.now();
    await conn.query("SELECT 1");
    const query_p99_ms = Date.now() - pingStart;

    // Active connections
    const [[statusRow]] = await conn.query(
      "SHOW STATUS LIKE 'Threads_connected'"
    );
    const connections_current = statusRow ? parseInt(statusRow.Value, 10) : null;

    // Max connections
    const [[maxRow]] = await conn.query(
      "SHOW VARIABLES LIKE 'max_connections'"
    );
    const connections_max = maxRow ? parseInt(maxRow.Value, 10) : null;

    // Slow queries counter
    const [[slowRow]] = await conn.query(
      "SHOW STATUS LIKE 'Slow_queries'"
    );
    const slow_queries = slowRow ? parseInt(slowRow.Value, 10) : 0;

    // Replication lag (replica only — returns nothing on primary)
    let replication_lag_ms = null;
    try {
      // MySQL 8+ uses SHOW REPLICA STATUS; older MySQL/MariaDB uses SHOW SLAVE STATUS
      const [replicaRows] = await conn.query("SHOW REPLICA STATUS").catch(
        () => conn.query("SHOW SLAVE STATUS")
      );
      if (replicaRows && replicaRows.length > 0) {
        const lag = replicaRows[0]["Seconds_Behind_Master"];
        if (lag !== null && lag !== undefined) {
          replication_lag_ms = parseInt(lag, 10) * 1000;
        }
      }
    } catch {
      // Not a replica — ignore
    }

    return { connections_current, connections_max, query_p99_ms, slow_queries, replication_lag_ms };
  } catch (err) {
    return { error: err.message };
  } finally {
    if (conn) await conn.end().catch(() => {});
  }
}
