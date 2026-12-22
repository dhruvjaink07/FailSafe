import { NextRequest, NextResponse } from "next/server"
import { getAuthTokenFromRequest, getForwardedApiKey, hasCallerCredentials } from "@/lib/server/request-auth"

const BACKEND_BASE_URL = process.env.BACKEND_BASE_URL ?? "http://localhost:8000"
const BACKEND_ENVIRONMENT = process.env.BACKEND_ENVIRONMENT ?? "dev"

function buildHeaders(request: NextRequest): Record<string, string> {
  const authorization = getAuthTokenFromRequest(request)
  const apiKey = getForwardedApiKey(request)
  if (authorization) {
    return { Authorization: `Bearer ${authorization}` }
  }
  return apiKey ? { "x-api-key": apiKey } : {}
}

export async function GET(request: NextRequest) {
  try {
    if (!hasCallerCredentials(request)) {
      return NextResponse.json({ error: "Sign in to view your API keys" }, { status: 401 })
    }

    const env = request.nextUrl.searchParams.get("env")?.trim()
    const target = new URL("/internal/api-keys", BACKEND_BASE_URL)
    if (env) target.searchParams.set("env", env)

    const backendResp = await fetch(target.toString(), {
      cache: "no-store",
      headers: buildHeaders(request),
    })

    const raw = await backendResp.text()
    if (!backendResp.ok) {
      return NextResponse.json(
        { error: raw.trim() || "Failed to list API keys" },
        { status: backendResp.status || 503 },
      )
    }

    const payload = raw ? (JSON.parse(raw) as { items?: Array<Record<string, unknown>> }) : {}
    const items = Array.isArray(payload.items) ? payload.items : []
    return NextResponse.json(
      items.map((k) => ({
        id: String(k.id ?? ""),
        name: String(k.name || "Untitled Key"),
        key: String(k.key_prefix || "fs_****"),
        key_prefix: String(k.key_prefix || "fs_****"),
        environment: String(k.environment || BACKEND_ENVIRONMENT),
        role: String(k.role || "viewer"),
        usage_count: Number(k.usage_count || 0),
        last_used_at: typeof k.last_used_at === "string" ? k.last_used_at : null,
        expires_at: typeof k.expires_at === "string" ? k.expires_at : null,
        createdAt: String(k.created_at || new Date().toISOString()),
      })),
    )
  } catch {
    return NextResponse.json({ error: "Failed to load API keys" }, { status: 503 })
  }
}

export async function POST(request: NextRequest) {
  try {
    const authorization = getAuthTokenFromRequest(request)
    if (!authorization) {
      return NextResponse.json(
        { error: "Sign in to create an API key" },
        { status: 401 },
      )
    }

    const body = (await request.json()) as {
      name?: string
      role?: string
      environment?: string
      expires_in_days?: number
    }
    const name = body.name?.trim() || ""
    const role = body.role?.trim().toLowerCase() || ""
    const environment = body.environment?.trim().toLowerCase() || BACKEND_ENVIRONMENT
    const expiresInDays = Number(body.expires_in_days || 0)
    if (!Number.isFinite(expiresInDays) || expiresInDays < 0 || expiresInDays > 3650) {
      return NextResponse.json({ error: "Invalid expiration window" }, { status: 400 })
    }

    if (!name || !role) {
      return NextResponse.json({ error: "Name and role are required" }, { status: 400 })
    }
    if (!["viewer", "engineer", "admin"].includes(role)) {
      return NextResponse.json({ error: "Invalid role" }, { status: 400 })
    }
    if (!["dev", "prod"].includes(environment)) {
      return NextResponse.json({ error: "Environment must be dev or prod" }, { status: 400 })
    }

    const backendResp = await fetch(`${BACKEND_BASE_URL}/internal/api-keys/create`, {
      method: "POST",
      cache: "no-store",
      headers: {
        "content-type": "application/json",
        Authorization: `Bearer ${authorization}`,
      },
      body: JSON.stringify({
        environment,
        role,
        name,
        ...(expiresInDays > 0 ? { expires_in_days: Math.round(expiresInDays) } : {}),
      }),
    })

    const raw = await backendResp.text()
    let payload: Record<string, unknown> = {}
    try {
      payload = raw ? (JSON.parse(raw) as Record<string, unknown>) : {}
    } catch {
      payload = { error: raw.trim() || "Failed to create API key" }
    }

    if (!backendResp.ok) {
      return NextResponse.json(
        { error: String(payload.error || payload.message || "Failed to create API key") },
        { status: backendResp.status || 503 },
      )
    }

    const keyValue = String(payload.api_key || payload.key || "")
    if (!keyValue) {
      return NextResponse.json({ error: "Backend did not return a key" }, { status: 502 })
    }

    const keyPrefix =
      typeof payload.key_prefix === "string" && payload.key_prefix
        ? payload.key_prefix
        : keyValue.length > 12
          ? `${keyValue.slice(0, 10)}...${keyValue.slice(-4)}`
          : "fs_****"

    return NextResponse.json(
      {
        id: String(payload.id || ""),
        name,
        role,
        environment,
        key: keyValue,
        key_prefix: keyPrefix,
        createdAt: new Date().toISOString(),
      },
      { status: 201 },
    )
  } catch {
    return NextResponse.json({ error: "Failed to create API key" }, { status: 503 })
  }
}
