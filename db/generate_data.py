#!/usr/bin/env python3
"""
generate_data.py -- repeatable data generator for the library schema.

Usage:   python3 generate_data.py [output_file] [db_name]   (defaults: data.sql, librarydb)
Load:    mysql -u root -p < schema.sql
         mysql -u root -p librarydb < data.sql

* Fixed seed (SEED) + a fixed "today" => byte-identical output on every run.
* Pure standard library; no numpy / drivers needed.
* data.sql starts by TRUNCATing every table, so it can be re-loaded safely.

Volumes (all >= the required minimums):
  PATRON 20,000   MATERIAL 50,000   CREATOR 15,000   PUBLISHER 500
  COPY 100,000    LOAN 500,000      RESERVATION 50,000  DIGITAL_ACCESS 100,000

Skew / realism built in:
  * Title popularity is Zipf-Mandelbrot: a few titles get most loans,
    reservations and digital accesses; popular titles also own more copies.
  * Patron activity is log-normal (heavy readers), creators/publishers are skewed.
  * Loans: ~95% returned on time or late, 2% currently out (not yet due),
    2% currently out and past due, 3% returned late.
    => overdue = returned late (3%) + still out past due (2%) = 5% exactly.
  * A copy never has two overlapping loans; a copy is 'Checked Out' iff it has
    an open loan (Return_date IS NULL).
"""
import sys
import random
import itertools
import datetime as dt

SEED = 42
OUT = sys.argv[1] if len(sys.argv) > 1 else "data.sql"
DB = sys.argv[2] if len(sys.argv) > 2 else "librarydb"   # database name used by schema.sql
rng = random.Random(SEED)

# ----------------------------------------------------------------- constants
D = dt.date.fromordinal
TODAY = dt.date(2026, 11, 24).toordinal()      # fixed, NOT CURDATE(): repeatable
WIN_START = dt.date(2023, 1, 1).toordinal()    # loans / reservations / access start here

N_PATRON, N_STAFF, N_PUBLISHER, N_CREATOR = 20000, 200, 500, 15000
N_ZIP, N_SHELF = 600, 1500
TYPE_COUNTS = {"Book": 24000, "CD": 6000, "DVD": 8000, "EBook": 8000, "Streaming": 4000}
N_MATERIAL = sum(TYPE_COUNTS.values())          # 50,000
N_COPY, N_LOAN, N_RES, N_ACCESS = 100000, 500000, 50000, 100000

N_OPEN_DUE, N_OPEN_OVER, N_LATE = 10000, 10000, 15000   # 2% / 2% / 3% of 500k
MAX_LOANS_PER_COPY = 34       # keeps every copy's loans non-overlapping (see loan loop)
MAX_COPIES_PER_TITLE = 25
POP_Q, POP_S = 8.0, 1.05      # Zipf-Mandelbrot popularity: 1 / (rank + Q) ** S

# --------------------------------------------------------------- word lists
FIRST = ["James", "Mary", "Robert", "Patricia", "John", "Jennifer", "Michael", "Linda", "David",
         "Elizabeth", "William", "Barbara", "Richard", "Susan", "Joseph", "Jessica", "Thomas", "Sarah",
         "Carlos", "Maria", "Wei", "Mei", "Raj", "Priya", "Ahmed", "Fatima", "Luis", "Ana", "Tommy",
         "Snigdha", "Kenji", "Yuki", "Olga", "Ivan", "Chen", "Li", "Noah", "Emma", "Liam", "Olivia",
         "Ava", "Sophia", "Mason", "Lucas", "Amelia", "Ethan", "Zoe", "Diego", "Aisha", "Omar"]
