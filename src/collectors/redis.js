/**
 * Redis collector.
 *
 * Metrics collected:
 *   - connections_current  (INFO clients → connected_clients)
 *   - connections_max      (CONFIG GET maxclients)
 *   - query_p99_ms         (PING round-trip timing)
 *   - slow_queries         (SLOWLOG LEN — number of commands in the slow log)
 *   - replication_lag_ms   (INFO replication → master_repl_offset delta, or 0 if primary)
 */

import Redis from "ioredis";

const TIMEOUT = parseInt(process.env.PROBE_TIMEOUT_MS || "5000", 10);

export async function collect(dsn) {
  const redis = new Redis(dsn, {
    connectTimeout:         TIMEOUT,
    commandTimeout:         TIMEOUT,
    lazyConnect:            true,
    enableReadyCheck:       false,
    maxRetriesPerRequest:   0,
    retryStrategy:          () => null, // no retries — fail fast
  });

  try {
    await redis.connect();

    // p99 proxy
    const pingStart = Date.now();
    await redis.ping();
    const query_p99_ms = Date.now() - pingStart;

    // Connected clients
    const infoClients = await redis.info("clients");
    const connections_current = _parseInfoField(infoClients, "connected_clients");

    // Max clients
    const maxclients = await redis.config("GET", "maxclients");
    const connections_max = maxclients && maxclients[1] ? parseInt(maxclients[1], 10) : null;

    // Slow log length
    let slow_queries = 0;
    try {
      slow_queries = await redis.slowlog("LEN");
    } catch {
      // SLOWLOG may be disabled
    }

    // Replication lag
    let replication_lag_ms = null;
    try {
      const infoRepl = await redis.info("replication");
      const role      = _parseInfoFieldStr(infoRepl, "role");
      if (role === "slave") {
        const lagSecs = _parseInfoField(infoRepl, "master_last_io_seconds_ago");
        if (lagSecs !== null) replication_lag_ms = lagSecs * 1000;
      }
    } catch {
      // ignore
    }

    return { connections_current, connections_max, query_p99_ms, slow_queries, replication_lag_ms };
  } catch (err) {
    return { error: err.message };
  } finally {
    redis.disconnect();
  }
}

function _parseInfoField(info, key) {
  const match = new RegExp(`^${key}:(\\d+)`, "m").exec(info);
  return match ? parseInt(match[1], 10) : null;
}

function _parseInfoFieldStr(info, key) {
  const match = new RegExp(`^${key}:(.+)`, "m").exec(info);
  return match ? match[1].trim() : null;
}
