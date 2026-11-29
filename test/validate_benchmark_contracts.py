"""Validate emitted benchmark artifacts against the pinned owner."""

import json
import os
from pathlib import Path
import subprocess
import sys
import types


def read_json(path):
    return json.loads(path.read_bytes())


def owner_validator(owner):
    revision = subprocess.check_output(
        ["git", "-C", str(owner), "rev-parse", "HEAD"], text=True
    ).strip()
    source = subprocess.check_output(
        ["git", "--no-lazy-fetch", "-C", str(owner), "show", f"{revision}:test/test_schemas.py"]
    )
    module = types.ModuleType("pinned_contracts")
    module.__file__ = str(owner / "test/test_schemas.py")
    exec(compile(source, module.__file__, "exec"), module.__dict__)
    return module


def validate(owner, validator, bundle, require_live):
    for schema_name, artifact in (
        ("bench-report.v1", "bench-report.json"),
        ("eval-receipt.v1", "eval-receipt.json"),
    ):
        schema = read_json(owner / "schemas" / f"{schema_name}.json")
        doc = read_json(bundle / artifact)
        validator.EcmaDraft7Validator(
            schema, format_checker=validator.FORMAT_CHECKER
        ).validate(doc)
        errors = validator.validate_semantic(schema_name, doc, require_live=require_live)
        assert not errors, errors


def check_bench_lab(root, live, advisory):
    sys.path.insert(0, root)
    from benchlab.bundle import RAW_SAMPLES_COLUMNS
    from benchlab.schema import assert_valid_report, validate_bench_record

    assert_valid_report(read_json(live / "bench-report.json"), require_live=True)
    assert_valid_report(read_json(advisory / "bench-report.json"), require_live=False)
    header = (live / "raw-samples.tsv").read_text().splitlines()[0].split("\t")
    assert tuple(header) == RAW_SAMPLES_COLUMNS, header
    for line in (live / "bench-records.jsonl").read_text().splitlines():
        if line.strip():
            assert not (errors := validate_bench_record(line)), errors


def main():
    owner, live, advisory = (Path(arg) for arg in sys.argv[1:])
    validator = owner_validator(owner)
    validate(owner, validator, live, require_live=True)
    validate(owner, validator, advisory, require_live=False)
    if bench_lab := os.getenv("BENCH_LAB_TEST_ROOT"):
        check_bench_lab(bench_lab, live, advisory)
    print("ALL_VALIDATIONS_OK")


if __name__ == "__main__":
    main()
