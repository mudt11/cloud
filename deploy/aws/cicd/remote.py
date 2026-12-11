"""SSM payload: update one application image without running init/migrations.

Only public deployment metadata is printed. Environment backups stay on the EC2.
"""
import base64
import copy
import fcntl
import hashlib
import json
import os
from pathlib import Path
import re
import subprocess
import sys

ACCOUNT = "456068638826"
REGION = "ap-southeast-2"
REGISTRY = f"{ACCOUNT}.dkr.ecr.{REGION}.amazonaws.com"
PROJECT = Path("/home/ubuntu/minibank")
SERVICES = {
    "user": ("user", "172.31.39.207"),
    "web": ("user", "172.31.39.207"),
    "account": ("account", "172.31.35.15"),
    "transaction": ("transaction", "172.31.43.18"),
    "notification": ("notification", "172.31.36.122"),
}


def update_tag(data, key, value):
    if key not in ("IMAGE_TAG", "WEB_IMAGE_TAG") or not re.fullmatch(r"[0-9a-f]{40}", value):
        raise ValueError("Invalid release tag")
    lines = data.splitlines(keepends=True)
    indexes = [i for i, line in enumerate(lines) if re.match(rb"\s*(?:export\s+)?" + key.encode() + rb"\s*=", line)]
    if len(indexes) > 1:
        raise ValueError("Duplicate image tag entries in environment")
    newline = b"\r\n" if b"\r\n" in data else b"\n"
    replacement = key.encode() + b"='" + value.encode() + b"'" + newline
    if indexes:
        lines[indexes[0]] = replacement
        return b"".join(lines)
    return data + (newline if data and not data.endswith(b"\n") else b"") + replacement


def normalized_config(config, service):
    result = copy.deepcopy(config)
    # Compose preserves the top-level YAML image anchors in canonical JSON.
    # Their expanded service images are checked below; ignore only the same
    # image field in these two known anchors, retaining all other extensions.
    for name in ("x-image", "x-user-image"):
        result.get(name, {}).pop("image", None)
    for name in (service, service + "-init"):
        if name in result["services"]:
            result["services"][name].pop("image", None)
            result["services"][name].get("environment", {}).pop("APP_VERSION", None)
    return result


def source_revision(image, reference, service):
    labels = image["Config"].get("Labels") or {}
    image_env = dict(item.split("=", 1) for item in image["Config"].get("Env", []) if "=" in item)
    revision = labels.get("org.opencontainers.image.revision") or image_env.get("APP_VERSION", "")
    if re.fullmatch(r"[0-9a-f]{7,40}", revision):
        return revision
    # The initial manually published images used immutable short-SHA ECR tags,
    # while their Dockerfile APP_VERSION was still the default "dev".
    prefix = f"{REGISTRY}/minibank-{service}:"
    if reference.startswith(prefix) and re.fullmatch(r"[0-9a-f]{7,40}", reference[len(prefix):]):
        return reference[len(prefix):]
    raise RuntimeError("Running image has no verifiable source revision")


