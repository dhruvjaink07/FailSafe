import { NextRequest, NextResponse } from "next/server"
import { getAuthTokenFromRequest, getForwardedApiKey, hasCallerCredentials } from "@/lib/server/request-auth"

const BACKEND_BASE_URL = process.env.BACKEND_BASE_URL ?? "http://localhost:8000"

export async function POST(
  request: NextRequest,
  { params }: { params: Promise<{ id: string }> },
) {
  try {
    if (!hasCallerCredentials(request)) {
      return NextResponse.json({ error: "Unauthorized" }, { status: 401 })
    }
    const { id } = await params
    const authorization = getAuthTokenFromRequest(request)
    const apiKey = getForwardedApiKey(request)

    const backendResp = await fetch(`${BACKEND_BASE_URL}/internal/api-keys/rotate`, {
      method: "POST",
      cache: "no-store",
      headers: {
        "content-type": "application/json",
        ...(authorization ? { Authorization: `Bearer ${authorization}` } : { "x-api-key": apiKey }),
      },
      body: JSON.stringify({ id }),
    })

    const raw = await backendResp.text()
    let payload: Record<string, unknown> = {}
    try {
      payload = raw ? (JSON.parse(raw) as Record<string, unknown>) : {}
    } catch {
      payload = { error: raw.trim() || "Failed to rotate key" }
    }

    if (!backendResp.ok) {
      return NextResponse.json(
        { error: String(payload.error || payload.message || "Failed to rotate key") },
        { status: backendResp.status || 503 },
      )
    }

    const keyValue = String(payload.api_key || payload.key || "")
    if (!keyValue) {
      return NextResponse.json({ error: "Backend did not return a new key" }, { status: 502 })
    }

    return NextResponse.json({
      key: keyValue,
      key_prefix: String(payload.key_prefix || (keyValue.length > 12 ? `${keyValue.slice(0, 10)}...${keyValue.slice(-4)}` : "fs_****")),
    })
  } catch {
    return NextResponse.json({ error: "Failed to rotate key" }, { status: 500 })
  }
}
