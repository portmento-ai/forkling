# The existing GitHub OIDC role builds images and owns ECS service deployments.
# Terraform owns only these supplemental permissions, not the role itself.
resource "aws_iam_role_policy" "github_ecs_deploy" {
  name = "${local.name}-ecs-deploy"
  role = "GitHubActionsRole"

  policy = jsonencode({
    Version = "2012-10-17"
    Statement = [
      {
        Sid    = "DiscoverStageInfrastructure"
        Effect = "Allow"
        Action = [
          "ec2:DescribeInstances",
          "ec2:DescribeSecurityGroups",
          "ec2:DescribeSubnets",
          "elasticfilesystem:DescribeAccessPoints",
          "elasticfilesystem:DescribeFileSystems",
          "elasticloadbalancing:DescribeTargetGroups",
          "s3:ListAllMyBuckets",
          "servicediscovery:ListServices",
        ]
        Resource = "*"
      },
      {
        Sid      = "DescribeStageSecrets"
        Effect   = "Allow"
        Action   = ["secretsmanager:DescribeSecret"]
        Resource = [data.aws_secretsmanager_secret.workspace_config.arn, data.aws_secretsmanager_secret.mcp_config.arn, data.aws_secretsmanager_secret.bridge_config.arn]
      },
      {
        Sid      = "DescribeStageImages"
        Effect   = "Allow"
        Action   = ["ecr:DescribeImages"]
        Resource = [for repository in aws_ecr_repository.service : repository.arn]
      },
      {
        Sid      = "CreateStageServices"
        Effect   = "Allow"
        Action   = ["ecs:CreateService"]
        Resource = "arn:aws:ecs:${var.aws_region}:${data.aws_caller_identity.current.account_id}:service/${local.name}/*"
      },
    ]
  })
}
