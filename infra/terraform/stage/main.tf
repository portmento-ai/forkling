data "aws_availability_zones" "available" { state = "available" }
data "aws_caller_identity" "current" {}
data "aws_secretsmanager_secret" "workspace_config" {
  name = "stage-web-vibe-workspace"
}
data "aws_secretsmanager_secret" "mcp_config" {
  name = "stage-web-vibe-mcp"
}

locals {
  name                = "stage-web-vibe"
  azs                 = slice(data.aws_availability_zones.available.names, 0, 2)
  tags                = { Project = "web-vibe", Environment = "stage" }
  mcp_certificate_arn = "arn:aws:acm:ap-southeast-2:547279162771:certificate/a7c3a57e-668a-4009-8cd0-ccf8a9fa8620"
}

resource "aws_vpc" "main" {
  cidr_block           = var.vpc_cidr
  enable_dns_support   = true
  enable_dns_hostnames = true
  tags                 = merge(local.tags, { Name = "${local.name}-vpc" })
}

resource "aws_internet_gateway" "main" { vpc_id = aws_vpc.main.id }

resource "aws_subnet" "public" {
  for_each                = toset(local.azs)
  vpc_id                  = aws_vpc.main.id
  availability_zone       = each.value
  cidr_block              = cidrsubnet(var.vpc_cidr, 8, index(local.azs, each.value) + 1)
  map_public_ip_on_launch = true
  tags                    = merge(local.tags, { Name = "${local.name}-public-${each.value}" })
}

resource "aws_route_table" "public" {
  vpc_id = aws_vpc.main.id
  route {
    cidr_block = "0.0.0.0/0"
    gateway_id = aws_internet_gateway.main.id
  }
}

resource "aws_route_table_association" "public" {
  for_each       = aws_subnet.public
  subnet_id      = each.value.id
  route_table_id = aws_route_table.public.id
}

resource "aws_security_group" "alb" {
  name   = "${local.name}-alb"
  vpc_id = aws_vpc.main.id
  ingress {
    from_port   = 80
    to_port     = 80
    protocol    = "tcp"
    cidr_blocks = ["0.0.0.0/0"]
  }
  ingress {
    from_port   = 443
    to_port     = 443
    protocol    = "tcp"
    cidr_blocks = ["0.0.0.0/0"]
  }
  egress {
    from_port   = 0
    to_port     = 0
    protocol    = "-1"
    cidr_blocks = ["0.0.0.0/0"]
  }
}

resource "aws_security_group" "tasks" {
  name   = "${local.name}-tasks"
  vpc_id = aws_vpc.main.id
  ingress {
    from_port = 8004
    to_port   = 8004
    protocol  = "tcp"
    self      = true
  }
  ingress {
    from_port       = 8001
    to_port         = 8001
    protocol        = "tcp"
    security_groups = [aws_security_group.alb.id]
  }
  ingress {
    from_port       = 8080
    to_port         = 8080
    protocol        = "tcp"
    security_groups = [aws_security_group.alb.id]
  }
  egress {
    from_port   = 0
    to_port     = 0
    protocol    = "-1"
    cidr_blocks = ["0.0.0.0/0"]
  }
}

resource "aws_security_group" "efs" {
  name   = "${local.name}-efs"
  vpc_id = aws_vpc.main.id
  ingress {
    from_port       = 2049
    to_port         = 2049
    protocol        = "tcp"
    security_groups = [aws_security_group.tasks.id]
  }
}

resource "aws_security_group" "rds" {
  name   = "${local.name}-rds"
  vpc_id = aws_vpc.main.id
  ingress {
    from_port       = 5432
    to_port         = 5432
    protocol        = "tcp"
    security_groups = [aws_security_group.tasks.id]
  }
  ingress {
    from_port   = 5432
    to_port     = 5432
    protocol    = "tcp"
    cidr_blocks = var.db_public_cidrs
  }
}

resource "aws_db_subnet_group" "main" {
  name       = "${local.name}-rds"
  subnet_ids = values(aws_subnet.public)[*].id
}

