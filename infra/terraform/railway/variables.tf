variable "project_name" {
  description = "Railway project name."
  type        = string
  default     = "web-vibe"
}

variable "environment_name" {
  description = "Railway environment name."
  type        = string
  default     = "production"
}

variable "github_repo" {
  description = "GitHub repository in owner/repository form. Railway must be authorised to access it."
  type        = string
}

variable "github_branch" {
  description = "Git branch Railway deploys."
  type        = string
  default     = "main"
}

variable "nginx_subdomain" {
  description = "Globally unique Railway subdomain for published UserApps."
  type        = string
}

variable "mcp_subdomain" {
  description = "Globally unique Railway subdomain for the MCP endpoint."
  type        = string
}

variable "db_host" {
  description = "PostgreSQL hostname, for example the existing RDS endpoint."
  type        = string
}

variable "db_port" {
  description = "PostgreSQL port."
  type        = number
  default     = 5432
}

variable "db_name" {
  description = "PostgreSQL database name."
  type        = string
  default     = "vibesdb"
}

variable "db_user" {
  description = "PostgreSQL username."
  type        = string
  default     = "app"
}

variable "db_password" {
  description = "PostgreSQL password."
  type        = string
  sensitive   = true
}

variable "workspace_api_token" {
  description = "Shared token used by the MCP service to call the workspace service."
  type        = string
  sensitive   = true
}

variable "published_builds_bucket" {
  description = "Existing AWS S3 bucket for published builds."
  type        = string
}

variable "published_builds_prefix" {
  description = "Build-object prefix in the S3 bucket."
  type        = string
  default     = "apps"
}

variable "aws_access_key_id" {
  description = "AWS access key with access to the published-builds bucket."
  type        = string
  sensitive   = true
}

variable "aws_secret_access_key" {
  description = "AWS secret key with access to the published-builds bucket."
  type        = string
  sensitive   = true
}

variable "aws_region" {
  description = "AWS region of the published-builds bucket."
  type        = string
  default     = "ap-southeast-2"
}

variable "smol_target" {
  description = "Smol execution target."
  type        = string
  default     = "cloud"
}

variable "smol_cloud_token" {
  description = "Smol Cloud API token. Required when smol_target is cloud."
  type        = string
  sensitive   = true
}

variable "smol_cloud_url" {
  description = "Optional Smol Cloud API URL override."
  type        = string
  default     = null
  nullable    = true
}

variable "oauth_issuer_url" {
  description = "OIDC issuer URL for MCP bearer-token validation."
  type        = string
}

variable "oauth_jwks_url" {
  description = "OIDC JWKS URL for MCP bearer-token validation."
  type        = string
}

variable "oauth_audience" {
  description = "Optional OIDC audience expected by the MCP server."
  type        = string
  default     = null
  nullable    = true
}

variable "oauth_required_scopes" {
  description = "Space-separated OAuth scopes required for MCP calls."
  type        = string
}
