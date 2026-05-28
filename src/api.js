/**
 * Watchup API client for the db-monitor worker.
 *
 * Authentication: X-Worker-Secret header (shared secret between the server
 * and this worker — set WORKER_SECRET in .env on both sides).
 *
 * The worker has no concept of a "current project". It fetches every database
 * connection across every project in one call, probes them all, then posts
 * metrics back for each one individually.
 */

const API_URL       = process.env.WATCHUP_API_URL || "http://localhost:3399";
const WORKER_SECRET = process.env.WORKER_SECRET   || "";

if (!WORKER_SECRET) {
  console.error("[api] WORKER_SECRET is not set. All requests to the server will fail.");
}

function headers() {
  return {
    "Content-Type":    "application/json",
    "X-Worker-Secret": WORKER_SECRET,
  };
}

/**
 * Fetch all database connections across every project, with decrypted DSNs.
 * @returns {Promise<Array<{ id, project_id, name, engine, host, dsn, ... }>>}
 */
export async function fetchAllDatabases() {
  const url = `${API_URL}/api/v1/internal/databases/all`;
  const res = await fetch(url, { headers: headers() });

  if (!res.ok) {
    const body = await res.text();
    throw new Error(`Failed to fetch databases (${res.status}): ${body}`);
  }

  const json = await res.json();
  if (!json.ok) throw new Error(json.error || "Unknown API error");
  return json.data.databases || [];
}

/**
 * Post a metrics snapshot for one database connection back to the server.
 * @param {number} dbId       — the connection's id (from the all-databases list)
 * @param {string} projectId  — the project this connection belongs to
 * @param {object} metrics    — { connections_current, connections_max, query_p99_ms, slow_queries, replication_lag_ms, error? }
 */
export async function postMetrics(dbId, projectId, metrics) {
  const url = `${API_URL}/api/v1/internal/databases/${dbId}/metrics`;
  const res = await fetch(url, {
    method:  "POST",
    headers: headers(),
    body:    JSON.stringify({ ...metrics, project_id: projectId }),
  });

  if (!res.ok) {
    const body = await res.text();
    throw new Error(`Failed to post metrics for db ${dbId} (${res.status}): ${body}`);
  }
}
