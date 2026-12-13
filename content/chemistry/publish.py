"""Export a validated private chemistry batch using a public field allowlist."""

import argparse
import json
import sys
from pathlib import Path

ROOT = Path(__file__).resolve().parents[2]
sys.path.insert(0, str(ROOT))
from tools.check import read, validate


PUBLIC_FIELDS = {
    "questions": ("id", "familyId", "topic", "objective", "type", "level",
                  "prompt", "options", "rows", "contextId", "mediaId", "status"),
    "contexts": ("id", "text", "mediaId"),
    "terms": ("id", "name", "definition", "mediaId"),
    "media": ("id", "alt", "url", "author", "license", "rights", "path"),
}
SOURCE_FIELDS = ("bookId", "part", "chapter", "paragraph", "page", "endPage", "url", "figure")


def select(record, fields):
    return {field: record[field] for field in fields if field in record}


def public_batch(batch, catalog):
    ready = [question for question in batch["questions"] if question["status"] == "ready"]
    contexts_used = {question.get("contextId") for question in ready}
    contexts = [context for context in batch["contexts"] if context["id"] in contexts_used]
    terms = batch["terms"]
    media_used = {record.get("mediaId") for record in [*ready, *contexts, *terms]}
    media = [item for item in batch["media"] if item["id"] in media_used and item["rights"] == "cleared"]
    records = {"questions": ready, "contexts": contexts, "terms": terms, "media": media}
    result = select(batch, ("version", "subject"))
    for collection, rows in records.items():
        result[collection] = []
        for row in rows:
            public = select(row, PUBLIC_FIELDS[collection])
            if "source" in row and collection in ("questions", "terms"):
                source = select(row["source"], SOURCE_FIELDS)
                book = catalog["chemistry"]["books"][source["bookId"]]
                source.update(select(book, ("grade", "authors", "publisher", "year", "stream")))
                public["source"] = source
            result[collection].append(public)
    return result


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("private", type=Path)
    parser.add_argument("public", type=Path)
    parser.add_argument("--exam", action="store_true")
    args = parser.parse_args()
    if args.private.resolve().is_relative_to(ROOT):
        parser.error("The private batch must be outside the shared repository.")
    if args.private.resolve() == args.public.resolve():
        parser.error("The public file must be different from the private batch.")
    catalog = read(ROOT / "contracts" / "catalog.json")["subjects"]
    batch = read(args.private)
    if batch["subject"] != "chemistry":
        parser.error("The batch must use the chemistry catalog.")
    validate(batch, catalog, exam=args.exam)
    public = public_batch(batch, catalog)
    args.public.parent.mkdir(parents=True, exist_ok=True)
    temp = args.public.with_suffix(args.public.suffix + ".tmp")
    temp.write_text(json.dumps(public, ensure_ascii=False, indent=2) + "\n", encoding="utf-8")
    temp.replace(args.public)
    print(f"OK {len(public['questions'])} public questions")


if __name__ == "__main__":
    main()
