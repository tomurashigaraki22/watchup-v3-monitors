/**
 * MongoDB collector.
 *
 * Metrics collected:
 *   - connections_current  (serverStatus.connections.current)
 *   - connections_max      (serverStatus.connections.available + current)
 *   - query_p99_ms         (timing of db.command ping)
 *   - slow_queries         (serverStatus.metrics.operation.scanAndOrder as a proxy)
 *   - replication_lag_ms   (rs.status() lag for secondary nodes — primary reports null)
 */

import { MongoClient } from "mongodb";

const TIMEOUT = parseInt(process.env.PROBE_TIMEOUT_MS || "5000", 10);

export async function collect(dsn) {
  const client = new MongoClient(dsn, {
    serverSelectionTimeoutMS: TIMEOUT,
    connectTimeoutMS:         TIMEOUT,
    socketTimeoutMS:          TIMEOUT,
  });

  try {
    await client.connect();
    const admin = client.db("admin");

    // p99 proxy
    const pingStart = Date.now();
    await admin.command({ ping: 1 });
    const query_p99_ms = Date.now() - pingStart;

    // Server status
    const status = await admin.command({ serverStatus: 1 });
    const connections_current = status?.connections?.current ?? null;
    const available           = status?.connections?.available ?? null;
    const connections_max     = connections_current !== null && available !== null
      ? connections_current + available
      : null;

    // Slow queries proxy: scan-and-order operations (full collection scans)
    const slow_queries = status?.metrics?.operation?.scanAndOrder ?? 0;

    // Replication lag (replica set secondaries)
    let replication_lag_ms = null;
    try {
      const rsStatus = await admin.command({ replSetGetStatus: 1 });
      const primary   = rsStatus?.members?.find((m) => m.stateStr === "PRIMARY");
      const self      = rsStatus?.members?.find((m) => m.self);
      if (primary && self && self.stateStr === "SECONDARY") {
        const lagSecs = self.optimeDate
          ? (primary.optimeDate - self.optimeDate) / 1000
          : null;
        if (lagSecs !== null) replication_lag_ms = Math.round(lagSecs * 1000);
      }
    } catch {
      // Standalone — not a replica set, ignore
    }

    return { connections_current, connections_max, query_p99_ms, slow_queries, replication_lag_ms };
  } catch (err) {
    return { error: err.message };
  } finally {
    await client.close().catch(() => {});
  }
}
