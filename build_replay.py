"""Build the replay data for the app's "Agent harness" view from the main experiment's logs.

Usage:
    python build_replay.py <experiment repo>
    e.g. python build_replay.py ~/comp580_final   # reads logs/jsonl/main.{runs,attempts,calls}.jsonl
                                                  # and scripts/instances.json of that repo

Writes data/replay.js:
    window.GAPMAP_REPLAY = {meta, instances, runs, pairs, featured, summary}

Every number comes from the recorded runs (440 runs: 22 instances x 2 models x {baseline, cap_aware} x 5 trials).
Nothing is simulated: the page replays each model call at its recorded start time and duration.

To keep the page small, each model reply's reasoning and text are cut to their first HEAD and last TAIL
characters; the page marks how many characters were left out. Tool-call arguments are cut to ARGS characters.
Token counts, timings and outcomes are never shortened.

Success uses the analysis rule (analysis/make_plots.py): some attempt of the run is valid AND used the
instance's own inputs. Deterministic: same logs, same bytes. Standard library only.
"""

import json
import sys
from collections import defaultdict
from datetime import datetime
from pathlib import Path

ROOT = LOGS = None  # set from the command line: the COMP 580 experiment repo (ishity/comp580_final)
OUT = Path(__file__).resolve().parent / "data" / "replay.js"
TAG = "main"
HEAD, TAIL, ARGS = 260, 110, 110          # every run
FHEAD, FTAIL, FARGS = 2400, 600, 600      # the featured pairs, shown first

MODELS = {"deepseek/deepseek-v4-flash-0731": "DeepSeek V4 Flash", "openai/gpt-oss-120b": "gpt-oss-120b"}
VARIANTS = ("baseline", "cap_aware")

# Headline intervals: 95% paired bootstrap, copied from analysis/tables/main.conclusion_draft.md section 1
# (made by analysis/make_plots.py --tag main). Point values are recomputed below from the logs.
CI = {
    "DeepSeek V4 Flash": {"success_pp": "+6.4 [-0.9, +13.6]", "tokens_per_success_pct": "-3% [-16%, +13%]",
                          "latency_per_success_s": "-12.0 [-24.4, -0.1]"},
    "gpt-oss-120b": {"success_pp": "-1.8 [-10.0, +6.4]", "tokens_per_success_pct": "-40% [-53%, -23%]",
                     "latency_per_success_s": "-44.0 [-62.5, -27.4]"},
}

# The fixed texts of the modification, verbatim from harness core/agent.py at 8b4d0bb3 (frozen before the main
# experiment; NOTES.md 2026-11-29, Phase 3). {tool} is "submit" for every task here.
MESSAGES = {
    "recovery": "The previous reply reached the length limit before a tool call. "
                "Make one tool call now, with brief reasoning.",
    "last_step": "This is the last step. Only submit is available.",
    "tail_chars": 1000,
    # The harness's own last-step prompt (core/agent.py _LAST_STEP_PROMPT), sent in both variants unless
    # submit_at_last_step replaces it.
    "baseline_last_step": "This is your final turn \u2014 you have no steps left. Do not call any tools. "
                          "Answer now with your best conclusion from what you have already found, "
                          "in the format the instructions require. If you are unsure, give your most "
                          "likely answer anyway and say how confident you are.",
}


def load(name):
    return [json.loads(line) for line in open(LOGS / f"{TAG}.{name}.jsonl")]


def ts(s):
    return datetime.fromisoformat(s).timestamp()


def clip(text, head=HEAD, tail=TAIL):
    text = text or ""
    if len(text) <= head + tail + 40:
        return [text, 0, ""]
    return [text[:head], len(text) - head - tail, text[-tail:]]


def r1(x):
    return round(x, 2)


