import { NextResponse } from "next/server"

const ML_API_BASE = process.env.ML_API_BASE_URL ?? "http://127.0.0.1:5000"

export async function GET(request: Request) {
  try {
    const url = new URL(request.url)
    const rawSteps = Number.parseInt(url.searchParams.get("steps") || "5", 10)
    const steps = Number.isFinite(rawSteps) ? Math.min(Math.max(rawSteps, 1), 100) : 5
    const target = `${ML_API_BASE}/api/forecast?steps=${encodeURIComponent(String(steps))}`

    const timeoutMs = 30000
    const controller = new AbortController()
    const timeout = setTimeout(() => controller.abort(), timeoutMs)

    let response = await fetch(target, {
      cache: "no-store",
      signal: controller.signal,
    })
    if (response.status >= 500) {
      await new Promise((res) => setTimeout(res, 300))
      clearTimeout(timeout)
      const controller2 = new AbortController()
      const timeout2 = setTimeout(() => controller2.abort(), timeoutMs)
      response = await fetch(target, {
        cache: "no-store",
        signal: controller2.signal,
      })
      clearTimeout(timeout2)
    } else {
      clearTimeout(timeout)
    }

    const txt = await response.text()
    let data: unknown
    try {
      data = JSON.parse(txt)
    } catch {
      console.error("[forecast route] backend returned non-JSON:", txt)
      return NextResponse.json({ error: "Invalid response from ML API" }, { status: response.status || 502 })
    }

    if (!response.ok) return NextResponse.json(data, { status: response.status })
    return NextResponse.json(data)
  } catch {
    return NextResponse.json({ error: "ML API unreachable" }, { status: 503 })
  }
}
