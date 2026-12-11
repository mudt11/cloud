"""One-time AWS setup for this repository. Run locally with the approved AWS profile."""
import argparse
import json
import subprocess

ACCOUNT = "456068638826"
REGION = "ap-southeast-2"
OIDC_URL = "https://token.actions.githubusercontent.com"
PROVIDER = f"arn:aws:iam::{ACCOUNT}:oidc-provider/token.actions.githubusercontent.com"
REPOSITORIES = [f"arn:aws:ecr:{REGION}:{ACCOUNT}:repository/minibank-{name}" for name in ("web", "user", "account", "transaction", "notification")]
INSTANCES = [f"arn:aws:ec2:{REGION}:{ACCOUNT}:instance/{instance}" for instance in (
    "i-0aa61925e1ad6db1f", "i-038037a0d99c758ad", "i-00617bd30d0fba06a", "i-0d93be202570e354e")]
TRUST = {
    "Version": "2012-10-17", "Statement": [{
        "Effect": "Allow", "Principal": {"Federated": PROVIDER},
        "Action": "sts:AssumeRoleWithWebIdentity",
        "Condition": {"StringEquals": {
            "token.actions.githubusercontent.com:aud": "sts.amazonaws.com",
            "token.actions.githubusercontent.com:sub": [
                "repo:mudt11/cloud:ref:refs/heads/main",
                "repo:mudt11@187647980/cloud@1456177699:ref:refs/heads/main",
            ],
        }},
    }],
}
PUBLISH_POLICY = {"Version": "2012-10-17", "Statement": [
    {"Effect": "Allow", "Action": "ecr:GetAuthorizationToken", "Resource": "*"},
    {"Effect": "Allow", "Action": ["ecr:BatchCheckLayerAvailability", "ecr:InitiateLayerUpload",
        "ecr:UploadLayerPart", "ecr:CompleteLayerUpload", "ecr:PutImage", "ecr:BatchGetImage",
        "ecr:GetDownloadUrlForLayer", "ecr:DescribeImages"], "Resource": REPOSITORIES},
]}
DEPLOY_POLICY = {"Version": "2012-10-17", "Statement": [
    {"Effect": "Allow", "Action": "ecr:DescribeImages", "Resource": REPOSITORIES},
    {"Effect": "Allow", "Action": "ssm:SendCommand", "Resource": [
        f"arn:aws:ssm:{REGION}::document/AWS-RunShellScript", *INSTANCES]},
    {"Effect": "Allow", "Action": ["ssm:GetCommandInvocation", "ssm:DescribeInstanceInformation"],
        "Resource": "*", "Condition": {"StringEquals": {"aws:RequestedRegion": REGION}}},
]}


def main(profile):
    def aws(*arguments, absent=None):
        result = subprocess.run(["aws", *arguments, "--profile", profile, "--region", REGION,
                                 "--output", "json", "--no-cli-pager"], capture_output=True, text=True)
        if result.returncode:
            if absent and absent in result.stderr:
                return None
            raise RuntimeError(result.stderr[:500])
        return json.loads(result.stdout) if result.stdout.strip() else {}
    if aws("sts", "get-caller-identity")["Account"] != ACCOUNT:
        raise RuntimeError("Wrong AWS account")
    if aws("iam", "get-open-id-connect-provider", "--open-id-connect-provider-arn", PROVIDER, absent="NoSuchEntity") is None:
        aws("iam", "create-open-id-connect-provider", "--url", OIDC_URL, "--client-id-list", "sts.amazonaws.com",
            "--tags", "Key=Project,Value=MiniBank", "Key=ManagedBy,Value=minibank-cicd")
    for name, policy in (("minibank-github-ecr-publish", PUBLISH_POLICY), ("minibank-github-ec2-deploy", DEPLOY_POLICY)):
        existing = aws("iam", "get-role", "--role-name", name, absent="NoSuchEntity")
        if existing is None:
            aws("iam", "create-role", "--role-name", name,
                "--assume-role-policy-document", json.dumps(TRUST), "--max-session-duration", "3600",
                "--tags", "Key=Project,Value=MiniBank", "Key=ManagedBy,Value=minibank-cicd")
        else:
            tags = {item["Key"]: item["Value"] for item in existing["Role"].get("Tags", [])}
            if tags.get("ManagedBy") != "minibank-cicd":
                raise RuntimeError("Refusing to change a role not managed by this pipeline: " + name)
            aws("iam", "update-assume-role-policy", "--role-name", name, "--policy-document", json.dumps(TRUST))
        aws("iam", "put-role-policy", "--role-name", name, "--policy-name", "minibank-cicd", "--policy-document", json.dumps(policy))
        print("Configured " + name)
    aws("iam", "attach-role-policy", "--role-name", "minibank-ec2-ecr-pull-role", "--policy-arn", "arn:aws:iam::aws:policy/AmazonSSMManagedInstanceCore")
    print("OIDC and SSM permissions ready; no access keys or SSH keys stored in GitHub")


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--profile", default="minibank-deploy")
    main(parser.parse_args().profile)
