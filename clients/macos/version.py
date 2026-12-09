#!/usr/bin/env python3
import argparse
import re

from appcast import read_items, sparkle_text


BASE = r"[0-9]+\.[0-9]+\.[0-9]+"
MAX_COMPONENT = 999
MAX_ALPHA = 999998
STABLE_TAIL = 999999


def parse_base(version):
    if not re.fullmatch(BASE, version):
        raise ValueError(f"Expected a version like 1.2.3, got {version!r}")
    base = tuple(map(int, version.split(".")))
    if any(component > MAX_COMPONENT for component in base):
        raise ValueError(f"Version components must be 0–999, got {version!r}")
    return base


def next_patch(base):
    major, minor, patch = base
    if patch < MAX_COMPONENT:
        return major, minor, patch + 1
    if minor < MAX_COMPONENT:
        return major, minor + 1, 0
    if major < MAX_COMPONENT:
        return major + 1, 0, 0
    raise ValueError("No version after 999.999.999 fits the build number scheme")


def build_number(base, tail):
    major, minor, patch = base
    return major * 10**12 + minor * 10**9 + patch * 10**6 + tail


def stable(tag):
    if not re.fullmatch("v" + BASE, tag):
        raise ValueError(f"Expected a stable tag like v1.2.3, got {tag!r}")
    version = tag[1:]
    return version, build_number(parse_base(version), STABLE_TAIL)


def alpha(plist_version, latest_stable, feed):
    base = parse_base(plist_version)
    if latest_stable:
        base = max(base, next_patch(parse_base(latest_stable)))
    number = 1
    item = read_items(feed).get("alpha")
    if item is not None:
        version = sparkle_text(item, "shortVersionString")
        match = re.fullmatch(f"({BASE})-alpha\\.([0-9]+)", version or "")
        if not match or not 1 <= int(match[2]) <= MAX_ALPHA:
            raise ValueError(f"Invalid alpha version in feed: {version!r}")
        feed_base = parse_base(match[1])
        if feed_base >= base:
            base = feed_base
            number = int(match[2]) + 1
    if number > MAX_ALPHA:
        base, number = next_patch(base), 1
    return ".".join(map(str, base)) + f"-alpha.{number}", build_number(base, number)


def main():
    parser = argparse.ArgumentParser(description="Calculate the macOS version and build number.")
    commands = parser.add_subparsers(dest="channel", required=True)
    commands.add_parser("stable").add_argument("tag")
    alpha_parser = commands.add_parser("alpha")
    alpha_parser.add_argument("--plist-version", required=True)
    alpha_parser.add_argument("--latest-stable", default="")
    alpha_parser.add_argument("--feed", default="")
    args = parser.parse_args()
    try:
        version, build = (stable(args.tag) if args.channel == "stable" else
                          alpha(args.plist_version, args.latest_stable, args.feed))
    except ValueError as error:
        parser.error(str(error))
    print(version, build)


if __name__ == "__main__":
    main()
