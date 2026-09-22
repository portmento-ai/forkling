import "server-only";

export async function sendInvitationEmail({ email, appName, invitationUrl }: { email: string; appName: string; invitationUrl: string }) {
  const apiKey = process.env.RESEND_API_KEY;
  const from = process.env.RESEND_FROM_EMAIL;
  if (!apiKey || !from) throw new Error("Email invitations are not configured");
  const response = await fetch("https://api.resend.com/emails", {
    method: "POST",
    headers: { Authorization: `Bearer ${apiKey}`, "Content-Type": "application/json" },
    body: JSON.stringify({
      from,
      to: [email],
      subject: `You have been invited to ${appName} on Forkling`,
      text: `You have been invited to collaborate on ${appName}. Open this invitation: ${invitationUrl}`,
    }),
  });
  if (!response.ok) throw new Error("Resend rejected the invitation email");
}
