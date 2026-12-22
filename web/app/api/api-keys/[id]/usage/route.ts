import { NextRequest, NextResponse } from "next/server"
import { getAuthTokenFromRequest, getForwardedApiKey, hasCallerCredentials } from "@/lib/server/request-auth"

const BACKEND_BASE_URL = process.env.BACKEND_BASE_URL ?? "http://localhost:8000"

export async function GET(
  request: NextRequest,
  context: { params: Promise<{ id: string }> },
) {
  try {
    if (!hasCallerCredentials(request)) {
      return NextResponse.json({ error: "Unauthorized" }, { status: 401 })
    }
    const { id } = await context.params
    const hoursRaw = request.nextUrl.searchParams.get("hours") || "24"
    const hours = Math.min(Math.max(Number(hoursRaw) || 24, 1), 720)

    const headers: Record<string, string> = {}
    const auth = getAuthTokenFromRequest(request)
    const apiKey = getForwardedApiKey(request)
    if (auth) headers.Authorization = `Bearer ${auth}`
    if (apiKey) headers["x-api-key"] = apiKey

    const res = await fetch(
      `${BACKEND_BASE_URL}/internal/api-keys/usage?id=${encodeURIComponent(id)}&hours=${hours}`,
      { cache: "no-store", headers },
    )
    const raw = await res.text()
    if (!res.ok) {
      return NextResponse.json({ error: raw.trim() || "Failed to load usage" }, { status: res.status || 503 })
    }
    return NextResponse.json(JSON.parse(raw))
  } catch {
    return NextResponse.json({ error: "Failed to load usage" }, { status: 503 })
  }
}
