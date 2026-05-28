/**
 * Microsoft SQL Server collector.
 *
 * DSN format (connection string):
 *   Server=host,port;Database=db;User Id=user;Password=pass;Encrypt=true;TrustServerCertificate=true
 *
 * Or use a URL-style:  mssql://user:pass@host:port/database
 *
 * Metrics collected:
 *   - connections_current  (sys.dm_exec_sessions active count)
 *   - connections_max      (@@MAX_CONNECTIONS)
 *   - query_p99_ms         (SELECT 1 timing)
 *   - slow_queries         (sys.dm_exec_query_stats: queries with avg CPU > 1s, if permitted)
 *   - replication_lag_ms   (null — requires mirroring setup, skipped for now)
 */

import mssql from "mssql";

const TIMEOUT = parseInt(process.env.PROBE_TIMEOUT_MS || "5000", 10);

export async function collect(dsn) {
  let pool;
  try {
    // mssql accepts either a connection string or a config object.
    pool = await mssql.connect({
      connectionString:      dsn.startsWith("mssql://") ? undefined : dsn,
      ...(dsn.startsWith("mssql://") ? _parseUrl(dsn) : {}),
      connectionTimeout:     TIMEOUT,
      requestTimeout:        TIMEOUT,
      options: { trustServerCertificate: true },
    });

    // p99 proxy
    const pingStart = Date.now();
    await pool.request().query("SELECT 1 AS ping");
    const query_p99_ms = Date.now() - pingStart;

    // Active sessions
    const sesResult = await pool.request().query(
      "SELECT COUNT(*) AS cnt FROM sys.dm_exec_sessions WHERE is_user_process = 1"
    );
    const connections_current = sesResult.recordset[0]?.cnt ?? null;

    // Max connections
    const maxResult = await pool.request().query("SELECT @@MAX_CONNECTIONS AS max_conn");
    const connections_max = maxResult.recordset[0]?.max_conn ?? null;

    // Slow queries
    let slow_queries = 0;
    try {
      const slowResult = await pool.request().query(
        `SELECT COUNT(*) AS cnt
         FROM sys.dm_exec_query_stats
         WHERE total_worker_time / execution_count > 1000000` // avg CPU > 1s (microseconds)
      );
      slow_queries = slowResult.recordset[0]?.cnt ?? 0;
    } catch {
      // Insufficient permissions — skip
    }

    return { connections_current, connections_max, query_p99_ms, slow_queries, replication_lag_ms: null };
  } catch (err) {
    return { error: err.message };
  } finally {
    if (pool) await pool.close().catch(() => {});
  }
}

function _parseUrl(url) {
  // mssql://user:pass@host:port/database
  const u = new URL(url);
  return {
    server:   u.hostname,
    port:     u.port ? parseInt(u.port, 10) : 1433,
    database: u.pathname.replace(/^\//, ""),
    user:     decodeURIComponent(u.username),
    password: decodeURIComponent(u.password),
  };
}
