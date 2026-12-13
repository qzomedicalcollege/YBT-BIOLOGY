"""Build a private answer bank and its allowlisted public copy.

Authoring records are local JSON. Each record gives answers as option text.
A separate solve file maps question IDs to A–F answers from the keyless copy.
"""
import argparse
import csv
import json
import random
import re
import sys
import unicodedata
from collections import Counter, defaultdict
from pathlib import Path

ROOT = Path(__file__).resolve().parents[2]
sys.path.insert(0, str(ROOT))
from tools.check import read, validate


def normalized(text):
    return " ".join(re.findall(r"\w+", unicodedata.normalize("NFKC", text).casefold()))


def dump(path, data):
    path.parent.mkdir(parents=True, exist_ok=True)
    path.write_text(json.dumps(data, ensure_ascii=False, indent=2) + "\n", encoding="utf-8")


def prepare_question(row):
    question = dict(row)
    if "answers" in question:
        answers = question.pop("answers")
        options = list(question["options"])
        random.Random(question["id"]).shuffle(options)
        question["options"] = options
        question["key"] = ["ABCDEF"[options.index(answer)] for answer in answers]
    return question


def audit(questions, solves, date):
    fingerprints, families = set(), set()
    for question in questions:
        question_id = question["id"]
        fingerprint = normalized(question["prompt"]), tuple(
            sorted(normalized(option) for option in question["options"])
        )
        family = question["familyId"]
        if fingerprint in fingerprints or family in families:
            raise ValueError(f"Қайталанған тапсырма: {question_id}")
        fingerprints.add(fingerprint)
        families.add(family)
        result = solves.get(question_id)
        if question.pop("hold", None):
            question["status"] = "review"
        elif result == question["key"] or (
            question["type"] == "multi" and result and set(result) == set(question["key"])
        ):
            question["status"] = "ready"
            question["check"] = {
                "method": "Дерекке сүйеніп, кілтсіз қайта шешу және кілтпен автоматты салыстыру",
                "date": date,
            }
        else:
            question["status"] = "review"
        question["validation"] = {"schema": "passed", "keylessRescore": (
            "missing" if result is None else "passed" if question["status"] == "ready" else "review"
        )}


def public_copy(batch):
    allowed = ("id", "familyId", "topic", "objective", "source", "type", "level", "prompt",
               "options", "rows", "contextId", "mediaId", "status", "validation")
    return dict(batch, distribution="keyless-public", questions=[
        {field: question[field] for field in allowed if field in question}
        for question in batch["questions"]
    ])


def coverage(path, batch, topics):
    groups = defaultdict(list)
    for question in batch["questions"]:
        s = question["source"]
        groups[(question["topic"], s["bookId"], s["part"], s["chapter"],
                s["paragraph"], question["objective"])].append(question)
    with path.open("w", encoding="utf-8", newline="") as stream:
        writer = csv.writer(stream, lineterminator="\n")
        writer.writerow(("topic", "bookId", "part", "chapter", "paragraph", "objective",
                         "uniqueReady", "review", "terms", "figures", "notes"))
        for fields, questions in sorted(groups.items()):
            writer.writerow((*fields, sum(q["status"] == "ready" for q in questions),
                             sum(q["status"] == "review" for q in questions), "", "",
                             "Беттер: " + ", ".join(sorted({str(q["source"]["page"]) for q in questions}, key=int))))
        for topic in topics.keys() - {fields[0] for fields in groups}:
            writer.writerow((topic, "", "", "", "", "", 0, 0, "", "", "Қамтылмаған"))


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("input", type=Path)
    parser.add_argument("solves", type=Path)
    parser.add_argument("--date", required=True)
    parser.add_argument("--limit", type=int, required=True)
    parser.add_argument("--exam", type=Path, help="Ordered JSON list of 40 ready IDs")
    args = parser.parse_args()
    batch = read(args.input)
    catalog = read(ROOT / "contracts/catalog.json")["subjects"]
    questions = [prepare_question(q) for q in batch["questions"][:args.limit]]
    batch["questions"] = questions
    audit(questions, read(args.solves), args.date)
    validate(batch, catalog)
    if len(questions) != args.limit:
        raise ValueError(f"Межеге сұрақ жетпейді: {len(questions)}/{args.limit}")
    public_dir = ROOT / "content/biology"
    private_dir = ROOT / "private/biology"
    dump(private_dir / "bank.json", batch)
    dump(public_dir / "bank.json", public_copy(batch))
    coverage(public_dir / "bank-coverage.csv", batch, catalog["biology"]["topics"])
    if args.exam:
        index = {q["id"]: q for q in questions}
        exam = dict(batch, questions=[index[qid] for qid in read(args.exam)])
        validate(exam, catalog, exam=True)
        dump(private_dir / "exam-001.json", exam)
        dump(public_dir / "exam-001.json", public_copy(exam))
    print("Тапсырма:", len(questions), dict(Counter(q["status"] for q in questions)))
    print("Термин:", len(batch["terms"]), "Тақырып:", len({q["topic"] for q in questions}))


if __name__ == "__main__":
    main()
