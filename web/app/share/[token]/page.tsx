"use client"

import { useEffect, useMemo, useState } from "react"
import { useParams } from "next/navigation"
import Link from "next/link"
import { Shield, Share2, CheckCircle2, Copy } from "lucide-react"
import { Badge } from "@/components/ui/badge"
import { Button } from "@/components/ui/button"
import { ResilienceFlightDeck, type FlightFrontendBreakdown } from "@/components/core/resilience-flight-deck"
import { normalizeMetricSnapshot } from "@/lib/adapters/data-normalizer"
import { alignTimeSeries } from "@/lib/adapters/metrics-adapter"
import { toTimestampMs } from "@/lib/time/time-utils"

type SharedPayload = {
  experiment: {
    id: string
    fault_type: string
    target_type: string
    state: string
    phase: string
    created_at: string
    updated_at: string
  }
  metrics: {
    status_payload?: Record<string, unknown> | null
    aggregated?: Array<Record<string, unknown>>
    raw?: unknown
  }
  summary?: Record<string, unknown> | null
}

export default function SharedExperimentPage() {
  const params = useParams<{ token: string }>()
  const token = String(params?.token || "")
  const [data, setData] = useState<SharedPayload | null>(null)
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState<string | null>(null)
  const [copied, setCopied] = useState(false)

  useEffect(() => {
    if (!token) return
    let cancelled = false
    setLoading(true)
    fetch(`/api/experiments/shared?token=${encodeURIComponent(token)}`, { cache: "no-store" })
      .then(async (res) => {
        const json = await res.json().catch(() => null)
        if (!res.ok) throw new Error(json?.error || "Shared report not found or revoked.")
        if (!cancelled) setData(json as SharedPayload)
      })
      .catch((err) => {
        if (!cancelled) setError(err instanceof Error ? err.message : "Failed to load report")
      })
      .finally(() => {
        if (!cancelled) setLoading(false)
      })
    return () => {
      cancelled = true
    }
  }, [token])

  const view = useMemo(() => {
    if (!data) return null
    const payload = (data.metrics?.status_payload || {}) as Record<string, unknown>
    const normalized = normalizeMetricSnapshot(payload)
    const fsRaw = (payload.frontend_score as { score?: number; status?: string; breakdown?: FlightFrontendBreakdown } | undefined) ?? null
    const withPhase = normalized.intensityHistory.map((pt, idx, all) => {
      const r = all.length <= 1 ? 1 : idx / (all.length - 1)
      return { ...pt, phase: r < 0.33 ? "baseline" : r < 0.66 ? "injecting" : "recovering" }
    })
    const baseline = withPhase.filter((p) => p.phase === "baseline").map((p) => ({ timestamp: toTimestampMs(p.timestamp), value: p.value }))
    const injecting = withPhase.filter((p) => p.phase === "injecting").map((p) => ({ timestamp: toTimestampMs(p.timestamp), value: p.value }))
    const recovery = withPhase.filter((p) => p.phase === "recovering").map((p) => ({ timestamp: toTimestampMs(p.timestamp), value: p.value }))
    const alignedSeries = alignTimeSeries(baseline, injecting, recovery).map((pt) => ({
      ...pt,
      label: new Date(pt.timestamp).toLocaleTimeString("en-US", { hour12: false, hour: "2-digit", minute: "2-digit", second: "2-digit" }),
    }))
    return { normalized, fsRaw, alignedSeries }
  }, [data])

  const copyLink = () => {
    navigator.clipboard.writeText(window.location.href).then(() => {
      setCopied(true)
      setTimeout(() => setCopied(false), 2000)
    }).catch(() => {})
  }

  return (
    <div className="min-h-screen bg-background">
      <header className="border-b border-border/70 bg-card/60 backdrop-blur-sm">
        <div className="mx-auto flex max-w-6xl flex-wrap items-center justify-between gap-3 px-6 py-4">
          <div className="flex items-center gap-3">
            <div className="flex h-9 w-9 items-center justify-center rounded-xl border border-primary/30 bg-primary/10">
              <Shield className="h-4 w-4 text-primary" />
            </div>
            <div>
              <div className="flex items-center gap-2">
                <span className="font-semibold tracking-tight">FailSafe Shared Report</span>
                <Badge variant="outline" className="text-[10px] uppercase tracking-wider">Read-only</Badge>
              </div>
              {data && (
                <p className="font-mono text-xs text-muted-foreground">
                  {data.experiment.id} · {data.experiment.fault_type}
                </p>
              )}
            </div>
          </div>
          <div className="flex items-center gap-2">
            <Button variant="outline" size="sm" onClick={copyLink}>
              {copied ? <CheckCircle2 className="mr-1.5 h-3.5 w-3.5 text-emerald-500" /> : <Copy className="mr-1.5 h-3.5 w-3.5" />}
              {copied ? "Copied link" : "Copy link"}
            </Button>
            <Button size="sm" asChild>
              <Link href="/signup">Run your own tests</Link>
            </Button>
          </div>
        </div>
      </header>

      <main className="mx-auto max-w-6xl px-6 py-8">
        {loading ? (
          <div className="flex items-center justify-center py-24">
            <div className="h-8 w-8 animate-spin rounded-full border-2 border-primary border-t-transparent" />
          </div>
        ) : error || !data || !view ? (
          <div className="mx-auto max-w-md rounded-2xl border border-border bg-card p-8 text-center">
            <Share2 className="mx-auto h-10 w-10 text-muted-foreground/50" />
            <h1 className="mt-4 text-lg font-semibold">Report unavailable</h1>
            <p className="mt-1 text-sm text-muted-foreground">{error || "This share link may have been revoked."}</p>
            <Button className="mt-5" asChild>
              <Link href="/dashboard">Go to FailSafe</Link>
            </Button>
          </div>
        ) : (
          <ResilienceFlightDeck
            platform={data.experiment.target_type}
            blastRadius={view.normalized.system.blastRadius}
            cascadeDepth={view.normalized.system.cascadeDepth}
            severity={view.normalized.system.severity}
            alignedSeries={view.alignedSeries}
            endpoints={view.normalized.endpoints}
            frontendScore={view.fsRaw}
          />
        )}
      </main>
    </div>
  )
}