LAST = ["Smith", "Johnson", "Williams", "Brown", "Jones", "Garcia", "Miller", "Davis", "Rodriguez",
        "Martinez", "Hernandez", "Lopez", "Gonzalez", "Wilson", "Anderson", "Thomas", "Taylor", "Moore",
        "Jackson", "Martin", "Lee", "Perez", "Thompson", "White", "Harris", "Sanchez", "Clark", "Ramirez",
        "Lewis", "Robinson", "Walker", "Young", "Allen", "King", "Wright", "Scott", "Torres", "Nguyen",
        "Hill", "Flores", "Green", "Adams", "Nelson", "Baker", "Hall", "Rivera", "Campbell", "Mitchell",
        "Mallajosyula", "Okafor", "Patel", "Kim", "Chen", "Li", "Singh", "Khan", "Ivanov", "Tanaka"]
STREETS = ["Main", "Oak", "Maple", "Cedar", "Elm", "Pine", "Lakeview", "Park", "Washington", "Jefferson",
           "Sunset", "Highland", "Church", "Mill", "River", "Forest", "Hillcrest", "Spring", "Walnut", "Broad"]
SUFFIX = ["St", "Ave", "Blvd", "Dr", "Ln", "Rd", "Ct", "Way"]
CITIES = [("Garland", "TX"), ("Dallas", "TX"), ("Plano", "TX"), ("Irving", "TX"), ("Richardson", "TX"),
          ("Mesquite", "TX"), ("Frisco", "TX"), ("Arlington", "TX"), ("Fort Worth", "TX"), ("Denton", "TX"),
          ("McKinney", "TX"), ("Allen", "TX"), ("Austin", "TX"), ("Houston", "TX"), ("San Antonio", "TX"),
          ("Oklahoma City", "OK"), ("Tulsa", "OK"), ("Shreveport", "LA"), ("Little Rock", "AR"),
          ("Albuquerque", "NM"), ("Denver", "CO"), ("Phoenix", "AZ"), ("Atlanta", "GA"), ("Chicago", "IL")]
CITY_W = [10, 14, 9, 8, 7, 6, 5, 5, 6, 3, 3, 3, 5, 6, 5, 2, 2, 1, 1, 1, 1, 1, 1, 1]
ADJ = ["Silent", "Hidden", "Broken", "Golden", "Last", "Forgotten", "Crimson", "Quiet", "Endless", "Wild",
       "Distant", "Burning", "Frozen", "Lonely", "Secret", "Ancient", "Electric", "Midnight", "Gentle",
       "Restless", "Hollow", "Bright", "Dark", "Lost", "Final", "Velvet", "Iron", "Paper", "Glass", "Savage"]
NOUN = ["River", "Garden", "Empire", "Shadow", "Harvest", "Mirror", "Voyage", "Storm", "Kingdom", "Winter",
        "Machine", "Island", "Letter", "Promise", "Horizon", "Orchard", "Compass", "Lantern", "Archive",
        "Frontier", "Symphony", "Tide", "Citadel", "Mountain", "Echo", "Signal", "Harbor", "Season", "Bridge", "Fire"]
BOOK_GENRES = ["Fiction", "Mystery", "Science Fiction", "Fantasy", "Biography", "History", "Romance",
               "Children", "Young Adult", "Non-Fiction", "Thriller", "Reference"]
CD_GENRES = ["Rock", "Pop", "Jazz", "Classical", "Hip-Hop", "Country", "Folk", "Electronic"]
DVD_GENRES = ["Drama", "Comedy", "Action", "Documentary", "Animation", "Horror", "Family", "Thriller"]
LANGS = ["English", "Spanish", "French", "German", "Mandarin", "Hindi"]
LANG_W = [80, 10, 3, 2, 3, 2]
JOBS = ["Librarian", "Circulation Clerk", "Reference Librarian", "Page", "Branch Manager",
        "Cataloger", "IT Support", "Children's Librarian"]
PUB_ADJ = ["Northern", "Evergreen", "Meridian", "Lone Star", "Summit", "Harbor", "Cardinal", "Beacon",
           "Atlas", "Juniper", "Granite", "Willow", "Pioneer", "Crescent", "Sterling"]
