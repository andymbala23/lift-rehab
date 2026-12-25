#!/usr/bin/env python3
"""Facts for Senpai's weekly review, and a checked way to post it.

  review.py facts [--week YYYY-MM-DD]   print what the log shows for the week (Monday to Sunday)
  review.py post FILE                   check the review in FILE against those facts, then save it for the app
  review.py check FILE                  the same checks without saving

The log lives in a private repository, and nothing personal is stored here. All the sums are done by this
script, and a review that uses a number the facts don't contain is refused.
"""
import argparse, base64, datetime as dt, gzip, json, os, re, statistics, subprocess, sys, tempfile
from zoneinfo import ZoneInfo

REPO = "repos/andymbala23/lift-rehab-data/issues"
CARDIO, LOG, REVIEW = 1, 2, 3
LIFTS = {"pull": "Pull day", "push": "Push day", "legs": "Leg day"}
REHAB = {"shoulder": "Shoulder rehab", "ankle": "Ankle rehab"}
KEYS = ("week", "sum", "up", "watch", "next", "note")
KM = {"km": 1, "mi": 1.609344}


def gh(*a):
    p = subprocess.run(["gh", "api", *a], capture_output=True, text=True)
    if p.returncode:
        sys.exit("GitHub refused: " + (p.stderr or p.stdout).strip()[:300])
    return p.stdout


def issue(n):
    folder = os.environ.get("REVIEW_TEST_DIR")  # made-up data for tests
    if folder:
        path = os.path.join(folder, f"{n}.txt")
        return open(path, encoding="utf-8").read() if os.path.exists(path) else ""
    return json.loads(gh(f"{REPO}/{n}")).get("body") or ""


def load():
    lines = issue(LOG).splitlines()
    if len(lines) < 2:
        sys.exit("NO LOG YET: the app hasn't copied its log to the private box. Nothing to review, so stop here.")
    head = json.loads(lines[0])
    return head, json.loads(gzip.decompress(base64.b64decode(lines[1])))


def monday(d):
    return d - dt.timedelta(days=d.weekday())


def day(s):
    return dt.date.fromisoformat(s)


def nice(d):
    return f"{d:%a %b} {d.day}"


def name(x):
    return LIFTS.get(x["s"]) or REHAB.get(x["s"]) or x.get("name") or "Other workout"


def num(v):
    try:
        f = float(str(v).replace(",", "."))
        return int(f) if f == int(f) else round(f, 2)
    except (TypeError, ValueError):
        return None


def sets(e):
    return e.get("sets") or [{"w": num(e.get("w")), "r": None, "u": "lb"}] * (e.get("n") or 0)


def weights(e, unit):
    out = []
    for q in sets(e):
        w = num(q.get("w"))
        if w is not None:
            if (q.get("u") or "lb") != unit:
                w = round(w * (0.45359 if unit == "kg" else 1 / 0.45359) * 2) / 2
            out.append(num(w))
    return out


def ex_line(e, names, unit):
    ws, rs = weights(e, unit), [q.get("r") for q in sets(e)]
    t = f"{names.get(e['id'], e['id'])}: {e.get('n', len(rs))} of {e.get('of', len(rs))} sets"
    if ws:
        t += f", top weight {max(ws)} {unit}"
    if any(r is not None for r in rs):
        t += ", reps " + "/".join("?" if r is None else str(r) for r in rs)
    return t


def pains(x):
    out = []
    if x.get("ps") is not None:
        out.append(f"shoulder pain {x['ps']}/10")
    if x.get("pa") is not None:
        out.append(f"ankle pain {x['pa']}/10")
    if not out and x.get("pain") is not None:
        out.append(f"pain {x['pain']}/10")
    return out


def morning(x, now):
    who = {"s": "shoulder", "a": "ankle", "sa": "shoulder and ankle"}.get(x.get("amj"), "joint not said")
    if x.get("am") == "ok":
        return "next morning: no worse"
    if x.get("am") == "worse":
        return f"next morning: WORSE ({who})"
    if x["s"] == "cardio":
        return ""
    return "next morning: not known yet" if day(x["d"]) >= now.date() else "next morning: not answered"


def cardio(x, du):
    out = []
    if x.get("dist"):
        out.append(f"{round(x['dist'] * KM[x.get('du') or 'km'] / KM[du], 2)} {du}")
    if x.get("hr"):
        out.append(f"heart rate average {x['hr']}" + (f", max {x['hx']}" if x.get("hx") else ""))
    return out


