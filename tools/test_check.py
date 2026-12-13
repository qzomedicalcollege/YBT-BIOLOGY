"""Shape-only test data. No generated rows go into the question bank."""
from copy import deepcopy
from unittest import TestCase, main

from tools.check import CONTRACTS, EXAMPLES, KINDS, public_session, read, validate


def form_fixture():
    bio = read(EXAMPLES / "biology.json")
    chem = read(EXAMPLES / "chemistry.json")
    items = bio["questions"] + chem["questions"]
    stub = deepcopy(items[0]["source"])
    result = []
    for example, count in zip(items, KINDS.values()):
        for _ in range(count):
            n = len(result)
            row = deepcopy(example)
            row.pop("mediaId", None)
            row.update(id=f"test-{n}", familyId=f"test-{n}", source=stub, status="ready",
                       check={"method": "test fixture", "date": "2026-12-13"},
                       level="A" if n < 20 else "B" if n < 32 else "C")
            result.append(row)
    bio["questions"] = result
    return bio


class ContractChecks(TestCase):
    def setUp(self):
        self.catalog = read(CONTRACTS / "catalog.json")["subjects"]
        self.batch = form_fixture()

    def test_valid_form(self):
        validate(self.batch, self.catalog, exam=True)

    def test_malformed_forms(self):
        self.batch["contexts"].append({"id": "other", "text": "Test"})
        for index, field, value in [
            (0, "familyId", "test-1"), (0, "id", "test-1"), (0, "level", "C"),
            (25, "contextId", "other"), (0, "status", "review"), (1, "source", {}),
            (30, "rows", ["one"]), (35, "key", ["A", "A"]), (36, "key", ["A", "B", "C", "D"]),
            (2, "mediaId", "absent"), (3, "key", ["F"]), (4, "topic", "19")
        ]:
            with self.subTest(index=index, field=field), self.assertRaises(ValueError):
                bad = deepcopy(self.batch)
                bad["questions"][index][field] = value
                validate(bad, self.catalog, exam=True)

    def test_student_fields(self):
        self.batch["questions"][0]["privateNote"] = "private"
        session = public_session(self.batch)
        for row in session["questions"]:
            for field in ("key", "explanation", "privateNote", "check", "source"):
                self.assertNotIn(field, row)

    def test_unverified_image_on_context(self):
        self.batch["media"].append({
            "id": "image", "alt": "Test", "url": "https://example.org/",
            "author": "test", "license": "unknown", "rights": "pending"
        })
        self.batch["contexts"][0]["mediaId"] = "image"
        with self.assertRaises(ValueError):
            validate(self.batch, self.catalog, exam=True)


if __name__ == "__main__":
    main()
