import { NextRequest, NextResponse } from "next/server"
import { proxyMLGet } from "@/lib/server/ml-proxy"

const ALLOWED_ML_PATHS = new Set([
  "health",
  "predict/latest",
  "forecast",
  "explain/global",
  "explain/local",
])

export async function GET(
  request: NextRequest,
  { params }: { params: Promise<{ path: string[] }> },
) {
  const { path: pathParams = [] } = await params
  const targetPath = pathParams.join("/")
  if (!ALLOWED_ML_PATHS.has(targetPath)) {
    return NextResponse.json({ error: "ML endpoint not allowed" }, { status: 403 })
  }
  return proxyMLGet(request, targetPath, 10000)
}
