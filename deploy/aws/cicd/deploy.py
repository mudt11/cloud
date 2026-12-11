"""Verify a tested main commit, deploy selected applications over SSM, roll back on failure."""
import argparse
import base64
import json
import os
from pathlib import Path
import re
import subprocess
import sys
import time
import urllib.parse
import urllib.request

REGION = "ap-southeast-2"
ACCOUNT = "456068638826"
REPOSITORY = "mudt11/cloud"
ROOT = Path(__file__).resolve().parents[3]
TARGETS = {
    "user": "i-0aa61925e1ad6db1f",
    "account": "i-038037a0d99c758ad",
    "transaction": "i-00617bd30d0fba06a",
    "notification": "i-0d93be202570e354e",
    "web": "i-0aa61925e1ad6db1f",
}


def selected(target):
    if target == "all":
        return list(TARGETS)
    if target not in TARGETS:
        raise ValueError("Unknown deployment target")
    return [target]


def command(arguments):
    result = subprocess.run(arguments, capture_output=True, text=True, cwd=ROOT)
    if result.returncode:
        raise RuntimeError(f"{arguments[0]} command failed: {result.stderr[:400]}")
    return result.stdout.strip()


def github(path):
    token = os.environ.get("GH_TOKEN", "")
    request = urllib.request.Request("https://api.github.com/repos/" + REPOSITORY + "/" + path,
        headers={"Authorization": "Bearer " + token, "Accept": "application/vnd.github+json",
                 "X-GitHub-Api-Version": "2022-11-28"})
    with urllib.request.urlopen(request, timeout=30) as response:
        return json.load(response)


def verify_release(release, target):
    selected(target)
    if not re.fullmatch(r"[0-9a-f]{40}", release):
        raise ValueError("Release must be a full lowercase 40-character commit SHA")
    command(["git", "merge-base", "--is-ancestor", release, "origin/main"])
    ci = github("actions/workflows/ci.yml/runs?per_page=100&head_sha=" + release)["workflow_runs"]
    if not any(run["conclusion"] == "success" and run["event"] == "push" and run["head_branch"] == "main" for run in ci):
        raise RuntimeError("Release does not have successful main-push CI")
    published = github("actions/workflows/publish.yml/runs?per_page=100")["workflow_runs"]
    if not any(run["conclusion"] == "success" and run["event"] == "workflow_run" and run["display_title"] == "Publish / " + release for run in published):
        raise RuntimeError("Release does not have a complete successful Publish run")


def aws(*arguments):
    return json.loads(command(["aws", *arguments, "--region", REGION, "--output", "json", "--no-cli-pager",
                               "--cli-connect-timeout", "10", "--cli-read-timeout", "30"]))


def remote(service, action, run_id, release=None, digest=None):
    payload = {"service": service, "action": action, "run_id": run_id, "release": release, "digest": digest}
    source = base64.b64encode((Path(__file__).parent / "remote.py").read_bytes()).decode()
    encoded_payload = base64.b64encode(json.dumps(payload).encode()).decode()
    shell = "python3 -c \"import base64;exec(compile(base64.b64decode('" + source + "'),'<minibank-cd>','exec'))\" '" + encoded_payload + "'"
    response = aws("ssm", "send-command", "--instance-ids", TARGETS[service], "--document-name", "AWS-RunShellScript",
                   "--comment", "MiniBank " + action + " " + service,
                   "--parameters", json.dumps({"commands": [shell], "executionTimeout": ["900"]}), "--timeout-seconds", "60")
    command_id = response["Command"]["CommandId"]
    print(f"SSM {action} {service}: {command_id}", flush=True)
    deadline = time.monotonic() + 1020
    while time.monotonic() < deadline:
        try:
            result = aws("ssm", "get-command-invocation", "--command-id", command_id, "--instance-id", TARGETS[service])
        except RuntimeError as error:
            if "InvocationDoesNotExist" not in str(error):
                raise
            time.sleep(2)
            continue
        if result["Status"] in ("Pending", "InProgress", "Delayed"):
            time.sleep(2)
            continue
        records = [line[len("MINIBANK_RESULT="):] for line in result.get("StandardOutputContent", "").splitlines() if line.startswith("MINIBANK_RESULT=")]
        metadata = json.loads(records[-1]) if records else {}
        if result["Status"] != "Success" or "error" in metadata or not metadata:
            raise RuntimeError(f"SSM {action} {service}: {metadata.get('error', result['Status'])}")
        return metadata
    raise RuntimeError("SSM command has not finished; inspect command " + command_id)