def entry(x, log, now, full=True):
    st, names = log["data"], log.get("names", {})
    bits = [f"{x['min']} min"] if x.get("min") else []
    if x["s"] != "cardio" and x.get("total"):
        bits.append(f"{x.get('done', 0)} of {x['total']} sets done")
    bits += pains(x) + ([f"effort {x['rpe']}/10"] if x.get("rpe") is not None else []) + cardio(x, st.get("du") or "mi")
    bits.append(morning(x, now))
    out = [f"- {nice(day(x['d']))}: {name(x)}. " + "; ".join(b for b in bits if b)]
    if x.get("note"):
        out.append(f"    their note: {json.dumps(x['note'], ensure_ascii=False)}")
    if x["s"] in LIFTS:
        ex = [ex_line(e, names, st.get("u") or "lb") for e in x.get("ex") or [] if sets(e)]
        out += [f"    {t}" for t in ex] if full else (["    " + " | ".join(ex)] if ex else [])
    if full:
        out += [f"    app says: {t}" for t in log.get("say", {}).get(x["id"], [])]
    return out


def inbox(st):
    """Workouts the iPhone has sent that the app hasn't opened to pick up yet."""
    have = {x.get("fw") or f"{x['at']} {x.get('orig') or x.get('name')}" for x in st["h"] if x.get("at") or x.get("fw")}
    times = {k[:16] for k in have} | {k[:16] for k in st.get("cx") or []}
    for line in issue(CARDIO).splitlines():
        f = [p.strip() for p in re.sub(r"[\u202f\u00a0]", " ", line).split(";")]
        try:
            a, b = (dt.datetime.strptime(v, "%b %d, %Y at %I:%M %p") for v in f[1:3])
        except (ValueError, IndexError):
            continue
        if a.strftime("%Y-%m-%dT%H:%M") not in times:
            hr = [num(v) for v in f[5:7]]
            yield a.date(), f"- {nice(a.date())}: {f[0][:40]}. {round((b - a).total_seconds() / 60)} min" + (f"; heart rate average {hr[0]}, max {hr[1]}" if len(hr) == 2 and all(hr) else "")


def week_line(mon, h, st):
    es = [x for x in h if monday(day(x["d"])) == mon]
    n = lambda k: sum(x["s"] == k for x in es)
    goal = st.get("rg") or {}
    mins = sum(x.get("min") or 0 for x in es if x["s"] == "cardio")
    ps = [x["ps"] for x in es if x.get("ps") is not None]
    pa = [x["pa"] for x in es if x.get("pa") is not None]
    t = ", ".join(f"{v} {n(k)}" for k, v in LIFTS.items())
    t += "; star earned" if all(n(k) for k in LIFTS) else "; no star, missing " + ", ".join(v for k, v in LIFTS.items() if not n(k))
    t += f"; cardio {mins} of {st.get('cg') or 150} min"
    t += "".join(f"; {v.lower()} {n(k)}" + (f" of {goal[k]}" if goal.get(k) else "") for k, v in REHAB.items())
    for label, v in (("shoulder", ps), ("ankle", pa)):
        if v:
            t += f"; {label} pain average {num(round(statistics.mean(v), 1))}, highest {max(v)}"
    return t


def facts(week=None):
    head, log = load()
    st = log["data"]
    now = dt.datetime.now(ZoneInfo(head.get("tz") or "America/New_York"))
    if os.environ.get("REVIEW_TEST_NOW"):
        now = dt.datetime.fromisoformat(os.environ["REVIEW_TEST_NOW"]).replace(tzinfo=now.tzinfo)
    # A run that starts a little after midnight still belongs to the week that just ended.
    mon = monday(day(week)) if week else monday((now - dt.timedelta(hours=12)).date())
    sun = mon + dt.timedelta(days=6)
    h = sorted((x for x in st["h"] if x.get("d")), key=lambda x: x["d"])
    span = lambda m: f"{nice(m)} to {nice(m + dt.timedelta(days=6))}"
    out = [f"WEEK: {mon} ({span(mon)})", f"LOG COPIED: {head['at']} (time zone {head.get('tz')}); now {now:%a %H:%M}; {len(h)} entries in all",
           f"{sum(day(x['d']) < mon for x in h)} entries are older than this week" + (", so there is little to compare with" if sum(day(x['d']) < mon for x in h) < 6 else ""), "",
           "THIS WEEK IN NUMBERS", week_line(mon, h, st), "", "THIS WEEK, DAY BY DAY"]
    this = [x for x in h if mon <= day(x["d"]) <= sun]
    for x in this:
        out += entry(x, log, now)
    if not this:
        out.append("- nothing logged")
    extra = list(inbox(st))
    got = [t for d, t in extra if mon <= d <= sun]
    if got:
        out += ["", "RECORDED ON THE FITBIT BUT NOT IN THE LOG YET (not in the numbers above)"] + got
    old = issue(REVIEW)
    m, seen = re.search(r"^week: (\S+)$", old, re.M), re.search(r"^seen: (.*)$", old, re.M)
    prev = mon - dt.timedelta(days=7)
    if m and seen and m.group(1) == str(prev):
        ids = set(seen.group(1).split())
        late = [x for x in h if prev <= day(x["d"]) < mon and x["id"] not in ids]
        if late:
            out += ["", "LOGGED LAST WEEK AFTER THE LAST REVIEW WAS WRITTEN (mention these)"]
            for x in late:
                out += entry(x, log, now)
    if m and m.group(1) < str(mon):
        out += ["", "THE LAST REVIEW"] + [ln for ln in old.splitlines() if ln.split(":")[0] in KEYS]
    out += ["", "THE FOUR WEEKS BEFORE"]
    for i in range(1, 5):
        w = mon - dt.timedelta(days=7 * i)
        es = [x for x in h if monday(day(x["d"])) == w]
        out.append(f"{span(w)}: {week_line(w, h, st) if es else 'nothing logged'}")
        for x in es:
            out += entry(x, log, now, False)
    return str(mon), "\n".join(out), " ".join(x["id"] for x in this)


