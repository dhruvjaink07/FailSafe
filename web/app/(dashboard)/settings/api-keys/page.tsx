"use client"

import { useCallback, useEffect, useState } from "react"
import Link from "next/link"
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
  AlertDialogTrigger,
} from "@/components/ui/alert-dialog"
import { Badge } from "@/components/ui/badge"
import { Button } from "@/components/ui/button"
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card"
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
  DialogTrigger,
} from "@/components/ui/dialog"
import { Input } from "@/components/ui/input"
import { Label } from "@/components/ui/label"
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select"
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs"
import { Topbar } from "@/components/topbar"
import { setApiKey } from "@/lib/security/api-key-store"
import { useAppStore } from "@/lib/store"
import {
  Activity,
  CheckCircle2,
  Code,
  Copy,
  Eye,
  Key,
  LogIn,
  Plus,
  RefreshCw,
  RotateCw,
  Shield,
  Trash2,
} from "lucide-react"

type Role = "viewer" | "engineer" | "admin"
type Env = "dev" | "prod"

type ServerApiKey = {
  id: string
  name: string
  key_prefix: string
  environment: Env
  role: Role
  usage_count: number
  last_used_at: string | null
  expires_at: string | null
  createdAt: string
}

type UsageByAction = {
  action: string
  endpoint: string
  count: number
  error_count: number
  last_seen: string
}

type UsageRecentEvent = {
  action: string
  endpoint: string
  status_code: number
  created_at: string
}

type KeyUsageSummary = {
  window_hours: number
  total_requests: number
  error_requests: number
  by_action: UsageByAction[]
  recent: UsageRecentEvent[]
}

function formatRelative(value: string | null): string {
  if (!value) return "Never used"
  const diffSec = Math.max(0, Math.floor((Date.now() - new Date(value).getTime()) / 1000))
  if (diffSec < 60) return "Just now"
  if (diffSec < 3600) return `${Math.floor(diffSec / 60)}m ago`
  if (diffSec < 86400) return `${Math.floor(diffSec / 3600)}h ago`
  return `${Math.floor(diffSec / 86400)}d ago`
}

const ROLE_STYLES: Record<Role, string> = {
  admin: "border-rose-500/30 bg-rose-500/10 text-rose-500",
  engineer: "border-amber-500/30 bg-amber-500/10 text-amber-500",
  viewer: "border-sky-500/30 bg-sky-500/10 text-sky-500",
}

const ROLE_ICON: Record<Role, typeof Eye> = {
  admin: Shield,
  engineer: Code,
  viewer: Eye,
}

