"""Assemble and verify disjoint biology exams using the public bank and private keys."""
import argparse
import json
from collections import Counter, defaultdict, deque
from itertools import product
from pathlib import Path

from build_bank import ROOT, dump, exam_copy, public_copy
from tools.check import KINDS, read, require, validate

LEVELS = {"A": 20, "B": 12, "C": 8}
COMPOSITE_LEVELS = (
    {"A": 3, "B": 2}, {"A": 3, "B": 1, "C": 1},
    {"A": 3, "C": 2}, {"A": 4, "B": 1}, {"A": 4, "C": 1}, {"A": 5},
    {"A": 2, "B": 3}, {"A": 2, "B": 2, "C": 1},
    {"A": 1, "B": 3, "C": 1}, {"A": 1, "B": 4},
    {"B": 4, "C": 1}, {"B": 5},
)
MAX_SCORE = 50
FORM_TARGET = 12


def question_map(bank):
    result = {q["id"]: q for q in bank["questions"]}
    require(len(result) == len(bank["questions"]), "Сұрақ ID-лері қайталанды")
    return result


def media_ids(bank):
    contextual = {c["id"]: c.get("mediaId") for c in bank["contexts"]}
    return {q["id"]: q.get("mediaId") or contextual.get(q.get("contextId"))
            for q in bank["questions"]}


def check_index(bank, index, minimum):
    forms = index["forms"]
    require(index["version"] == 1 and len(forms) >= minimum, "Нұсқа жеткіліксіз")
    all_ids, all_families, form_ids = set(), set(), set()
    questions = question_map(bank)
    contexts = {c["id"] for c in bank["contexts"]}
    media = {m["id"]: m["rights"] for m in bank["media"]}
    images = media_ids(bank)
    for form in forms:
        ids = form["questionIds"]
        require(form["id"] not in form_ids, "Нұсқа ID-і қайталанды")
        require(len(ids) == 40 and len(set(ids)) == 40, "40 бірегей сұрақ қажет")
        require(not all_ids.intersection(ids), "Сұрақ әртүрлі нұсқада қайталанды")
        rows = [questions[qid] for qid in ids]
        families = {q["familyId"] for q in rows}
        require(len(families) == 40 and not families.intersection(all_families),
                "Сұрақ тобы қайталанды")
        require([q["type"] for q in rows] == [kind for kind, n in KINDS.items() for _ in range(n)],
                "Тапсырмалардың саны не реті сәйкес емес")
        require(Counter(q["level"] for q in rows) == LEVELS, "A/B/C теңгерімі қате")
        group = {q["contextId"] for q in rows[25:30]}
        require(len(group) == 1 and group <= contexts, "Бір тұтас контекст қажет")
        require(all(q["status"] == "ready" for q in rows), "Жаттығуға дайын сұрақ қажет")
        require(all(not images[qid] or media.get(images[qid]) == "cleared" for qid in ids),
                "Суретті қолдану құқығы расталмаған")
        require(form["levels"] == LEVELS and form["maxScore"] == MAX_SCORE, "Нұсқа есебі қате")
        all_ids.update(ids)
        all_families.update(families)
        form_ids.add(form["id"])
    return len(all_ids)


def form_record(number, ids):
    return {"id": f"bio-exam-{number:02}", "questionIds": ids, "maxScore": MAX_SCORE,
            "levels": LEVELS}


def level_needs(group, pool):
    levels = Counter(q["level"] for q in group)
    for match, multi in product(COMPOSITE_LEVELS, repeat=2):
        needs = {(kind, level): mix.get(level, 0)
                 for kind, mix in (("match", match), ("multi", multi)) for level in LEVELS}
        for level, required in LEVELS.items():
            needs["single", level] = required - levels[level] - match.get(level, 0) - multi.get(level, 0)
        if all(0 <= count <= len(pool[slot]) for slot, count in needs.items()):
            return needs
    return None


def assemble(bank, first, maximum):
    questions = question_map(bank)
    used = {questions[qid]["familyId"] for qid in first}
    forms = [form_record(1, first)]
    pool = defaultdict(deque)
    contexts = defaultdict(list)
    for row in bank["questions"]:
        if row["status"] != "ready" or row["familyId"] in used:
            continue
        if row["type"] == "context":
            contexts[row["contextId"]].append(row)
        else:
            pool[row["type"], row["level"]].append(row["id"])

    for group in contexts.values():
        if len(forms) == maximum:
            break
        if len(group) != KINDS["context"]:
            continue
        needs = level_needs(group, pool)
        if needs is None:
            continue
        rows = []
        for kind in KINDS:
            if kind == "context":
                rows.extend(q["id"] for q in group)
            else:
                for level in LEVELS:
                    rows.extend(pool[kind, level].popleft() for _ in range(needs[kind, level]))
        forms.append(form_record(len(forms) + 1, rows))
    return {"version": 1, "forms": forms}


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--public-only", action="store_true")
    parser.add_argument("--min-forms", default=1, type=int)
    args = parser.parse_args()
    public_dir = ROOT / "content/biology"
    private_dir = ROOT / "private/biology"
    public = read(public_dir / "bank.json")
    index_path = public_dir / "exam-index.public.json"
    if args.public_only:
        index = read(index_path)
    else:
        bank = read(private_dir / "bank.json")
        require(public == public_copy(bank), "Ашық қор жабық қордың кілтсіз көшірмесіне сай емес")
        previous = read(index_path) if index_path.is_file() else {"forms": []}
        if len(previous["forms"]) == FORM_TARGET:
            index = previous
        else:
            index = assemble(bank, read(private_dir / "exam-ids.json"), maximum=FORM_TARGET)
        check_index(bank, index, args.min_forms)
        catalog = read(ROOT / "contracts/catalog.json")["subjects"]
        for form in index["forms"]:
            exam = exam_copy(bank, form["questionIds"])
            validate(exam, catalog, exam=True)
            dump(private_dir / "forms" / (form["id"] + ".json"), exam)
        dump(index_path, index)

    require(all("key" not in q and "explanation" not in q for q in public["questions"]),
            "Ашық қорда жауап не түсіндірме бар")
    distinct = check_index(public, index, args.min_forms)
    stats = {"questions": len(public["questions"]), "terms": len(public["terms"]),
             "levels": dict(Counter(q["level"] for q in public["questions"])),
             "types": dict(Counter(q["type"] for q in public["questions"])),
             "statuses": dict(Counter(q["status"] for q in public["questions"])),
             "topics": dict(sorted(Counter(q["topic"] for q in public["questions"]).items())),
             "imageQuestions": sum(bool(m) for m in media_ids(public).values()),
             "clearedMedia": sum(m["rights"] == "cleared" for m in public["media"]),
             "forms": len(index["forms"]), "distinctExamQuestions": distinct}
    if args.public_only:
        require(read(public_dir / "bank-stats.json") == stats, "Санақ ашық қорға сәйкес емес")
    else:
        dump(public_dir / "bank-stats.json", stats)
    print(json.dumps(stats, ensure_ascii=False))


if __name__ == "__main__":
    main()
