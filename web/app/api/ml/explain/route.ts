import { NextRequest } from "next/server"
import { proxyMLGet } from "@/lib/server/ml-proxy"

export async function GET(request: NextRequest) {
  return proxyMLGet(request, "explain/global", 30000)
}