resource "aws_db_instance" "postgres" {
  identifier                          = local.name
  allocated_storage                   = 20
  max_allocated_storage               = 100
  storage_type                        = "gp3"
  engine                              = "postgres"
  engine_version                      = "16"
  instance_class                      = "db.t3.micro"
  db_name                             = var.db_name
  username                            = var.db_username
  manage_master_user_password         = true
  iam_database_authentication_enabled = false
  publicly_accessible                 = true
  db_subnet_group_name                = aws_db_subnet_group.main.name
  vpc_security_group_ids              = [aws_security_group.rds.id]
  backup_retention_period             = 7
  deletion_protection                 = false
  skip_final_snapshot                 = true
  tags                                = local.tags
}

resource "aws_efs_file_system" "workspace" {
  encrypted = true
  tags      = merge(local.tags, { Name = "${local.name}-workspace" })
}

resource "aws_efs_mount_target" "workspace" {
  for_each        = aws_subnet.public
  file_system_id  = aws_efs_file_system.workspace.id
  subnet_id       = each.value.id
  security_groups = [aws_security_group.efs.id]
}

resource "aws_efs_access_point" "workspace" {
  file_system_id = aws_efs_file_system.workspace.id
  posix_user {
    uid = 10001
    gid = 10001
  }
  root_directory {
    path = "/projects"
    creation_info {
      owner_gid   = 10001
      owner_uid   = 10001
      permissions = "0750"
    }
  }
}

resource "aws_s3_bucket" "published_builds" {
  bucket_prefix = "stage-web-vibe-builds-"
  force_destroy = true
  tags          = local.tags
}
resource "aws_s3_bucket_public_access_block" "published_builds" {
  bucket                  = aws_s3_bucket.published_builds.id
  block_public_acls       = true
  block_public_policy     = true
  ignore_public_acls      = true
  restrict_public_buckets = true
}
resource "aws_s3_bucket_versioning" "published_builds" {
  bucket = aws_s3_bucket.published_builds.id
  versioning_configuration {
    status = "Enabled"
  }
}
resource "aws_s3_bucket_server_side_encryption_configuration" "published_builds" {
  bucket = aws_s3_bucket.published_builds.id
  rule {
    apply_server_side_encryption_by_default {
      sse_algorithm = "AES256"
    }
  }
}

resource "aws_ecr_repository" "service" {
  for_each             = toset(["workspace", "mcp", "nginx", "bridge"])
  name                 = "${local.name}-${each.value}"
  image_tag_mutability = "IMMUTABLE"
  image_scanning_configuration {
    scan_on_push = true
  }
  encryption_configuration {
    encryption_type = "AES256"
  }
}

resource "aws_cloudwatch_log_group" "service" {
  for_each          = toset(["workspace", "mcp", "nginx", "bridge"])
  name              = "/ecs/${local.name}-${each.value}"
  retention_in_days = 14
}

resource "aws_ecs_cluster" "main" { name = local.name }

resource "aws_service_discovery_private_dns_namespace" "main" {
  name = "${local.name}.local"
  vpc  = aws_vpc.main.id
}
resource "aws_service_discovery_service" "workspace" {
  name = "workspace"
  dns_config {
    namespace_id = aws_service_discovery_private_dns_namespace.main.id
    dns_records {
      ttl  = 10
      type = "A"
    }
    routing_policy = "MULTIVALUE"
  }
}

resource "aws_iam_role" "execution" {
  name               = "${local.name}-ecs-execution"
  assume_role_policy = jsonencode({ Version = "2012-10-17", Statement = [{ Effect = "Allow", Principal = { Service = "ecs-tasks.amazonaws.com" }, Action = "sts:AssumeRole" }] })
}
resource "aws_iam_role_policy_attachment" "execution" {
  role       = aws_iam_role.execution.name
  policy_arn = "arn:aws:iam::aws:policy/service-role/AmazonECSTaskExecutionRolePolicy"
}
resource "aws_iam_role_policy" "execution_secrets" {
  name   = "read-config-secrets"
  role   = aws_iam_role.execution.id
  policy = jsonencode({ Version = "2012-10-17", Statement = [{ Effect = "Allow", Action = ["secretsmanager:GetSecretValue"], Resource = [data.aws_secretsmanager_secret.workspace_config.arn, data.aws_secretsmanager_secret.mcp_config.arn, data.aws_secretsmanager_secret.bridge_config.arn] }] })
}

