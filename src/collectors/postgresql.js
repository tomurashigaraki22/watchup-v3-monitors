/**
 * PostgreSQL collector.
 *
 * Metrics collected:
 *   - connections_current  (pg_stat_activity active count)
 *   - connections_max      (max_connections setting)
 *   - query_p99_ms         (timing of SELECT 1)
 *   - slow_queries         (pg_stat_statements queries with mean_exec_time > 1s, if available)
 *   - replication_lag_ms   (pg_last_xact_replay_timestamp delta — replica only)
 */

import pg from "pg";

const TIMEOUT = parseInt(process.env.PROBE_TIMEOUT_MS || "5000", 10);

export async function collect(dsn) {
  const client = new pg.Client({
    connectionString: dsn,
    connectionTimeoutMillis: TIMEOUT,
    statement_timeout: TIMEOUT,
    ssl: dsn.includes("sslmode=require") ? { rejectUnauthorized: false } : undefined,
  });

  try {
    await client.connect();

    // p99 proxy
    const pingStart = Date.now();
    await client.query("SELECT 1");
    const query_p99_ms = Date.now() - pingStart;

    // Active connections
    const { rows: connRows } = await client.query(
      "SELECT count(*)::int AS cnt FROM pg_stat_activity WHERE state = 'active'"
    );
    const connections_current = connRows[0]?.cnt ?? null;

    // Max connections
    const { rows: maxRows } = await client.query("SHOW max_connections");
    const connections_max = maxRows[0]?.max_connections
      ? parseInt(maxRows[0].max_connections, 10)
      : null;

    // Slow queries via pg_stat_statements (extension may not be installed)
    let slow_queries = 0;
    try {
      const { rows: slowRows } = await client.query(
        `SELECT count(*)::int AS cnt
         FROM pg_stat_statements
         WHERE mean_exec_time > 1000`
      );
      slow_queries = slowRows[0]?.cnt ?? 0;
    } catch {
      // pg_stat_statements not available — skip
    }

    // Replication lag (replica only)
    let replication_lag_ms = null;
    try {
      const { rows: lagRows } = await client.query(
        `SELECT EXTRACT(EPOCH FROM (now() - pg_last_xact_replay_timestamp())) * 1000 AS lag_ms`
      );
      const lag = lagRows[0]?.lag_ms;
      if (lag !== null && lag !== undefined) {
        replication_lag_ms = Math.round(parseFloat(lag));
      }
    } catch {
      // Not a replica — ignore
    }

    return { connections_current, connections_max, query_p99_ms, slow_queries, replication_lag_ms };
  } catch (err) {
    return { error: err.message };
  } finally {
    await client.end().catch(() => {});
  }
}
