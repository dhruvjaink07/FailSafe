import { Pool } from "pg";
import { attachDatabasePool } from "@neon/functions";

const TOKEN_RE = /^[A-Za-z0-9_-]{32,64}$/;

const pool = new Pool({
  connectionString: process.env.DATABASE_URL,
  max: 5,
});
attachDatabasePool(pool);

const CORS_HEADERS: Record<string, string> = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Methods": "GET, OPTIONS",
  "Access-Control-Allow-Headers": "Content-Type",
  "Cache-Control": "no-store",
};

function json(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: {
      "Content-Type": "application/json",
      ...CORS_HEADERS,
    },
  });
}

function statusTableFor(targetType: string): string {
  switch (targetType) {
    case "android":
      return "android_status_metrics";
    case "frontend":
      return "frontend_status_metrics";
    default:
      return "backend_status_metrics";
  }
}

export default async function handler(req: Request): Promise<Response> {
  if (req.method === "OPTIONS") {
    return new Response(null, { status: 204, headers: CORS_HEADERS });
  }
  if (req.method !== "GET") {
    return json({ error: "method not allowed" }, 405);
  }

  const url = new URL(req.url);
  if (url.pathname === "/health") {
    return json({ ok: true, service: "failsafe-share" });
  }

  const pathMatch = url.pathname.match(/^\/share\/([^/]+)$/);
  const token = (url.searchParams.get("token") ?? pathMatch?.[1] ?? "").trim();
  if (!TOKEN_RE.test(token)) {
    return json({ error: "invalid share token" }, 400);
  }

  try {
    const expRes = await pool.query(
      `
      SELECT
        e.id::text,
        COALESCE(e.fault_type, '') AS fault_type,
        COALESCE(e.state, '') AS state,
        COALESCE(e.phase, '') AS phase,
        e.created_at,
        e.updated_at,
        CASE
          WHEN be.experiment_id IS NOT NULL THEN 'backend'
          WHEN ae.experiment_id IS NOT NULL THEN 'android'
          WHEN fe.experiment_id IS NOT NULL THEN 'frontend'
          ELSE 'backend'
        END AS target_type
      FROM experiments e
      LEFT JOIN backend_experiments be ON be.experiment_id = e.id
      LEFT JOIN android_experiments ae ON ae.experiment_id = e.id
      LEFT JOIN frontend_experiments fe ON fe.experiment_id = e.id
      WHERE e.share_token = $1
      LIMIT 1
      `,
      [token],
    );

    if (expRes.rows.length === 0) {
      return json({ error: "shared report not found or revoked" }, 404);
    }

    const exp = expRes.rows[0] as {
      id: string;
      fault_type: string;
      state: string;
      phase: string;
      created_at: string;
      updated_at: string;
      target_type: string;
    };

    const statusTable = statusTableFor(exp.target_type);
    const [statusRes, aggRes, summaryRes] = await Promise.all([
      pool.query(
        `SELECT status_payload FROM ${statusTable} WHERE experiment_id = $1::uuid LIMIT 1`,
        [exp.id],
      ),
      pool.query(
        `
        SELECT
          COALESCE(endpoint, '') AS endpoint,
          COALESCE(requests_total, 0) AS requests_total,
          COALESCE(p50_ms, 0) AS p50_ms,
          COALESCE(p95_ms, 0) AS p95_ms,
          COALESCE(p99_ms, 0) AS p99_ms,
          COALESCE(avg_ms, 0) AS avg_ms,
          COALESCE(stddev_ms, 0) AS stddev_ms,
          COALESCE(jitter_ms, 0) AS jitter_ms,
          COALESCE(error_rate, 0) AS error_rate,
          COALESCE(max_failure_streak, 0) AS max_failure_streak,
          COALESCE(latency_ratio, 0) AS latency_ratio,
          COALESCE(error_delta, 0) AS error_delta,
          COALESCE(stability_score, 0) AS stability_score,
          COALESCE(impact_order, 0) AS impact_order,
          COALESCE(degraded, false) AS degraded,
          COALESCE(avg_cpu, 0) AS avg_cpu,
          COALESCE(max_cpu, 0) AS max_cpu,
          COALESCE(avg_memory, 0) AS avg_memory,
          COALESCE(max_memory, 0) AS max_memory
        FROM metrics_aggregated
        WHERE experiment_id = $1::uuid
        ORDER BY impact_order ASC, id ASC
        `,
        [exp.id],
      ),
      exp.target_type === "android"
        ? pool.query(
            `
            SELECT
              COALESCE(target_package, '') AS target_package,
              COALESCE(scenario, '') AS scenario,
              COALESCE(failure_type, '') AS failure_type,
              COALESCE(health_status, '') AS health_status,
              COALESCE(severity, '') AS severity,
              COALESCE(crash_reason, '') AS crash_reason,
              COALESCE(recovered, false) AS recovered,
              COALESCE(auto_recovered, false) AS auto_recovered,
              COALESCE(stable_recovered, false) AS stable_recovered,
              COALESCE(manual_intervention_required, false) AS manual_intervention_required,
              COALESCE(running, false) AS running,
              COALESCE(recovery_time_ms, 0) AS recovery_time_ms,
              COALESCE(summary_result, '') AS summary_result,
              COALESCE(summary_reason, '') AS summary_reason,
              COALESCE(summary_suggestion, '') AS summary_suggestion
            FROM android_experiment_summary
            WHERE experiment_id = $1::uuid
            LIMIT 1
            `,
            [exp.id],
          )
        : pool.query(
            `
            SELECT
              COALESCE(blast_radius, 0) AS blast_radius,
              COALESCE(cascade_depth, 0) AS cascade_depth,
              COALESCE(system_severity, '') AS system_severity,
              COALESCE(total_requests, 0) AS total_requests
            FROM experiment_summary
            WHERE experiment_id = $1::uuid
            LIMIT 1
            `,
            [exp.id],
          ),
    ]);

    return json({
      experiment: {
        id: exp.id,
        fault_type: exp.fault_type,
        target_type: exp.target_type,
        state: exp.state,
        phase: exp.phase,
        created_at: exp.created_at,
        updated_at: exp.updated_at,
      },
      metrics: {
        status_payload: statusRes.rows[0]?.status_payload ?? null,
        aggregated: aggRes.rows,
      },
      summary: summaryRes.rows[0] ?? null,
    });
  } catch (err) {
    console.error("share function error:", err);
    return json({ error: "failed to load shared report" }, 500);
  }
}
