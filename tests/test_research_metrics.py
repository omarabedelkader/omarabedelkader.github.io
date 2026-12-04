from pathlib import Path
import sys
from tempfile import TemporaryDirectory
import unittest

sys.path.insert(0, str(Path(__file__).resolve().parents[1] / "build"))
from research_metrics import parse_metrics, save_metrics


class ResearchMetricsTests(unittest.TestCase):
    def test_uses_all_time_column_and_preserves_zero(self):
        html = '''<table id="gsc_rsb_st"><tr><td><a>Citations</a></td><td>1,234</td><td>10</td></tr>
        <tr><td>h-index</td><td>12</td><td>2</td></tr>
        <tr><td>i10-index</td><td>0</td><td>0</td></tr></table>'''
        self.assertEqual(parse_metrics(html), {"citations": 1234, "h_index": 12, "i10_index": 0})

    def test_blocked_or_incomplete_response_cannot_replace_saved_values(self):
        with TemporaryDirectory() as directory:
            path = Path(directory) / "metrics.json"
            path.write_text('{"h_index": 2}')
            for html in ("<html>CAPTCHA</html>", '<table id="gsc_rsb_st"><tr><td>Citations</td><td>6</td></tr></table>'):
                with self.assertRaises(ValueError):
                    save_metrics(html, path)
                self.assertEqual(path.read_text(), '{"h_index": 2}')


if __name__ == "__main__":
    unittest.main()
