This is a [Next.js](https://nextjs.org) project bootstrapped with [`create-next-app`](https://nextjs.org/docs/app/api-reference/cli/create-next-app).

## Local Compose and AWS configuration

The Python services use `pydantic-settings` with the AWS Secrets Manager
source. Local Compose fetches each service's JSON secret using the developer's
AWS profile; secret values are not copied into `.env` files or images.

Authenticate once, then start the stack:

```bash
aws sso login --profile company-stage
AWS_PROFILE=company-stage docker compose up --build
```

Compose mounts `~/.aws` read-only at `/run/aws`. It supplies only non-secret
configuration (service URLs, ports, database host, and paths). The secret IDs
are selectable with `WORKSPACE_SECRET_ID`, `MCP_SECRET_ID`, and
`BRIDGE_SECRET_ID`; they default to the development names used by the stack
(`dev-web-vibe-workspace`, `dev-web-vibe-mcp`, and `dev-web-vibe-bridge`).

The JSON keys in Secrets Manager must match the settings aliases, such as
`WORKSPACE_API_TOKEN`, `SQLITE_MANAGER_API_TOKEN`, and `db_password`. ECS can
inject those same keys as environment variables, which take precedence over
the AWS source.

## Local developer logs

Run the standalone Vercel-style Compose log console in a separate terminal:

```bash
cd dev-panel && npm run dev
```

Open <http://127.0.0.1:3001>. See [the dev panel notes](docs/local-compose-logs.md)
for service filtering, stream behavior, and local configuration.

## Getting Started

First, run the development server:

```bash
npm run dev
# or
yarn dev
# or
pnpm dev
# or
bun dev
```

Open [http://localhost:3000](http://localhost:3000) with your browser to see the result.

You can start editing the page by modifying `app/page.tsx`. The page auto-updates as you edit the file.

This project uses [`next/font`](https://nextjs.org/docs/app/building-your-application/optimizing/fonts) to automatically optimize and load [Geist](https://vercel.com/font), a new font family for Vercel.

## Learn More

To learn more about Next.js, take a look at the following resources:

- [Next.js Documentation](https://nextjs.org/docs) - learn about Next.js features and API.
- [Learn Next.js](https://nextjs.org/learn) - an interactive Next.js tutorial.

You can check out [the Next.js GitHub repository](https://github.com/vercel/next.js) - your feedback and contributions are welcome!

## Deploy on Vercel

The easiest way to deploy your Next.js app is to use the [Vercel Platform](https://vercel.com/new?utm_medium=default-template&filter=next.js&utm_source=create-next-app&utm_campaign=create-next-app-readme) from the creators of Next.js.

Check out our [Next.js deployment documentation](https://nextjs.org/docs/app/building-your-application/deploying) for more details.
