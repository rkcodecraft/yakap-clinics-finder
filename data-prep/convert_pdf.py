#!/usr/bin/env python3
"""
Convert PhilHealth's "List of Accredited YAKAP Clinics" PDF into clinics.json.

Usage:
    python convert_pdf.py YAKAP.pdf -o clinics.json
    python convert_pdf.py YAKAP.pdf -o clinics.json --prev old_clinics.json   # quarterly diff

Requires: pip install pdfplumber

How it works
- The PDF is a ruled table (exported from Excel), so pdfplumber's table extraction
  gives one cell per field, with wrapped lines already inside the cell.
- Region / province-or-city headers are merged one-cell rows. They are told apart by
  text style: province/city headers are red (9.7pt), region headers are black (10.2pt).
  The current region/area is carried forward across page breaks.
- Checks at the end are the real safety net: row numbers must run 1..N without gaps.
"""
import argparse
import datetime as dt
import hashlib
import json
import re
import sys
from collections import Counter

import pdfplumber

EXPECTED_HEADER = ["", "NAME OF HEALTH FACILITY", "TEL_NO", "EMAIL", "STREET",
                   "MUNICIPALITY", "EXPIRE DATE", "SEC"]
NCR_REGION_KEY = "NATIONAL CAPITAL REGION"


# ----------------------------------------------------------------- helpers
def squash(s):
    """Collapse whitespace/newlines inside a cell into single spaces."""
    return re.sub(r"\s+", " ", (s or "")).strip()


def clean_street(s):
    s = squash(s)
    s = re.sub(r"[\s,]+$", "", s)          # trailing commas
    return s


def parse_emails(cell):
    """Emails wrap mid-word across lines, so join lines WITHOUT a space first."""
    raw = (cell or "").replace("\n", "")
    raw = re.sub(r"\(\s*hof\s*\)", "", raw, flags=re.I)         # "(HOF)" annotation
    raw = re.sub(r"\s+@", "@", raw)                      # "name @gmail.com"
    raw = re.sub(r"\s*([/;])\s*", r"\1", raw).strip()
    # two emails glued together with no separator: "...gmail.comother@yahoo.com"
    raw = re.sub(r"(@[A-Za-z0-9\-]+(?:\.[A-Za-z0-9\-]+)*?\.(?:com\.ph|edu\.ph|gov\.ph|com|net|org|ph))"
                 r"(?=[A-Za-z0-9._%+\-]+@)", r"\1/", raw, flags=re.I)
    # a comma is a separator only when an email sits on BOTH sides of it
    raw = re.sub(r"(@[^,/;\s]+),(?=[^,/;\s]*@)", r"\1/", raw)
    parts = [p.strip(" .,;").lower() for p in re.split(r"[/;\s]+", raw) if p.strip(" .,;")]
    out, bad = [], []
    for p in parts:
        local, at, domain = p.partition("@")
        p = local + at + re.sub(r"\.{2,}", ".", domain)            # "gmail..com" -> "gmail.com"
        if re.fullmatch(r"[a-z0-9._%+\-]+@[a-z0-9\-]+(\.[a-z0-9\-]+)+", p):
            if p not in out:
                out.append(p)
        else:
            bad.append(p)
    return out, bad


def parse_phones(cell, is_ncr):
    """Return list of {raw, tel}. tel is an E.164-ish string only when confident."""
    text = (cell or "").replace("\n", " ")
    if re.fullmatch(r"[\s/\-]*(?:none|n/?a)[\s/\-]*", text, flags=re.I):   # "NONE", "n/a"
        return []
    chunks = [c.strip() for c in re.split(r"[/;,]", text) if c.strip() and "@" not in c]
    phones = []
    for ch in chunks:
        ch_main = re.split(r"(?i)\bloc(?:al)?\b\.?", ch)[0]
        digits = re.sub(r"\D", "", ch_main)
        if len(digits) == 22 and digits[0] == "0" and digits[11] == "0":   # two numbers run together
            for part in (digits[:11], digits[11:]):
                phones.append({"raw": part, "tel": "+63" + part[1:]})
            continue
        tel = None
        if digits.startswith("63") and len(digits) in (11, 12):
            tel = "+" + digits
        elif digits.startswith("0") and len(digits) in (10, 11):
            tel = "+63" + digits[1:]
        elif len(digits) == 8 and is_ncr:
            tel = "+632" + digits
        elif len(digits) == 10 and digits.startswith("9"):
            tel = "+63" + digits
        phones.append({"raw": ch, "tel": tel})
    return phones


BRGY_RE = re.compile(
    r"\b(?:BRGY|BGY|BRG|BARANGAY)\b\.?[\s,]*(?:NO\b\.?|#)?\s*([A-Z0-9Ñ][A-Z0-9Ñ\-\./' ]*?)(?=,|$)",
    re.I,
)


