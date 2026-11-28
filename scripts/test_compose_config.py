"""Check the resolved deployment settings without connecting to a Docker daemon."""
import json
import os
from pathlib import Path
import shutil
import subprocess
import tempfile
import unittest

ROOT = Path(__file__).resolve().parents[1]


class ComposeConfigTest(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        if not shutil.which("docker") or subprocess.run(
            ["docker", "compose", "version"], capture_output=True, timeout=15
        ).returncode:
            raise unittest.SkipTest("Docker Compose CLI is unavailable")

    def services(self, *overrides):
        with tempfile.TemporaryDirectory() as tmp:
            dotenv = Path(tmp) / "compose.env"
            dotenv.write_text("\n".join((
                "RHYTHM_DOMAIN=example.test", "POSTGRES_PASSWORD=fixture-app",
                "POSTGRES_ADMIN_PASSWORD=fixture-owner", *overrides,
            )))
            result = subprocess.check_output(
                ["docker", "compose", "--env-file", str(dotenv), "-f", str(ROOT / "compose.yaml"),
                 "config", "--format", "json"],
                env={k: os.environ[k] for k in ("PATH", "HOME") if k in os.environ},
                text=True, timeout=20,
            )
        return json.loads(result)["services"]

    def assert_shared_file(self, services, expected):
        for name in ("app", "migrate", "worker"):
            with self.subTest(service=name):
                mounts = [v for v in services[name]["volumes"] if v["target"] == "/etc/rhythm/app.yml"]
                self.assertEqual(len(mounts), 1)
                self.assertEqual(mounts[0]["type"], "bind")
                self.assertEqual(Path(mounts[0]["source"]), expected)
                self.assertTrue(mounts[0]["read_only"])
                self.assertFalse(mounts[0].get("bind", {}).get("create_host_path", False))
                self.assertEqual(services[name]["environment"]["PGPASSWORD"], "fixture-app")
                self.assertFalse(services[name]["environment"].get("DATABASE_URL"))

    def test_default_file_selected_without_shadowing_yaml(self):
        services = self.services()
        self.assert_shared_file(services, ROOT / "deploy/compose-app.yml")
        init = [m for m in services["db"]["volumes"] if m["target"].startswith("/docker-entrypoint-initdb.d/")]
        self.assertEqual([Path(m["source"]) for m in init], [ROOT / "deploy/postgres-init.sql"])
        self.assertTrue(init[0]["target"].endswith(".sql"))
        self.assertTrue(init[0]["read_only"])
        self.assertNotIn("SESSION_SECRET", services["db"]["environment"])
        self.assertIn("-h 127.0.0.1", services["db"]["healthcheck"]["test"][-1])
        settings = services["app"]["environment"]
        self.assertEqual(settings["RHYTHM_DOMAIN"], "example.test")
        for key in ("PUBLIC_URL", "DATA_DIR", "ADDR", "TIME_ZONE", "AI_HOURLY_LIMIT", "DEEPSEEK_MODEL"):
            with self.subTest(setting=key):
                self.assertFalse(settings.get(key))

    def test_custom_file_and_existing_env_overrides(self):
        with tempfile.TemporaryDirectory() as tmp:
            config = Path(tmp).resolve() / "ritm.yml"
            shutil.copyfile(ROOT / "deploy/compose-app.yml", config)
            services = self.services(f"RHYTHM_CONFIG={config}", "TIME_ZONE=UTC", "AI_HOURLY_LIMIT=7",
                                     "SESSION_SECRET=fixture-sessions")
            self.assert_shared_file(services, config)
        self.assertEqual(services["app"]["environment"]["AI_HOURLY_LIMIT"], "7")
        self.assertEqual(services["app"]["environment"]["SESSION_SECRET"], "fixture-sessions")
        for name in ("migrate", "worker", "db", "proxy"):
            self.assertNotIn("SESSION_SECRET", services[name].get("environment", {}))
        for name in ("app", "worker"):
            self.assertEqual(services[name]["environment"]["TIME_ZONE"], "UTC")


if __name__ == "__main__":
    unittest.main()