PUB_NOUN = ["Press", "Books", "Publishing", "Media", "Records", "Studios", "House", "Editions"]

MEMBERSHIP = [  # name, max loans, loan period days, daily fine
    ("Student", 10, 21, 0.10), ("Adult", 15, 14, 0.25), ("Senior", 20, 28, 0.10),
    ("Family", 25, 21, 0.25), ("Premium", 30, 28, 0.50)]
MEM_W = [25, 45, 15, 10, 5]

SECTIONS = [("Fiction", 1), ("Non-Fiction", 1), ("Mystery", 1), ("Science Fiction", 2), ("Biography", 2),
            ("History", 2), ("Children", 1), ("Young Adult", 1), ("Reference", 2), ("Music", 3), ("Movies", 3)]
BOOK_SECS = [s for s, _ in SECTIONS if s not in ("Music", "Movies")]


# ------------------------------------------------------------------ helpers
def lit(v):
    if v is None:
        return "NULL"
    if isinstance(v, bool):
        return "1" if v else "0"
    if isinstance(v, int):
        return str(v)
    if isinstance(v, float):
        return "%.2f" % v
    return "'" + str(v).replace("\\", "\\\\").replace("'", "''") + "'"


class Out:
    def __init__(self, path):
        self.f = open(path, "w", encoding="utf-8", newline="\n")
        self.counts = {}

    def raw(self, s):
        self.f.write(s + "\n")

    def insert(self, table, cols, rows, batch=1000):
        head = "INSERT INTO %s (%s) VALUES\n" % (table, ", ".join(cols))
        buf, n = [], 0
        for r in rows:
            buf.append("(" + ",".join(map(lit, r)) + ")")
            n += 1
            if len(buf) >= batch:
                self.f.write(head + ",\n".join(buf) + ";\n")
                buf = []
        if buf:
            self.f.write(head + ",\n".join(buf) + ";\n")
        self.counts[table] = n


def cum(ws):
    return list(itertools.accumulate(ws))


def allocate(total, weights, cap):
    """Spread `total` units over items ~ weights, at most `cap` each (overflow is re-drawn)."""
    counts = [0] * len(weights)
    active = list(range(len(weights)))
    remaining = total
    while remaining > 0:
        picks = rng.choices(active, cum_weights=cum([weights[i] for i in active]), k=remaining)
        remaining = 0
        for i in picks:
            if counts[i] < cap:
                counts[i] += 1
            else:
                remaining += 1
        active = [i for i in active if counts[i] < cap]
    return counts


def isbn13(i):
    body = "978%09d" % ((100000000 + i * 7919) % 10 ** 9)   # 7919 is coprime to 10^9 => unique
    s = sum(int(c) * (1 if j % 2 == 0 else 3) for j, c in enumerate(body))
    return body + str((10 - s % 10) % 10)


def phone():
    return "%s-%03d-%04d" % (rng.choice(["214", "469", "972", "817", "512", "713"]),
                             rng.randint(200, 999), rng.randint(0, 9999))


def street():
    return "%d %s %s" % (rng.randint(100, 9999), rng.choice(STREETS), rng.choice(SUFFIX))


# =========================================================== build the data
# ---- lookup tables
ZIPS, used = [], set()
while len(ZIPS) < N_ZIP:
    z = "%05d" % rng.randint(10000, 99999)
    if z in used:
        continue
    used.add(z)
    c, s = rng.choices(CITIES, weights=CITY_W)[0]
    ZIPS.append((z, c, s))
zip_cum = cum([1.0 / (i + 3) for i in range(N_ZIP)])

MT_NAMES = [m[0] for m in MEMBERSHIP]
MT_PERIOD = {m[0]: m[2] for m in MEMBERSHIP}
MT_RATE = {m[0]: m[3] for m in MEMBERSHIP}

