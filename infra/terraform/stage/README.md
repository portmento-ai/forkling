# Stage ECS infrastructure

This stack provides infrastructure for Workspace and MCP on Fargate, plus Bridge on a dedicated ECS EC2 host, behind one public ALB:

| Service | Responsibility | Exposure |
| --- | --- | --- |
| `workspace` | Source editing, Smol Cloud builds, publishing | Private Cloud Map DNS |
| `mcp` | Public MCP gateway | `/mcp` and `/.well-known/*` |
| `bridge` | Private SQLite query manager | ALB path, bearer-token protected |

`source/` is stored on encrypted Amazon EFS, mounted only by the workspace task.
Successful build files are stored in the private, versioned S3 bucket at
`apps/<app_id>/builds/<revision>/`.

Terraform owns the cluster, networking, ALB, storage, IAM, secrets access, and
image repositories. The **Deploy stage** GitHub Actions workflow owns ECS task
definitions and service deployments: it pushes the `latest` image and asks ECS
to start a new deployment. Keep each service's task definition, environment
variables, and Secrets Manager references current in ECS. The services must
already exist. The `ecs_handoff.tf` removed blocks released the existing ECS
resources from Terraform state without deleting them.

## Runtime configuration

Application settings remain outside Terraform. The deployment workflow looks up
three JSON Secrets Manager secrets by their fixed names:
`stage-web-vibe-workspace`, `stage-web-vibe-mcp`, and `stage-web-vibe-bridge`.

`workspace` secret keys:

```json
{
  "WORKSPACE_API_TOKEN": "...",
  "WORKSPACE_PUBLIC_BASE_URL": "...",
  "SMOL_TARGET": "cloud",
  "SMOL_CLOUD_TOKEN": "smk_...",
  "CLOUDFLARE_ACCOUNT_ID": "...",
  "CLOUDFLARE_API_TOKEN": "...",
  "CLOUDFLARE_WORKERS_SUBDOMAIN": "...",
  "db_user": "...",
  "db_password": "...",
  "db_host": "...",
  "db_port": "5432",
  "db_name": "...",
  "db_sslmode": "require"
}
```

`mcp` secret keys:

```json
{
  "WORKSPACE_API_TOKEN": "...",
  "MCP_OAUTH_ISSUER_URL": "...",
  "MCP_OAUTH_JWKS_URL": "...",
  "MCP_OAUTH_RESOURCE_URL": "https://your-domain/mcp",
  "db_user": "...",
  "db_password": "...",
  "db_host": "...",
  "db_port": "5432",
  "db_name": "..."
}
```

`bridge` also validates browser Clerk tokens and resolves app database access
from the platform database. Its secret therefore includes:

```json
{
  "BRIDGE_API_TOKEN": "...",
  "NEON_API_KEY": "...",
  "BRIDGE_OAUTH_ISSUER_URL": "https://your-clerk-domain",
  "BRIDGE_OAUTH_JWKS_URL": "https://your-clerk-domain/.well-known/jwks.json",
  "BRIDGE_ALLOWED_ORIGINS": "https://app.forkling.dev,https://forkling.dev,https://www.forkling.dev",
  "db_user": "...",
  "db_password": "...",
  "db_host": "...",
  "db_port": "5432",
  "db_name": "...",
  "db_sslmode": "require"
}
```

Set `NEXT_PUBLIC_DATABASE_BRIDGE_URL=https://connect.forkling.dev` in the
webapp build environment. This value is only the public Bridge origin; no
Bridge or database secret is exposed to the browser.

Workspace and MCP receive their PostgreSQL connection settings from their own
Secrets Manager JSON secrets. The database is hosted in Neon, not this Terraform
stack. Restart the ECS services after changing those secret values so new tasks
load them. The workspace and MCP secrets must use the same API token.

## Apply

```bash
cd infra/terraform/stage
terraform init
terraform apply
```

Then run the **Deploy stage** GitHub Actions workflow. The existing GitHub role
needs ECR push permissions and ECS service update permissions for this cluster.

S3 remains private, encrypted, versioned, and accessible only through task IAM
roles. Enable CloudTrail S3 data events and CloudWatch alarms before production.


## Database Bridge

Create the fixed Secrets Manager JSON secret `stage-web-vibe-bridge` before
planning. It needs these keys:

```json
{
  "BRIDGE_API_TOKEN": "a-long-random-shared-token",
  "NEON_API_KEY": "neon-api-key",
  "NEON_REGION_ID": "aws-us-east-2",
  "NEON_ORG_ID": "org-optional"
}
```

Set the same values in the trusted Next.js service, which calls the manager:

```env
SQLITE_MANAGER_URL=https://your-alb-dns-name
BRIDGE_API_TOKEN=a-long-random-shared-token
```

The `bridge` ECS task runs on the dedicated ECS-optimised EC2 instance. It owns
both SQLite and Neon Postgres execution. SQLite files live on a separately
managed encrypted EBS volume. The task is restarted during deployments without
replacing that EBS volume.
