locals {
  environment_id = railway_project.web_vibe.default_environment.id

  aws_s3_variables = {
    AWS_ACCESS_KEY_ID     = var.aws_access_key_id
    AWS_SECRET_ACCESS_KEY = var.aws_secret_access_key
    AWS_DEFAULT_REGION    = var.aws_region
  }

  database_variables = {
    db_host     = var.db_host
    db_port     = tostring(var.db_port)
    db_name     = var.db_name
    db_user     = var.db_user
    db_password = var.db_password
  }
}

resource "railway_project" "web_vibe" {
  name = var.project_name

  default_environment = {
    name = var.environment_name
  }
}

resource "railway_service" "workspace" {
  name               = "workspace"
  project_id         = railway_project.web_vibe.id
  source_repo        = var.github_repo
  source_repo_branch = var.github_branch

  volume = {
    name       = "workspace-projects"
    mount_path = "/var/lib/platform/projects"
  }
}

resource "railway_service" "mcp" {
  name               = "mcp"
  project_id         = railway_project.web_vibe.id
  source_repo        = var.github_repo
  source_repo_branch = var.github_branch
}

resource "railway_service" "nginx" {
  name               = "nginx"
  project_id         = railway_project.web_vibe.id
  source_repo        = var.github_repo
  source_repo_branch = var.github_branch
}

resource "railway_service_domain" "nginx" {
  service_id     = railway_service.nginx.id
  environment_id = local.environment_id
  subdomain      = var.nginx_subdomain
}

resource "railway_service_domain" "mcp" {
  service_id     = railway_service.mcp.id
  environment_id = local.environment_id
  subdomain      = var.mcp_subdomain
}

locals {
  workspace_variables = merge(local.database_variables, local.aws_s3_variables, {
    RAILWAY_DOCKERFILE_PATH           = "workspace/Dockerfile"
    RAILWAY_RUN_UID                   = "0"
    WORKSPACE_API_TOKEN               = var.workspace_api_token
    WORKSPACE_PUBLIC_BASE_URL         = "https://${railway_service_domain.nginx.domain}"
    WORKSPACE_PUBLISHED_BUILDS_BUCKET = var.published_builds_bucket
    WORKSPACE_PUBLISHED_BUILDS_PREFIX = var.published_builds_prefix
    SMOL_TARGET                       = var.smol_target
    SMOL_CLOUD_TOKEN                  = var.smol_cloud_token
    }, var.smol_cloud_url == null ? {} : {
    SMOL_CLOUD_URL = var.smol_cloud_url
  })

  mcp_variables = merge(local.database_variables, {
    RAILWAY_DOCKERFILE_PATH   = "mcp/Dockerfile"
    MCP_HOST                  = "0.0.0.0"
    MCP_PORT                  = "8001"
    MCP_WORKSPACE_URL         = "http://workspace.railway.internal:8004"
    WORKSPACE_API_TOKEN       = var.workspace_api_token
    MCP_OAUTH_ISSUER_URL      = var.oauth_issuer_url
    MCP_OAUTH_JWKS_URL        = var.oauth_jwks_url
    MCP_OAUTH_RESOURCE_URL    = "https://${railway_service_domain.mcp.domain}/mcp"
    MCP_OAUTH_REQUIRED_SCOPES = var.oauth_required_scopes
    }, var.oauth_audience == null ? {} : {
    MCP_OAUTH_AUDIENCE = var.oauth_audience
  })

  nginx_variables = merge(local.aws_s3_variables, {
    RAILWAY_DOCKERFILE_PATH = "nginx/Dockerfile"
    PUBLISHED_BUILDS_BUCKET = var.published_builds_bucket
    PUBLISHED_BUILDS_PREFIX = var.published_builds_prefix
  })
}

resource "railway_variable" "workspace" {
  for_each = local.workspace_variables

  service_id     = railway_service.workspace.id
  environment_id = local.environment_id
  name           = each.key
  value          = each.value
}

resource "railway_variable" "mcp" {
  for_each = local.mcp_variables

  service_id     = railway_service.mcp.id
  environment_id = local.environment_id
  name           = each.key
  value          = each.value
}

resource "railway_variable" "nginx" {
  for_each = local.nginx_variables

  service_id     = railway_service.nginx.id
  environment_id = local.environment_id
  name           = each.key
  value          = each.value
}
