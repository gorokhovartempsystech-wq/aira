import base64
import json
import tempfile
import threading
import unittest
from copy import deepcopy
from http.server import HTTPServer
from io import BytesIO
from pathlib import Path
from unittest.mock import patch
from urllib.error import HTTPError
from urllib.request import Request, urlopen

import server
from cryptography.exceptions import InvalidSignature
from cryptography.hazmat.primitives import hashes
from cryptography.hazmat.primitives.asymmetric import padding, rsa


def encode(value):
    return base64.urlsafe_b64encode(value).rstrip(b"=").decode()


def jwks(kid, private):
    numbers = private.public_key().public_numbers()

    def unsigned(number):
        return encode(number.to_bytes((number.bit_length() + 7) // 8, "big"))

    key = {
        "kid": kid,
        "kty": "RSA",
        "alg": "RS256",
        "n": unsigned(numbers.n),
        "e": unsigned(numbers.e),
    }
    return BytesIO(json.dumps({"keys": [key]}).encode())


class DeploymentTests(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        cls.private = rsa.generate_private_key(public_exponent=65537, key_size=2048)

    def setUp(self):
        self.directory = tempfile.TemporaryDirectory()
        self.addCleanup(self.directory.cleanup)
        self.root = Path(self.directory.name)
        self.claims = {
            "iss": server.ISSUER,
            "aud": server.ORIGIN + server.ENDPOINT,
            "repository": server.REPOSITORY,
            "repository_id": server.REPOSITORY_ID,
            "repository_owner_id": server.OWNER_ID,
            "ref": "refs/heads/main",
            "ref_type": "branch",
            "workflow_ref": server.WORKFLOW,
            "runner_environment": "github-hosted",
            "event_name": "push",
            "iat": 1000,
            "nbf": 1000,
            "exp": 1300,
            "sha": "a" * 40,
            "run_id": "100",
            "run_attempt": "1",
        }
        self.document = {
            "sha": self.claims["sha"],
            "files": {name: "synthetic " + name for name in server.FILES},
        }
        self.verifier = server.Verifier()
        self.verifier.key = lambda _kid: self.private.public_key()

    def token(self, claims=None, private=None, *, kid="synthetic"):
        header = encode(json.dumps({"alg": "RS256", "typ": "JWT", "kid": kid}).encode())
        payload = encode(json.dumps(self.claims if claims is None else claims).encode())
        signed = (header + "." + payload).encode()
        signature = (private or self.private).sign(
            signed, padding.PKCS1v15(), hashes.SHA256()
        )
        return signed.decode() + "." + encode(signature)

    def test_valid_main_token(self):
        self.assertEqual(self.verifier.verify(self.token(), now=1100), self.claims)

    def test_verification_never_fetches_a_cold_unknown_or_expired_key(self):
        verifier = server.Verifier()
        with (
            patch.object(server, "urlopen") as network,
            patch.object(
                server.time,
                "monotonic",
                return_value=100,
            ) as clock,
        ):
            with self.assertRaises(ValueError):
                verifier.verify(self.token(), now=1100)
            network.assert_not_called()
            network.return_value = jwks("synthetic", self.private)
            verifier._refresh()
            self.assertEqual(verifier.verify(self.token(), now=1100), self.claims)
            for kid in ("missing-one", "missing-two"):
                with self.assertRaises(KeyError):
                    verifier.verify(self.token(kid=kid), now=1100)
            clock.return_value = 100 + server.JWKS_MAX_AGE_SECONDS
            with self.assertRaises(ValueError):
                verifier.verify(self.token(), now=1100)
            network.assert_called_once_with(
                server.ISSUER + "/.well-known/jwks", timeout=10
            )

    def test_background_refresh_never_blocks_verification_and_accepts_rotation(self):
        verifier = server.Verifier()
        rotated = rsa.generate_private_key(public_exponent=65537, key_size=2048)
        with patch.object(
            server, "urlopen", return_value=jwks("synthetic", self.private)
        ):
            verifier._refresh()
        original_refresh = verifier._refresh
        fetch_started = threading.Event()
        resume_fetch = threading.Event()
        replacement_loaded = threading.Event()

        def fetch(*args, **kwargs):
            fetch_started.set()
            if not resume_fetch.wait(3):
                raise OSError("mock fetch timed out")
            return jwks("rotated", rotated)

        def refresh():
            original_refresh()
            replacement_loaded.set()

        with (
            patch.object(verifier, "_refresh", side_effect=refresh),
            patch.object(server, "urlopen", side_effect=fetch) as network,
            verifier.refreshing(),
        ):
            try:
                self.assertTrue(fetch_started.wait(3))
                self.assertEqual(verifier.verify(self.token(), now=1100), self.claims)
                with self.assertRaises(KeyError):
                    verifier.verify(self.token(kid="rotated"), now=1100)
                self.assertEqual(network.call_count, 1)
            finally:
                resume_fetch.set()
            self.assertTrue(replacement_loaded.wait(3))
            self.assertEqual(
                verifier.verify(self.token(private=rotated, kid="rotated"), now=1100),
                self.claims,
            )
            with self.assertRaises(KeyError):
                verifier.verify(self.token(), now=1100)

    def test_refresh_failures_leave_last_valid_key_set_intact(self):
        verifier = server.Verifier()
        with patch.object(
            server, "urlopen", return_value=jwks("synthetic", self.private)
        ):
            verifier._refresh()
        with (
            patch.object(server, "urlopen", side_effect=OSError),
            self.assertRaises(OSError),
        ):
            verifier._refresh()
        key = json.loads(jwks("synthetic", self.private).read())["keys"][0]
        for case, response in (
            ("empty", b'{"keys":[]}'),
            ("duplicate", json.dumps({"keys": [key, key]}).encode()),
            (
                "oversized",
                b" " * server.MAX_JWKS_BYTES + jwks("other", self.private).read(),
            ),
        ):
            with (
                self.subTest(case=case),
                patch.object(server, "urlopen", return_value=BytesIO(response)),
                self.assertRaises(ValueError),
            ):
                verifier._refresh()
        self.assertEqual(verifier.verify(self.token(), now=1100), self.claims)

    def test_separate_publishers_require_their_own_workflow_and_audience(self):
        verifier = server.Verifier(
            workflow="other/main-workflow", audience="other-service"
        )
        verifier.key = self.verifier.key
        with self.assertRaises(ValueError):
            verifier.verify(self.token(), now=1100)
        claims = {
            **self.claims,
            "workflow_ref": "other/main-workflow",
            "aud": "other-service",
        }
        self.assertEqual(verifier.verify(self.token(claims), now=1100), claims)
        with self.assertRaises(ValueError):
            self.verifier.verify(self.token(claims), now=1100)

    def test_identity_and_lifetime_restrictions(self):
        invalid = {
            "iss": "https://attacker.invalid",
            "aud": "other-service",
            "repository": "someone/aira",
            "repository_id": "1",
            "repository_owner_id": "1",
            "ref": "refs/heads/feature",
            "ref_type": "tag",
            "workflow_ref": server.WORKFLOW.replace("main", "feature"),
            "runner_environment": "self-hosted",
            "event_name": "pull_request",
            "iat": 1200,
            "nbf": 1200,
            "exp": 2000,
            "sha": "bad",
            "run_id": "0",
            "run_attempt": "-1",
        }
        for key, value in invalid.items():
            with self.subTest(key=key):
                claims = {**self.claims, key: value}
                with self.assertRaises(ValueError):
                    self.verifier.verify(self.token(claims), now=1100)
        with self.assertRaises(ValueError):
            self.verifier.verify(self.token(), now=1300)

    def test_invalid_signature_and_unsigned_token(self):
        other = rsa.generate_private_key(public_exponent=65537, key_size=2048)
        with self.assertRaises(InvalidSignature):
            self.verifier.verify(self.token(private=other), now=1100)
        header = encode(b'{"alg":"none","typ":"JWT"}')
        with self.assertRaises(ValueError):
            self.verifier.verify(
                header + "." + encode(json.dumps(self.claims).encode()) + ".", now=1100
            )

    def test_atomic_publish_and_idempotent_retry(self):
        receipt = server.publish(self.root, self.document, self.claims)
        first = (self.root / "current").resolve()
        self.assertEqual(server.publish(self.root, self.document, self.claims), receipt)
        self.assertEqual((self.root / "current").resolve(), first)
        updated = deepcopy(self.document)
        updated["files"]["index.html"] = "updated page"
        next_run = {**self.claims, "run_id": "101"}
        server.publish(self.root, updated, next_run)
        self.assertEqual((self.root / "current/index.html").read_text(), "updated page")
        self.assertEqual(
            (first / "index.html").read_text(), self.document["files"]["index.html"]
        )

    def test_reject_unsafe_files_sha_and_stale_runs_without_changes(self):
        server.publish(self.root, self.document, self.claims)
        first = (self.root / "current").resolve()
        for name in (
            "../escape",
            "downloads/installer.exe",
            "deployment.json",
            "/etc/passwd",
        ):
            bad = deepcopy(self.document)
            bad["files"][name] = "bad"
            with self.assertRaises(ValueError):
                server.publish(self.root, bad, self.claims)
        bad = deepcopy(self.document)
        bad["sha"] = "b" * 40
        with self.assertRaises(ValueError):
            server.publish(self.root, bad, self.claims)
        bad = deepcopy(self.document)
        bad["files"]["index.html"] = "replayed token with new content"
        with self.assertRaises(ValueError):
            server.publish(self.root, bad, self.claims)
        with self.assertRaises(ValueError):
            server.publish(self.root, self.document, {**self.claims, "run_id": "99"})
        self.assertEqual((self.root / "current").resolve(), first)

    def test_http_unauthorized_request_cannot_write(self):
        handler = type(
            "TestHandler",
            (server.Handler,),
            {
                "root": self.root,
                "verifier": self.verifier,
            },
        )
        http = HTTPServer(("127.0.0.1", 0), handler)
        thread = threading.Thread(target=http.serve_forever)
        thread.start()
        try:
            request = Request(
                f"http://127.0.0.1:{http.server_port}" + server.ENDPOINT,
                data=b"{}",
                method="POST",
            )
            with self.assertRaises(HTTPError) as error:
                urlopen(request, timeout=3)
            self.assertEqual(error.exception.code, 401)
            self.assertFalse((self.root / "current").exists())
        finally:
            http.shutdown()
            thread.join()
            http.server_close()

    def test_http_valid_publication_and_bad_package(self):
        verifier = self.verifier
        original_verify = verifier.verify
        verifier.verify = lambda token: original_verify(token, now=1100)
        handler = type(
            "TestHandler",
            (server.Handler,),
            {
                "root": self.root,
                "verifier": verifier,
            },
        )
        http = HTTPServer(("127.0.0.1", 0), handler)
        thread = threading.Thread(target=http.serve_forever)
        thread.start()
        try:
            endpoint = f"http://127.0.0.1:{http.server_port}" + server.ENDPOINT
            headers = {
                "Authorization": "Bearer " + self.token(),
                "Content-Type": "application/json",
            }
            request = Request(
                endpoint,
                data=json.dumps(self.document).encode(),
                headers=headers,
                method="POST",
            )
            with urlopen(request, timeout=3) as response:
                receipt = json.load(response)
            self.assertEqual(receipt["sha"], self.claims["sha"])
            previous = (self.root / "current").resolve()
            bad = deepcopy(self.document)
            bad["files"]["../escape"] = "bad"
            request = Request(
                endpoint, data=json.dumps(bad).encode(), headers=headers, method="POST"
            )
            with self.assertRaises(HTTPError) as error:
                urlopen(request, timeout=3)
            self.assertEqual(error.exception.code, 400)
            self.assertEqual((self.root / "current").resolve(), previous)
        finally:
            http.shutdown()
            thread.join()
            http.server_close()


if __name__ == "__main__":
    unittest.main()