resource "aws_iam_role" "workspace_task" {
  name               = "${local.name}-workspace-task"
  assume_role_policy = jsonencode({ Version = "2012-10-17", Statement = [{ Effect = "Allow", Principal = { Service = "ecs-tasks.amazonaws.com" }, Action = "sts:AssumeRole" }] })
}
resource "aws_iam_role_policy" "workspace_task" {
  name   = "published-builds"
  role   = aws_iam_role.workspace_task.id
  policy = jsonencode({ Version = "2012-10-17", Statement = [{ Effect = "Allow", Action = ["s3:GetObject", "s3:PutObject", "s3:DeleteObject"], Resource = "${aws_s3_bucket.published_builds.arn}/apps/*" }, { Effect = "Allow", Action = ["s3:ListBucket"], Resource = aws_s3_bucket.published_builds.arn, Condition = { StringLike = { "s3:prefix" = ["apps/*"] } } }] })
}
resource "aws_iam_role" "nginx_task" {
  name               = "${local.name}-nginx-task"
  assume_role_policy = jsonencode({ Version = "2012-10-17", Statement = [{ Effect = "Allow", Principal = { Service = "ecs-tasks.amazonaws.com" }, Action = "sts:AssumeRole" }] })
}
resource "aws_iam_role_policy" "nginx_task" {
  name   = "read-current-builds"
  role   = aws_iam_role.nginx_task.id
  policy = jsonencode({ Version = "2012-10-17", Statement = [{ Effect = "Allow", Action = ["s3:GetObject"], Resource = "${aws_s3_bucket.published_builds.arn}/apps/*/current/*" }, { Effect = "Allow", Action = ["s3:ListBucket"], Resource = aws_s3_bucket.published_builds.arn, Condition = { StringLike = { "s3:prefix" = ["apps/*"] } } }] })
}
resource "aws_iam_role" "mcp_task" {
  name               = "${local.name}-mcp-task"
  assume_role_policy = jsonencode({ Version = "2012-10-17", Statement = [{ Effect = "Allow", Principal = { Service = "ecs-tasks.amazonaws.com" }, Action = "sts:AssumeRole" }] })
}

resource "aws_lb" "main" {
  name               = local.name
  internal           = false
  load_balancer_type = "application"
  security_groups    = [aws_security_group.alb.id]
  subnets            = values(aws_subnet.public)[*].id
}
resource "aws_lb_target_group" "nginx" {
  name        = "${local.name}-nginx"
  port        = 8080
  protocol    = "HTTP"
  target_type = "ip"
  vpc_id      = aws_vpc.main.id
  health_check {
    path    = "/health"
    matcher = "200"
  }
}
resource "aws_lb_target_group" "mcp" {
  name        = "${local.name}-mcp"
  port        = 8001
  protocol    = "HTTP"
  target_type = "ip"
  vpc_id      = aws_vpc.main.id
  health_check {
    path    = "/mcp"
    matcher = "401"
  }
}
resource "aws_lb_listener" "http" {
  load_balancer_arn = aws_lb.main.arn
  port              = 80
  protocol          = "HTTP"
  default_action {
    type             = "forward"
    target_group_arn = aws_lb_target_group.nginx.arn
  }
}
resource "aws_lb_listener" "https" {
  load_balancer_arn = aws_lb.main.arn
  port              = 443
  protocol          = "HTTPS"
  ssl_policy        = "ELBSecurityPolicy-TLS13-1-2-2021-06"
  certificate_arn   = local.mcp_certificate_arn
  default_action {
    type             = "forward"
    target_group_arn = aws_lb_target_group.nginx.arn
  }
}
resource "aws_lb_listener_rule" "mcp" {
  listener_arn = aws_lb_listener.http.arn
  priority     = 10
  action {
    type             = "forward"
    target_group_arn = aws_lb_target_group.mcp.arn
  }
  condition {
    path_pattern {
      values = ["/mcp", "/mcp/*", "/.well-known/*"]
    }
  }
}
resource "aws_lb_listener_rule" "mcp_https" {
  listener_arn = aws_lb_listener.https.arn
  priority     = 10
  action {
    type             = "forward"
    target_group_arn = aws_lb_target_group.mcp.arn
  }
  condition {
    path_pattern {
      values = ["/mcp", "/mcp/*", "/.well-known/*"]
    }
  }
}

