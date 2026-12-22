import type { NextRequest } from "next/server"
import { findApiKeyByValue, type ApiRole } from "@/lib/server/api-key-registry"

export interface AuthContext {
  role: ApiRole
  keyId: string
}

export function getAuthContext(request: NextRequest): AuthContext | null {
  const header = request.headers.get("x-api-key")
  const matched = findApiKeyByValue(header)
  if (!matched) return null
  return {
    role: matched.role,
    keyId: matched.id,
  }
}

export function hasAnyRole(context: AuthContext | null, allowed: ApiRole[]): boolean {
  if (!context) return false
  return allowed.includes(context.role)
}

export function hasCallerCredentials(request?: NextRequest): boolean {
  if (!request) return false
  if (request.headers.get("x-api-key")?.trim()) return true
  return Boolean(getAuthTokenFromRequest(request))
}

export function getForwardedApiKey(request?: NextRequest): string {
  return request?.headers.get("x-api-key")?.trim() || process.env.BACKEND_API_KEY?.trim() || ""
}

export function getAuthTokenFromRequest(request?: NextRequest): string | null {
  if (!request) return null
  // Prefer explicit Bearer Authorization header
  const authHeader = request.headers.get("authorization")
  if (authHeader && typeof authHeader === "string") {
    const match = authHeader.match(/^Bearer\s+(.+)$/i)
    return match ? match[1].trim() : null
  }

  // Fall back to cookie named 'failsafe_auth'
  try {
    // NextRequest exposes cookies via request.cookies
    // Use runtime call safely
    // @ts-ignore
    const cookie = request.cookies?.get?.("failsafe_auth")
    if (cookie && typeof cookie === "object") {
      return String(cookie.value || cookie)
    }
    if (cookie && typeof cookie === "string") return cookie
  } catch {
    // ignore
  }

  return null
}