class Host:
    def __init__(self, service, run_id):
        if service not in SERVICES or not re.fullmatch(r"[A-Za-z0-9_-]{1,90}", run_id):
            raise ValueError("Invalid deployment target")
        self.service = service
        role, private_ip = SERVICES[service]
        self.directory = PROJECT / "deploy/aws" / role
        if self.directory.resolve() != self.directory or private_ip not in self.run(["hostname", "-I"]).split():
            raise ValueError("Wrong deployment host or project path")
        self.environment = self.directory / ".env"
        if self.environment.is_symlink() or not self.environment.is_file():
            raise ValueError("Expected a regular project .env file")
        self.auth = self.directory / "secrets/docker-auth"
        self.compose = ["docker", "--config", str(self.auth), "compose"]
        self.state = self.directory / "checks/cicd" / (run_id + "-" + service)

    def run(self, command, input_data=None, timeout=60):
        result = subprocess.run(command, input=input_data, capture_output=True,
                                cwd=getattr(self, "directory", PROJECT), timeout=timeout)
        if result.returncode:
            # Some commands return private config in stdout; never include it in errors.
            raise RuntimeError(f"{Path(command[0]).name} command failed ({result.returncode})")
        return result.stdout.decode().strip()

    def config(self):
        return json.loads(self.run(self.compose + ["config", "--format", "json"]))

    def inspect(self):
        cid = self.run(self.compose + ["ps", "-q", self.service])
        if not cid:
            raise RuntimeError("Application container is not running")
        container = json.loads(self.run(["docker", "inspect", cid]))[0]
        image = json.loads(self.run(["docker", "image", "inspect", container["Image"]]))[0]
        config = self.config()
        if config["services"][self.service]["image"] != container["Config"]["Image"]:
            raise RuntimeError("Running image differs from .env/Compose; resolve drift first")
        revision = source_revision(image, container["Config"]["Image"], self.service)
        return {"service": self.service, "image": container["Config"]["Image"],
                "revision": revision, "config_revision": self.run(["git", "-c", "safe.directory=" + str(PROJECT), "rev-parse", "HEAD"]),
                "healthy": container["State"].get("Health", {}).get("Status") == "healthy",
                "container": cid}

    def up(self):
        self.run(self.compose + ["up", "-d", "--no-deps", "--pull", "never",
                                 "--wait", "--wait-timeout", "180", self.service], timeout=230)

    def backup(self, data, metadata):
        self.state.parent.mkdir(mode=0o700, parents=True, exist_ok=True)
        self.state.mkdir(mode=0o700)
        with (self.state / "env.before").open("xb") as output:
            output.write(data)
        os.chmod(self.state / "env.before", 0o600)
        with (self.state / "before.json").open("x") as output:
            json.dump(metadata, output)

    def replace_environment(self, data):
        # An approved in-place tag edit; no unlink, rename, or deletion of any file.
        with self.environment.open("wb") as output:
            output.write(data)
            output.flush()
            os.fsync(output.fileno())

    def deploy(self, release, digest):
        if not re.fullmatch(r"[0-9a-f]{40}", release) or not re.fullmatch(r"sha256:[0-9a-f]{64}", digest):
            raise ValueError("Invalid release or digest")
        previous = self.inspect()
        if not previous["healthy"]:
            raise RuntimeError("Existing application must be healthy before deployment")
        expected_image = f"{REGISTRY}/minibank-{self.service}:{release}"
        if previous["image"] == expected_image:
            return {**previous, "already_deployed": True}
        old_environment = self.environment.read_bytes()
        old_config = self.config()
        key = "WEB_IMAGE_TAG" if self.service == "web" else "IMAGE_TAG"
        new_environment = update_tag(old_environment, key, release)
        # Keep the independently released Web pinned when updating User.
        if self.service == "user" and not re.search(rb"(?m)^WEB_IMAGE_TAG\s*=", old_environment):
            raise RuntimeError("Pin WEB_IMAGE_TAG before deploying User independently")
        aws = self.directory / "checks/awscli-tools/bin/aws"
        aws_env = {**os.environ, "AWS_CONFIG_FILE": "/dev/null", "AWS_SHARED_CREDENTIALS_FILE": "/dev/null"}
        aws_env.pop("AWS_PROFILE", None)
        identity = subprocess.run([str(aws), "sts", "get-caller-identity", "--region", REGION], capture_output=True, env=aws_env, check=True, timeout=45)
        if json.loads(identity.stdout)["Account"] != ACCOUNT:
            raise RuntimeError("Unexpected AWS account on EC2")
        token = subprocess.run([str(aws), "ecr", "get-login-password", "--region", REGION], capture_output=True, env=aws_env, check=True, timeout=45).stdout
        self.auth.mkdir(mode=0o700, parents=True, exist_ok=True)
        self.run(["docker", "--config", str(self.auth), "login", "--username", "AWS", "--password-stdin", REGISTRY], token)
        os.chmod(self.auth / "config.json", 0o600)
        self.run(["docker", "--config", str(self.auth), "pull", expected_image], timeout=240)
        pulled = json.loads(self.run(["docker", "image", "inspect", expected_image]))[0]
        expected_digest = f"{REGISTRY}/minibank-{self.service}@{digest}"
        if expected_digest not in pulled.get("RepoDigests", []) or (pulled["Config"].get("Labels") or {}).get("org.opencontainers.image.revision") != release:
            raise RuntimeError("Pulled image digest or source label does not match release")
        self.backup(old_environment, previous)
        applied_hash = hashlib.sha256(new_environment).hexdigest()
        with (self.state / "applied.json").open("x") as output:
            json.dump({"environment_sha256": applied_hash, "image": expected_image, "digest": digest}, output)
        return self.activate(old_environment, new_environment, old_config, expected_image, digest)

    def activate(self, old_environment, new_environment, old_config, expected_image, digest):
        stage = "configuration validation"
        try:
            self.replace_environment(new_environment)
            if normalized_config(old_config, self.service) != normalized_config(self.config(), self.service):
                raise RuntimeError("Deployment would change configuration beyond image/version")
            stage = "container health check"
            self.up()
            current = self.inspect()
            if current["image"] != expected_image or not current["healthy"]:
                raise RuntimeError("New application did not become healthy")
            return {**current, "digest": digest, "rollback_available": True}
        except Exception:
            self.replace_environment(old_environment)
            self.up()
            raise RuntimeError(f"Deployment failed at {stage}; previous .env and healthy image restored") from None

    def rollback(self):
        old_environment = (self.state / "env.before").read_bytes()
        applied = json.loads((self.state / "applied.json").read_text())
        current_hash = hashlib.sha256(self.environment.read_bytes()).hexdigest()
        if current_hash not in (applied["environment_sha256"], hashlib.sha256(old_environment).hexdigest()):
            raise RuntimeError("Environment changed after deployment; refusing to overwrite concurrent edits")
        self.replace_environment(old_environment)
        self.up()
        result = self.inspect()
        if not result["healthy"]:
            raise RuntimeError("Rollback application is not healthy")
        return {**result, "rolled_back": True}


def main(payload):
    os.umask(0o077)
    host = Host(payload["service"], payload["run_id"])
    if payload["action"] == "inspect":
        return host.inspect()
    host.state.parent.mkdir(mode=0o700, parents=True, exist_ok=True)
    with (host.state.parent / "deploy.lock").open("ab") as lock:
        fcntl.flock(lock, fcntl.LOCK_EX | fcntl.LOCK_NB)
        if payload["action"] == "deploy":
            return host.deploy(payload["release"], payload["digest"])
        if payload["action"] == "rollback":
            return host.rollback()
        raise ValueError("Unknown action")


if __name__ == "__main__":
    try:
        print("MINIBANK_RESULT=" + json.dumps(main(json.loads(base64.b64decode(sys.argv[1])))))
    except Exception as error:
        print("MINIBANK_RESULT=" + json.dumps({"error": str(error)[:400]}))
        sys.exit(1)