resource "aws_ecs_task_definition" "workspace" {
  family                   = "${local.name}-workspace"
  requires_compatibilities = ["FARGATE"]
  network_mode             = "awsvpc"
  cpu                      = 1024
  memory                   = 2048
  execution_role_arn       = aws_iam_role.execution.arn
  task_role_arn            = aws_iam_role.workspace_task.arn
  runtime_platform {
    operating_system_family = "LINUX"
    cpu_architecture        = "X86_64"
  }
  volume {
    name = "workspace"
    efs_volume_configuration {
      file_system_id     = aws_efs_file_system.workspace.id
      transit_encryption = "ENABLED"
      authorization_config {
        access_point_id = aws_efs_access_point.workspace.id
        iam             = "DISABLED"
      }
    }
  }
  container_definitions = jsonencode([{ name = "workspace", image = "${aws_ecr_repository.service["workspace"].repository_url}:bootstrap", essential = true, portMappings = [{ containerPort = 8004 }], mountPoints = [{ sourceVolume = "workspace", containerPath = "/data/projects" }], environment = [{ name = "WORKSPACE_ROOT", value = "/data/projects" }, { name = "WORKSPACE_PUBLISH_DESTINATION", value = "cloudflare" }, { name = "WORKSPACE_PUBLISHED_BUILDS_BUCKET", value = aws_s3_bucket.published_builds.bucket }, { name = "WORKSPACE_PUBLISHED_BUILDS_PREFIX", value = "apps" }, { name = "BRIDGE_URL", value = "http://${aws_instance.bridge.private_ip}:8010" }], secrets = concat([for key in ["WORKSPACE_API_TOKEN", "WORKSPACE_PUBLIC_BASE_URL", "SMOL_TARGET", "SMOL_CLOUD_TOKEN", "CLOUDFLARE_ACCOUNT_ID", "CLOUDFLARE_API_TOKEN", "CLOUDFLARE_WORKERS_SUBDOMAIN", "db_user", "db_password", "db_host", "db_port", "db_name"] : { name = key, valueFrom = "${data.aws_secretsmanager_secret.workspace_config.arn}:${key}::" }], [{ name = "BRIDGE_API_TOKEN", valueFrom = "${data.aws_secretsmanager_secret.bridge_config.arn}:SQLITE_MANAGER_API_TOKEN::" }]), logConfiguration = { logDriver = "awslogs", options = { awslogs-group = aws_cloudwatch_log_group.service["workspace"].name, awslogs-region = var.aws_region, awslogs-stream-prefix = "ecs" } } }])
}

resource "aws_ecs_task_definition" "mcp" {
  family                   = "${local.name}-mcp"
  requires_compatibilities = ["FARGATE"]
  network_mode             = "awsvpc"
  cpu                      = 512
  memory                   = 1024
  execution_role_arn       = aws_iam_role.execution.arn
  task_role_arn            = aws_iam_role.mcp_task.arn
  runtime_platform {
    operating_system_family = "LINUX"
    cpu_architecture        = "X86_64"
  }
  container_definitions = jsonencode([{ name = "mcp", image = "${aws_ecr_repository.service["mcp"].repository_url}:bootstrap", essential = true, portMappings = [{ containerPort = 8001 }], environment = [{ name = "MCP_HOST", value = "0.0.0.0" }, { name = "MCP_PORT", value = "8001" }, { name = "MCP_WORKSPACE_URL", value = "http://workspace.${local.name}.local:8004" }, { name = "MCP_SQLITE_MANAGER_URL", value = "http://${aws_instance.bridge.private_ip}:8010" }], secrets = concat([for key in ["WORKSPACE_API_TOKEN", "MCP_WEBAPP_URL", "MCP_OAUTH_ISSUER_URL", "MCP_OAUTH_JWKS_URL", "MCP_OAUTH_RESOURCE_URL", "MCP_OAUTH_REQUIRED_SCOPES", "db_user", "db_password", "db_host", "db_port", "db_name"] : { name = key, valueFrom = "${data.aws_secretsmanager_secret.mcp_config.arn}:${key}::" }], [{ name = "SQLITE_MANAGER_API_TOKEN", valueFrom = "${data.aws_secretsmanager_secret.bridge_config.arn}:SQLITE_MANAGER_API_TOKEN::" }]), logConfiguration = { logDriver = "awslogs", options = { awslogs-group = aws_cloudwatch_log_group.service["mcp"].name, awslogs-region = var.aws_region, awslogs-stream-prefix = "ecs" } } }])
}