def check_changes(service, current, release):
    role = "user" if service == "web" else service
    config_changes = command(["git", "diff", "--name-only", current["config_revision"], release, "--", "deploy/aws/" + role])
    if config_changes:
        raise RuntimeError("Deployment configuration changed; review/apply it separately before image rollout")
    if service != "web":
        migration_changes = command(["git", "diff", "--name-only", current["revision"], release, "--",
            "services/" + service + "/migrations", "services/" + service + "/src/database/migrations", "infra/postgres"])
        if migration_changes:
            raise RuntimeError("Database migrations changed; approved manual migration is required first")


def rollout(services, apply, rollback):
    completed = []
    try:
        for service in services:
            result = apply(service)
            if not result.get("already_deployed"):
                completed.append(service)
        with urllib.request.urlopen("https://3.105.243.207/health/live", timeout=20) as response:
            if response.status != 200:
                raise RuntimeError("Public HTTPS health check failed")
    except Exception:
        failures = []
        for service in reversed(completed):
            try:
                rollback(service)
            except Exception as error:
                failures.append(service + ": " + str(error))
        if failures:
            raise RuntimeError("Rollback needs attention: " + "; ".join(failures)) from None
        raise


def deploy(release, target):
    services = selected(target)
    identity = aws("sts", "get-caller-identity")
    if identity["Account"] != ACCOUNT:
        raise RuntimeError("Wrong AWS account")
    online = {item["InstanceId"] for item in aws("ssm", "describe-instance-information")["InstanceInformationList"] if item["PingStatus"] == "Online"}
    if not {TARGETS[service] for service in services}.issubset(online):
        raise RuntimeError("Selected EC2 instances must be Online in Systems Manager")
    run_id = os.environ["GITHUB_RUN_ID"] + "-" + os.environ.get("GITHUB_RUN_ATTEMPT", "1")
    digests = {}
    for service in services:
        detail = aws("ecr", "describe-images", "--repository-name", "minibank-" + service,
                     "--image-ids", "imageTag=" + release)["imageDetails"][0]
        digests[service] = detail["imageDigest"]
        current = remote(service, "inspect", run_id)
        if not current["healthy"]:
            raise RuntimeError(service + " is not healthy before rollout")
        check_changes(service, current, release)
    def apply(service):
        result = remote(service, "deploy", run_id, release, digests[service])
        print(json.dumps(result), flush=True)
        return result
    def rollback(service):
        print(json.dumps(remote(service, "rollback", run_id)), flush=True)
    rollout(services, apply, rollback)
    summary = "## MiniBank deployment succeeded\n\nRelease: `" + release + "`\n\n"
    summary += "\n".join("- " + service + ": `" + digests[service] + "`" for service in services)
    print(summary)
    if os.environ.get("GITHUB_STEP_SUMMARY"):
        with open(os.environ["GITHUB_STEP_SUMMARY"], "a") as output:
            output.write(summary + "\n")


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("action", choices=["verify", "deploy"])
    parser.add_argument("--release", required=True)
    parser.add_argument("--target", required=True, choices=[*TARGETS, "all"])
    arguments = parser.parse_args()
    if arguments.action == "verify":
        verify_release(arguments.release, arguments.target)
        print("Release has successful main CI and Publish")
    else:
        deploy(arguments.release, arguments.target)
