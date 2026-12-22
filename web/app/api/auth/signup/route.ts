import { NextRequest, NextResponse } from "next/server"

const BACKEND_BASE_URL = process.env.BACKEND_BASE_URL ?? "http://localhost:8000"

export async function POST(request: NextRequest) {
  try {
    const body = await request.json()

    const backendResp = await fetch(`${BACKEND_BASE_URL}/internal/auth/signup`, {
      method: "POST",
      cache: "no-store",
      headers: { "content-type": "application/json" },
      body: JSON.stringify(body),
    })

    const raw = await backendResp.text()
    let payload: Record<string, unknown> = {}
    try {
      payload = raw ? (JSON.parse(raw) as Record<string, unknown>) : {}
    } catch {
      payload = { error: raw.trim() || "Sign-up failed" }
    }

    if (!backendResp.ok) {
      return NextResponse.json(
        { error: String(payload.error || payload.message || "Sign-up failed") },
        { status: backendResp.status || 503 },
      )
    }

    const token =
      typeof payload.token === "string"
        ? payload.token
        : typeof payload.jwt === "string"
          ? payload.jwt
          : null

    const res = NextResponse.json(payload)
    if (token) {
      res.cookies.set("failsafe_auth", token, {
        httpOnly: true,
        sameSite: "lax",
        path: "/",
        secure: process.env.NODE_ENV === "production",
        maxAge: 60 * 60 * 24, // matches backend 24h JWT exp
      })
    }

    return res
  } catch {
    return NextResponse.json({ error: "Failed to sign up" }, { status: 500 })
  }
}
