import { NextRequest } from "next/server"
import { proxyMLGet } from "@/lib/server/ml-proxy"

export const maxDuration = 35

export async function GET(request: NextRequest) {
  return proxyMLGet(request, "predict/latest", 30000)
}
