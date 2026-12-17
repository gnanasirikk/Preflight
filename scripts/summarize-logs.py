import glob, re, collections
c = collections.Counter(); per = collections.defaultdict(set)
for f in glob.glob("dataset/build_logs/*.txt"):
    for line in open(f, errors="ignore"):
        l = re.sub(r"^\S+Z\s+", "", line.strip())
        if re.search(r"warn|error|failed|deprecated|not found|cannot|missing|invalid", l, re.I):
            k = re.sub(r"[0-9]+|/vercel/path0\S*|'[^']*'|\"[^\"]*\"", "#", l)[:110]
            per[k].add(f)
for k, v in sorted(per.items(), key=lambda x: -len(x[1]))[:40]:
    print(f"{len(v):3d} repos | {k}")
