/**
 * Watchup DB Monitor — main entry point.
 *
 * This is a system-level worker run by the platform operator (you), not by
 * individual users.  It has no concept of a "current project" — on every poll
 * cycle it:
 *
 *   1. Calls GET /api/v1/internal/databases/all  →  every DB connection across
 *      every project, with decrypted DSNs returned by the server.
 *   2. Probes each database concurrently using the appropriate collector.
 *   3. Posts metrics back for every DB  →  POST /api/v1/internal/databases/:id/metrics
 *
 * Configuration (.env):
 *   WATCHUP_API_URL          Watchup server base URL  (default: http://localhost:3399)
 *   WORKER_SECRET            Shared secret — must match WORKER_SECRET on the server
 *   POLL_INTERVAL_SECONDS    How often to run a full cycle  (default: 60)
 *   PROBE_TIMEOUT_MS         Per-DB probe timeout  (default: 5000)
 *
 * Usage:
 *   cp .env.example .env   # fill in WATCHUP_API_URL and WORKER_SECRET
 *   npm install
 *   npm start
 */

import "dotenv/config";
import { fetchAllDatabases, postMetrics } from "./api.js";
import { probe }                          from "./collectors/index.js";

const POLL_INTERVAL = parseInt(process.env.POLL_INTERVAL_SECONDS || "60", 10) * 1000;

// ── helpers ───────────────────────────────────────────────────────────────────

function sleep(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

function log(level, message, ...args) {
  const ts = new Date().toISOString();
  console[level](`[${ts}] [${level.toUpperCase()}]`, message, ...args);
}

// ── main loop ─────────────────────────────────────────────────────────────────

async function runOnce() {
  // ── 1. Fetch all database connections from the server ──────────────────────
  let databases;
  try {
    databases = await fetchAllDatabases();
  } catch (err) {
    log("error", "Failed to fetch database list from server:", err.message);
    return;
  }

  if (databases.length === 0) {
    log("info", "No database connections found across any project. Waiting…");
    return;
  }

  log("info", `Probing ${databases.length} database(s) across all projects…`);

  // ── 2. Probe all databases concurrently ────────────────────────────────────
  await Promise.allSettled(
    databases.map(async (db) => {
      const label = `[${db.engine}] ${db.name} (project: ${db.project_id}, host: ${db.host || db.id})`;

      // Probe
      let metrics;
      try {
        metrics = await probe(db);
        if (metrics.error) {
          log("warn", `${label} — unreachable: ${metrics.error}`);
        } else {
          log(
            "info",
            `${label} — p99=${metrics.query_p99_ms}ms  ` +
            `conn=${metrics.connections_current ?? "?"}/${metrics.connections_max ?? "?"}  ` +
            `slow=${metrics.slow_queries ?? 0}`
          );
        }
      } catch (err) {
        metrics = { error: err.message };
        log("error", `${label} — probe threw:`, err.message);
      }

      // ── 3. Post metrics back to the server ─────────────────────────────────
      try {
        await postMetrics(db.id, db.project_id, metrics);
      } catch (err) {
        log("error", `${label} — failed to post metrics:`, err.message);
      }
    })
  );
}

async function main() {
  log("info", "=== Watchup DB Monitor starting ===");
  log("info", `Server  : ${process.env.WATCHUP_API_URL || "http://localhost:3399"}`);
  log("info", `Interval: ${POLL_INTERVAL / 1000}s`);

  // Run immediately, then on interval
  while (true) {
    await runOnce();
    await sleep(POLL_INTERVAL);
  }
}

main().catch((err) => {
  console.error("Fatal error:", err);
  process.exit(1);
});