def guess_barangay(street):
    """Best-effort only: needs an explicit BRGY/BGY/BARANGAY marker."""
    m = BRGY_RE.search(street)
    if not m:
        return ""
    val = squash(m.group(1)).upper()
    num = re.match(r"(\d+[A-Z]?)\b", val)       # "7 CITY HEALTH OFFICE" -> "7"
    if num:
        val = num.group(1)
    if not val or len(val) > 40 or (len(val) == 1 and not val.isdigit()):
        return ""
    return val


def parse_date(s):
    s = squash(s)
    try:
        return dt.datetime.strptime(s, "%m/%d/%Y").date().isoformat()
    except ValueError:
        return None


def make_id(name, muni, street):
    key = "|".join(re.sub(r"[^a-z0-9]", "", x.lower()) for x in (name, muni, street))
    return hashlib.sha1(key.encode()).hexdigest()[:10]


def header_kind(page, row_bbox):
    """'area' for red province/city headers, 'region' for the black region banners."""
    x0, top, x1, bottom = row_bbox
    chars = [c for c in page.chars
             if c["x0"] >= x0 - 1 and c["x1"] <= x1 + 1
             and c["top"] >= top - 1 and c["bottom"] <= bottom + 1
             and c["text"].strip()]
    if not chars:
        return None
    c = chars[0]
    color = c.get("non_stroking_color")
    if isinstance(color, (list, tuple)) and len(color) == 3 and color[0] > 0.8 and color[1] < 0.2:
        return "area"
    return "region"


# -------------------------------------------------------------------- main
def extract(pdf_path):
    records, problems, notes = [], [], []
    region = area = None
    as_of = None
    header_log = []          # (kind, text) for the review printout

    with pdfplumber.open(pdf_path) as pdf:
        n_pages = len(pdf.pages)
        for pno, page in enumerate(pdf.pages, start=1):
            if as_of is None:
                m = re.search(r"Updated as of ([A-Za-z]+ \d{1,2}, \d{4})", page.extract_text() or "")
                if m:
                    as_of = m.group(1)
            for table in page.find_tables():
                data = table.extract()
                for row, trow in zip(data, table.rows):
                    row = list(row) + [None] * (8 - len(row))
                    first = squash(row[0])

                    # repeated column-header row
                    if squash(row[1]) == "NAME OF HEALTH FACILITY":
                        continue

                    # merged header rows (region / province / city)
                    if first and not first.isdigit() and not any(squash(c) for c in row[1:]):
                        kind = header_kind(page, trow.bbox)
                        if kind == "region":
                            region, area = first, None
                        elif kind == "area":
                            area = first
                        else:
                            problems.append(f"p{pno}: unclassifiable header row {first!r}")
                        header_log.append((kind, first, pno))
                        continue

                    if not first.isdigit():
                        problems.append(f"p{pno}: unexpected row {row!r}")
                        continue

                    num = int(first)
                    name = squash(row[1])
                    muni = squash(row[5])
                    street = clean_street(row[4])
                    is_ncr = bool(region and NCR_REGION_KEY in region)
                    emails, bad_emails = parse_emails(row[3])
                    phones = parse_phones(row[2], is_ncr)
                    expires = parse_date(row[6])
                    sec = squash(row[7]).upper()

                    rec = {
                        "id": make_id(name, muni, street),
                        "name": name,
                        "region": region,
                        "area": area,
                        "municipality": muni,
                        "barangay": guess_barangay(street),
                        "street": street,
                        "phones": phones,
                        "emails": emails,
                        "type": {"G": "Government", "P": "Private"}.get(sec),
                        "expires": expires,
                        "_row": num,
                        "_page": pno,
                    }
                    records.append(rec)

                    # per-row flags
                    if not name:
                        problems.append(f"row {num} (p{pno}): empty name")
                    if not muni:
                        problems.append(f"row {num} (p{pno}): empty municipality")
                    if not street:
                        notes.append(f"row {num} (p{pno}): empty street in source")
                    if rec["type"] is None:
                        problems.append(f"row {num} (p{pno}): bad SEC {row[7]!r}")
                    if expires is None:
                        problems.append(f"row {num} (p{pno}): bad date {row[6]!r}")
                    if region is None or area is None:
                        problems.append(f"row {num} (p{pno}): no region/area context")
                    for b in bad_emails:
                        problems.append(f"row {num} (p{pno}): odd email text {b!r}")
                    for ph in phones:
                        if ph["tel"] is None:
                            problems.append(f"row {num} (p{pno}): phone not normalised {ph['raw']!r}")

    return records, problems, notes, header_log, as_of, n_pages


