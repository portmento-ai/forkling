variable "aws_region" {
  type    = string
  default = "ap-southeast-2"
}
variable "aws_profile" {
  description = "Local AWS CLI profile used by Terraform. CI uses its assumed role instead."
  type        = string
  default     = "portmento"
}
variable "vpc_cidr" {
  type    = string
  default = "10.40.0.0/16"
}
variable "db_name" {
  type    = string
  default = "vibesdb"
}
variable "db_username" {
  type    = string
  default = "app"
}
variable "db_public_cidrs" {
  description = "CIDRs temporarily allowed to access the public RDS endpoint."
  type        = list(string)
  default     = ["0.0.0.0/0"]
}
