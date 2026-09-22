"use client"

import * as React from "react"
import { Copy, Mail, RotateCcw, Trash2 } from "lucide-react"

import { Badge } from "@/components/ui/badge"
import { Button } from "@/components/ui/button"
import { Card, CardContent, CardDescription, CardFooter, CardHeader, CardTitle } from "@/components/ui/card"
import { Input } from "@/components/ui/input"

type Invitation = { id: string; email: string | null; role: "editor"; status: "pending" | "accepted" | "revoked" | "expired"; expiresAt: string; createdAt: string }

type Props = { appId: string; appName: string }

async function responseJson(response: Response) {
  const payload: unknown = await response.json().catch(() => undefined)
  return payload && typeof payload === "object" ? payload as Record<string, unknown> : {}
}

export function ShareSettings({ appId, appName }: Props) {
  const [email, setEmail] = React.useState("")
  const [invitations, setInvitations] = React.useState<Invitation[]>([])
  const [link, setLink] = React.useState("")
  const [message, setMessage] = React.useState("")
  const [loading, setLoading] = React.useState(true)
  const [submitting, setSubmitting] = React.useState(false)

  const load = React.useCallback(async () => {
    setLoading(true)
    try {
      const response = await fetch(`/api/apps/${appId}/invitations`, { cache: "no-store" })
      const payload = await responseJson(response)
      if (!response.ok) throw new Error(typeof payload.error === "string" ? payload.error : "Invitations could not be loaded")
      setInvitations(Array.isArray(payload.invitations) ? payload.invitations as Invitation[] : [])
      setMessage("")
    } catch (error) {
      setMessage(error instanceof Error ? error.message : "Invitations could not be loaded")
    } finally {
      setLoading(false)
    }
  }, [appId])

  React.useEffect(() => {
    const timer = window.setTimeout(() => { void load() }, 0)
    return () => window.clearTimeout(timer)
  }, [load])

  async function createInvitation(inviteeEmail: string | null) {
    setSubmitting(true)
    try {
      const response = await fetch(`/api/apps/${appId}/invitations`, {
        method: "POST",
        headers: { "Content-Type": "application/json", "X-Forkling-App-Name": appName },
        body: JSON.stringify({ email: inviteeEmail }),
      })
      const payload = await responseJson(response)
      const invitationUrl = typeof payload.invitation_url === "string" ? payload.invitation_url : ""
      if (invitationUrl) setLink(invitationUrl)
      if (!response.ok) throw new Error(typeof payload.error === "string" ? payload.error : "Invitation could not be created")
      setEmail("")
      setMessage(inviteeEmail ? `Invitation sent to ${inviteeEmail}` : "Share link created")
      await load()
    } catch (error) {
      setMessage(error instanceof Error ? error.message : "Invitation could not be created")
    } finally {
      setSubmitting(false)
    }
  }

  async function revoke(invitationId: string) {
    const response = await fetch(`/api/apps/${appId}/invitations/${invitationId}`, { method: "DELETE" })
    const payload = await responseJson(response)
    if (!response.ok) { setMessage(typeof payload.error === "string" ? payload.error : "Invitation could not be revoked"); return }
    setMessage("Invitation revoked")
    await load()
  }

  async function copyLink() {
    if (!link) return;
    await navigator.clipboard.writeText(link)
    setMessage("Link copied")
  }

  return <div className="flex flex-col gap-4">
    <Card>
      <CardHeader><CardTitle>Invite collaborators</CardTitle><CardDescription>Collaborators can use the app. Personal apps keep each person’s SQLite data private; collaborative apps use one shared database.</CardDescription></CardHeader>
      <CardContent className="flex flex-col gap-2">
        <Input type="email" value={email} onChange={(event) => setEmail(event.target.value)} placeholder="name@example.com" aria-label="Collaborator email" />
        {link ? <div className="flex gap-2"><Input readOnly value={link} aria-label="Latest invitation link" className="font-mono" /><Button variant="outline" size="icon" aria-label="Copy invitation link" onClick={() => void copyLink()}><Copy /></Button></div> : null}
        {message ? <p role="status" className="text-xs text-muted-foreground">{message}</p> : null}
      </CardContent>
      <CardFooter className="gap-2"><Button disabled={submitting || !email.trim()} onClick={() => void createInvitation(email.trim())}><Mail />Send email invite</Button><Button variant="secondary" disabled={submitting} onClick={() => void createInvitation(null)}><Copy />Create share link</Button></CardFooter>
    </Card>
    <Card>
      <CardHeader className="flex-row items-center gap-2 space-y-0"><div className="flex-1"><CardTitle>Invitations</CardTitle><CardDescription>Links expire after seven days and can be used once.</CardDescription></div><Button variant="ghost" size="icon-sm" aria-label="Refresh invitations" onClick={() => void load()}><RotateCcw /></Button></CardHeader>
      <CardContent className="flex flex-col gap-2">{loading ? <p className="text-xs text-muted-foreground">Loading invitations…</p> : invitations.length ? invitations.map((invitation) => <div key={invitation.id} className="flex items-center gap-2 border-b border-border py-2 last:border-0"><div className="min-w-0 flex-1"><p className="truncate text-xs font-medium">{invitation.email ?? "Anyone with this link"}</p><p className="text-xs text-muted-foreground">Expires {new Date(invitation.expiresAt).toLocaleDateString()}</p></div><Badge variant={invitation.status === "pending" ? "secondary" : "outline"}>{invitation.status}</Badge>{invitation.status === "pending" ? <Button variant="ghost" size="icon-sm" aria-label="Revoke invitation" onClick={() => void revoke(invitation.id)}><Trash2 /></Button> : null}</div>) : <p className="text-xs text-muted-foreground">No invitations yet.</p>}</CardContent>
    </Card>
  </div>
}
