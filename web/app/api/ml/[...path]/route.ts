import { NextRequest, NextResponse } from "next/server"

const ML_API_BASE = process.env.ML_API_BASE_URL ?? "http://127.0.0.1:5000"
const ALLOWED_ML_PATHS = new Set([
  "health",
  "predict/latest",
  "forecast",
  "explain/global",
  "explain/local",
])

export async function GET(
  request: NextRequest,
  { params }: { params: Promise<{ path: string[] }> }
) {
  try {
    const { path: pathParams = [] } = await params
    const targetPath = pathParams.join("/")
    if (!ALLOWED_ML_PATHS.has(targetPath)) {
      return NextResponse.json({ error: "ML endpoint not allowed" }, { status: 403 })
    }
    const base = new URL(ML_API_BASE)
    const targetUrl = new URL(`/api/${targetPath}`, base)
    if (targetUrl.origin !== base.origin) {
      return NextResponse.json({ error: "Invalid ML target" }, { status: 400 })
    }
    targetUrl.search = request.nextUrl.search

    const controller = new AbortController()
    const timeout = setTimeout(() => controller.abort(), 10000)

    const response = await fetch(targetUrl.toString(), {
      method: "GET",
      signal: controller.signal,
      cache: "no-store",
    })

    clearTimeout(timeout)

    const data = await response.text()
    
    return new NextResponse(data, {
      status: response.status,
      headers: {
        "Content-Type": response.headers.get("Content-Type") || "application/json",
      },
    })
  } catch {
    return NextResponse.json(
      { error: "ML API is unreachable or timed out." },
      { status: 503 }
    )
  }
}
