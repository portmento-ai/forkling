"use client"

import * as React from "react"
import { useClerk, useUser } from "@clerk/nextjs"

import { Button } from "@/components/ui/button"
import {
  Card,
  CardContent,
  CardDescription,
  CardFooter,
  CardHeader,
  CardTitle,
} from "@/components/ui/card"
import {
  Field,
  FieldDescription,
  FieldGroup,
  FieldLabel,
} from "@/components/ui/field"
import { Input } from "@/components/ui/input"
import { Skeleton } from "@/components/ui/skeleton"

/**
 * The Account panel's Profile tab.
 *
 * Everything editable lives in Clerk's own account modal — name, email with its
 * verification flow, password, connected accounts, active devices and account
 * deletion — so none of those flows are reimplemented here. This tab shows the
 * current identity and opens that modal.
 *
 * Clerk stays the source of truth; `ProfileMirror` copies name and email onto
 * the platform `user` row so the workspace service keeps seeing current values.
 */
export function ProfileSettings() {
  const { isLoaded, user } = useUser()
  const { openUserProfile, signOut } = useClerk()

  if (!isLoaded) return <ProfileSkeleton />

  if (!user) {
    return (
      <Card>
        <CardHeader>
          <CardTitle>Profile</CardTitle>
          <CardDescription>Sign in to manage your account.</CardDescription>
        </CardHeader>
      </Card>
    )
  }

  return (
    <>
      <ProfileMirror />
      <Card>
        <CardHeader>
          <CardTitle>Profile</CardTitle>
          <CardDescription>
            Your name, email, password and connected accounts are managed in your
            Clerk account.
          </CardDescription>
        </CardHeader>
        <CardContent>
          <FieldGroup>
            <Field>
              <FieldLabel htmlFor="profile-name">Name</FieldLabel>
              <Input
                id="profile-name"
                readOnly
                value={user.fullName ?? ""}
                placeholder="No name set"
                className="text-muted-foreground"
              />
            </Field>
            <Field>
              <FieldLabel htmlFor="profile-email">Email</FieldLabel>
              <Input
                id="profile-email"
                readOnly
                value={user.primaryEmailAddress?.emailAddress ?? ""}
                className="font-mono text-muted-foreground"
              />
              <FieldDescription>
                Verified by Clerk. Change it from Manage account.
              </FieldDescription>
            </Field>
          </FieldGroup>
        </CardContent>
        <CardFooter className="gap-2">
          <Button variant="secondary" onClick={() => openUserProfile()}>
            Manage account
          </Button>
          <Button
            variant="outline"
            onClick={() => void signOut({ redirectUrl: "/" })}
          >
            Sign out
          </Button>
        </CardFooter>
      </Card>
    </>
  )
}

function ProfileSkeleton() {
  return (
    <Card>
      <CardHeader>
        <Skeleton className="h-4 w-28" />
      </CardHeader>
      <CardContent className="flex flex-col gap-4">
        <Skeleton className="h-9 w-full" />
        <Skeleton className="h-9 w-full" />
      </CardContent>
    </Card>
  )
}

/**
 * Push Clerk's current name and email onto the platform `user` row whenever they
 * change. Clerk's modal writes to Clerk only, so this is what keeps the local
 * copy that `appDatabaseContext` and the workspace service read in step.
 *
 * Renders nothing. A failure is logged and left alone: the authoritative write
 * already succeeded in Clerk, and the next change retries.
 */
function ProfileMirror() {
  const { isLoaded, user } = useUser()
  const name = user?.fullName ?? user?.firstName ?? ""
  const email = user?.primaryEmailAddress?.emailAddress ?? ""
  const mirrored = React.useRef<string>(undefined)

  React.useEffect(() => {
    if (!isLoaded || !name || !email) return
    const key = `${name} <${email}>`
    if (mirrored.current === key) return
    mirrored.current = key

    const controller = new AbortController()
    fetch("/api/account/profile", {
      method: "PUT",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ name, email }),
      signal: controller.signal,
    })
      .then((response) => {
        if (response.ok) return
        // Let the next change try again rather than pinning a failed state.
        mirrored.current = undefined
        console.warn("Profile mirror failed", { status: response.status })
      })
      .catch((error) => {
        if (controller.signal.aborted) return
        mirrored.current = undefined
        console.warn("Profile mirror failed", error)
      })

    return () => controller.abort()
  }, [isLoaded, name, email])

  return null
}
