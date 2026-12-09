#!/usr/bin/env python3
import argparse
from pathlib import Path
from xml.dom import minidom


SPARKLE = "http://www.andymatuschak.org/xml-namespaces/sparkle"


def sparkle_elements(item, name):
    return item.getElementsByTagNameNS(SPARKLE, name)


def sparkle_text(item, name):
    elements = sparkle_elements(item, name)
    return elements[0].firstChild.data.strip() if elements else None


def read_items(path):
    if not path or not Path(path).exists():
        return {}
    document = minidom.parse(str(path))
    return {sparkle_text(item, "channel") or "stable": item
            for item in document.getElementsByTagName("item")}


def merge(feed, fragment, channel):
    items = read_items(feed)
    document = minidom.parseString(fragment if fragment.startswith("<?xml ") else
                                   f'<items xmlns:sparkle="{SPARKLE}">{fragment}</items>')
    item, = document.getElementsByTagName("item")
    for element in list(sparkle_elements(item, "channel")):
        element.parentNode.removeChild(element)
    if channel == "alpha":
        element = document.createElementNS(SPARKLE, "sparkle:channel")
        element.appendChild(document.createTextNode("alpha"))
        item.insertBefore(element, item.getElementsByTagName("enclosure")[0])
        item.insertBefore(document.createTextNode("\n      "), element.nextSibling)

    def build(entry):
        return int(sparkle_text(entry, "version"))

    if channel not in items or build(item) >= build(items[channel]):
        items[channel] = item
    if {"stable", "alpha"} <= items.keys() and build(items["alpha"]) <= build(items["stable"]):
        del items["alpha"]
    body = "\n".join(f"    {items[key].toxml()}" for key in ("stable", "alpha") if key in items)
    return f'''<?xml version="1.0" encoding="utf-8"?>
<rss version="2.0" xmlns:sparkle="{SPARKLE}">
  <channel>
    <title>Telemic</title>
{body}
  </channel>
</rss>
'''


def main():
    parser = argparse.ArgumentParser(description="Publish the newest stable and alpha Sparkle items.")
    parser.add_argument("--feed", default="")
    parser.add_argument("--item", type=Path, required=True)
    parser.add_argument("--channel", choices=("stable", "alpha"), required=True)
    args = parser.parse_args()
    print(merge(args.feed, args.item.read_text(encoding="utf-8"), args.channel), end="")


if __name__ == "__main__":
    main()
