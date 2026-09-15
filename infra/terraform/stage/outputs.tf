output "alb_url" {
  value = "http://${aws_lb.main.dns_name}"
}
output "mcp_url" {
  value = "http://${aws_lb.main.dns_name}/mcp"
}
output "rds_endpoint" {
  value = aws_db_instance.postgres.address
}
output "rds_master_secret_arn" {
  value     = aws_db_instance.postgres.master_user_secret[0].secret_arn
  sensitive = true
}
output "published_builds_bucket" {
  value = aws_s3_bucket.published_builds.bucket
}
output "workspace_efs_id" {
  value = aws_efs_file_system.workspace.id
}
output "ecs_cluster_name" {
  value = aws_ecs_cluster.main.name
}
output "ecr_repositories" {
  value = { for name, repository in aws_ecr_repository.service : name => repository.repository_url }
}