resource "aws_ecs_task_definition" "nginx" {
  family                   = "${local.name}-nginx"
  requires_compatibilities = ["FARGATE"]
  network_mode             = "awsvpc"
  cpu                      = 256
  memory                   = 512
  execution_role_arn       = aws_iam_role.execution.arn
  task_role_arn            = aws_iam_role.nginx_task.arn
  runtime_platform {
    operating_system_family = "LINUX"
    cpu_architecture        = "X86_64"
  }
  container_definitions = jsonencode([{ name = "nginx", image = "${aws_ecr_repository.service["nginx"].repository_url}:bootstrap", essential = true, portMappings = [{ containerPort = 8080 }], environment = [{ name = "PUBLISHED_BUILDS_BUCKET", value = aws_s3_bucket.published_builds.bucket }, { name = "PUBLISHED_BUILDS_PREFIX", value = "apps" }], logConfiguration = { logDriver = "awslogs", options = { awslogs-group = aws_cloudwatch_log_group.service["nginx"].name, awslogs-region = var.aws_region, awslogs-stream-prefix = "ecs" } } }])
}

resource "aws_ecs_service" "workspace" {
  name             = "workspace"
  cluster          = aws_ecs_cluster.main.id
  task_definition  = aws_ecs_task_definition.workspace.arn
  desired_count    = 0
  launch_type      = "FARGATE"
  platform_version = "1.4.0"
  network_configuration {
    subnets          = values(aws_subnet.public)[*].id
    security_groups  = [aws_security_group.tasks.id]
    assign_public_ip = true
  }
  service_registries {
    registry_arn = aws_service_discovery_service.workspace.arn
  }
  deployment_circuit_breaker {
    enable   = true
    rollback = true
  }
  lifecycle {
    ignore_changes = [task_definition, desired_count]
  }
}
resource "aws_ecs_service" "mcp" {
  name             = "mcp"
  cluster          = aws_ecs_cluster.main.id
  task_definition  = aws_ecs_task_definition.mcp.arn
  desired_count    = 0
  launch_type      = "FARGATE"
  platform_version = "1.4.0"
  network_configuration {
    subnets          = values(aws_subnet.public)[*].id
    security_groups  = [aws_security_group.tasks.id]
    assign_public_ip = true
  }
  load_balancer {
    target_group_arn = aws_lb_target_group.mcp.arn
    container_name   = "mcp"
    container_port   = 8001
  }
  deployment_circuit_breaker {
    enable   = true
    rollback = true
  }
  lifecycle {
    ignore_changes = [task_definition, desired_count]
  }
}
resource "aws_ecs_service" "nginx" {
  name             = "nginx"
  cluster          = aws_ecs_cluster.main.id
  task_definition  = aws_ecs_task_definition.nginx.arn
  desired_count    = 0
  launch_type      = "FARGATE"
  platform_version = "1.4.0"
  network_configuration {
    subnets          = values(aws_subnet.public)[*].id
    security_groups  = [aws_security_group.tasks.id]
    assign_public_ip = true
  }
  load_balancer {
    target_group_arn = aws_lb_target_group.nginx.arn
    container_name   = "nginx"
    container_port   = 8080
  }
  deployment_circuit_breaker {
    enable   = true
    rollback = true
  }
  lifecycle {
    ignore_changes = [task_definition, desired_count]
  }
}
