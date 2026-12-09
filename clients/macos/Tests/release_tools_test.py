from pathlib import Path
import sys
from tempfile import TemporaryDirectory
import unittest

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))
from appcast import SPARKLE, merge, read_items, sparkle_text
from version import alpha, stable


def fragment(version, build, signature="test-signature"):
    return f"""<item>
      <title>Telemic {version}</title>
      <sparkle:version>{build}</sparkle:version>
      <sparkle:shortVersionString>{version}</sparkle:shortVersionString>
      <description><![CDATA[<p>Notes & details</p>]]></description>
      <enclosure url="https://example.com/Telemic-{version}.dmg" sparkle:edSignature="{signature}" length="42" />
    </item>"""


class ReleaseToolsTest(unittest.TestCase):
    def setUp(self):
        directory = TemporaryDirectory()
        self.addCleanup(directory.cleanup)
        self.feed = Path(directory.name) / "appcast.xml"

    def publish(self, version, build, channel, signature="test-signature"):
        xml = merge(self.feed, fragment(version, build, signature), channel)
        self.feed.write_text(xml, encoding="utf-8")
        return xml

    def test_stable(self):
        self.assertEqual(stable("v1.0.0"), ("1.0.0", 1000000999999))
        self.assertEqual(stable("v999.999.999"), ("999.999.999", 999999999999999))

    def test_invalid_versions(self):
        for tag in ("1.2.3", "v1.2", "v1.2.3-alpha.1", "v-1.2.3", "v1000.1.2", "v1.1000.2", "v1.2.1000"):
            with self.subTest(tag=tag), self.assertRaises(ValueError):
                stable(tag)
        with self.assertRaises(ValueError):
            alpha("1.0.1000", "0.8.1", self.feed)

    def test_first_and_next_alpha(self):
        self.assertEqual(alpha("1.0.0", "0.8.1", self.feed), ("1.0.0-alpha.1", 1000000000001))
        self.publish("1.0.0-alpha.1", 1000000000001, "alpha")
        self.assertEqual(alpha("1.0.0", "0.8.1", self.feed), ("1.0.0-alpha.2", 1000000000002))

    def test_base_selection(self):
        self.publish("1.0.0-alpha.6", 1000000000006, "alpha")
        self.assertEqual(alpha("1.1.0", "1.0.0", self.feed), ("1.1.0-alpha.1", 1001000000001))
        self.assertEqual(alpha("1.0.0", "1.0.0", self.feed), ("1.0.1-alpha.1", 1000001000001))
        self.assertEqual(alpha("0.8.1", "0.8.1", self.feed), ("1.0.0-alpha.7", 1000000000007))

    def test_overflow_keeps_new_base(self):
        self.publish("1.0.0-alpha.999998", 1000000999998, "alpha")
        self.assertEqual(alpha("1.0.0", "0.8.1", self.feed), ("1.0.1-alpha.1", 1000001000001))
        self.publish("1.0.1-alpha.1", 1000001000001, "alpha")
        self.assertEqual(alpha("1.0.0", "0.8.1", self.feed), ("1.0.1-alpha.2", 1000001000002))

    def test_patch_carries_into_minor_and_major(self):
        self.assertEqual(alpha("1.0.0", "1.4.999", ""), ("1.5.0-alpha.1", 1005000000001))
        self.publish("1.999.999-alpha.999998", 1999999999998, "alpha")
        self.assertEqual(alpha("1.0.0", "", self.feed), ("2.0.0-alpha.1", 2000000000001))

    def test_merge_into_empty_feed(self):
        self.publish("1.0.0-alpha.1", 1000000000001, "alpha")
        items = read_items(self.feed)
        self.assertEqual(list(items), ["alpha"])
        self.assertEqual(sparkle_text(items["alpha"], "channel"), "alpha")
        self.assertEqual(sparkle_text(items["alpha"], "version"), "1000000000001")

    def test_accepts_legacy_single_item_appcast_from_an_old_tag(self):
        item = fragment("0.9.0", 9000999999, "legacy-signature")
        legacy = f'<?xml version="1.0"?><rss xmlns:sparkle="{SPARKLE}"><channel>{item}</channel></rss>'
        self.assertIn('sparkle:edSignature="legacy-signature"', merge("", legacy, "stable"))

    def test_alpha_replaced_and_stable_signature_and_cdata_preserved(self):
        self.publish("1.0.0", 1000000999999, "stable", "stable+signature==")
        self.publish("1.0.1-alpha.1", 1000001000001, "alpha")
        xml = self.publish("1.0.1-alpha.2", 1000001000002, "alpha", "alpha/signature==")
        items = read_items(self.feed)
        self.assertEqual(list(items), ["stable", "alpha"])
        self.assertIsNone(sparkle_text(items["stable"], "channel"))
        self.assertNotIn("1.0.1-alpha.1", xml)
        self.assertIn('sparkle:edSignature="stable+signature=="', xml)
        self.assertIn('sparkle:edSignature="alpha/signature=="', xml)
        self.assertEqual(xml.count("<![CDATA[<p>Notes & details</p>]]>"), 2)

    def test_stable_supersedes_older_alpha_and_feed_never_regresses(self):
        self.publish("1.0.0-alpha.2", 1000000000002, "alpha")
        self.publish("1.0.0", 1000000999999, "stable")
        self.publish("0.9.0", 9000999999, "stable")
        self.publish("1.0.0-alpha.3", 1000000000003, "alpha")
        items = read_items(self.feed)
        self.assertEqual(list(items), ["stable"])
        self.assertEqual(sparkle_text(items["stable"], "version"), "1000000999999")


if __name__ == "__main__":
    unittest.main()
