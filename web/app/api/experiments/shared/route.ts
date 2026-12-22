import { NextRequest, NextResponse } from "next/server"

const BACKEND_BASE_URL = process.env.BACKEND_BASE_URL ?? "http://localhost:8000"
const TOKEN_RE = /^[A-Za-z0-9_-]{32,64}$/

export async function GET(request: NextRequest) {
  try {
    const token = request.nextUrl.searchParams.get("token")?.trim() || ""
    if (!TOKEN_RE.test(token)) {
      return NextResponse.json({ error: "Invalid share token" }, { status: 400 })
    }

    const res = await fetch(`${BACKEND_BASE_URL}/experiments/shared?token=${encodeURIComponent(token)}`, {
      cache: "no-store",
    })
    const raw = await res.text()
    if (!res.ok) {
      return NextResponse.json(
        { error: raw.trim() || "Shared report not found or revoked" },
        { status: res.status || 404 },
      )
    }
    return NextResponse.json(JSON.parse(raw))
  } catch {
    return NextResponse.json({ error: "Failed to load shared report" }, { status: 503 })
  }
}
