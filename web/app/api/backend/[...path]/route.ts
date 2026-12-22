import { NextRequest, NextResponse } from "next/server"
import { getAuthTokenFromRequest, getForwardedApiKey, hasCallerCredentials } from "@/lib/server/request-auth"

const BACKEND_BASE_URL = process.env.BACKEND_BASE_URL ?? "http://localhost:8000"
const SAFE_SEGMENT = /^[a-zA-Z0-9._-]+$/

async function forward(request: NextRequest, path: string[], method: string) {
  if (!hasCallerCredentials(request)) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 })
  }
  if (!path.length || path.some((seg) => !seg || seg === "." || seg === ".." || !SAFE_SEGMENT.test(seg))) {
    return NextResponse.json({ error: "Invalid backend path" }, { status: 400 })
  }

  const base = new URL(BACKEND_BASE_URL)
  const targetUrl = new URL(`/${path.join("/")}`, base)
  const normalizedPath = targetUrl.pathname.toLowerCase()
  if (targetUrl.origin !== base.origin || normalizedPath === "/internal" || normalizedPath.startsWith("/internal/")) {
    return NextResponse.json({ error: "Forbidden path" }, { status: 403 })
  }
  targetUrl.search = new URL(request.url).search

  const apiKey = getForwardedApiKey(request)
  const authToken = getAuthTokenFromRequest(request)

  const headers = new Headers()
  const contentType = request.headers.get("content-type")
  const accept = request.headers.get("accept")

  if (contentType) headers.set("content-type", contentType)
  if (apiKey) headers.set("x-api-key", apiKey)
  if (authToken) headers.set("authorization", `Bearer ${authToken}`)
  if (accept) headers.set("accept", accept)

  const hasBody = method !== "GET" && method !== "HEAD"
  const body = hasBody ? await request.arrayBuffer() : undefined

  const response = await fetch(targetUrl.toString(), {
    method,
    headers,
    body,
    cache: "no-store",
    redirect: "manual",
  })

  const responseContentType = response.headers.get("content-type") ?? ""
  if (responseContentType.includes("application/json")) {
    return NextResponse.json(await response.json(), { status: response.status })
  }

  return new NextResponse(await response.text(), {
    status: response.status,
    headers: responseContentType ? { "content-type": responseContentType } : undefined,
  })
}

export async function GET(request: NextRequest, { params }: { params: Promise<{ path: string[] }> }) {
  try {
    const { path } = await params
    return await forward(request, path, "GET")
  } catch {
    return NextResponse.json({ error: "Backend request failed" }, { status: 503 })
  }
}

export async function POST(request: NextRequest, { params }: { params: Promise<{ path: string[] }> }) {
  try {
    const { path } = await params
    return await forward(request, path, "POST")
  } catch {
    return NextResponse.json({ error: "Backend request failed" }, { status: 503 })
  }
}

export async function PUT(request: NextRequest, { params }: { params: Promise<{ path: string[] }> }) {
  try {
    const { path } = await params
    return await forward(request, path, "PUT")
  } catch {
    return NextResponse.json({ error: "Backend request failed" }, { status: 503 })
  }
}

export async function PATCH(request: NextRequest, { params }: { params: Promise<{ path: string[] }> }) {
  try {
    const { path } = await params
    return await forward(request, path, "PATCH")
  } catch {
    return NextResponse.json({ error: "Backend request failed" }, { status: 503 })
  }
}

export async function DELETE(request: NextRequest, { params }: { params: Promise<{ path: string[] }> }) {
  try {
    const { path } = await params
    return await forward(request, path, "DELETE")
  } catch {
    return NextResponse.json({ error: "Backend request failed" }, { status: 503 })
  }
}
