"""Check the key-free chemistry corpus and exam index."""

from collections import Counter
from pathlib import Path

from publish import PUBLIC_FIELDS, SOURCE_FIELDS, ROOT, read

DIRECTORY = Path(__file__).resolve().parent
KINDS = {"single": 25, "context": 5, "match": 5, "multi": 5}
LEVELS = {"A": 20, "B": 12, "C": 8}
PUBLIC_BOOK_FIELDS = ("grade", "authors", "publisher", "year", "stream")


def require(condition, reason):
    if not condition:
        raise ValueError(reason)


def check_public(bank, catalog):
    require(set(bank) == {"version", "subject", *PUBLIC_FIELDS}, "Unexpected top-level field")
    require(bank["version"] == 1 and bank["subject"] == "chemistry", "Wrong bank version or subject")
    seen_ids = set()
    for collection, fields in PUBLIC_FIELDS.items():
        has_sources = collection in ("questions", "terms")
        allowed = set(fields) | ({"source"} if has_sources else set())
        for row in bank[collection]:
            require(set(row) <= allowed, f"Unexpected field in {collection}")
            require(row["id"] not in seen_ids, f"Duplicate id {row['id']}")
            seen_ids.add(row["id"])
            if has_sources:
                source = row["source"]
                require(set(source) <= set(SOURCE_FIELDS + PUBLIC_BOOK_FIELDS), "Unexpected source field")
                book = catalog["books"][source["bookId"]]
                require(all(source[field] == book[field] for field in PUBLIC_BOOK_FIELDS),
                        f"Book metadata differs from the catalog: {row['id']}")
                require(type(source["page"]) is int and source["page"] > 0 and source["paragraph"],
                        f"No printed page or paragraph: {row['id']}")
    questions = {row["id"]: row for row in bank["questions"]}
    require(len({row["familyId"] for row in questions.values()}) == len(questions), "Duplicate family")
    media = {row["id"]: row for row in bank["media"]}
    contexts = {row["id"] for row in bank["contexts"]}
    for row in questions.values():
        require(row["status"] == "ready", f"Unexpected status: {row['id']}")
        require(row["topic"] in catalog["topics"] and row["level"] in LEVELS, f"Invalid topic or level: {row['id']}")
        require(row["type"] in KINDS, f"Unexpected task type: {row['id']}")
        option_count = 6 if row["type"] == "multi" else 4
        require(len(row["options"]) == len(set(row["options"])) == option_count,
                f"Unexpected options: {row['id']}")
        require(("contextId" in row) == (row["type"] == "context"), f"Wrong context field: {row['id']}")
        require(row.get("contextId") in contexts | {None}, f"Missing context: {row['id']}")
        require(("rows" in row) == (row["type"] == "match"), f"Wrong matching fields: {row['id']}")
        if row["type"] == "match":
            require(len(row["rows"]) == 2, f"Wrong matching rows: {row['id']}")
    for row in [*questions.values(), *bank["contexts"], *bank["terms"]]:
        if "mediaId" in row:
            require(row["mediaId"] in media, f"Missing media: {row['id']}")
    for item in media.values():
        require(item["rights"] == "cleared" and (ROOT / item["path"]).resolve().is_relative_to(ROOT)
                and (ROOT / item["path"]).is_file(), f"Media is missing or uncleared: {item['id']}")
    return questions


def check_forms(forms, questions):
    used = set()
    seen_forms = set()
    order = [kind for kind, size in KINDS.items() for _ in range(size)]
    for form in forms:
        require(set(form) == {"id", "questionIds", "maxScore", "levels"}, "Unexpected form fields")
        require(form["id"] not in seen_forms, "Duplicate form id")
        seen_forms.add(form["id"])
        question_ids = form["questionIds"]
        require(len(question_ids) == len(set(question_ids)) == 40, f"Wrong form size: {form['id']}")
        require(used.isdisjoint(question_ids), "A question is repeated across forms")
        used.update(question_ids)
        rows = [questions[qid] for qid in question_ids]
        require(form["maxScore"] == 50 and form["levels"] == LEVELS, "Wrong score or level declaration")
        require([q["type"] for q in rows] == order, f"Wrong question order: {form['id']}")
        require(Counter(q["level"] for q in rows) == LEVELS, f"Wrong levels: {form['id']}")
        require(len({q["contextId"] for q in rows[25:30]}) == 1, f"Mixed context: {form['id']}")
    return used


def main():
    catalog = read(ROOT / "contracts/catalog.json")["subjects"]["chemistry"]
    bank = read(DIRECTORY / "bank.public.json")
    starter = read(DIRECTORY / "batch-001.public.json")
    stats = read(DIRECTORY / "bank-stats.json")
    exam_index = read(DIRECTORY / "exam-index.public.json")
    questions = check_public(bank, catalog)
    original = check_public(starter, catalog)
    require(len(original) == 40 and all(questions[qid] == q for qid, q in original.items()),
            "Original public chemistry questions were changed")
    require(all(term in bank["terms"] for term in starter["terms"]), "Original terms were changed")
    require(set(exam_index) == {"version", "forms"} and exam_index["version"] == 1, "Wrong exam index schema")
    forms = exam_index["forms"]
    require(forms[0]["questionIds"] == list(original), "The initial exam order was changed")
    used = check_forms(forms, questions)
    require(stats["questions"] == len(questions) and stats["examForms"] == len(forms), "Wrong counts")
    require(stats["terms"] == len(bank["terms"]) and stats["images"] == len(bank["media"]), "Wrong asset counts")
    require(stats["topics"] == sorted({q["topic"] for q in questions.values()}), "Wrong topic coverage")
    print(f"OK {len(questions)} public questions, {len(forms)} forms, {len(used)} disjoint question IDs")


if __name__ == "__main__":
    main()
