"""Validate the generated example site offline, including project subpaths."""

import json
import sys
from functools import cache
from html.parser import HTMLParser
from pathlib import Path
from urllib.parse import unquote, urljoin, urlsplit
from xml.etree import ElementTree


def require(condition, message):
    if not condition:
        raise ValueError(message)


def srcset_urls(value):
    for candidate in value.split(","):
        if parts := candidate.split(None, 1):
            yield parts[0]


class Page(HTMLParser):
    def __init__(self):
        super().__init__()
        self.urls = []
        self.kind = self.shell = self.css = self.config = None
        self.config_chunks = None

    def handle_starttag(self, tag, attrs):
        attrs = dict(attrs)
        if tag == "html":
            self.kind = attrs.get("data-rl-kind")
        if tag == "script":
            if attrs.get("id") == "rl-config":
                self.config_chunks = []
            if attrs.get("id") == "rl-shell":
                self.shell = attrs.get("src")
        if tag == "link" and attrs.get("rel") == "stylesheet":
            self.css = attrs.get("href")
        if tag == "meta" and (attrs.get("property") in ("og:image", "og:url")
                              or attrs.get("name") == "twitter:image"):
            require(attrs.get("content"), "Missing social meta content")
            self.urls.append(attrs["content"])
        for name in ("href", "src", "poster", "data-src"):
            if attrs.get(name):
                self.urls.append(attrs[name])
        if attrs.get("srcset"):
            self.urls.extend(srcset_urls(attrs["srcset"]))

    def handle_data(self, data):
        if self.config_chunks is not None:
            self.config_chunks.append(data)

    def handle_endtag(self, tag):
        if tag == "script" and self.config_chunks is not None:
            self.config = json.loads("".join(self.config_chunks))
            self.config_chunks = None


def check_site(root, base):
    origin = urlsplit(base)
    require(origin.hostname and base.endswith("/"), f"Invalid base URL: {base}")

    @cache
    def check_url(ref, page=base, *, external=False):
        require(ref, f"Empty URL on {page}")
        url = urlsplit(urljoin(page, ref))
        require(url.hostname not in {"localhost", "127.0.0.1", "::1"}, f"Local URL: {ref}")
        if external and (url.scheme not in ("http", "https") or url.hostname != origin.hostname):
            return
        path = unquote(url.path)
        require(url.netloc == origin.netloc and path.startswith(origin.path),
                f"{page}: URL outside {base}: {ref}")
        target = root / path.removeprefix(origin.path)
        if target.is_dir():
            target /= "index.html"
        require(target.resolve().is_relative_to(root) and target.is_file() and target.stat().st_size,
                f"{page}: missing or empty target for {ref}")
        return target

    def check_refs(value, key=None):
        if isinstance(value, dict):
            for name, child in value.items():
                check_refs(child, name)
        elif isinstance(value, list):
            for child in value:
                check_refs(child, key)
        elif isinstance(value, str):
            refs = list(srcset_urls(value)) if key == "srcset" else (value,)
            require(refs, "Empty srcset")
            for ref in refs:
                check_url(ref)

    def check_config(config):
        require(check_url(config["homeURL"]) == root / "index.html", "Incorrect homeURL")
        require(check_url(config["archiveURL"]) == root / "archive.json", "Incorrect archiveURL")
        for key in ("bootURL", "sceneURL", "modelURL", "searchClientURL"):
            check_url(config[key])
        check_refs({k: v for k, v in config.items() if k.endswith("URL")})

    for name in ("index.html", "404.html", "robots.txt"):
        check_url(name)
    for name, selector in (("index.xml", "./channel/item/link"), ("sitemap.xml", ".//{*}loc")):
        links = ElementTree.parse(check_url(name)).findall(selector)
        require(links, f"No links in {name}")
        for link in links:
            check_url(link.text)

    archive = json.loads(check_url("archive.json").read_text(encoding="utf-8"))
    require(archive["site"]["baseURL"] == base, "Unexpected archive baseURL")
    require(archive["columns"] and archive["records"], "Empty archive")
    for entry in archive["columns"] + archive["records"]:
        check_url(entry["url"])

    meta = json.loads(check_url("_search/meta.json").read_text(encoding="utf-8"))
    require(meta["pages"] and meta["chunks"], "Empty search index")
    for entry in meta["pages"]:
        check_url(entry[0])
    for chunk in meta["chunks"]:
        json.loads(check_url(chunk[2], base + "_search/").read_text(encoding="utf-8"))

    posts = 0
    for file in root.rglob("*.html"):
        page = Page()
        page.feed(file.read_text(encoding="utf-8"))
        page.close()
        address = base + file.relative_to(root).as_posix()
        for ref in page.urls:
            check_url(ref, address, external=True)
        if page.kind or file == root / "index.html":  # Hugo redirects have no theme shell.
            require(page.config and page.shell and page.css, f"Incomplete theme shell: {address}")
            check_url(page.shell)
            check_config(page.config)
        posts += page.kind == "post"
    require(posts, "No article pages")
    print(f"Checked {base} ({posts} articles, {len(meta['chunks'])} search chunks)")


if __name__ == "__main__":
    if len(sys.argv) != 3:
        sys.exit("Usage: check-site.py PUBLIC_DIR BASE_URL")
    check_site(Path(sys.argv[1]).resolve(), sys.argv[2])
