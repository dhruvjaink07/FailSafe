import { NextRequest, NextResponse } from "next/server"
import { apiKeys } from "@/lib/server/api-key-registry"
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

    const backendResp = await fetch(`${BACKEND_BASE_URL}/internal/api-keys/revoke`, {
      method: "POST",
      cache: "no-store",
      headers: {
        "content-type": "application/json",
        ...(authorization ? { Authorization: `Bearer ${authorization}` } : { "x-api-key": apiKey }),
      },
      body: JSON.stringify({ id, environment: BACKEND_ENVIRONMENT }),
    })

    if (!backendResp.ok) {
      const payload = await backendResp.json().catch(() => ({}))
      return NextResponse.json(
        { error: payload.error || payload.message || "Failed to revoke key" },
        { status: backendResp.status || 503 },
      )
    }

    apiKeys.delete(id)
    return new NextResponse(null, { status: 204 })
  } catch {
    return NextResponse.json({ error: "Failed to revoke key" }, { status: 500 })
  }
}
