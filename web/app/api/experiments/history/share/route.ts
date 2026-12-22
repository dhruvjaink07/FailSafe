import { NextRequest, NextResponse } from "next/server"
import { getAuthTokenFromRequest, getForwardedApiKey, hasCallerCredentials } from "@/lib/server/request-auth"

const BACKEND_BASE_URL = process.env.BACKEND_BASE_URL ?? "http://localhost:8000"

function buildHeaders(request: NextRequest): Record<string, string> {
  const authorization = getAuthTokenFromRequest(request)
  const apiKey = getForwardedApiKey(request)
  const headers: Record<string, string> = {}
  if (authorization) headers.Authorization = `Bearer ${authorization}`
  if (apiKey) headers["x-api-key"] = apiKey
  return headers
}

export async function POST(request: NextRequest) {
  try {
    if (!hasCallerCredentials(request)) {
      return NextResponse.json({ error: "Unauthorized" }, { status: 401 })
    }
    const id = request.nextUrl.searchParams.get("id")?.trim() || ""
    if (!id) {
      return NextResponse.json({ error: "Missing experiment id" }, { status: 400 })
    }

    const res = await fetch(`${BACKEND_BASE_URL}/experiments/history/share?id=${encodeURIComponent(id)}`, {
      method: "POST",
      cache: "no-store",
      headers: buildHeaders(request),
    })
    const raw = await res.text()
    if (!res.ok) {
      return NextResponse.json({ error: raw.trim() || "Failed to create share link" }, { status: res.status || 503 })
    }
    const payload = JSON.parse(raw) as { share_token?: string; share_path?: string }
    return NextResponse.json(payload)
  } catch {
    return NextResponse.json({ error: "Failed to create share link" }, { status: 503 })
  }
}

export async function DELETE(request: NextRequest) {
  try {
    if (!hasCallerCredentials(request)) {
      return NextResponse.json({ error: "Unauthorized" }, { status: 401 })
    }
    const id = request.nextUrl.searchParams.get("id")?.trim() || ""
    if (!id) {
      return NextResponse.json({ error: "Missing experiment id" }, { status: 400 })
    }

    const res = await fetch(`${BACKEND_BASE_URL}/experiments/history/share?id=${encodeURIComponent(id)}`, {
      method: "DELETE",
      cache: "no-store",
      headers: buildHeaders(request),
    })
    if (!res.ok) {
      const raw = await res.text().catch(() => "")
      return NextResponse.json({ error: raw.trim() || "Failed to revoke share link" }, { status: res.status || 503 })
    }
    return new NextResponse(null, { status: 204 })
  } catch {
    return NextResponse.json({ error: "Failed to revoke share link" }, { status: 503 })
  }
}
