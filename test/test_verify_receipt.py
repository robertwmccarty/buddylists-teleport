"""Offline verdict regressions; backend stubs never contact an issuer."""

import importlib.util
import base64
import json
import subprocess
import sys
from pathlib import Path
import unittest
from unittest.mock import patch


SOURCE = Path(__file__).resolve().parents[1] / "examples" / "verify_receipt.py"
SPEC = importlib.util.spec_from_file_location("receipt_verifier", SOURCE)
verifier = importlib.util.module_from_spec(SPEC)
SPEC.loader.exec_module(verifier)


class ReceiptVerdictTests(unittest.TestCase):
    def receipt(self):
        receipt = {
            "receipt_type": "offline-test",
            "issued_by": "https://example.invalid",
            "agent_name": "test-agent",
            "signed": True,
            "public_key_b64": "synthetic-key",
            "signature": "synthetic-signature",
        }
        receipt["canonical"] = verifier.rebuild_canonical(receipt)
        receipt["payload_sha256"] = verifier.sha256_hex(receipt["canonical"])
        return receipt

    def verify_with_backend(self, status, receipt=None):
        with patch.object(verifier, "_verify_ed25519", return_value=status):
            return verifier.verify_receipt(
                self.receipt() if receipt is None else receipt,
                expected_public_key_b64="synthetic-key",
            )

    def test_unavailable_verification_is_not_a_signed_success(self):
        result = self.verify_with_backend(
            {"checked": False, "ok": None, "reason": "no local verification backend"}
        )
        self.assertTrue(result["hash_ok"])
        self.assertEqual(result["verdict"], "BAD_SIGNATURE")
        self.assertIs(result["signature_checked"], False)
        self.assertIsNone(result["signature_ok"])

    def test_an_unchecked_ok_flag_is_insufficient(self):
        result = self.verify_with_backend({"checked": False, "ok": True})
        self.assertEqual(result["verdict"], "BAD_SIGNATURE")

    def test_a_checked_but_unknown_result_is_insufficient(self):
        result = self.verify_with_backend({"checked": True, "ok": None})
        self.assertEqual(result["verdict"], "BAD_SIGNATURE")

    def test_checked_and_valid_preserves_signed_success(self):
        result = self.verify_with_backend({"checked": True, "ok": True})
        self.assertEqual(result["verdict"], "OK")

    def test_a_missing_signature_remains_rejected(self):
        receipt = self.receipt()
        del receipt["signature"]
        result = verifier.verify_receipt(receipt, "synthetic-key")
        self.assertEqual(result["verdict"], "BAD_SIGNATURE")

    def test_expected_key_mismatch_does_not_call_the_backend(self):
        with patch.object(verifier, "_verify_ed25519", side_effect=AssertionError):
            result = verifier.verify_receipt(self.receipt(), "other-published-key")
        self.assertEqual(result["verdict"], "BAD_SIGNATURE")

    def test_field_tampering_takes_precedence_over_unavailable_signature(self):
        receipt = {**self.receipt(), "agent_name": "changed"}
        result = self.verify_with_backend({"checked": False, "ok": None}, receipt)
        self.assertEqual(result["verdict"], "TAMPERED")

    def test_unsigned_commitment_does_not_invoke_a_signature_backend(self):
        receipt = {**self.receipt(), "signed": False}
        with patch.object(verifier, "_verify_ed25519", side_effect=AssertionError):
            result = verifier.verify_receipt(receipt)
        self.assertEqual(result["verdict"], "OK_UNSIGNED")
        self.assertIs(result["signature_checked"], False)