export default function ApiKeysPage() {
  const [apiKeys, setApiKeys] = useState<ServerApiKey[]>([])
  const [loading, setLoading] = useState(true)
  const [needsAuth, setNeedsAuth] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [envFilter, setEnvFilter] = useState<"all" | Env>("all")
  const [roleFilter, setRoleFilter] = useState<"all" | Role>("all")

  const [createOpen, setCreateOpen] = useState(false)
  const [newName, setNewName] = useState("")
  const [newRole, setNewRole] = useState<Role>("engineer")
  const [newEnv, setNewEnv] = useState<Env>("dev")
  const [newExpiryDays, setNewExpiryDays] = useState<string>("0")
  const [creating, setCreating] = useState(false)

  // Raw secret lives in React memory only until the user closes the modal (never saved in localStorage).
  const [secretModal, setSecretModal] = useState<{ title: string; key: string; role: Role } | null>(null)
  const [secretCopied, setSecretCopied] = useState(false)
  const [busyId, setBusyId] = useState<string | null>(null)
  const [snippetCopied, setSnippetCopied] = useState<string | null>(null)

  const [usageKey, setUsageKey] = useState<ServerApiKey | null>(null)
  const [usageHours, setUsageHours] = useState<24 | 168 | 720>(24)
  const [usageData, setUsageData] = useState<KeyUsageSummary | null>(null)
  const [usageLoading, setUsageLoading] = useState(false)
  const [usageError, setUsageError] = useState<string | null>(null)

  const loadUsage = useCallback(async (key: ServerApiKey, hours: 24 | 168 | 720) => {
    setUsageLoading(true)
    setUsageError(null)
    try {
      const res = await fetch(`/api/api-keys/${encodeURIComponent(key.id)}/usage?hours=${hours}`, {
        cache: "no-store",
      })
      const data = await res.json().catch(() => null)
      if (!res.ok) {
        throw new Error(data?.error || `Failed to load usage (${res.status})`)
      }
      setUsageData(data as KeyUsageSummary)
    } catch (err) {
      setUsageError(err instanceof Error ? err.message : "Failed to load usage")
    } finally {
      setUsageLoading(false)
    }
  }, [])

  function openUsage(key: ServerApiKey) {
    setUsageKey(key)
    setUsageHours(24)
    setUsageData(null)
    void loadUsage(key, 24)
  }

  const { setCurrentRole } = useAppStore()

  const loadKeys = useCallback(async () => {
    setLoading(true)
    setError(null)
    try {
      const query = envFilter === "all" ? "" : `?env=${encodeURIComponent(envFilter)}`
      const res = await fetch(`/api/api-keys${query}`, { cache: "no-store" })
      if (res.status === 401) {
        setNeedsAuth(true)
        setApiKeys([])
        return
      }
      const data = await res.json().catch(() => null)
      if (!res.ok) {
        throw new Error(data?.error || `Failed to load API keys (${res.status})`)
      }
      setNeedsAuth(false)
      setApiKeys(Array.isArray(data) ? data : [])
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to load API keys")
    } finally {
      setLoading(false)
    }
  }, [envFilter])

  useEffect(() => {
    loadKeys()
  }, [loadKeys])

  async function handleCreate() {
    const name = newName.trim()
    if (!name) {
      setError("Please enter a name for the API key.")
      return
    }
    setCreating(true)
    setError(null)
    try {
      const res = await fetch("/api/api-keys", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          name,
          role: newRole,
          environment: newEnv,
          expires_in_days: Number(newExpiryDays) || 0,
        }),
      })
      const data = await res.json().catch(() => ({}))
      if (res.status === 401) {
        setNeedsAuth(true)
        setCreateOpen(false)
        return
      }
      if (!res.ok || !data.key) {
        throw new Error(data.error || "Failed to create API key")
      }
      setCreateOpen(false)
      setNewName("")
      setSecretCopied(false)
      setSecretModal({ title: "API Key Created", key: String(data.key), role: newRole })
      await loadKeys()
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to create API key")
    } finally {
      setCreating(false)
    }
  }

  async function handleRotate(k: ServerApiKey) {
    setBusyId(k.id)
    setError(null)
    try {
      const res = await fetch(`/api/api-keys/${encodeURIComponent(k.id)}/rotate`, { method: "POST" })
      const data = await res.json().catch(() => ({}))
      if (!res.ok || !data.key) {
        throw new Error(data.error || "Failed to rotate API key")
      }
      setSecretCopied(false)
      setSecretModal({ title: `Rotated "${k.name}"`, key: String(data.key), role: k.role })
      await loadKeys()
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to rotate API key")
    } finally {
      setBusyId(null)
    }
  }

  async function handleRevoke(k: ServerApiKey) {
    setBusyId(k.id)
    setError(null)
    try {
      const res = await fetch(`/api/api-keys/${encodeURIComponent(k.id)}/revoke`, { method: "POST" })
      if (!res.ok) {
        const data = await res.json().catch(() => ({}))
        throw new Error(data.error || "Failed to revoke API key")
      }
      setApiKeys((prev) => prev.filter((item) => item.id !== k.id))
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to revoke API key")
    } finally {
      setBusyId(null)
    }
  }

  function copyText(text: string, onDone: () => void) {
    navigator.clipboard.writeText(text).then(onDone).catch(() => {})
  }

  const formatDate = (value: string) =>
    new Date(value).toLocaleDateString("en-US", { month: "short", day: "numeric", year: "numeric" })

  const curlSnippet = `curl -H "x-api-key: YOUR_API_KEY" \\\n  http://localhost:8000/experiments/history`
  const jsSnippet = `const res = await fetch("http://localhost:8000/experiments/history", {\n  headers: { "x-api-key": process.env.FAILSAFE_API_KEY },\n})`
  const pySnippet = `import os, requests\nres = requests.get("http://localhost:8000/experiments/history", headers={"x-api-key": os.environ["FAILSAFE_API_KEY"]})`

  const totalRequests = apiKeys.reduce((sum, k) => sum + (k.usage_count || 0), 0)
  const roleCounts = apiKeys.reduce(
    (acc, k) => {
      acc[k.role] = (acc[k.role] || 0) + 1
      return acc
    },
    { viewer: 0, engineer: 0, admin: 0 } as Record<Role, number>,
  )
  const visibleKeys = roleFilter === "all" ? apiKeys : apiKeys.filter((k) => k.role === roleFilter)

  return (
    <div className="flex min-h-screen flex-col">
      <Topbar title="API Keys" description="Create, rotate, and revoke scoped access keys stored securely in Postgres" />

      <div className="flex-1 p-6">
        <div className="mx-auto max-w-4xl space-y-6">
          {!needsAuth && apiKeys.length > 0 && (
            <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
              <div className="rounded-2xl border border-border/70 bg-card p-4">
                <p className="text-[11px] uppercase tracking-wider text-muted-foreground">Total Keys</p>
                <p className="mt-1 font-mono text-2xl font-semibold tabular-nums">{apiKeys.length}</p>
              </div>
              <div className="rounded-2xl border border-border/70 bg-card p-4">
                <p className="text-[11px] uppercase tracking-wider text-muted-foreground">Total Requests</p>
                <p className="mt-1 font-mono text-2xl font-semibold tabular-nums">{totalRequests.toLocaleString()}</p>
              </div>
              <div className="rounded-2xl border border-border/70 bg-card p-4">
                <p className="text-[11px] uppercase tracking-wider text-muted-foreground">Engineer / Admin</p>
                <p className="mt-1 font-mono text-2xl font-semibold tabular-nums">{roleCounts.engineer} / {roleCounts.admin}</p>
              </div>
              <div className="rounded-2xl border border-border/70 bg-card p-4">
                <p className="text-[11px] uppercase tracking-wider text-muted-foreground">Viewer Keys</p>
                <p className="mt-1 font-mono text-2xl font-semibold tabular-nums">{roleCounts.viewer}</p>
              </div>
            </div>
          )}

          <Card className="border-border/80">
            <CardHeader className="flex flex-col gap-4 sm:flex-row sm:items-center sm:justify-between">
              <div>
                <CardTitle>Your API Keys</CardTitle>
                <CardDescription>Keys are SHA-256 hashed server-side; raw secrets are shown once only.</CardDescription>
              </div>
              <div className="flex flex-wrap items-center gap-2">
                <div className="flex rounded-lg border border-border bg-muted/40 p-0.5 text-xs">
                  {(["all", "viewer", "engineer", "admin"] as const).map((r) => (
                    <button
                      key={r}
                      type="button"
                      onClick={() => setRoleFilter(r)}
                      className={`rounded-md px-2 py-1 font-medium capitalize transition-colors ${
                        roleFilter === r ? "bg-background text-foreground shadow-sm" : "text-muted-foreground"
                      }`}
                    >
                      {r}
                    </button>
                  ))}
                </div>
                <div className="flex rounded-lg border border-border bg-muted/40 p-0.5 text-xs">
                  {(["all", "dev", "prod"] as const).map((env) => (
                    <button
                      key={env}
                      type="button"
                      onClick={() => setEnvFilter(env)}
                      className={`rounded-md px-2.5 py-1 font-medium uppercase tracking-wide transition-colors ${
                        envFilter === env ? "bg-background text-foreground shadow-sm" : "text-muted-foreground"
                      }`}
                    >
                      {env}
                    </button>
                  ))}
                </div>
                <Button variant="outline" size="icon" onClick={loadKeys} disabled={loading} aria-label="Refresh API keys">
                  <RefreshCw className={`h-4 w-4 ${loading ? "animate-spin" : ""}`} />
                </Button>
                <Dialog open={createOpen} onOpenChange={setCreateOpen}>
                  <DialogTrigger asChild>
                    <Button disabled={needsAuth}>
                      <Plus className="mr-2 h-4 w-4" />
                      Create Key
                    </Button>
                  </DialogTrigger>
                  <DialogContent>
                    <DialogHeader>
                      <DialogTitle>Create API Key</DialogTitle>
                      <DialogDescription>Choose a label, environment, and least-privilege role.</DialogDescription>
                    </DialogHeader>
                    <div className="space-y-4">
                      <div className="space-y-2">
                        <Label htmlFor="api-key-name">Key Name</Label>
                        <Input
                          id="api-key-name"
                          placeholder="e.g., GitHub Actions CI"
                          value={newName}
                          onChange={(e) => setNewName(e.target.value)}
                        />
                      </div>
                      <div className="grid gap-4 sm:grid-cols-2">
                        <div className="space-y-2">
                          <Label htmlFor="api-key-env">Environment</Label>
                          <Select value={newEnv} onValueChange={(v) => setNewEnv(v as Env)}>
                            <SelectTrigger id="api-key-env"><SelectValue /></SelectTrigger>
                            <SelectContent>
                              <SelectItem value="dev">dev (full intensity)</SelectItem>
                              <SelectItem value="prod">prod (intensity capped at 60)</SelectItem>
                            </SelectContent>
                          </Select>
                        </div>
                        <div className="space-y-2">
                          <Label htmlFor="api-key-role">Role</Label>
                          <Select value={newRole} onValueChange={(v) => setNewRole(v as Role)}>
                            <SelectTrigger id="api-key-role"><SelectValue /></SelectTrigger>
                            <SelectContent>
                              <SelectItem value="viewer">Viewer (read-only)</SelectItem>
                              <SelectItem value="engineer">Engineer (run experiments)</SelectItem>
                              <SelectItem value="admin">Admin (full access)</SelectItem>
                            </SelectContent>
                          </Select>
                        </div>
                      </div>
                      <div className="space-y-2">
                        <Label htmlFor="api-key-expiry">Expiration</Label>
                        <Select value={newExpiryDays} onValueChange={setNewExpiryDays}>
                          <SelectTrigger id="api-key-expiry"><SelectValue /></SelectTrigger>
                          <SelectContent>
                            <SelectItem value="0">Never expires</SelectItem>
                            <SelectItem value="30">30 days</SelectItem>
                            <SelectItem value="90">90 days</SelectItem>
                            <SelectItem value="365">1 year</SelectItem>
                          </SelectContent>
                        </Select>
                      </div>
                    </div>
                    <DialogFooter>
                      <Button variant="outline" onClick={() => setCreateOpen(false)}>Cancel</Button>
                      <Button onClick={handleCreate} disabled={creating || !newName.trim()}>
                        {creating ? "Creating…" : "Create Key"}
                      </Button>
                    </DialogFooter>
                  </DialogContent>
                </Dialog>
              </div>
            </CardHeader>

            <CardContent>
              {error && (
                <p role="alert" className="mb-4 rounded-lg border border-destructive/30 bg-destructive/10 px-3 py-2 text-sm text-destructive">
                  {error}
                </p>
              )}

              {needsAuth ? (
                <div className="flex flex-col items-center justify-center gap-4 py-12 text-center">
                  <div className="flex h-12 w-12 items-center justify-center rounded-2xl border border-primary/30 bg-primary/10">
                    <LogIn className="h-5 w-5 text-primary" />
                  </div>
                  <div className="space-y-1">
                    <p className="font-medium">Sign in to manage your API keys</p>
                    <p className="text-sm text-muted-foreground">Each account owns its own isolated keys with rotation and revocation.</p>
                  </div>
                  <div className="flex gap-2">
                    <Button asChild><Link href="/signin">Sign in</Link></Button>
                    <Button variant="outline" asChild><Link href="/signup">Create account</Link></Button>
                  </div>
                </div>
              ) : loading ? (
                <div className="space-y-3">
                  {[1, 2].map((i) => (
                    <div key={i} className="h-18 animate-pulse rounded-xl border border-border/60 bg-muted/40" />
                  ))}
                </div>
              ) : visibleKeys.length === 0 ? (
                <div className="flex flex-col items-center justify-center gap-2 py-12 text-center">
                  <Key className="h-10 w-10 text-muted-foreground/40" />
                  <p className="font-medium text-muted-foreground">No API keys match this filter</p>
                  <p className="text-xs text-muted-foreground">Adjust the role/environment filters or create a new key.</p>
                </div>
              ) : (
                <div className="space-y-3">
                  {visibleKeys.map((apiKey) => {
                    const RoleIcon = ROLE_ICON[apiKey.role] || Eye
                    const busy = busyId === apiKey.id
                    return (
                      <div
                        key={apiKey.id}
                        className="flex flex-col gap-3 rounded-xl border border-border/70 bg-background/60 p-4 sm:flex-row sm:items-center sm:justify-between"
                      >
                        <div className="flex min-w-0 items-start gap-3">
                          <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl bg-primary/10">
                            <Key className="h-4 w-4 text-primary" />
                          </div>
                          <div className="min-w-0">
                            <div className="flex flex-wrap items-center gap-2">
                              <span className="truncate font-medium">{apiKey.name}</span>
                              <Badge variant="outline" className={`capitalize ${ROLE_STYLES[apiKey.role] || ""}`}>
                                <RoleIcon className="mr-1 h-3 w-3" />
                                {apiKey.role}
                              </Badge>
                              <Badge variant="secondary" className="font-mono text-[10px] uppercase">
                                {apiKey.environment}
                              </Badge>
                            </div>
                            <p className="mt-1 font-mono text-xs text-muted-foreground">{apiKey.key_prefix}</p>
                            <p className="mt-0.5 text-[11px] text-muted-foreground">
                              Created {formatDate(apiKey.createdAt)} ·{" "}
                              <span className="font-mono text-foreground/80">{(apiKey.usage_count || 0).toLocaleString()}</span> requests ·{" "}
                              {formatRelative(apiKey.last_used_at)}
                              {apiKey.expires_at ? (
                                <>
                                  {" · "}
                                  <span className={new Date(apiKey.expires_at).getTime() < Date.now() ? "text-destructive font-medium" : ""}>
                                    {new Date(apiKey.expires_at).getTime() < Date.now() ? "Expired" : `Expires ${formatDate(apiKey.expires_at)}`}
                                  </span>
                                </>
                              ) : null}
                            </p>
                          </div>
                        </div>

                        <div className="flex items-center gap-1.5 sm:shrink-0">
                          <Button variant="outline" size="sm" onClick={() => openUsage(apiKey)} aria-label={`View usage for ${apiKey.name}`}>
                            <Activity className="mr-1.5 h-3.5 w-3.5" />
                            Usage
                          </Button>
                          <AlertDialog>
                            <AlertDialogTrigger asChild>
                              <Button variant="outline" size="sm" disabled={busy} aria-label={`Rotate ${apiKey.name}`}>
                                <RotateCw className={`mr-1.5 h-3.5 w-3.5 ${busy ? "animate-spin" : ""}`} />
                                Rotate
                              </Button>
                            </AlertDialogTrigger>
                            <AlertDialogContent>
                              <AlertDialogHeader>
                                <AlertDialogTitle>Rotate &ldquo;{apiKey.name}&rdquo;?</AlertDialogTitle>
                                <AlertDialogDescription>
                                  The existing key stops working immediately and a new secret will be generated once.
                                </AlertDialogDescription>
                              </AlertDialogHeader>
                              <AlertDialogFooter>
                                <AlertDialogCancel>Cancel</AlertDialogCancel>
                                <AlertDialogAction onClick={() => handleRotate(apiKey)}>Rotate Key</AlertDialogAction>
                              </AlertDialogFooter>
                            </AlertDialogContent>
                          </AlertDialog>

                          <AlertDialog>
                            <AlertDialogTrigger asChild>
                              <Button
                                variant="ghost"
                                size="icon"
                                disabled={busy}
                                className="text-muted-foreground hover:text-destructive"
                                aria-label={`Revoke ${apiKey.name}`}
                              >
                                <Trash2 className="h-4 w-4" />
                              </Button>
                            </AlertDialogTrigger>
                            <AlertDialogContent>
                              <AlertDialogHeader>
                                <AlertDialogTitle>Revoke &ldquo;{apiKey.name}&rdquo;?</AlertDialogTitle>
                                <AlertDialogDescription>
                                  This permanently deletes the key. Any service using it will immediately receive 401 Unauthorized.
                                </AlertDialogDescription>
                              </AlertDialogHeader>
                              <AlertDialogFooter>
                                <AlertDialogCancel>Cancel</AlertDialogCancel>
                                <AlertDialogAction
                                  onClick={() => handleRevoke(apiKey)}
                                  className="bg-destructive text-destructive-foreground hover:bg-destructive/90"
                                >
                                  Revoke Key
                                </AlertDialogAction>
                              </AlertDialogFooter>
                            </AlertDialogContent>
                          </AlertDialog>
                        </div>
                      </div>
                    )
                  })}
                </div>
              )}
            </CardContent>
          </Card>

          {/* One-time secret modal (never persisted to localStorage) */}
          <Dialog open={Boolean(secretModal)} onOpenChange={(open) => { if (!open) setSecretModal(null) }}>
            <DialogContent>
              <DialogHeader>
                <DialogTitle className="flex items-center gap-2">
                  <CheckCircle2 className="h-5 w-5 text-emerald-500" />
                  {secretModal?.title}
                </DialogTitle>
                <DialogDescription>
                  Copy this secret now. For your security, FailSafe stores only a SHA-256 hash and cannot show it again.
                </DialogDescription>
              </DialogHeader>
              <div className="flex items-center gap-2">
                <Input readOnly value={secretModal?.key ?? ""} className="font-mono text-xs" />
                <Button
                  variant="outline"
                  size="icon"
                  aria-label="Copy secret key"
                  onClick={() => secretModal && copyText(secretModal.key, () => {
                    setSecretCopied(true)
                    setTimeout(() => setSecretCopied(false), 2000)
                  })}
                >
                  {secretCopied ? <CheckCircle2 className="h-4 w-4 text-emerald-500" /> : <Copy className="h-4 w-4" />}
                </Button>
              </div>
              <DialogFooter>
                <Button
                  variant="outline"
                  onClick={() => {
                    if (secretModal) {
                      setApiKey(secretModal.key)
                      setCurrentRole(secretModal.role)
                    }
                    setSecretModal(null)
                  }}
                >
                  Use in This Session
                </Button>
                <Button onClick={() => setSecretModal(null)}>Done</Button>
              </DialogFooter>
            </DialogContent>
          </Dialog>

          {/* Usage breakdown modal */}
          <Dialog open={Boolean(usageKey)} onOpenChange={(open) => { if (!open) setUsageKey(null) }}>
            <DialogContent className="sm:max-w-2xl">
              <DialogHeader>
                <DialogTitle className="flex items-center gap-2">
                  <Activity className="h-4 w-4 text-primary" />
                  Usage Breakdown — {usageKey?.name}
                </DialogTitle>
                <DialogDescription>
                  Per-action, endpoint, and HTTP status analytics for <span className="font-mono">{usageKey?.key_prefix}</span>.
                </DialogDescription>
              </DialogHeader>

              <div className="space-y-4">
                <div className="flex items-center justify-between gap-2">
                  <div className="flex rounded-lg border border-border bg-muted/40 p-0.5 text-xs">
                    {([
                      { label: "24h", hours: 24 },
                      { label: "7d", hours: 168 },
                      { label: "30d", hours: 720 },
                    ] as const).map((opt) => (
                      <button
                        key={opt.hours}
                        type="button"
                        onClick={() => {
                          setUsageHours(opt.hours)
                          if (usageKey) void loadUsage(usageKey, opt.hours)
                        }}
                        className={`rounded-md px-2.5 py-1 font-medium transition-colors ${
                          usageHours === opt.hours ? "bg-background text-foreground shadow-sm" : "text-muted-foreground"
                        }`}
                      >
                        {opt.label}
                      </button>
                    ))}
                  </div>
                  <Button
                    variant="outline"
                    size="sm"
                    disabled={usageLoading || !usageKey}
                    onClick={() => usageKey && void loadUsage(usageKey, usageHours)}
                  >
                    <RefreshCw className={`mr-1.5 h-3.5 w-3.5 ${usageLoading ? "animate-spin" : ""}`} />
                    Refresh
                  </Button>
                </div>

                {usageError && (
                  <p role="alert" className="rounded-lg border border-destructive/30 bg-destructive/10 px-3 py-2 text-sm text-destructive">
                    {usageError}
                  </p>
                )}

                {usageLoading && !usageData ? (
                  <div className="flex items-center justify-center py-8">
                    <div className="h-5 w-5 animate-spin rounded-full border-2 border-primary border-t-transparent" />
                  </div>
                ) : usageData ? (
                  <div className="space-y-4">
                    <div className="grid grid-cols-2 gap-3">
                      <div className="rounded-xl border border-border/70 bg-muted/20 p-3">
                        <p className="text-[11px] uppercase tracking-wider text-muted-foreground">Requests ({usageHours === 24 ? "24h" : usageHours === 168 ? "7d" : "30d"})</p>
                        <p className="mt-1 font-mono text-2xl font-semibold tabular-nums">{usageData.total_requests.toLocaleString()}</p>
                      </div>
                      <div className="rounded-xl border border-border/70 bg-muted/20 p-3">
                        <p className="text-[11px] uppercase tracking-wider text-muted-foreground">Errors (HTTP ≥ 400)</p>
                        <p className={`mt-1 font-mono text-2xl font-semibold tabular-nums ${usageData.error_requests > 0 ? "text-destructive" : ""}`}>
                          {usageData.error_requests.toLocaleString()}
                        </p>
                      </div>
                    </div>

                    <div className="space-y-2">
                      <p className="text-xs font-medium uppercase tracking-wider text-muted-foreground">By Action & Endpoint</p>
                      {usageData.by_action.length === 0 ? (
                        <p className="rounded-xl border border-dashed border-border p-4 text-center text-xs text-muted-foreground">
                          No requests recorded in this window.
                        </p>
                      ) : (
                        <div className="max-h-48 overflow-y-auto rounded-xl border border-border/70">
                          <table className="w-full text-left text-xs">
                            <thead className="border-b border-border/70 bg-muted/40 text-muted-foreground">
                              <tr>
                                <th className="px-3 py-2 font-medium">Action</th>
                                <th className="px-3 py-2 font-medium">Endpoint</th>
                                <th className="px-3 py-2 text-right font-medium">Calls</th>
                                <th className="px-3 py-2 text-right font-medium">Errors</th>
                              </tr>
                            </thead>
                            <tbody className="divide-y divide-border/50">
                              {usageData.by_action.map((row) => (
                                <tr key={`${row.action}:${row.endpoint}`}>
                                  <td className="px-3 py-2 font-mono">{row.action}</td>
                                  <td className="px-3 py-2 font-mono text-muted-foreground">{row.endpoint}</td>
                                  <td className="px-3 py-2 text-right font-mono tabular-nums">{row.count}</td>
                                  <td className={`px-3 py-2 text-right font-mono tabular-nums ${row.error_count > 0 ? "text-destructive" : "text-muted-foreground"}`}>
                                    {row.error_count}
                                  </td>
                                </tr>
                              ))}
                            </tbody>
                          </table>
                        </div>
                      )}
                    </div>

                    {usageData.recent.length > 0 && (
                      <div className="space-y-2">
                        <p className="text-xs font-medium uppercase tracking-wider text-muted-foreground">Recent Requests</p>
                        <div className="max-h-40 space-y-1.5 overflow-y-auto">
                          {usageData.recent.map((evt, idx) => (
                            <div
                              key={`${evt.created_at}-${idx}`}
                              className="flex items-center justify-between gap-2 rounded-lg border border-border/60 bg-background/60 px-3 py-1.5 text-xs"
                            >
                              <div className="flex min-w-0 items-center gap-2">
                                <Badge variant={evt.status_code >= 400 ? "destructive" : "secondary"} className="font-mono text-[10px]">
                                  {evt.status_code}
                                </Badge>
                                <span className="truncate font-mono">{evt.endpoint}</span>
                              </div>
                              <span className="shrink-0 text-[11px] text-muted-foreground">{formatRelative(evt.created_at)}</span>
                            </div>
                          ))}
                        </div>
                      </div>
                    )}
                  </div>
                ) : null}
              </div>

              <DialogFooter>
                <Button onClick={() => setUsageKey(null)}>Close</Button>
              </DialogFooter>
            </DialogContent>
          </Dialog>

          {/* Quickstart Snippets */}
          <Card className="border-border/80">
            <CardHeader>
              <CardTitle className="text-base">Quickstart</CardTitle>
              <CardDescription>Pass your key using the <code className="font-mono">x-api-key</code> header</CardDescription>
            </CardHeader>
            <CardContent>
              <Tabs defaultValue="curl">
                <TabsList>
                  <TabsTrigger value="curl">cURL</TabsTrigger>
                  <TabsTrigger value="js">JavaScript</TabsTrigger>
                  <TabsTrigger value="py">Python</TabsTrigger>
                </TabsList>
                {[
                  { id: "curl", code: curlSnippet },
                  { id: "js", code: jsSnippet },
                  { id: "py", code: pySnippet },
                ].map((tab) => (
                  <TabsContent key={tab.id} value={tab.id} className="relative mt-3">
                    <Button
                      variant="ghost"
                      size="icon"
                      className="absolute right-2 top-2 h-8 w-8"
                      aria-label={`Copy ${tab.id} snippet`}
                      onClick={() => copyText(tab.code, () => {
                        setSnippetCopied(tab.id)
                        setTimeout(() => setSnippetCopied(null), 2000)
                      })}
                    >
                      {snippetCopied === tab.id ? <CheckCircle2 className="h-4 w-4 text-emerald-500" /> : <Copy className="h-4 w-4" />}
                    </Button>
                    <pre className="overflow-x-auto rounded-xl border border-border/70 bg-muted/40 p-4 pr-12 font-mono text-xs">
                      {tab.code}
                    </pre>
                  </TabsContent>
                ))}
              </Tabs>
            </CardContent>
          </Card>
        </div>
      </div>
    </div>
  )
}
