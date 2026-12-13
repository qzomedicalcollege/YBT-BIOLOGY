"""Smoke checks for Өркен v1 hand-offs. Only the Python standard library is needed."""
import argparse
import json
import sys
from collections import Counter
from datetime import date
from pathlib import Path
from urllib.parse import urlsplit

ROOT = Path(__file__).resolve().parents[1]
CONTRACTS = ROOT / "contracts"
EXAMPLES = CONTRACTS / "examples"
KINDS = {"single": 25, "context": 5, "match": 5, "multi": 5}
PUBLIC = ("id", "type", "prompt", "options", "rows", "contextId", "mediaId")


def read(file):
    return json.loads(file.read_text(encoding="utf-8"))


def require(condition, message):
    if not condition:
        raise ValueError(message)


def strings(record, *names):
    for name in names:
        value = record.get(name)
        require(isinstance(value, str) and value.strip(), f"{name} бос не мәтін емес")


def url(record):
    parts = urlsplit(record["url"])
    require(parts.scheme == "https" and parts.hostname, "HTTPS сілтемесін көрсет")


def source(s, books):
    strings(s, "bookId", "chapter", "paragraph", "url")
    url(s)
    require(s["bookId"] in books, "Кітап пән каталогында жоқ")
    require(type(s["part"]) is int and 1 <= s["part"] <= books[s["bookId"]]["parts"], "Том қате")
    require(type(s["page"]) is int and s["page"] > 0, "Бет нөмірі қате")
    if "endPage" in s:
        require(type(s["endPage"]) is int and s["endPage"] >= s["page"], "Соңғы бет қате")


def index(items, name):
    require(isinstance(items, list), f"{name} массив болсын")
    result = {}
    for item in items:
        strings(item, "id")
        require(item["id"] not in result, f"{name} ішінде ID қайталанды: {item['id']}")
        result[item["id"]] = item
    return result


def validate(batch, catalog, exam=False):
    subject = batch["subject"]
    require(batch["version"] == 1 and subject in catalog, "Пән не нұсқа қате")
    books = catalog[subject]["books"]
    contexts = index(batch["contexts"], "contexts")
    media = index(batch["media"], "media")
    terms = index(batch["terms"], "terms")
    questions = index(batch["questions"], "questions")
    require(questions, "Сұрақ жоқ")
    for m in media.values():
        strings(m, "url", "author", "license", "rights", "alt")
        url(m)
        require(m["rights"] in ("cleared", "pending"), "Сурет құқығы қате")
        if "path" in m:
            path = (ROOT / m["path"]).resolve()
            require(m["rights"] == "cleared" and path.is_relative_to(ROOT)
                    and not Path(m["path"]).is_absolute() and path.is_file(), "Суреттің жолы не құқығы қате")
    for t in terms.values():
        strings(t, "name", "definition")
        source(t["source"], books)
    for ctx in contexts.values():
        strings(ctx, "text")
    for item in [*terms.values(), *contexts.values(), *questions.values()]:
        if "mediaId" in item:
            require(item["mediaId"] in media, f"{item['id']} суреті табылмады")
    for num, q in enumerate(questions.values(), 1):
        try:
            strings(q, "familyId", "topic", "objective", "prompt", "explanation", "status", "type", "level")
            require(q["status"] in ("sample", "draft", "review", "ready"), "Күй қате")
            require(q["topic"] in catalog[subject]["topics"], "Тақырып жоқ")
            require(q["level"] in ("A", "B", "C"), "Деңгей қате")
            source(q["source"], books)
            kind = q["type"]
            require(kind in KINDS, "Сұрақ түрі қате")
            require(("contextId" in q) == (kind == "context"), "Контекст байланысы қате")
            if kind == "context":
                require(q["contextId"] in contexts, "Контекст жоқ")
            options, key = q["options"], q["key"]
            n = 6 if kind == "multi" else 4
            require(isinstance(options, list) and len(options) == n
                    and all(isinstance(x, str) and x.strip() for x in options)
                    and len({x.strip() for x in options}) == n, "Нұсқалар саны не қайталануы қате")
            require(isinstance(key, list) and all(x in list("ABCDEF"[:n]) for x in key), "Кілт жарамсыз")
            require(("rows" in q) == (kind == "match"), "Сәйкестік жолдары қате")
            if kind == "match":
                require(isinstance(q["rows"], list) and len(q["rows"]) == 2 and len(key) == 2
                        and all(isinstance(x, str) and x.strip() for x in q["rows"]), "Екі қатар мен екі жауап керек")
            else:
                require(len(set(key)) == len(key) and 1 <= len(key) <= (3 if kind == "multi" else 1),
                        "Кілттегі жауап саны қате")
            if q["status"] == "ready":
                strings(q["check"], "method", "date")
                date.fromisoformat(q["check"]["date"])
                for obj in (q, contexts.get(q.get("contextId"), {})):
                    if "mediaId" in obj:
                        require(media[obj["mediaId"]]["rights"] == "cleared", "Сурет құқығы расталмаған")
        except (ValueError, TypeError, KeyError, AttributeError) as err:
            raise ValueError(f"№{num} {q['id']}: {err}") from err
    if exam:
        rows = list(questions.values())
        require(len(rows) == 40, "Бір пәнге 40 сұрақ қажет")
        require(all(q["status"] == "ready" for q in rows), "Барлық сұрақ ready күйінде болсын")
        require(len({q["familyId"] for q in rows}) == 40, "Бір үлгі екі рет алынды")
        require([q["type"] for q in rows] == [kind for kind, n in KINDS.items() for _ in range(n)],
                "Түрлердің реті мен санын тексер")
        require(len({q["contextId"] for q in rows[25:30]}) == 1, "Бір ортақ контекст қажет")
        require(Counter(q["level"] for q in rows) == {"A": 20, "B": 12, "C": 8}, "A/B/C үлесі қате")


