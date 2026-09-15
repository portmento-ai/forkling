# Railway deployment

This provisions one Railway project with three services:

- `workspace`: API, migrations, build orchestration, and a persistent volume at `/var/lib/platform/projects`.
- `mcp`: authenticated public MCP endpoint at `/mcp`.
- `nginx`: public published-app origin. It syncs `apps/*/current/*` from the configured S3 bucket.

The existing PostgreSQL database and AWS S3 bucket remain external inputs. This avoids recreating or moving existing data.

## Prerequisites

1. Create and push the GitHub repository, then authorise Railway's GitHub integration to read it.
2. Create a Railway API token and export it:

   ```bash
   export RAILWAY_TOKEN=...
   ```

3. Create an AWS access key limited to the published-build bucket. Workspace needs object read/write/delete beneath `apps/`; nginx needs list and read access beneath `apps/*/current/`.
4. Allow Railway egress to reach the existing public PostgreSQL endpoint.

## Apply

```bash
cd infra/terraform/railway
cp terraform.tfvars.example terraform.tfvars
terraform init
terraform plan
terraform apply
```

Provide secrets outside version control:

```bash
export TF_VAR_db_password=...
export TF_VAR_workspace_api_token=...
export TF_VAR_aws_access_key_id=...
export TF_VAR_aws_secret_access_key=...
export TF_VAR_smol_cloud_token=...
```

`terraform.tfvars` and Terraform state are ignored. State contains Railway variable values, so use an encrypted remote backend before sharing or automating this stack.

Railway gets the Dockerfile path through `RAILWAY_DOCKERFILE_PATH`, allowing each existing Dockerfile to build from the repository root. No application source changes are required.
