"use client"

import { useMemo, useState } from "react"
import {
  Area,
  AreaChart,
  CartesianGrid,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from "recharts"
import { Activity, AlertTriangle, CheckCircle2, Gauge, Layers, Radio, ShieldAlert, Zap } from "lucide-react"
import { Badge } from "@/components/ui/badge"

export type FlightEndpointRow = {
  endpoint: string
  requestsTotal?: number
  latencyP50?: number
  latencyP95: number
  latencyP99: number
  latencyAvg: number
  errorRate: number
  stabilityScore?: number
  cpu: number
  memory: number
  degraded: boolean
}

export type FlightFrontendBreakdown = {
  lcp?: number
  cls?: number
  inp?: number
  long_tasks?: number
  errors?: number
  unhandled_rejections?: number
  api_calls_total?: number
  api_calls_failed?: number
  api_error_rate_percent?: number
  avg_api_duration_ms?: number
  pages_tested?: string[]
  phases_covered?: string[]
  samples_count?: number
}

export type FlightDeckProps = {
  platform?: string | null
  blastRadius: number
  cascadeDepth: number
  severity: string
  alignedSeries: Array<{ label: string; baseline?: number | null; injecting?: number | null; recovery?: number | null }>
  endpoints: FlightEndpointRow[]
  frontendScore?: { score?: number; status?: string; breakdown?: FlightFrontendBreakdown } | null
}

type SeriesKey = "baseline" | "injecting" | "recovery"

const SERIES_META: Record<SeriesKey, { label: string; color: string; gradId: string }> = {
  baseline: { label: "Baseline", color: "#38bdf8", gradId: "fdGradBaseline" },
  injecting: { label: "Injecting", color: "#f59e0b", gradId: "fdGradInjecting" },
  recovery: { label: "Recovery", color: "#10b981", gradId: "fdGradRecovery" },
}

function ScoreRing({ score, status }: { score: number; status: string }) {
  const clamped = Math.max(0, Math.min(100, Number.isFinite(score) ? score : 0))
  const r = 46
  const c = 2 * Math.PI * r
  const dash = (clamped / 100) * c
  const tone =
    clamped >= 70
      ? { stroke: "#10b981", badge: "bg-emerald-500/15 text-emerald-500 border-emerald-500/30" }
      : clamped >= 40
        ? { stroke: "#f59e0b", badge: "bg-amber-500/15 text-amber-500 border-amber-500/30" }
        : { stroke: "#ef4444", badge: "bg-rose-500/15 text-rose-500 border-rose-500/30" }

  return (
    <div className="flex items-center gap-5">
      <div className="relative h-28 w-28 shrink-0">
        <svg viewBox="0 0 112 112" className="h-full w-full -rotate-90">
          <circle cx="56" cy="56" r={r} fill="none" stroke="currentColor" strokeOpacity="0.12" strokeWidth="9" />
          <circle
            cx="56"
            cy="56"
            r={r}
            fill="none"
            stroke={tone.stroke}
            strokeWidth="9"
            strokeLinecap="round"
            strokeDasharray={`${dash} ${c - dash}`}
          />
        </svg>
        <div className="absolute inset-0 flex flex-col items-center justify-center">
          <span className="font-mono text-2xl font-bold tabular-nums tracking-tight">{clamped.toFixed(0)}</span>
          <span className="text-[10px] uppercase tracking-[0.18em] text-muted-foreground">Index</span>
        </div>
      </div>
      <div className="space-y-2">
        <div className="flex items-center gap-2">
          <span className={`inline-flex items-center gap-1.5 rounded-full border px-2.5 py-0.5 text-xs font-medium capitalize ${tone.badge}`}>
            {clamped >= 70 ? <CheckCircle2 className="h-3.5 w-3.5" /> : <AlertTriangle className="h-3.5 w-3.5" />}
            {status}
          </span>
        </div>
        <p className="max-w-xs text-xs leading-relaxed text-muted-foreground">
          Composite resilience verdict across latency, error bursts, main-thread stalls, and recovery stability.
        </p>
      </div>
    </div>
  )
}

function MeterTile({
  label,
  value,
  unit,
  percent,
  hint,
  tone = "neutral",
  icon: Icon,
}: {
  label: string
  value: string | number
  unit?: string
  percent: number
  hint: string
  tone?: "ok" | "warn" | "bad" | "neutral"
  icon: typeof Activity
}) {
  const bar =
    tone === "ok" ? "bg-emerald-500" : tone === "warn" ? "bg-amber-500" : tone === "bad" ? "bg-rose-500" : "bg-sky-500"

  return (
    <div className="flex flex-col justify-between rounded-2xl border border-border/70 bg-card/80 p-4 backdrop-blur-sm">
      <div className="flex items-center justify-between">
        <span className="text-[11px] font-medium uppercase tracking-[0.14em] text-muted-foreground">{label}</span>
        <Icon className="h-4 w-4 text-muted-foreground/70" />
      </div>
      <div className="mt-3 flex items-baseline gap-1">
        <span className="font-mono text-2xl font-semibold tabular-nums">{value}</span>
        {unit && <span className="font-mono text-xs text-muted-foreground">{unit}</span>}
      </div>
      <div className="mt-3 space-y-1.5">
        <div className="h-1.5 w-full overflow-hidden rounded-full bg-muted">
          <div className={`h-full rounded-full transition-all ${bar}`} style={{ width: `${Math.max(4, Math.min(100, percent))}%` }} />
        </div>
        <p className="text-[11px] text-muted-foreground">{hint}</p>
      </div>
    </div>
  )
}

export function ResilienceFlightDeck({
  platform,
  blastRadius,
  cascadeDepth,
  severity,
  alignedSeries,
  endpoints,
  frontendScore,
}: FlightDeckProps) {
  const [visibleSeries, setVisibleSeries] = useState<Record<SeriesKey, boolean>>({
    baseline: true,
    injecting: true,
    recovery: true,
  })
  const [onlyDegraded, setOnlyDegraded] = useState(false)

  const breakdown = frontendScore?.breakdown
  const hasFrontend = Boolean(breakdown || platform === "frontend")
  const derivedScore =
    typeof frontendScore?.score === "number"
      ? frontendScore.score
      : Math.max(0, Math.min(100, 100 - blastRadius - cascadeDepth * 8))
  const derivedStatus = frontendScore?.status || severity || (derivedScore >= 70 ? "stable" : derivedScore >= 40 ? "degraded" : "critical")

  const sortedEndpoints = useMemo(() => {
    const base = onlyDegraded ? endpoints.filter((e) => e.degraded || e.errorRate > 0) : endpoints
    return base.slice().sort((a, b) => Number(b.degraded) - Number(a.degraded) || b.errorRate - a.errorRate || b.latencyP95 - a.latencyP95)
  }, [endpoints, onlyDegraded])

  const maxP95 = useMemo(() => Math.max(100, ...endpoints.map((e) => e.latencyP95 || 0)), [endpoints])

  const toggleSeries = (key: SeriesKey) => {
    setVisibleSeries((prev) => ({ ...prev, [key]: !prev[key] }))
  }

  return (
    <div className="space-y-5">
      {/* Hero Flight Recorder Strip */}
      <div className="grid gap-5 rounded-3xl border border-border/80 bg-gradient-to-br from-card via-card to-muted/30 p-6 lg:grid-cols-[1.2fr_1fr]">
        <div className="flex flex-col justify-between gap-5">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div className="flex items-center gap-2 text-xs font-medium uppercase tracking-[0.18em] text-muted-foreground">
              <Radio className="h-3.5 w-3.5 text-emerald-500" />
              Resilience Flight Deck
            </div>
            {platform && (
              <Badge variant="outline" className="rounded-full font-mono text-[11px] uppercase tracking-wider">
                {platform}
              </Badge>
            )}
          </div>
          <ScoreRing score={derivedScore} status={derivedStatus} />
        </div>

        {/* Phase Rail & Run Coverage */}
        <div className="flex flex-col justify-between gap-4 border-t border-border/60 pt-4 lg:border-l lg:border-t-0 lg:pl-6 lg:pt-0">
          <div className="grid grid-cols-3 gap-3 text-center">
            <div className="rounded-xl border border-border/60 bg-background/60 p-3">
              <p className="font-mono text-lg font-semibold tabular-nums">{blastRadius.toFixed(1)}%</p>
              <p className="text-[10px] uppercase tracking-wider text-muted-foreground">Blast Radius</p>
            </div>
            <div className="rounded-xl border border-border/60 bg-background/60 p-3">
              <p className="font-mono text-lg font-semibold tabular-nums">{cascadeDepth}</p>
              <p className="text-[10px] uppercase tracking-wider text-muted-foreground">Cascade</p>
            </div>
            <div className="rounded-xl border border-border/60 bg-background/60 p-3">
              <p className="font-mono text-lg font-semibold tabular-nums">{breakdown?.samples_count ?? alignedSeries.length}</p>
              <p className="text-[10px] uppercase tracking-wider text-muted-foreground">Samples</p>
            </div>
          </div>

          <div className="space-y-2">
            <div className="flex items-center justify-between text-[11px] text-muted-foreground">
              <span>Phase Coverage</span>
              <span className="font-mono">
                {(breakdown?.phases_covered?.length ? breakdown.phases_covered : ["baseline", "injecting", "recovery"]).join(" → ")}
              </span>
            </div>
            <div className="grid h-2 grid-cols-3 overflow-hidden rounded-full bg-muted">
              <div className="bg-sky-400/90" />
              <div className="bg-amber-400/90" />
              <div className="bg-emerald-400/90" />
            </div>
            {breakdown?.pages_tested && breakdown.pages_tested.length > 0 && (
              <div className="flex flex-wrap items-center gap-1.5 pt-1">
                {breakdown.pages_tested.map((page) => (
                  <span key={page} className="rounded-md border border-border/70 bg-background/80 px-2 py-0.5 font-mono text-[10px] text-muted-foreground">
                    {page}
                  </span>
                ))}
              </div>
            )}
          </div>
        </div>
      </div>

      {/* Frontend Telemetry Tiles (shown when frontend breakdown is present) */}
      {hasFrontend && breakdown && (
        <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
          <MeterTile
            label="LCP (Paint)"
            value={Math.round(breakdown.lcp ?? 0)}
            unit="ms"
            percent={((breakdown.lcp ?? 0) / 4000) * 100}
            hint={(breakdown.lcp ?? 0) <= 2500 ? "Within Core Web Vitals budget" : "Slow hero paint under chaos"}
            tone={(breakdown.lcp ?? 0) <= 2500 ? "ok" : (breakdown.lcp ?? 0) <= 4000 ? "warn" : "bad"}
            icon={Gauge}
          />
          <MeterTile
            label="CLS (Shift)"
            value={(breakdown.cls ?? 0).toFixed(3)}
            percent={((breakdown.cls ?? 0) / 0.25) * 100}
            hint={(breakdown.cls ?? 0) <= 0.1 ? "Stable layout geometry" : "Visual shift detected"}
            tone={(breakdown.cls ?? 0) <= 0.1 ? "ok" : (breakdown.cls ?? 0) <= 0.25 ? "warn" : "bad"}
            icon={Layers}
          />
          <MeterTile
            label="INP (Input)"
            value={Math.round(breakdown.inp ?? 0)}
            unit="ms"
            percent={((breakdown.inp ?? 0) / 500) * 100}
            hint={`${breakdown.long_tasks ?? 0} long task(s) >50ms`}
            tone={(breakdown.inp ?? 0) <= 200 ? "ok" : (breakdown.inp ?? 0) <= 500 ? "warn" : "bad"}
            icon={Zap}
          />
          <MeterTile
            label="API & JS Errors"
            value={`${breakdown.api_calls_failed ?? 0}/${breakdown.api_calls_total ?? 0}`}
            unit="fail"
            percent={breakdown.api_error_rate_percent ?? 0}
            hint={`${breakdown.errors ?? 0} JS err · ${breakdown.unhandled_rejections ?? 0} reject · ${Math.round(breakdown.avg_api_duration_ms ?? 0)}ms avg`}
            tone={(breakdown.errors ?? 0) === 0 && (breakdown.api_calls_failed ?? 0) === 0 ? "ok" : (breakdown.api_error_rate_percent ?? 0) < 20 ? "warn" : "bad"}
            icon={ShieldAlert}
          />
        </div>
      )}

      {/* Interactive Phase-Aligned Signal Canvas */}
      <div className="rounded-3xl border border-border/80 bg-card p-5">
        <div className="mb-4 flex flex-wrap items-center justify-between gap-3">
          <div>
            <h3 className="text-sm font-semibold tracking-tight">Phase-Aligned Stress Envelope</h3>
            <p className="text-xs text-muted-foreground">Toggle individual run phases to isolate fault onset and recovery curve</p>
          </div>
          <div className="flex flex-wrap gap-2">
            {(Object.keys(SERIES_META) as SeriesKey[]).map((key) => {
              const meta = SERIES_META[key]
              const active = visibleSeries[key]
              return (
                <button
                  key={key}
                  type="button"
                  onClick={() => toggleSeries(key)}
                  className={`inline-flex items-center gap-1.5 rounded-full border px-3 py-1 text-xs font-medium transition-opacity ${
                    active ? "border-border bg-background opacity-100" : "border-border/40 bg-muted/40 opacity-45"
                  }`}
                >
                  <span className="h-2 w-2 rounded-full" style={{ backgroundColor: meta.color }} />
                  {meta.label}
                </button>
              )
            })}
          </div>
        </div>

        <div className="h-64 w-full">
          <ResponsiveContainer width="100%" height="100%">
            <AreaChart data={alignedSeries} margin={{ top: 8, right: 12, left: -12, bottom: 0 }}>
              <defs>
                {(Object.keys(SERIES_META) as SeriesKey[]).map((key) => (
                  <linearGradient key={key} id={SERIES_META[key].gradId} x1="0" y1="0" x2="0" y2="1">
                    <stop offset="5%" stopColor={SERIES_META[key].color} stopOpacity={0.32} />
                    <stop offset="95%" stopColor={SERIES_META[key].color} stopOpacity={0.0} />
                  </linearGradient>
                ))}
              </defs>
              <CartesianGrid stroke="var(--border)" strokeDasharray="2 6" vertical={false} opacity={0.5} />
              <XAxis dataKey="label" tick={{ fontSize: 11 }} axisLine={false} tickLine={false} />
              <YAxis domain={[0, 100]} tick={{ fontSize: 11 }} axisLine={false} tickLine={false} />
              <Tooltip
                contentStyle={{
                  backgroundColor: "var(--card)",
                  border: "1px solid var(--border)",
                  borderRadius: "12px",
                  fontSize: "12px",
                }}
              />
              {(Object.keys(SERIES_META) as SeriesKey[]).map(
                (key) =>
                  visibleSeries[key] && (
                    <Area
                      key={key}
                      type="monotone"
                      dataKey={key}
                      name={SERIES_META[key].label}
                      stroke={SERIES_META[key].color}
                      strokeWidth={2.5}
                      fill={`url(#${SERIES_META[key].gradId})`}
                      dot={false}
                      isAnimationActive={false}
                    />
                  ),
              )}
            </AreaChart>
          </ResponsiveContainer>
        </div>
      </div>

      {/* Endpoint Impact Ledger */}
      <div className="rounded-3xl border border-border/80 bg-card p-5">
        <div className="mb-4 flex flex-wrap items-center justify-between gap-3">
          <div>
            <h3 className="text-sm font-semibold tracking-tight">Endpoint Impact Ledger</h3>
            <p className="text-xs text-muted-foreground">Sorted by degradation status, error rate, and tail latency (P95)</p>
          </div>
          <button
            type="button"
            onClick={() => setOnlyDegraded((v) => !v)}
            className={`rounded-full border px-3 py-1 text-xs font-medium transition-colors ${
              onlyDegraded ? "border-rose-500/40 bg-rose-500/10 text-rose-500" : "border-border bg-background text-muted-foreground"
            }`}
          >
            {onlyDegraded ? "Showing impacted only" : "Filter impacted"}
          </button>
        </div>

        {sortedEndpoints.length === 0 ? (
          <p className="py-6 text-center text-sm text-muted-foreground">No endpoint rows recorded for this filter.</p>
        ) : (
          <div className="space-y-2.5">
            {sortedEndpoints.map((item) => {
              const barPct = Math.max(4, Math.min(100, ((item.latencyP95 || 0) / maxP95) * 100))
              return (
                <div
                  key={item.endpoint}
                  className="grid items-center gap-3 rounded-2xl border border-border/60 bg-background/50 px-4 py-3 sm:grid-cols-[1.5fr_1.4fr_repeat(3,auto)]"
                >
                  <div className="min-w-0">
                    <p className="truncate font-mono text-xs font-medium">{item.endpoint}</p>
                    <p className="text-[11px] text-muted-foreground">
                      {item.requestsTotal ?? 0} req · P50 {item.latencyP50 ?? 0}ms · P99 {item.latencyP99}ms
                    </p>
                  </div>
                  <div className="space-y-1">
                    <div className="flex justify-between font-mono text-[10px] text-muted-foreground">
                      <span>P95 Latency</span>
                      <span>{item.latencyP95}ms</span>
                    </div>
                    <div className="h-1.5 overflow-hidden rounded-full bg-muted">
                      <div
                        className={`h-full rounded-full ${item.degraded ? "bg-rose-500" : item.latencyP95 > 500 ? "bg-amber-500" : "bg-emerald-500"}`}
                        style={{ width: `${barPct}%` }}
                      />
                    </div>
                  </div>
                  <span className="font-mono text-xs tabular-nums text-muted-foreground">{item.errorRate}% err</span>
                  <span className="font-mono text-xs tabular-nums text-muted-foreground">{item.cpu.toFixed(1)}% CPU</span>
                  <Badge variant={item.degraded ? "destructive" : "secondary"} className="justify-self-end rounded-full text-[10px]">
                    {item.degraded ? "Impacted" : "Steady"}
                  </Badge>
                </div>
              )
            })}
          </div>
        )}
      </div>
    </div>
  )
}
