# Forkling

![Forkling — white lettering over a grainy sky and forested mountains](docs/forkling-banner.png)

Forkling is the Google Sheets of software development. 

It takes a new perspective on application development using AI, instead of large multi-tenant apps, make apps as shareable
as a Google sheet.

Instead of complicated apps that try to standard the requirements of many users into one, do the unthinkable, take clones of apps. 
This drastically cuts the burden of data isolation and maximises customisability. 

Auth is centralised at the platform level. The identity of the user then gives each app its own database and integration
access managed by the host platform.

The app then just becomes a description that can be run and used by anyone. 

In this method, the distribution model goes from broadcast to peer-to-peer. We think too many AI app builders imagine
non-tech people becoming software distributors. The future software development will be way more grassroots, divergent
and shareable. 

We think apps should be shared not deployed. 

## Workflow

- Build your app using your agent harness
- Decide if each user gets their own database and what data is shared amongst team members
- Share and fork.

![Trusted platform Bridge flowchart](docs/assets/trusted-platform-bridge-flowchart.png)

## A business example:

In a business context, if an app is used by a teammate, they don't need to worry about putting their credentials into 
yet another app or hope the data is stored safely. 

Contrast this with a user deploying a vercel app using firbase. This is not accessible to ordinary people in the business
that can automate with AI. 

## The Bridge

Apps request data and integration actions through Forkling. The trusted platform checks app membership, selects the
appropriate database, and checks integration approvals. Credentials stay outside generated apps. Users connect accounts
and approve integration access; administrative users operate and configure the platform.

Here, “Bridge” describes the platform boundary: database access lives in the Bridge service, while integration approvals
and execution live in the trusted webapp. Administrative users means platform operators, rather than a separate admin
permissions system. Shared databases are shared by app members; per-user row isolation is not automatically enforced.

## Data Storage:

Databases are stored by the managed by the bridge. 
- To achieve a high degree of isolation, each user of the app gets their own DB (sqlLite).
- The bridge also supports shared Postgres databases (for example for a shared Kanban) 

## Project Goals
- A self-hosted postgres engine 
- A local sandbox for run anything
- Support serverside apps.

## Getting Started

1. An MCP client creates and edits a Vite project through the Workspace service.
2. Workspace builds the project in a disposable microVM and publishes the result. Deployment destinations include
   Cloudflare Workers, S3, and local storage.
3. The Next.js webapp loads the published app in a sandboxed iframe.
4. The app uses `@forkling/sdk` to request database queries and integration actions over a `MessagePort`. Trusted host
   services resolve the user, app, database, and approved integration connection.

Apps that use Forkling databases or integrations currently need to run inside the webapp. Opening a published app URL
directly does not establish the SDK bridge.

## Project status

Forkling is under active development. The security boundary is a core design goal; this README is not a guarantee that
arbitrary generated code is safe to run. Build isolation, browser sandboxing, and backend authorization are separate
boundaries that need to be evaluated together for a deployment.

Local setup currently requires external service configuration. The checked-in Compose file is tied to a development
deployment and is not a turnkey self-hosting configuration. Some service documentation describes earlier implementation
states; check the relevant code when evaluating access enforcement.

## Repository map

| Directory | Purpose |
| --- | --- |
| [`workspace/`](workspace/README.md) | Project files, builds, versions, and publishing |
| [`webapp/`](webapp/README.md) | Next.js host, sandboxed app runtime, sharing, and permission UI |
| [`bridge/`](bridge/README.md) | Database provisioning and query access |
| [`mcp/`](mcp/README.md) | Authenticated MCP gateway for app development tools |
| [`packages/sdk/`](packages/sdk/README.md) | Client SDK for generated apps |
| `packages/correlation/` | Shared request correlation utilities |
| `infra/` | Deployment infrastructure |
| `scripts/` | Integration code generation, scenarios, and acceptance tooling |
| `docs/` | Architecture and operational notes |

## Development setup

You will need Docker with Compose, Python environments for the backend services, and Node.js 22.22.3 or newer for the
webapp. Use the Python requirements files in each service directory.

Before starting services:

1. Configure PostgreSQL and apply the Workspace database migrations as described in the [Workspace
   guide](workspace/README.md).
2. Configure your identity provider (the webapp uses Clerk), matching OIDC issuer/JWKS settings, and the shared
   Workspace and Bridge service tokens. See the [MCP](mcp/README.md), [Bridge](bridge/README.md), and
   [webapp](webapp/README.md) guides.
3. Configure the build runner and publishing destination. Smol Cloud builds require a cloud token; Cloudflare and S3
   publishing require their respective credentials. Collaborative databases additionally require Neon configuration;
   integrations use Composio.
4. Review `docker-compose.yml` and replace its development-specific AWS profile, Secrets Manager references, bucket,
   Cloudflare account, and identity-provider URLs with your own settings. Compose currently loads service configuration
   from AWS Secrets Manager and mounts the host's AWS credential directory read-only.

Once configured, start the backend services from the repository root:

```bash
docker compose up --build
```

Run the webapp separately, with its environment configured:

```bash
cd webapp
npm ci
npm run dev
```

| Service | Default local address with Compose |
| --- | --- |
| Webapp | `http://localhost:3000` |
| MCP | `http://localhost:8001/mcp` |
| Workspace | `http://localhost:8004` |
| Bridge | `http://localhost:8010` |

The standalone Workspace instructions use port 8000 instead of Compose's 8004. Match your service URLs to the way you
start the stack.

## Contributing

The project is early stages but if you're interested in this vision please reach out to me on linkedin https://www.linkedin.com/in/ashman-kumar/

Bug reports and focused improvements are welcome. Include reproduction steps and the affected service when reporting a
bug. For code changes, describe the resulting behavior, any configuration or migration requirements, and the checks you
ran. Keep credentials and private user data out of issues and patches.

## License

Forkling is licensed under the [Apache License 2.0](LICENSE).