def public_session(batch):
    # Explicit allowlists prevent new authoring fields leaking into a test.
    def subset(row, fields):
        return {k: row[k] for k in fields if k in row}
    return {
        "id": "demo-" + batch["subject"], "mode": "practice", "subject": batch["subject"],
        "questions": [subset(q, PUBLIC) for q in batch["questions"]],
        "contexts": [subset(c, ("id", "text", "mediaId")) for c in batch["contexts"]],
        "media": [subset(m, ("id", "alt", "path")) for m in batch["media"] if m["rights"] == "cleared"],
        "answers": {}
    }


def main():
    cli = argparse.ArgumentParser(description=__doc__)
    cli.add_argument("batch", nargs="*", type=Path)
    cli.add_argument("--exam", action="store_true", help="40 тапсырманың шарттарын тексер")
    args = cli.parse_args()
    if args.exam and not args.batch:
        cli.error("--exam үшін топтама файлын бер")
    catalog = read(CONTRACTS / "catalog.json")["subjects"]
    for subject, n, count in [("biology", 12, 8), ("chemistry", 19, 7)]:
        section = catalog[subject]
        require(len(section["topics"]) == n and len(section["books"]) == count, "2026 каталогы толық емес")
    sessions = []
    for path in args.batch or [EXAMPLES / f"{s}.json" for s in ("biology", "chemistry")]:
        batch = read(path)
        try:
            validate(batch, catalog, args.exam)
        except (ValueError, KeyError, TypeError, AttributeError) as err:
            raise ValueError(f"{path}: {err}") from err
        if not args.batch:
            sessions.append(public_session(batch))
        print(f"OK {path.name}: {len(batch['questions'])} тапсырма")
    if not args.batch:
        require({q["type"] for s in sessions for q in s["questions"]} == set(KINDS), "Төрт түрді де көрсет")
        require(read(EXAMPLES / "student.json") == {"sessions": sessions}, "Оқушы үлгісін тексер")
        print("OK 15 басылым, 31 тақырып, 4 тапсырма түрі, кілтсіз оқушы үлгісі")


if __name__ == "__main__":
    try:
        main()
    except (OSError, ValueError, TypeError, KeyError, AttributeError) as error:
        sys.exit(f"Қате: {error}")