# ---- patrons
patron_rows, phone_rows = [], []
pat_period, pat_rate = [], []
for i in range(1, N_PATRON + 1):
    f, l = rng.choice(FIRST), rng.choice(LAST)
    mt = rng.choices(MT_NAMES, weights=MEM_W)[0]
    z = rng.choices(ZIPS, cum_weights=zip_cum)[0][0]
    join = dt.date(2012, 1, 1).toordinal() + rng.randint(0, dt.date(2022, 12, 31).toordinal() - dt.date(2012, 1, 1).toordinal())
    patron_rows.append((i, f, l, "%s.%s%d@example.com" % (f.lower(), l.lower(), i), street(), z, mt, D(join).isoformat()))
    pat_period.append(MT_PERIOD[mt])
    pat_rate.append(MT_RATE[mt])
    nph = rng.choices([1, 2, 3], weights=[60, 30, 10])[0]
    for ph in sorted({phone() for _ in range(nph)}):   # sorted: set order is hash-randomized
        phone_rows.append((i, ph))
pat_cum = cum([rng.lognormvariate(0, 1.0) for _ in range(N_PATRON)])   # heavy readers

# ---- staff
staff_rows = []
for i in range(1, N_STAFF + 1):
    f, l = rng.choice(FIRST), rng.choice(LAST)
    staff_rows.append((i, f, l, "%s.%s%d@library.example.org" % (f.lower(), l.lower(), i), phone(),
                       rng.choice(JOBS), D(dt.date(2005, 1, 1).toordinal() + rng.randint(0, 6200)).isoformat()))

# ---- publishers
publisher_rows, names = [], set()
for i in range(1, N_PUBLISHER + 1):
    nm = "%s %s %s" % (rng.choice(PUB_ADJ), rng.choice(ADJ), rng.choice(PUB_NOUN))
    if nm in names:
        nm += " %d" % i
    names.add(nm)
    slug = nm.lower().replace(" ", "")
    publisher_rows.append((i, nm, street(), rng.choices(ZIPS, cum_weights=zip_cum)[0][0], phone(),
                           "www.%s.example.com" % slug))
pub_cum = cum([1.0 / (i + 5) for i in range(N_PUBLISHER)])

# ---- creators
creator_rows = []
for i in range(1, N_CREATOR + 1):
    nm = "%s %s" % (rng.choice(FIRST), rng.choice(LAST))
    bio = None if rng.random() < 0.3 else "%s is a creator based in %s." % (nm, rng.choice(CITIES)[0])
    creator_rows.append((i, nm, bio))
creator_cum = cum([rng.lognormvariate(0, 1.2) for _ in range(N_CREATOR)])  # prolific creators

