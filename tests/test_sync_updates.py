from importlib.util import module_from_spec, spec_from_file_location
from pathlib import Path
import sys
import unittest

BUILD = Path(__file__).resolve().parents[1] / "build"
sys.path.insert(0, str(BUILD))
spec = spec_from_file_location("sync_updates", BUILD / "sync-updates.py")
sync_updates = module_from_spec(spec)
sys.modules["sync_updates"] = sync_updates
spec.loader.exec_module(sync_updates)


class ServiceDescriptionTests(unittest.TestCase):
    def test_wording_of_researchr_roles(self):
        cases = {
            "Committee Member in Program Committee within the Research Papers-track": "PC Member",
            "Committee Member in Technical Papers - Junior Program Committee within the Junior PC-track": "Junior PC Member",
            "Junior PC Member in Junior Program Committee within the Junior Program Committee-track": "Junior PC Member",
            "Committee Member in Artifact Evaluation Committee Members within the Artifact Track-track":
                "Committee Member in Artifact Track",
        }
        for text, expected in cases.items():
            with self.subTest(text=text):
                item = sync_updates.ResearchrItem(2027, "ISSTA", "Member of Committee", "", text)
                self.assertEqual(sync_updates.service_description(item), expected)


if __name__ == "__main__":
    unittest.main()
