"use client"

import { Clock } from "lucide-react"

import { MCP_CONNECTOR_NAME, MCP_SERVER_URL } from "@/lib/mcp"
import { CopyField } from "@/components/account/copy-field"
import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from "@/components/ui/card"
import {
  Empty,
  EmptyDescription,
  EmptyHeader,
  EmptyMedia,
  EmptyTitle,
} from "@/components/ui/empty"
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs"

/** The steps the Claude clip walks through, spelled out for anyone who cannot watch it. */
const CLAUDE_STEPS = [
  "Open Claude and go to Settings → Connectors.",
  "Choose Add → Add custom connector.",
  "Paste the connector name and MCP server URL from above.",
  "Select Continue, then sign in with your Forkling account when prompted.",
]

const CHATGPT_STEPS = [
  "Open ChatGPT and go to Settings → Connectors.",
  "Choose Create, or Add custom connector, depending on your plan.",
  "Paste the connector name and MCP server URL from above, then authorise access.",
]

/**
 * The account area's onboarding page. New users land on an empty Apps grid with
 * no way to know that connecting the MCP server is the first step, so this
 * pairs the two values they need to paste with a walkthrough of where to paste
 * them.
 */
export function StartHere() {
  return (
    <>
      <Card>
        <CardHeader>
          <CardTitle>Connect Forkling to your agent</CardTitle>
          <CardDescription>
            Connected Forkling to let your agent build,
            edit and publish your apps.
          </CardDescription>
        </CardHeader>
        <CardContent className="flex flex-col gap-4">
          <CopyField label="Connector name" value={MCP_CONNECTOR_NAME} />
          <CopyField
            label="MCP server URL"
            value={MCP_SERVER_URL}
            description="The HTTPS address your agent sends MCP requests to."
          />
        </CardContent>
      </Card>

      <Card>
        <CardHeader>
          <CardTitle>Walkthrough</CardTitle>
          <CardDescription>Follow along in the agent you use.</CardDescription>
        </CardHeader>
        <CardContent>
          <Tabs defaultValue="claude" className="gap-4">
            <TabsList variant="line">
              <TabsTrigger value="claude">Claude</TabsTrigger>
              <TabsTrigger value="chatgpt">ChatGPT</TabsTrigger>
            </TabsList>

            <TabsContent value="claude" className="flex flex-col gap-3">
              {/* Silent screen recording, so it loops muted rather than asking for a play. */}
              <video
                autoPlay
                muted
                loop
                playsInline
                controls
                preload="metadata"
                poster="/onboarding/connect-claude.jpg"
                aria-label="Adding Forkling as a custom connector in Claude"
                className="w-full border border-border bg-muted"
              >
                <source src="/onboarding/connect-claude.webm" type="video/webm" />
                <source src="/onboarding/connect-claude.mp4" type="video/mp4" />
              </video>
              <StepList steps={CLAUDE_STEPS}  />
            </TabsContent>

            <TabsContent value="chatgpt" className="flex flex-col gap-4">
              <Empty className="py-6">
                <EmptyHeader>
                  <EmptyMedia variant="icon">
                    <Clock />
                  </EmptyMedia>
                  <EmptyTitle>Walkthrough coming soon</EmptyTitle>
                  <EmptyDescription>
                    The ChatGPT recording is not ready yet. The steps below use the same
                    connector name and URL as above.
                  </EmptyDescription>
                </EmptyHeader>
              </Empty>
              <StepList steps={CHATGPT_STEPS} />
            </TabsContent>
          </Tabs>
        </CardContent>
      </Card>
    </>
  )
}

function StepList({ steps, caption }: { steps: readonly string[]; caption?: string }) {
  return (
    <div className="flex flex-col gap-2">
      <ol className="flex list-decimal flex-col gap-1 pl-4 text-xs/relaxed text-muted-foreground">
        {steps.map((step) => (
          <li key={step}>{step}</li>
        ))}
      </ol>
      {caption ? <p className="text-xs text-muted-foreground">{caption}</p> : null}
    </div>
  )
}