# ---- library sections / shelves
section_rows = [(s, f) for s, f in SECTIONS]
shelf_rows, shelves_by_group = [], {"Book": [], "CD": [], "DVD": []}
shelf_plan = [(s, "Book") for s in BOOK_SECS for _ in range(1250 // len(BOOK_SECS))]
shelf_plan += [("Music", "CD")] * 100 + [("Movies", "DVD")] * 150
while len(shelf_plan) < N_SHELF:
    shelf_plan.append((rng.choice(BOOK_SECS), "Book"))
for sid, (sec, grp) in enumerate(shelf_plan, start=1):
    shelf_rows.append((sid, "%s - Aisle %d, Shelf %d" % (sec, rng.randint(1, 30), rng.randint(1, 8)), sec))
    shelves_by_group[grp].append(sid)

# ---- materials + popularity
types = [t for t, n in TYPE_COUNTS.items() for _ in range(n)]
rng.shuffle(types)                                    # types[mid-1] = type of catalog id mid
order = list(range(N_MATERIAL))
rng.shuffle(order)
rank = [0] * N_MATERIAL
for pos, idx in enumerate(order):
    rank[idx] = pos + 1
pop = [1.0 / (rank[i] + POP_Q) ** POP_S for i in range(N_MATERIAL)]   # pop[mid-1]


def make_title(t):
    a, n, n2 = rng.choice(ADJ), rng.choice(NOUN), rng.choice(NOUN)
    if t in ("Book", "EBook"):
        return rng.choice(["The %s %s" % (a, n), "%s of the %s" % (n, n2), "A %s %s" % (a, n), "The %s's %s" % (n, n2)])
    if t == "CD":
        return rng.choice(["%s %s" % (a, n), "%s Sessions" % n, "Songs of the %s" % n])
    return rng.choice(["The %s %s" % (a, n), "%s Rising" % n, "Return to the %s" % n, "%s %s II" % (a, n)])


material_rows = []
for mid in range(1, N_MATERIAL + 1):
    t = types[mid - 1]
    genre = rng.choice(BOOK_GENRES if t in ("Book", "EBook") else CD_GENRES if t == "CD" else DVD_GENRES)
    year = max(1950, 2026 - int(rng.expovariate(1 / 14.0)))
    pub = None if rng.random() < 0.03 else rng.choices(range(1, N_PUBLISHER + 1), cum_weights=pub_cum)[0]
    material_rows.append((mid, make_title(t), year, genre, rng.choices(LANGS, weights=LANG_W)[0], t, pub))

# ---- subtypes
book_rows, cd_rows, dvd_rows, ebook_rows, stream_rows = [], [], [], [], []
for mid in range(1, N_MATERIAL + 1):
    t = types[mid - 1]
    if t == "Book":
        book_rows.append((mid, isbn13(mid), rng.randint(80, 900), rng.choice(["Hardcover", "Paperback", "Large Print"])))
    elif t == "CD":
        tr = rng.randint(8, 24)
        cd_rows.append((mid, tr, tr * rng.randint(3, 5)))
    elif t == "DVD":
        dvd_rows.append((mid, rng.randint(75, 190),
                         rng.choices(["G", "PG", "PG-13", "R", "NC-17", "NR"], weights=[8, 22, 35, 28, 1, 6])[0],
                         rng.choices([1, 2, 4, 0], weights=[70, 15, 10, 5])[0]))
    elif t == "EBook":
        ebook_rows.append((mid, rng.choice(["EPUB", "PDF", "MOBI"]), round(rng.uniform(0.5, 60), 2),
                           rng.choice([1, 1, 2, 3, 5, 10])))
    else:
        stream_rows.append((mid, "https://stream.library.example.org/title/%d" % mid,
                            None if rng.random() < 0.1 else D(TODAY + rng.randint(30, 1000)).isoformat(),
                            rng.choice([1, 2, 5, 10, 25])))

# ---- material_creator
mc_rows = []
ROLE1 = {"Book": "Author", "EBook": "Author", "CD": "Artist", "DVD": "Director", "Streaming": "Director"}
ROLE2 = {"Book": ["Illustrator", "Editor", "Translator"], "EBook": ["Editor", "Translator"],
         "CD": ["Producer", "Composer"], "DVD": ["Producer", "Actor", "Screenwriter"],
         "Streaming": ["Producer", "Actor", "Screenwriter"]}
for mid in range(1, N_MATERIAL + 1):
    t = types[mid - 1]
    k = rng.choices([1, 2, 3], weights=[60, 30, 10])[0]
    chosen = []
    while len(chosen) < k:
        c = rng.choices(range(1, N_CREATOR + 1), cum_weights=creator_cum)[0]
        if c not in chosen:
            chosen.append(c)
    for j, c in enumerate(chosen):
        mc_rows.append((mid, c, ROLE1[t] if j == 0 else rng.choice(ROLE2[t])))

# ---- copies (physical only): popular titles own more copies
phys_ids = [m for m in range(1, N_MATERIAL + 1) if types[m - 1] in ("Book", "CD", "DVD")]
extra = allocate(N_COPY - len(phys_ids), [pop[m - 1] ** 0.8 for m in phys_ids], MAX_COPIES_PER_TITLE - 1)
ncop = {m: 1 + e for m, e in zip(phys_ids, extra)}
copy_title, copy_no = [], []
for m in phys_ids:
    for j in range(1, ncop[m] + 1):
        copy_title.append(m)
        copy_no.append(j)
assert len(copy_title) == N_COPY

# ---- loans: how many per copy (skewed), which copies are open
copy_w = [pop[copy_title[c] - 1] / ncop[copy_title[c]] for c in range(N_COPY)]
loan_cnt = allocate(N_LOAN, copy_w, MAX_LOANS_PER_COPY)
cands = [c for c in range(N_COPY) if loan_cnt[c] > 0]
cands.sort(key=lambda c: rng.random() ** (1.0 / loan_cnt[c]), reverse=True)   # weighted w/o replacement
open_copies = cands[:N_OPEN_DUE + N_OPEN_OVER]
kinds = ["due"] * N_OPEN_DUE + ["over"] * N_OPEN_OVER
rng.shuffle(kinds)
open_kind = dict(zip(open_copies, kinds))

patron_picks = iter(rng.choices(range(N_PATRON), cum_weights=pat_cum, k=N_LOAN))
staff_picks = iter(rng.choices(range(N_STAFF), k=N_LOAN))
late_flags = [True] * N_LATE + [False] * (N_LOAN - N_OPEN_DUE - N_OPEN_OVER - N_LATE)
rng.shuffle(late_flags)
late_iter = iter(late_flags)

loans = []   # (checkout, due, return|None, fine, catalog, copy_no, patron_id, employee_id)
for ci in range(N_COPY):
    k = loan_cnt[ci]
    if not k:
        continue
    kind = open_kind.get(ci)
    kc = k - (1 if kind else 0)
    cat, cn = copy_title[ci], copy_no[ci]
    end, open_row = TODAY, None
    if kind:
        p = next(patron_picks)
        per = pat_period[p]
        co = TODAY - rng.randint(0, per - 1) if kind == "due" else TODAY - per - rng.randint(1, 60)
        due = co + per
        fine = 0.0 if kind == "due" else (TODAY - due) * pat_rate[p]
        open_row = (co, due, None, fine, cat, cn, p + 1, next(staff_picks) + 1)
        end = co - 1
    if kc:
        # Split the usable window into kc disjoint slots of L days.  A loan lasts at most
        # 28 (period) + 8 (late) = 36 days, so with L >= 37 it always fits inside its slot
        # => a copy's loans can never overlap, and the UNIQUE(copy, checkout) key holds.
        L = (end - WIN_START) // kc
        assert L >= 37, (ci, k, L)
        for i in range(kc):
            p = next(patron_picks)
            per = pat_period[p]
            co = WIN_START + i * L + rng.randint(0, L - 37)
            due = co + per
            if next(late_iter):
                ret = due + rng.randint(1, 8)
                fine = (ret - due) * pat_rate[p]
            else:
                ret = co + max(1, per - int(rng.expovariate(0.25)))     # most returned near the due date
                fine = 0.0
            loans.append((co, due, ret, fine, cat, cn, p + 1, next(staff_picks) + 1))
    if open_row:
        loans.append(open_row)
assert len(loans) == N_LOAN, len(loans)
loans.sort(key=lambda r: (r[0], r[4], r[5]))

# ---- copy rows (status derived from the loans)
open_now = {(r[4], r[5]) for r in loans if r[2] is None}
copy_rows = []
for ci in range(N_COPY):
    cat, cn = copy_title[ci], copy_no[ci]
    t = types[cat - 1]
    if (cat, cn) in open_now:
        status = "Checked Out"
    else:
        status = rng.choices(["Available", "Damaged", "Lost"], weights=[96.5, 2.5, 1.0])[0]
    cond = "Poor" if status == "Damaged" else rng.choices(["New", "Good", "Fair", "Worn"], weights=[15, 55, 25, 5])[0]
    shelf = None if status == "Lost" else rng.choice(shelves_by_group[t])
    lo, hi = dt.date(2008, 1, 1).toordinal(), dt.date(2022, 12, 31).toordinal()
    acq = lo + int((hi - lo) * rng.betavariate(2, 1))          # acquired before first loan, skewed recent
    copy_rows.append((cat, cn, status, D(acq).isoformat(), cond, shelf))

# ---- reservations (skewed to popular titles; all materials may be reserved)
mat_res_cum = cum([p ** 1.1 for p in pop])
res_rows, seen = [], set()
while len(res_rows) < N_RES:
    p = rng.choices(range(1, N_PATRON + 1), cum_weights=pat_cum)[0]
    m = rng.choices(range(1, N_MATERIAL + 1), cum_weights=mat_res_cum)[0]
    if rng.random() < 0.08:
        d, st = TODAY - rng.randint(0, 29), rng.choice(["Pending", "Ready"])
    else:
        d = WIN_START + rng.randint(0, TODAY - WIN_START - 30)
        st = rng.choices(["Fulfilled", "Cancelled", "Expired"], weights=[70, 18, 12])[0]
    if (p, m, d) in seen:
        continue
    seen.add((p, m, d))
    res_rows.append((p, m, D(d).isoformat(), st))

# ---- digital access (skewed to popular digital titles)
dig_ids = [m for m in range(1, N_MATERIAL + 1) if types[m - 1] in ("EBook", "Streaming")]
dig_cum = cum([pop[m - 1] for m in dig_ids])
acc_rows, seen = [], set()
while len(acc_rows) < N_ACCESS:
    p = rng.choices(range(1, N_PATRON + 1), cum_weights=pat_cum)[0]
    m = rng.choices(dig_ids, cum_weights=dig_cum)[0]
    s = WIN_START + rng.randint(0, TODAY - WIN_START)
    if (p, m, s) in seen:
        continue
    seen.add((p, m, s))
    if types[m - 1] == "Streaming":
        atype, dur = "Stream", rng.randint(2, 7)
    else:
        atype, dur = rng.choice(["Borrow", "Download"]), rng.randint(7, 21)
    e = None if rng.random() < 0.02 else D(s + dur).isoformat()
    acc_rows.append((p, m, D(s).isoformat(), e, atype))

# ================================================================ write file
TABLES = ["ZIP_CODE", "MEMBERSHIP_TYPE", "LIBRARY_SECTION", "PATRON", "PATRON_PHONE", "STAFF", "PUBLISHER",
          "CREATOR", "SHELF", "MATERIAL", "BOOK", "CD", "DVD", "EBOOK", "STREAMING_TITLE", "COPY", "LOAN",
          "MATERIAL_CREATOR", "DIGITAL_ACCESS", "RESERVATION"]
o = Out(OUT)
o.raw("-- data.sql: generated by generate_data.py (seed=%d, as-of date %s). Do not edit by hand." % (SEED, D(TODAY)))
o.raw("USE %s;\nSET NAMES utf8mb4;\nSET FOREIGN_KEY_CHECKS = 0;" % DB)
for t in TABLES:
    o.raw("TRUNCATE TABLE %s;" % t)
o.raw("SET FOREIGN_KEY_CHECKS = 1;\nSET autocommit = 0;")

o.insert("ZIP_CODE", ["Zip", "City", "State"], ZIPS)
o.insert("MEMBERSHIP_TYPE", ["Membership_type", "Max_loans", "Loan_period_days", "Daily_fine_rate"], MEMBERSHIP)
o.insert("LIBRARY_SECTION", ["Section", "Floor"], section_rows)
o.insert("PATRON", ["Card_no", "Fname", "Lname", "Email", "Street", "Zip", "Membership_type", "Join_date"], patron_rows)
o.insert("PATRON_PHONE", ["Card_no", "Phone"], phone_rows)
o.insert("STAFF", ["Employee_id", "Fname", "Lname", "Email", "Phone", "Job_title", "Hire_date"], staff_rows)
o.insert("PUBLISHER", ["Publisher_id", "Name", "Street", "Zip", "Phone", "Website"], publisher_rows)
o.insert("CREATOR", ["Creator_id", "Name", "Biography"], creator_rows)
o.insert("SHELF", ["Shelf_id", "Location_desc", "Section"], shelf_rows)
o.insert("MATERIAL", ["Catalog_id", "Title", "Pub_year", "Genre", "Language", "Material_type", "Publisher_id"], material_rows)
o.insert("BOOK", ["Catalog_id", "ISBN", "Page_count", "Format"], book_rows)
o.insert("CD", ["Catalog_id", "Track_count", "Duration_min"], cd_rows)
o.insert("DVD", ["Catalog_id", "Runtime_min", "MPAA_rating", "Region_code"], dvd_rows)
o.insert("EBOOK", ["Catalog_id", "File_format", "File_size_MB", "Num_licenses"], ebook_rows)
o.insert("STREAMING_TITLE", ["Catalog_id", "Access_url", "License_expiry", "Max_streams"], stream_rows)
o.insert("MATERIAL_CREATOR", ["Catalog_id", "Creator_id", "Role"], mc_rows)
o.insert("COPY", ["Catalog_id", "Copy_no", "Status", "Acquired_date", "Phys_condition", "Shelf_id"], copy_rows)
o.insert("LOAN", ["Loan_id", "Checkout_date", "Due_date", "Return_date", "Fine_amount", "Catalog_id", "Copy_no",
                  "Card_no", "Employee_id"],
         ((i, D(r[0]).isoformat(), D(r[1]).isoformat(), None if r[2] is None else D(r[2]).isoformat(),
           r[3], r[4], r[5], r[6], r[7]) for i, r in enumerate(loans, start=1)))
o.insert("RESERVATION", ["Card_no", "Catalog_id", "Date_placed", "Status"], res_rows)
o.insert("DIGITAL_ACCESS", ["Card_no", "Catalog_id", "Start_date", "End_date", "Access_type"], acc_rows)
o.raw("COMMIT;")
o.raw("\n-- Final row count of every table")
o.raw("\nUNION ALL\n".join("SELECT '%s' AS table_name, COUNT(*) AS row_count FROM %s" % (t, t)
                           for t in sorted(TABLES)) + ";")
o.f.close()

# ------------------------------------------------------------ console report
print("Wrote %s (seed=%d)" % (OUT, SEED))
for t in sorted(o.counts):
    print("  %-18s %8d" % (t, o.counts[t]))
n_late = sum(1 for r in loans if r[2] is not None and r[2] > r[1])
n_open_over = sum(1 for r in loans if r[2] is None and r[1] < TODAY)
n_open_due = sum(1 for r in loans if r[2] is None and r[1] >= TODAY)
print("Loans: returned on time %d, returned late %d, out (not due) %d, out (overdue) %d -> overdue %.2f%%" % (
    N_LOAN - n_late - n_open_over - n_open_due, n_late, n_open_due, n_open_over,
    100.0 * (n_late + n_open_over) / N_LOAN))
per_title = {}
for r in loans:
    per_title[r[4]] = per_title.get(r[4], 0) + 1
srt = sorted(per_title.values(), reverse=True)
top = max(1, len(phys_ids) // 100)
print("Skew: top 1%% of physical titles (%d) = %.1f%% of loans; top 10 titles = %.1f%%" % (
    top, 100.0 * sum(srt[:top]) / N_LOAN, 100.0 * sum(srt[:10]) / N_LOAN))
