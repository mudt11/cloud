"""Regression checks for release boundaries and rollback; no production calls/files."""
import importlib.util
from pathlib import Path
import sys
import unittest
from unittest.mock import Mock, patch


def load(name):
    spec = importlib.util.spec_from_file_location("cicd_" + name, Path(__file__).with_name(name + ".py"))
    module = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(module)
    return module


deploy = load("deploy")
# fcntl only exists on Linux; the pure configuration helpers are platform-independent.
if sys.platform == "win32":
    from types import SimpleNamespace
    sys.modules.setdefault("fcntl", SimpleNamespace())
remote = load("remote")


class ReleaseTests(unittest.TestCase):
    def test_tag_edit_keeps_secret_bytes_and_independent_web_tag(self):
        original = b"DATABASE_URL='private'\r\nIMAGE_TAG='e90abda'\r\nWEB_IMAGE_TAG='web-old'\r\n"
        changed = remote.update_tag(original, "IMAGE_TAG", "a" * 40)
        self.assertEqual(changed, original.replace(b"IMAGE_TAG='e90abda'", b"IMAGE_TAG='" + b"a" * 40 + b"'"))

    def test_ambiguous_or_invalid_tags_are_rejected(self):
        with self.assertRaises(ValueError):
            remote.update_tag(b"IMAGE_TAG=a\nIMAGE_TAG=b\n", "IMAGE_TAG", "a" * 40)
        with self.assertRaises(ValueError):
            remote.update_tag(b"", "DATABASE_URL", "a" * 40)
        with self.assertRaises(ValueError):
            remote.update_tag(b"", "IMAGE_TAG", "latest; echo unsafe")

    def test_initial_release_is_resolved_from_immutable_ecr_sha_tag(self):
        image = {"Config": {"Env": ["APP_VERSION=dev"], "Labels": None}}
        reference = remote.REGISTRY + "/minibank-user:e90abda"
        self.assertEqual(remote.source_revision(image, reference, "user"), "e90abda")
        with self.assertRaises(RuntimeError):
            remote.source_revision(image, "untrusted.example/minibank-user:e90abda", "user")

    def test_config_guard_keeps_origin_and_other_services_in_comparison(self):
        before = {"services": {"user": {"image": "old", "environment": {"APP_VERSION": "old", "PUBLIC_ORIGIN": "https://original"}}, "web": {"image": "web-old"}}}
        after = {"services": {"user": {"image": "new", "environment": {"APP_VERSION": "new", "PUBLIC_ORIGIN": "https://original"}}, "web": {"image": "web-old"}}}
        self.assertEqual(remote.normalized_config(before, "user"), remote.normalized_config(after, "user"))
        after["services"]["web"]["image"] = "changed"
        self.assertNotEqual(remote.normalized_config(before, "user"), remote.normalized_config(after, "user"))

    def test_compose_image_anchors_are_normalized_without_hiding_database_changes(self):
        import copy
        for anchor in ("x-image", "x-user-image"):
            with self.subTest(anchor=anchor):
                before = {anchor: {"image": "old"}, "x-database": {"DATABASE_URL": "original"},
                          "services": {"user": {"image": "old"}, "user-init": {"image": "old"}}}
                after = copy.deepcopy(before)
                after[anchor]["image"] = "new"
                after["services"]["user"]["image"] = "new"
                after["services"]["user-init"]["image"] = "new"
                self.assertEqual(remote.normalized_config(before, "user"), remote.normalized_config(after, "user"))
                after["x-database"]["DATABASE_URL"] = "changed"
                self.assertNotEqual(remote.normalized_config(before, "user"), remote.normalized_config(after, "user"))

    def test_failed_later_service_rolls_back_completed_services_in_reverse(self):
        events = []
        def apply(service):
            if service == "transaction":
                raise RuntimeError("health check failed")
            events.append("apply " + service)
            return {}
        with self.assertRaisesRegex(RuntimeError, "health check failed"):
            deploy.rollout(["user", "account", "transaction"], apply, lambda service: events.append("rollback " + service))
        self.assertEqual(events, ["apply user", "apply account", "rollback account", "rollback user"])

    def test_https_failure_also_rolls_back(self):
        events = []
        with patch.object(deploy.urllib.request, "urlopen", side_effect=RuntimeError("TLS unavailable")):
            with self.assertRaisesRegex(RuntimeError, "TLS unavailable"):
                deploy.rollout(["web"], lambda service: {}, lambda service: events.append(service))
        self.assertEqual(events, ["web"])

    def test_infra_cannot_be_selected(self):
        self.assertNotIn("infra", deploy.selected("all"))
        with self.assertRaises(ValueError):
            deploy.selected("infra")

    def test_local_health_failure_restores_environment_and_restarts_previous_image(self):
        host = object.__new__(remote.Host)
        host.service = "web"
        host.replace_environment = Mock()
        host.config = Mock(return_value={"services": {"web": {"image": "new"}}})
        host.up = Mock(side_effect=[RuntimeError("unhealthy"), None])
        old_config = {"services": {"web": {"image": "old"}}}
        with self.assertRaisesRegex(RuntimeError, "previous .env and healthy image restored"):
            host.activate(b"old", b"new", old_config, "new", "sha256:test")
        self.assertEqual([call.args[0] for call in host.replace_environment.call_args_list], [b"new", b"old"])
        self.assertEqual(host.up.call_count, 2)


if __name__ == "__main__":
    unittest.main()