class StrictCLIReceiptTests(unittest.TestCase):
    # Fixed synthetic public key/signature over the locally rebuilt receipt.
    # No private key or actual issuer data is required.
    KEY = "MLuvTn9gFm3YLPO9vzDvDZ9BFAedyJEBnXWbZZ9csfE="
    OTHER = "60BPLbwk5DZ+kyZHFI30Ua6CsZFLI3ABLlkQxCf+1yI="
    SIG = "F/NYjD0DtG4DZyzoYEAm4RMsMLblpW7msdGm+K1o6oH05KlHqGijQgcGpuwFzmtZCsVDzgVDn09WZdTToddRCw=="

    def receipt(self):
        r = {"receipt_type": "offline-test", "issued_by": "https://example.invalid",
             "agent_name": "test-agent", "signed": True,
             "public_key_b64": self.KEY, "signature": self.SIG}
        r["canonical"] = verifier.rebuild_canonical(r)
        r["payload_sha256"] = verifier.sha256_hex(r["canonical"])
        return r

    def cli(self, receipt, *args):
        run = subprocess.run([sys.executable, str(SOURCE), "--json", *args],
                             input=json.dumps(receipt), text=True, capture_output=True,
                             check=False)
        return run, json.loads(run.stdout) if run.stdout else None

    def test_embedded_key_is_not_trusted_by_default(self):
        run, result = self.cli(self.receipt())
        self.assertEqual(run.returncode, 0, run.stderr)
        self.assertEqual(result["verdict"], "OK")
        self.assertEqual(result["key_source"], "embedded")
        self.assertFalse(result["trusted_signature_ok"])

    def test_valid_pinned_key(self):
        run, result = self.cli(self.receipt(), "--require-trusted-signature", "--pubkey", self.KEY)
        self.assertEqual(run.returncode, 0, run.stderr)
        self.assertTrue(result["trusted_signature_ok"])
        self.assertEqual(result["key_source"], "operator")

    def test_no_pin_fails_strict(self):
        run, result = self.cli(self.receipt(), "--require-trusted-signature")
        self.assertNotEqual(run.returncode, 0)
        self.assertEqual(result["verdict"], "BAD_SIGNATURE")
        self.assertFalse(result["trusted_signature_ok"])

    def test_wrong_pin_fails_strict(self):
        run, result = self.cli(self.receipt(), "--require-trusted-signature", "--pubkey", self.OTHER)
        self.assertNotEqual(run.returncode, 0)
        self.assertFalse(result["trusted_signature_ok"])

    def test_pinned_key_without_embedded_key(self):
        r = self.receipt()
        del r["public_key_b64"]
        run, result = self.cli(r, "--require-trusted-signature", "--pubkey", self.KEY)
        self.assertEqual(run.returncode, 0, run.stderr)
        self.assertTrue(result["trusted_signature_ok"])

    def test_unsigned_is_content_only_and_fails_strict(self):
        r = self.receipt()
        r["signed"] = False
        run, result = self.cli(r)
        self.assertEqual(run.returncode, 0)
        self.assertEqual(result["verdict"], "OK_UNSIGNED")
        run, result = self.cli(r, "--require-trusted-signature", "--pubkey", self.KEY)
        self.assertNotEqual(run.returncode, 0)
        self.assertFalse(result["trusted_signature_ok"])

    def test_changed_field_fails_strict(self):
        r = self.receipt()
        r["agent_name"] = "modified"
        run, result = self.cli(r, "--require-trusted-signature", "--pubkey", self.KEY)
        self.assertNotEqual(run.returncode, 0)
        self.assertEqual(result["verdict"], "TAMPERED")
        self.assertFalse(result["trusted_signature_ok"])

    def test_wrong_signature_fails_strict(self):
        r = self.receipt()
        r["signature"] = base64.b64encode(bytes(64)).decode("ascii")
        run, result = self.cli(r, "--require-trusted-signature", "--pubkey", self.KEY)
        self.assertNotEqual(run.returncode, 0)
        self.assertEqual(result["verdict"], "BAD_SIGNATURE")
        self.assertFalse(result["trusted_signature_ok"])

    def test_noncanonical_key_is_rejected_before_verification(self):
        for key in ("garbage", self.KEY + "\\n", base64.b64encode(bytes(31)).decode("ascii")):
            run, result = self.cli(self.receipt(), "--require-trusted-signature", "--pubkey", key)
            self.assertEqual(run.returncode, 2, run.stderr)
            self.assertIsNone(result)


if __name__ == "__main__":
    unittest.main()
