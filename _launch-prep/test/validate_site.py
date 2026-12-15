"""Dependency-free static checks for the two new landing pages."""
from html.parser import HTMLParser
from pathlib import Path
import xml.etree.ElementTree as ET

ROOT = Path(__file__).resolve().parents[2]


class PageParser(HTMLParser):
    def __init__(self):
        super().__init__(convert_charrefs=True)
        self.ids = set()
        self.links = []
        self.title_count = 0
        self.h1_count = 0

    def handle_starttag(self, tag, attrs):
        attrs = dict(attrs)
        if "id" in attrs:
            self.ids.add(attrs["id"])
        if tag == "a" and "href" in attrs:
            self.links.append((attrs["href"], attrs))
        if tag == "title":
            self.title_count += 1
        if tag == "h1":
            self.h1_count += 1


PAGES = {
    "catalog/index.html": ("https://desire2tech.in/catalog/", "https://tally.so/r/2j46oM"),
    "account-management/index.html": ("https://desire2tech.in/account-management/", "https://tally.so/r/gb5ZxD"),
}

for relative, (canonical, tally_url) in PAGES.items():
    path = ROOT / relative
    source = path.read_text(encoding="utf-8")
    parser = PageParser()
    parser.feed(source)
    parser.close()
    assert parser.title_count == 1, (relative, "expected one title")
    assert parser.h1_count == 1, (relative, "expected one h1")
    assert f'<link rel="canonical" href="{canonical}">' in source
    for marker in ("og:title", "og:description", "og:url"):
        assert marker in source, (relative, marker)
    ctas = [attrs for _, attrs in parser.links if "data-tally-cta" in attrs]
    assert ctas, (relative, "no Tally CTAs marked")
    assert "is-disabled" not in source and 'aria-disabled="true"' not in source
    for attrs in ctas:
        assert attrs.get("href") == tally_url, (relative, "CTA destination", attrs.get("href"))
        assert attrs.get("target") == "_blank", (relative, "CTA should open in a new tab")
        assert attrs.get("rel") == "noopener noreferrer", (relative, "safe external link rel")
    for href, attrs in parser.links:
        if href.startswith("#"):
            assert href[1:] in parser.ids, (relative, "missing anchor", href)
        elif href.startswith("../"):
            destination = (path.parent / href.split("#", 1)[0]).resolve()
            assert destination.exists(), (relative, "missing local link", href)
    print(f"PASS {relative}: document landmarks, SEO metadata and local links")
    print(f"PASS {relative}: {len(ctas)} Tally CTA(s) link to {tally_url}; no disabled placeholders")

ET.parse(ROOT / "sitemap.xml")
sitemap = (ROOT / "sitemap.xml").read_text(encoding="utf-8")
for canonical, _ in PAGES.values():
    assert canonical in sitemap, ("missing from sitemap", canonical)
print("PASS sitemap.xml: valid XML and both canonical URLs present")

for js in ("funnel-tracking.js", "catalog/app.js", "account-management/app.js"):
    assert (ROOT / js).is_file(), js
for asset in (
    "catalog/Desiretech_Cataloging_Video.mp4",
    "catalog/catalog-video-poster.jpg",
    "account-management/account-video-poster.jpg",
    "Desiretech_Marketplace_Growth_Ad_Polished.mp4",
):
    assert (ROOT / asset).is_file(), asset
print("PASS scripts and referenced video/poster assets exist")

for relative in ("catalog/styles.css", "account-management/styles.css"):
    css = (ROOT / relative).read_text(encoding="utf-8")
    assert css.count("{") == css.count("}"), (relative, "unbalanced braces")
print("PASS CSS: brace balance")