def main():
    runs = load("runs")
    attempts = defaultdict(list)
    for a in load("attempts"):
        attempts[a["run_id"]].append(a)
    calls = defaultdict(list)
    for c in load("calls"):
        calls[c["run_id"]].append(c)
    instances = json.load(open(ROOT / "scripts" / "instances.json"))["instances"]
    inst_meta = {i["id"]: {"task": i["task"], "message": i.get("message") or "", "role": i["role"],
                           "input": i["expected_input"]} for i in instances}

    out_runs = {}
    for r in runs:
        if not r.get("counted_in_results", True):
            continue
        rid = r["run_id"]
        cs = sorted(calls[rid], key=lambda c: (ts(c["started_utc"]), c["scope"] != "outer"))
        att = sorted(attempts[rid], key=lambda a: a["attempt_index"])
        t0 = min([ts(r["timestamp_utc"])] + [ts(c["started_utc"]) for c in cs])
        ev = []
        for c in cs:
            u = c.get("usage") or {}
            cut = 2 if c.get("cut_off_in_tool_call") else (1 if c.get("cut_off") else 0)
            ev.append({
                "s": "o" if c["scope"] == "outer" else "i",
                "a": c.get("attempt_index"),
                "t": r1(ts(c["started_utc"]) - t0),
                "d": r1(c.get("latency_s") or 0),
                "f": c.get("finish_reason"),
                "cut": cut,
                "pt": u.get("prompt_tokens") or 0,
                "ct": u.get("completion_tokens") or 0,
                "ca": u.get("cached_tokens") or 0,
                "mx": c.get("max_tokens") or 2048,
                "rs": c.get("reasoning") or "",
                "tx": c.get("content") or "",
                "tc": [[t["name"], t.get("arguments") or "", len(t.get("arguments") or "")]
                       for t in (c.get("tool_calls") or [])],
                "rec": c.get("truncation_prompts_in_request") or 0,
                "fs": bool(c.get("final_submit_step")),
                "ls": bool(c.get("last_step_prompt_in_request")),
                "nto": len(c.get("tools_offered") or []),
                "err": bool(c.get("http_errors")) or bool(c.get("response_error")),
            })
        at = [{
            "i": a["attempt_index"],
            "t0": r1(ts(a["started_utc"]) - t0),
            "t1": r1(ts(a["ended_utc"]) - t0) if a.get("ended_utc") else None,
            "o": a["outcome"],
            "fr": a.get("failure_reason"),
            "vm": (a.get("verifier_message") or "")[:220],
            "sc": a.get("score"),
            "ok": bool(a.get("valid") and a.get("arguments_match_expected")),
            "am": bool(a.get("arguments_match_expected")),
            "rec": a.get("recoveries") or 0,
            "fs": bool(a.get("submitted_at_final_step")),
            "seq": a.get("tool_sequence") or [],
        } for a in att]
        ok = any(x["ok"] for x in at)
        cls = None if ok else run_class(att)
        out_runs[rid] = {
            "id": rid, "inst": r["instance"], "model": MODELS[r["model"]], "v": r["harness_variant"],
            "trial": r["trial"], "ok": ok, "lat": r1(r["latency_s"]),
            "tok": r["total_tokens"], "in": r["input_tokens"], "cached": r["cached_tokens"],
            "out": r["output_tokens"], "cost": round(r.get("cost_usd") or 0, 6),
            "att": r["attempts"], "cuts": r["cutoff_replies"], "cutTok": r["tokens_in_cut_attempts"],
            "fr": r.get("failure_reason"), "vm": (r.get("verifier_message") or "")[:220],
            "started": r["timestamp_utc"][:19] + "Z", "provider": (r.get("providers") or [""])[0],
            "cls": cls, "ev": ev, "attempts": at,
        }

    # Pairs: the baseline and cap-aware run of the same (instance, model, trial), run back to back.
    by_key = defaultdict(dict)
    for x in out_runs.values():
        by_key[(x["inst"], x["model"], x["trial"])][x["v"]] = x["id"]
    pairs = []
    for (inst, model, trial), d in sorted(by_key.items()):
        if set(d) == set(VARIANTS):
            b, c = out_runs[d["baseline"]], out_runs[d["cap_aware"]]
            pairs.append({"inst": inst, "model": model, "trial": trial, "b": b["id"], "c": c["id"],
                          "kind": classify(b, c)})

    featured = pick_featured(pairs, out_runs, inst_meta)
    rich = {pairs[f["pair"]][k] for f in featured for k in ("b", "c")}
    for rid, x in out_runs.items():
        h, t, a = (FHEAD, FTAIL, FARGS) if rid in rich else (HEAD, TAIL, ARGS)
        for e in x["ev"]:
            e["rs"] = clip(e["rs"], h, t)
            e["tx"] = clip(e["tx"], h // 3, t // 3)
            e["tc"] = [[n, args[:a], ln] for n, args, ln in e["tc"]]

    # Summary per model x variant (point values; intervals in CI above).
    summary = {}
    for model in MODELS.values():
        summary[model] = {"ci": CI[model]}
        for v in VARIANTS:
            rs = [x for x in out_runs.values() if x["model"] == model and x["v"] == v]
            n, s = len(rs), sum(x["ok"] for x in rs)
            fail_cut = sum(1 for x in rs if x["cls"] == "a")
            summary[model][v] = {
                "runs": n, "ok": s, "tok": sum(x["tok"] for x in rs), "lat": r1(sum(x["lat"] for x in rs)),
                "att": sum(x["att"] for x in rs), "cuts": sum(x["cuts"] for x in rs),
                "fail_cut": fail_cut, "fail_d": sum(1 for x in rs if x["cls"] == "d"), "cost": round(sum(x["cost"] for x in rs), 4),
                "cached": sum(x["cached"] for x in rs), "in": sum(x["in"] for x in rs),
            }
        per_task = defaultdict(lambda: {v: {"runs": 0, "ok": 0, "tok": 0, "lat": 0.0} for v in VARIANTS})
        for x in out_runs.values():
            if x["model"] != model:
                continue
            p = per_task[inst_meta[x["inst"]]["task"]][x["v"]]
            p["runs"] += 1; p["ok"] += x["ok"]; p["tok"] += x["tok"]; p["lat"] = r1(p["lat"] + x["lat"])
        summary[model]["tasks"] = per_task

    data = {
        "meta": {"tag": TAG, "runs": len(out_runs), "pairs": len(pairs), "messages": MESSAGES,
                 "head": HEAD, "tail": TAIL, "fhead": FHEAD, "ftail": FTAIL, "max_tokens": 2048,
                 "source": "logs/jsonl/main.*.jsonl, harness RUSH-LAB/nanoagent 8b4d0bb3 (cap_aware flags)"},
        "instances": inst_meta, "runs": out_runs, "pairs": pairs, "featured": featured, "summary": summary,
    }
    text = json.dumps(data, separators=(",", ":"), ensure_ascii=False, sort_keys=True).replace("</", "<\\/")
    OUT.parent.mkdir(exist_ok=True)
    OUT.write_text("window.GAPMAP_REPLAY = " + text + ";\n", encoding="utf-8")
    print(f"{len(out_runs)} runs, {len(pairs)} pairs, {len(featured)} featured -> {OUT} "
          f"({OUT.stat().st_size / 1e6:.2f} MB)")


def attempt_class(a):
    """Failure class of an attempt, as analysis/make_plots.py attempt_class."""
    reason = a.get("failure_reason") or ""
    if reason == "cut_off_without_tool_call":
        return "a"
    if reason == "cut_off_in_final_submit":
        return "d"
    if not a.get("submitted") and a.get("reached_last_step_prompt") and reason == "stopped_without_submit":
        return "b"
    return "c"


def run_class(attempts):
    """Failure class of a failed run, as analysis/make_plots.py run_class."""
    classes = [attempt_class(a) for a in attempts if not a.get("valid")]
    for c in ("a", "d", "b"):
        if c in classes:
            return c
    return "c"


def classify(b, c):
    if not b["ok"] and c["ok"]:
        return "cap_only"
    if b["ok"] and not c["ok"]:
        return "base_only"
    if b["ok"] and c["ok"]:
        return "both_ok"
    return "both_fail"


def pick_featured(pairs, runs, inst_meta):
    """A few pairs to start from, chosen by a fixed rule (not by hand), including one where cap-aware loses."""
    def R(p, k):
        return runs[p[k]]

    def best(pred, key):
        cand = [p for p in pairs if pred(p)]
        return min(cand, key=key) if cand else None

    picks = [
        ("recovered", "Cut off, then recovered",
         "The baseline's attempts are cut off at 2,048 tokens and end with no tool call. Cap-aware keeps the attempt "
         "going and submits a valid answer.",
         best(lambda p: p["kind"] == "cap_only" and R(p, "b")["fr"] == "cut_off_without_tool_call"
              and R(p, "c")["attempts"][0]["rec"] > 0,
              key=lambda p: (R(p, "c")["lat"], p["inst"]))),
        ("fewer_retries", "Same answer, fewer retries",
         "Both pass. The baseline needs the outer agent to call the task again; cap-aware passes on the first attempt.",
         best(lambda p: p["kind"] == "both_ok" and R(p, "b")["att"] >= 2 and R(p, "c")["att"] == 1,
              key=lambda p: (-(R(p, "b")["tok"] - R(p, "c")["tok"]), p["inst"]))),
        ("ends_sooner", "Both fail, cap-aware stops sooner",
         "Neither run passes. The baseline keeps re-calling the task; cap-aware ends after a forced submit. "
         "This is where most of gpt-oss's token saving comes from.",
         best(lambda p: p["kind"] == "both_fail" and p["model"] == "gpt-oss-120b" and R(p, "b")["att"] >= 3,
              key=lambda p: (-(R(p, "b")["tok"] - R(p, "c")["tok"]), p["inst"]))),
        ("control", "Control: no difference",
         "top-tfidf-terms is solved in one attempt without cut-offs. The flags never fire, so both runs behave the same.",
         best(lambda p: inst_meta[p["inst"]]["role"] != "observed" or inst_meta[p["inst"]]["task"] == "top-tfidf-terms",
              key=lambda p: (abs(R(p, "b")["tok"] - R(p, "c")["tok"]), p["inst"], p["model"]))),
        ("cap_loses", "Cap-aware loses",
         "The baseline passes and cap-aware fails after a flag fired: its forced last-step submission is wrong. "
         "Losses like this, and losses where no flag fired (trial noise), are counted in the totals below.",
         best(lambda p: p["kind"] == "base_only" and any(a["fs"] for a in R(p, "c")["attempts"]),
              key=lambda p: (R(p, "c")["lat"], p["inst"]))),
    ]
    return [{"key": k, "title": t, "why": w, "pair": pairs.index(p)} for k, t, w, p in picks if p]


if __name__ == "__main__":
    if len(sys.argv) != 2:
        raise SystemExit(__doc__)
    ROOT = Path(sys.argv[1]).expanduser().resolve()
    LOGS = ROOT / "logs" / "jsonl"
    if not (LOGS / f"{TAG}.runs.jsonl").exists():
        raise SystemExit(f"{LOGS / (TAG + '.runs.jsonl')} not found: pass the experiment repo")
    main()
