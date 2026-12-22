import { NextRequest, NextResponse } from "next/server"
import { getAuthTokenFromRequest, getForwardedApiKey, hasCallerCredentials } from "@/lib/server/request-auth"

const BACKEND_BASE_URL = process.env.BACKEND_BASE_URL ?? "http://localhost:8000"

export async function DELETE(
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

    const backendResp = await fetch(`${BACKEND_BASE_URL}/internal/api-keys/revoke`, {
      method: "POST",
      cache: "no-store",
      headers: {
        "content-type": "application/json",
        ...(authorization ? { Authorization: `Bearer ${authorization}` } : { "x-api-key": apiKey }),
      },
      body: JSON.stringify({ id }),
    })

    if (!backendResp.ok) {
      const raw = await backendResp.text().catch(() => "")
      return NextResponse.json(
        { error: raw.trim() || "Failed to delete API key" },
        { status: backendResp.status || 503 },
      )
    }

    return new NextResponse(null, { status: 204 })
  } catch {
    return NextResponse.json({ error: "Failed to delete API key" }, { status: 500 })
  }
}
