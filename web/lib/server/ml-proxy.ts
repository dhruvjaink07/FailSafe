import { NextRequest, NextResponse } from "next/server"
import { getAuthTokenFromRequest, getForwardedApiKey, hasCallerCredentials } from "@/lib/server/request-auth"

const BACKEND_BASE_URL = process.env.BACKEND_BASE_URL ?? "http://localhost:8000"

export async function proxyMLGet(request: NextRequest, mlPath: string, timeoutMs = 30000): Promise<NextResponse> {
  if (!hasCallerCredentials(request)) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 })
  }

  const headers: Record<string, string> = {}
  const auth = getAuthTokenFromRequest(request)
  const apiKey = getForwardedApiKey(request)
  if (auth) headers.Authorization = `Bearer ${auth}`
  if (apiKey) headers["x-api-key"] = apiKey

  const target = new URL(`/ml/${mlPath.replace(/^\/+/, "")}`, BACKEND_BASE_URL)
  target.search = request.nextUrl.search

  const controller = new AbortController()
  const timer = setTimeout(() => controller.abort(), timeoutMs)
  try {
    const res = await fetch(target.toString(), {
      method: "GET",
      headers,
      cache: "no-store",
      signal: controller.signal,
    })
    clearTimeout(timer)
    const raw = await res.text()
    return new NextResponse(raw, {
      status: res.status,
      headers: { "Content-Type": res.headers.get("Content-Type") || "application/json" },
    })
  } catch (err) {
    clearTimeout(timer)
    if (err instanceof Error && err.name === "AbortError") {
      return NextResponse.json({ error: "ML API timed out" }, { status: 504 })
    }
    return NextResponse.json({ error: "ML API is unreachable" }, { status: 503 })
  }
}
