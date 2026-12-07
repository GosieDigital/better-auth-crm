"""Summarises evidence/perf-*.jsonl (tests/perf output) as a markdown table."""
import glob, json, sys
rows = {}
for path in sorted(glob.glob(sys.argv[1] + "/perf-*.jsonl")):
    for line in open(path):
        r = json.loads(line)
        if "runs" not in r:
            continue
        key = (r["adapter"], r["retainedRows"], r["mode"])
        rows[key] = r  # memory appears in every file; the last run wins
order = ["sqlite", "postgres", "mysql", "mongodb", "memory"]
print("| Adapter | Stored events | Mode | Delete ms (3 runs, median) | Recovery ms (median) |")
print("| --- | ---: | --- | --- | ---: |")
for key in sorted(rows, key=lambda k: (order.index(k[0]) if k[0] in order else 9, k[1], k[2])):
    r = rows[key]
    print(f"| {key[0]} | {key[1]:,} | {key[2]} | {', '.join(map(str, r['deleteMs']))} ({r['deleteMsMedian']:,}) | {r['recoveryMsMedian']:,} |")