def validate(records, problems):
    nums = [r["_row"] for r in records]
    expected = list(range(1, max(nums) + 1)) if nums else []
    missing = sorted(set(expected) - set(nums))
    dups = [n for n, c in Counter(nums).items() if c > 1]
    if missing:
        problems.insert(0, f"MISSING row numbers: {missing[:30]}{'...' if len(missing) > 30 else ''}")
    if dups:
        problems.insert(0, f"DUPLICATE row numbers: {dups[:30]}")
    if nums != sorted(nums):
        problems.insert(0, "row numbers are not in ascending order in the file")

    # make ids unique (same name+municipality+street listed twice)
    seen = Counter()
    for r in records:
        seen[r["id"]] += 1
        if seen[r["id"]] > 1:
            problems.append(f"row {r['_row']}: duplicate id with an earlier row "
                            f"({r['name']} / {r['municipality']}); suffixed")
            r["id"] = f"{r['id']}-{seen[r['id']]}"
    return not missing and not dups


def diff(prev_path, records):
    with open(prev_path, encoding="utf-8") as f:
        old = {c["id"]: c for c in json.load(f)["clinics"]}
    new = {r["id"]: r for r in records}
    added = [new[i] for i in new.keys() - old.keys()]
    removed = [old[i] for i in old.keys() - new.keys()]
    changed = []
    for i in new.keys() & old.keys():
        a, b = old[i], new[i]
        delta = {k: (a.get(k), b.get(k)) for k in ("phones", "emails", "type", "expires",
                                                    "area", "barangay") if a.get(k) != b.get(k)}
        if delta:
            changed.append((b["name"], b["municipality"], delta))
    print(f"\n=== DIFF vs {prev_path} ===")
    print(f"added: {len(added)}   removed: {len(removed)}   changed: {len(changed)}")
    for r in sorted(added, key=lambda r: r["name"])[:50]:
        print(f"  + {r['name']} ({r['municipality']})")
    for r in sorted(removed, key=lambda r: r["name"])[:50]:
        print(f"  - {r['name']} ({r['municipality']})")
    for name, muni, d in changed[:50]:
        print(f"  ~ {name} ({muni}): {', '.join(d)}")


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("pdf")
    ap.add_argument("-o", "--out", default="clinics.json")
    ap.add_argument("--prev", help="previous clinics.json, to print added/removed/changed")
    ap.add_argument("--show-problems", type=int, default=40, help="how many flagged rows to print")
    args = ap.parse_args()

    records, problems, notes, headers, as_of, n_pages = extract(args.pdf)
    ok = validate(records, problems)

    print(f"pages: {n_pages}   rows extracted: {len(records)}   "
          f"last row number: {max(r['_row'] for r in records) if records else 0}")
    print(f"updated as of: {as_of}")
    regions = [h for h in headers if h[0] == "region"]
    areas = [h for h in headers if h[0] == "area"]
    print(f"headers found: {len(regions)} regions, {len(areas)} provinces/cities")
    print("regions:", "; ".join(h[1] for h in regions))
    print(f"sequence check: {'OK (1..N, no gaps/dups)' if ok else 'FAILED - see problems'}")

    def cat(p):
        for key in ("phone not normalised", "odd email text", "empty name", "empty municipality",
                    "bad SEC", "bad date", "no region/area", "duplicate id", "MISSING", "DUPLICATE",
                    "unexpected row", "unclassifiable"):
            if key in p:
                return key
        return "other"
    counts = Counter(cat(p) for p in problems)
    print(f"flagged items: {len(problems)}  by type: {dict(counts)}")
    print(f"info notes: {len(notes)} (e.g. blank street cells in the source)")
    with open("extraction_report.txt", "w", encoding="utf-8") as rf:
        rf.write("\n".join(["# problems"] + problems + ["", "# notes"] + notes))
    print("full list written to extraction_report.txt")
    for p in [p for p in problems if cat(p) not in ("phone not normalised", "odd email text")][: args.show_problems]:
        print("  !", p)

    with_brgy = sum(1 for r in records if r["barangay"])
    print(f"barangay guessed for {with_brgy}/{len(records)} rows")

    out = {
        "meta": {
            "source": "https://www.philhealth.gov.ph/partners/providers/facilities/accredited/YAKAP.pdf",
            "updated_as_of": as_of,
            "generated": dt.date.today().isoformat(),
            "count": len(records),
        },
        "clinics": [{k: v for k, v in r.items() if not k.startswith("_")} for r in records],
    }
    with open(args.out, "w", encoding="utf-8") as f:
        json.dump(out, f, ensure_ascii=False, separators=(",", ":"))
    print(f"wrote {args.out}")

    if args.prev:
        diff(args.prev, records)

    sys.exit(0 if ok else 1)


if __name__ == "__main__":
    main()
