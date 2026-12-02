"""Build the GapMap app's bundled data from the plugins' own files.

Usage:
    python build_data.py <corpus.json> <acl-full.json>

<corpus.json>   COMP580_yi10_datagen/gapmap-corpus-gen/corpus.json (ACL Anthology 2016-2024, ids, years,
                keyword indices; no titles or abstracts)
<acl-full.json> COMP580_yi10_3/src/plugin/data/acl-full.json (the 493 concepts with their 32-dim integer
                embeddings: all-MiniLM-L6-v2, randomly projected)

Writes, as plain scripts so the page also works when opened straight from disk:
    data/vocab.js       window.GAPMAP_VOCAB  = {names, embeddings}
    data/acl-corpus.js  window.GAPMAP_CORPUS = {source, papers: [[id, year, [concept indices]], ...]}

Deterministic: same inputs, same bytes. Standard library only.
"""

import json
import sys
from pathlib import Path


def main(corpus_path: str, concepts_path: str) -> None:
    corpus = json.loads(Path(corpus_path).read_text(encoding="utf-8"))
    concepts = json.loads(Path(concepts_path).read_text(encoding="utf-8"))["concepts"]

    names = [c["name"] for c in concepts]
    if names != corpus["keywords"]:
        raise SystemExit("concept names in acl-full.json differ from corpus.json keywords")

    out = Path(__file__).resolve().parent / "data"
    out.mkdir(exist_ok=True)

    vocab = {"names": names, "embeddings": [c["embedding"] for c in concepts]}
    (out / "vocab.js").write_text(
        "window.GAPMAP_VOCAB = " + json.dumps(vocab, separators=(",", ":")) + ";\n", encoding="utf-8"
    )

    lines = [json.dumps([p["id"], p["year"], p["concepts"]], separators=(",", ":")) for p in corpus["papers"]]
    header = {"source": "ACL Anthology, https://aclanthology.org/, CC BY 4.0", "years": corpus["years"]}
    body = (
        "window.GAPMAP_CORPUS = {\"meta\":" + json.dumps(header, separators=(",", ":")) + ",\"papers\":[\n"
        + ",\n".join(lines) + "\n]};\n"
    )
    (out / "acl-corpus.js").write_text(body, encoding="utf-8")
    print(f"vocab: {len(names)} concepts; corpus: {len(lines)} papers -> {out}")


if __name__ == "__main__":
    if len(sys.argv) != 3:
        raise SystemExit(__doc__)
    main(sys.argv[1], sys.argv[2])