NUM = re.compile(r"\d+(?:\.\d+)?")
WORDS = r"diagnos|tendin|tendon|impinge|torn|tear\b|rupture|bursitis|arthrit|inflam|sprain|strain(ed)?\b|fractur|labr(um|al)|rotator cuff (injur|tear)|medicat|ibuprofen|painkiller"


def check(text, week, fact):
    bad, got = [], {k: [] for k in KEYS}
    for ln in text.strip().splitlines():
        if not ln.strip():
            continue
        k, _, v = ln.partition(":")
        if k not in KEYS or not v.strip():
            bad.append(f"every line must start with one of {', '.join(k + ':' for k in KEYS)} -> {ln[:80]}")
            continue
        got[k].append(v.strip())
        if len(v) > 320:
            bad.append(f"too long ({len(v)} characters, 320 at most) -> {ln[:60]}")
        if k != "week":
            have = set(NUM.findall(fact))
            bad += [f"{n} is not in the facts -> {ln[:80]}" for n in NUM.findall(v) if n not in have]
            if re.search(WORDS, v, re.I):
                bad.append(f"sounds like a diagnosis or treatment -> {ln[:80]}")
    if got["week"] != [week]:
        bad.append(f"week: must be {week}")
    for k, lo, hi in (("sum", 1, 1), ("up", 0, 3), ("watch", 0, 3), ("next", 1, 2), ("note", 0, 2)):
        if not lo <= len(got[k]) <= hi:
            bad.append(f"{k}: needs {lo} to {hi} lines, found {len(got[k])}")
    return bad


def main():
    a = argparse.ArgumentParser()
    a.add_argument("do", choices=["facts", "check", "post"])
    a.add_argument("file", nargs="?")
    a.add_argument("--week")
    o = a.parse_args()
    week, fact, ids = facts(o.week)
    if o.do == "facts":
        print(fact)
        return
    text = open(o.file, encoding="utf-8").read()
    bad = check(text, week, fact)
    if bad:
        sys.exit("NOT SAVED. Fix these and try again:\n" + "\n".join("- " + b for b in bad))
    if o.do == "check":
        print("Looks good. Nothing was saved.")
        return
    body = "\n".join(ln.strip() for ln in text.strip().splitlines() if ln.strip()) + f"\nmade: {dt.datetime.now(dt.timezone.utc):%Y-%m-%dT%H:%MZ}\nseen: {ids}\n"
    if os.environ.get("REVIEW_TEST_DIR"):
        open(os.path.join(os.environ["REVIEW_TEST_DIR"], f"{REVIEW}.txt"), "w", encoding="utf-8").write(body)
        print("Saved to the test folder.")
        return
    with tempfile.NamedTemporaryFile("w", suffix=".json", encoding="utf-8") as f:
        json.dump({"body": body}, f)
        f.flush()
        gh("-X", "PATCH", f"{REPO}/{REVIEW}", "--input", f.name)
    # GitHub access from a Claude session can add a footer below the review. The app skips it.
    if not issue(REVIEW).replace("\r\n", "\n").startswith(body.strip()):
        sys.exit("SAVED, but reading it back gave something different. Look at the Weekly review entry.")
    print(f"Saved. The app shows it for the week of {week}.")


if __name__ == "__main__":
    main()
