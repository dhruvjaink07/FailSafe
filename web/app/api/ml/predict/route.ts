import { NextResponse } from "next/server"

const ML_API_BASE = process.env.ML_API_BASE_URL ?? "http://127.0.0.1:5000"

export const maxDuration = 35

export async function GET(request: Request) {
  try {
    const url = new URL(request.url)
    const rawLimit = Number.parseInt(url.searchParams.get("limit") || "15", 10)
    const limit = Number.isFinite(rawLimit) ? Math.min(Math.max(rawLimit, 1), 200) : 15
    const target = `${ML_API_BASE}/api/predict/latest?limit=${encodeURIComponent(String(limit))}`

    const timeoutMs = 30000
    const controller = new AbortController()
    const timeout = setTimeout(() => controller.abort(), timeoutMs)

    let response = await fetch(target, {
      cache: "no-store",
      signal: controller.signal,
    })
    if (response.status >= 500) {
      await new Promise((res) => setTimeout(res, 500))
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
      console.error("[predict route] backend returned non-JSON:", txt)
      return NextResponse.json({ error: "Invalid response from ML API" }, { status: response.status || 502 })
    }

    if (!response.ok) return NextResponse.json(data, { status: response.status })
    return NextResponse.json(data)
  } catch (error: unknown) {
    if (error instanceof Error && error.name === "AbortError") {
      console.error("[predict route] Request timed out after 30s")
      return NextResponse.json({ error: "ML API timed out" }, { status: 504 })
    }
    console.error("[predict route] Fetch failed:", error)
    return NextResponse.json({ error: "ML API unreachable" }, { status: 503 })
  }
}
