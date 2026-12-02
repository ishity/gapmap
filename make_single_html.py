"""Bundle the GapMap app into one self-contained HTML file.

Usage:
    python make_single_html.py            # writes GapMap.html

Inlines data/vocab.js, data/acl-corpus.js, data/replay.js and harness.js into index.html and adds a full document skeleton, so the
result opens straight from disk (double-click) with no server. Run build_data.py first if the data
files are missing. Standard library only.
"""

from pathlib import Path

APP = Path(__file__).resolve().parent


def main() -> None:
    page = (APP / "index.html").read_text(encoding="utf-8")
    vocab = (APP / "data" / "vocab.js").read_text(encoding="utf-8")
    corpus = (APP / "data" / "acl-corpus.js").read_text(encoding="utf-8")
    for name, text in (("vocab.js", vocab), ("acl-corpus.js", corpus)):
        if "</script" in text.lower():
            raise SystemExit(f"{name} contains '</script' and cannot be inlined")

    tag = '<script src="data/vocab.js"></script>'
    if tag not in page:
        raise SystemExit("index.html no longer loads data/vocab.js the expected way")
    page = page.replace(tag, "<script>\n" + vocab + "</script>\n<script>\n" + corpus + "</script>")

    # Agent harness view: replay data (build_replay.py) and its script.
    for src, path in (("data/replay.js", APP / "data" / "replay.js"), ("harness.js", APP / "harness.js")):
        text = path.read_text(encoding="utf-8")
        if "</script" in text.lower():
            raise SystemExit(f"{src} contains '</script' and cannot be inlined")
        tag = f'<script src="{src}"></script>'
        if tag not in page:
            raise SystemExit(f"index.html no longer loads {src} the expected way")
        page = page.replace(tag, "<script>\n" + text + "</script>")

    # Split the page's head material (meta, title, fonts, style) from its body.
    cut = page.index('<div class="wrap">')
    head, body = page[:cut], page[cut:]
    html = (
        "<!doctype html>\n<html lang=\"en\">\n<head>\n" + head.strip() + "\n</head>\n<body>\n"
        + body.strip() + "\n</body>\n</html>\n"
    )
    import hashlib
    html = html.replace("__BUILD__", hashlib.sha256(html.encode("utf-8")).hexdigest()[:8])
    out = APP / "GapMap.html"
    out.write_text(html, encoding="utf-8")
    print(f"wrote {out} ({out.stat().st_size / 1e6:.2f} MB)")


if __name__ == "__main__":
    main()
