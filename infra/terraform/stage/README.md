# Stage ECS infrastructure

This stack runs three Fargate services behind one public ALB:

| Service | Responsibility | Exposure |
| --- | --- | --- |
| `workspace` | Source editing, Smol Cloud builds, publishing | Private Cloud Map DNS |
| `mcp` | Public MCP gateway | `/mcp` and `/.well-known/*` |
| `nginx` | Serves published UserApps | `/<app_id>/` |
| `bridge` | Private SQLite query manager | ALB path, bearer-token protected |

`source/` is stored on encrypted Amazon EFS, mounted only by the workspace task.
Successful build files are stored in the private, versioned S3 bucket at
`apps/<app_id>/builds/<revision>/`. Activating a build copies it to
`apps/<app_id>/current/`; the Nginx task synchronizes only these current folders
into its document root every five seconds.

The stack intentionally creates ECS services with a desired count of zero. Push
container images through the GitHub Actions workflow after `terraform apply`; it
registers image-pinned task definitions and starts one task for each service.

## Runtime configuration

Application settings remain outside Terraform. Terraform looks up these two JSON
Secrets Manager secrets by their fixed names: `stage-web-vibe-workspace` and
`stage-web-vibe-mcp`.

`workspace` secret keys:

```json
{
  "WORKSPACE_API_TOKEN": "...",
  "SMOL_TARGET": "cloud",
  "SMOL_CLOUD_TOKEN": "smk_..."
}
```

`mcp` secret keys:

```json
{
  "WORKSPACE_API_TOKEN": "...",
  "MCP_OAUTH_ISSUER_URL": "...",
  "MCP_OAUTH_JWKS_URL": "...",
  "MCP_OAUTH_RESOURCE_URL": "https://your-domain/mcp",
  "MCP_WEBAPP_URL": "https://your-domain",
  "MCP_OAUTH_REQUIRED_SCOPES": "workspace:access"
}
```

RDS creates and manages the master password in its own Secrets Manager secret.
Both ECS containers receive the database username, password, host, and port from
that secret. RDS rotates it every seven days by default. The service uses normal
PostgreSQL password authentication; IAM database authentication is not enabled.
Restart the ECS services after a rotation so newly created database connections
use the current secret value. The workspace and MCP secrets must use the same API
token.

## Apply

```bash
cd infra/terraform/stage
cp terraform.tfvars.example terraform.tfvars
terraform init
terraform apply
```

Then run the **Deploy stage** GitHub Actions workflow. The existing GitHub role
needs ECR push permissions for the three repositories and ECS task-definition
registration/update permissions for this cluster.

The RDS instance remains publicly accessible temporarily because
`db_public_cidrs` defaults to `0.0.0.0/0`. Restrict that list before production.
S3 remains private, encrypted, versioned, and accessible only through task IAM
roles. Enable CloudTrail S3 data events and CloudWatch alarms before production.


## Database Bridge

Create the fixed Secrets Manager JSON secret `stage-web-vibe-bridge` before
planning. It needs these keys:

```json
{
  "SQLITE_MANAGER_API_TOKEN": "a-long-random-shared-token",
  "NEON_API_KEY": "neon-api-key",
  "NEON_REGION_ID": "aws-us-east-2",
  "NEON_ORG_ID": "org-optional"
}
```

Set the same values in the trusted Next.js service, which calls the manager:

```env
SQLITE_MANAGER_URL=https://your-alb-dns-name
SQLITE_MANAGER_API_TOKEN=a-long-random-shared-token
```

The `bridge` ECS task runs on the dedicated ECS-optimised EC2 instance. It owns
both SQLite and Neon Postgres execution. SQLite files live on a separately
managed encrypted EBS volume. The task is restarted during deployments without
replacing that EBS volume.
