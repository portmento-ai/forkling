output "project_id" {
  description = "Railway project ID."
  value       = railway_project.web_vibe.id
}

output "workspace_service_id" {
  description = "Workspace service ID."
  value       = railway_service.workspace.id
}

output "mcp_url" {
  description = "Public MCP endpoint."
  value       = "https://${railway_service_domain.mcp.domain}/mcp"
}

output "published_apps_url" {
  description = "Base URL for published UserApps."
  value       = "https://${railway_service_domain.nginx.domain}"
}
