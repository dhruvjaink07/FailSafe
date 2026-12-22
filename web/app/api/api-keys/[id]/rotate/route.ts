import { NextRequest, NextResponse } from "next/server"
import { getAuthTokenFromRequest, getForwardedApiKey, hasCallerCredentials } from "@/lib/server/request-auth"

const BACKEND_BASE_URL = process.env.BACKEND_BASE_URL ?? "http://localhost:8000"
const BACKEND_ENVIRONMENT = process.env.BACKEND_ENVIRONMENT ?? "dev"

export async function POST(
  request: NextRequest,
  { params }: { params: Promise<{ id: string }> }
) {
  try {
    if (!hasCallerCredentials(request)) {
      return NextResponse.json({ error: "Unauthorized" }, { status: 401 })
    }
    const { id } = await params
    const apiKey = getForwardedApiKey(request)
    const authorization = getAuthTokenFromRequest(request)

    const backendResp = await fetch(`${BACKEND_BASE_URL}/internal/api-keys/rotate`, {
      method: "POST",
      cache: "no-store",
      headers: {
        "content-type": "application/json",
        ...(authorization ? { Authorization: `Bearer ${authorization}` } : { "x-api-key": apiKey }),
      },
      body: JSON.stringify({ id, environment: BACKEND_ENVIRONMENT }),
    })

    const payload = await backendResp.json().catch(() => ({}))
    if (!backendResp.ok) {
      return NextResponse.json(
        { error: payload.error || payload.message || "Failed to rotate key" },
        { status: backendResp.status || 503 },
      )
    }

    const keyValue =
      (typeof payload.key === "string" && payload.key) ||
      (typeof payload.api_key === "string" && payload.api_key) ||
      (typeof payload.token === "string" && payload.token) ||
      ""
    if (!keyValue) {
      return NextResponse.json({ error: "Backend did not return a new key" }, { status: 502 })
    }
    return NextResponse.json({ key: keyValue })
  } catch {
    return NextResponse.json({ error: "Failed to rotate key" }, { status: 500 })
  }
}
