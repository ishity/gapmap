/* GapMap: "Agent harness" view.
   Replays recorded NanoAgent runs from the COMP 580 main experiment (logs/jsonl/main.*.jsonl, built into
   data/replay.js by build_replay.py): the same model on the same task instance and trial, once with the
   unchanged harness (baseline) and once with the cap-aware flags. Every model call is shown at its recorded
   start time and duration. Nothing here calls a model or simulates one. */
"use strict";
(() => {
const D = window.GAPMAP_REPLAY;
const host = document.getElementById("view-harness");
const $h = id => document.getElementById(id);
const escH = s => String(s ?? "").replace(/[&<>"']/g, c => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
const n0 = n => Math.round(n).toLocaleString("en-US");
const s1 = n => (Math.round(n * 10) / 10).toFixed(1);

/* ---------- Top-level view switch (works even if the replay data is missing) ---------- */
let stopPlayback = () => {};
function showView(v) {
  document.getElementById("go-gaps").setAttribute("aria-selected", v === "gaps");
  document.getElementById("go-harness").setAttribute("aria-selected", v === "harness");
  document.getElementById("view-gaps").hidden = v !== "gaps";
  host.hidden = v !== "harness";
  if (v !== "harness") stopPlayback();
  try { localStorage.setItem("gapmap:view", v); } catch {}
  if (location.hash !== "#" + v) history.replaceState(null, "", "#" + v);
  window.scrollTo(0, 0);
}
document.getElementById("go-gaps").onclick = () => showView("gaps");
document.getElementById("go-harness").onclick = () => showView("harness");

if (!D) {
  host.innerHTML = `<div class="panel"><p class="status err">The replay data (data/replay.js) did not load. Run <code>python build_replay.py &lt;experiment repo&gt;</code>.</p></div>`;
  const v0 = location.hash === "#harness" ? "harness" : "gaps"; showView(v0);
  return;
}

const MODELS = ["DeepSeek V4 Flash", "gpt-oss-120b"];
const TASKS = {
  "find-similar-pairs": { what: "similar concept pairs with SimHash LSH, under a scoring budget", repo: "COMP580_yi10_1" },
  "find-frequent-pairs": { what: "frequent concept pairs with a Count-Min Sketch, under memory and query budgets", repo: "COMP580_yi10_2" },
  "find-concept-gaps": { what: "concept gaps with MinHash, under one cost budget (the rule this app's Gaps tab follows)", repo: "COMP580_yi10_3" },
  "canonicalize-concepts": { what: "concept names normalized with an alias table (Synonyms in this app)", repo: "gapmap-concept-normalize" },
  "top-tfidf-terms": { what: "top TF-IDF terms with the right document-frequency scope; the control task", repo: "COMP580_yi10_5" },
};
const TASK_ORDER = Object.keys(TASKS);
const KIND = { cap_only: "only cap-aware passed", base_only: "only baseline passed", both_ok: "both passed", both_fail: "neither passed" };
const ATT_END = {
  cut_off_without_tool_call: "reply cut off at the cap with no tool call; attempt ends unsubmitted",
  stopped_without_submit: "ended without submitting",
  verifier_invalid: "submitted; the verifier says invalid",
  cut_off_in_final_submit: "cut off while writing the forced submission",
  "limit:max_steps_reached": "ran out of steps",
  "error:CancelledError": "stopped by the app's 180 s run limit",
};
const ATT_SHORT = {
  cut_off_without_tool_call: "cut off, nothing submitted", stopped_without_submit: "stopped without submitting",
  verifier_invalid: "wrong answer", cut_off_in_final_submit: "cut off in the forced submit",
  "limit:max_steps_reached": "out of steps", "error:CancelledError": "180 s limit", changed: "inputs changed",
};
const M = D.meta.messages;

/* ---------- Static markup ---------- */
host.innerHTML = `
  <div class="panel hv-head">
    <h2 id="hv-title">Does our harness change make the agent faster?</h2>
    <p class="lead">Same model, same GapMap task, same inputs, run through two harnesses: <b style="color:var(--base)">Baseline</b> (NanoAgent as shipped) and <b style="color:var(--cap)">Cap-aware</b> (our change). Everything below is replayed from recorded runs.</p>
    <div class="heads" id="hv-heads"></div>
    <p class="why"><b>Why it helps:</b> each model reply is capped at 2,048 tokens. When the model plans too long it is cut off, and the baseline throws the attempt away and starts over. Cap-aware tells the model to act now, so fewer attempts are wasted. When nothing is cut off, both harnesses behave the same.</p>
  </div>

  <div class="panel">
    <div class="step"><b>1</b><h2>Pick a case</h2></div>
    <div class="feat" id="hv-feat" role="group" aria-label="Featured cases"></div>
    <p class="pairnote" id="hv-note"></p>
    <details class="more" id="hv-any">
      <summary>Or choose any recorded run (${n0(D.meta.pairs)} pairs)</summary>
      <div class="hv-ctl">
        <div class="lbl">Model<div class="seg" role="group" aria-label="Model" id="hv-model">${MODELS.map(m => `<button type="button" data-m="${escH(m)}">${escH(m)}</button>`).join("")}</div></div>
        <label>Task<select id="hv-task">${TASK_ORDER.map(t => `<option value="${t}">${t}</option>`).join("")}</select></label>
        <label class="grow">Instance<select id="hv-inst"></select></label>
        <label class="grow">Trial<select id="hv-trial"></select></label>
        <button class="btn" type="button" id="hv-rand">Random</button>
      </div>
    </details>
  </div>

  <div class="panel hv-watch">
    <div class="step"><b>2</b><h2>Compare the two runs</h2></div>
    <div class="score" id="hv-score"></div>
    <div class="race" id="hv-race" aria-live="polite">
      <div class="hv-play">
        <button class="go" type="button" id="hv-play">▶ Play</button>
        <div class="seg" role="group" aria-label="Playback speed" id="hv-speed">
          ${[1, 4, 16].map(x => `<button type="button" data-x="${x}">${x}×</button>`).join("")}
        </div>
        <button class="btn" type="button" id="hv-skip">Skip to end</button>
        <span class="hint">1× is real time.</span>
      </div>
      ${["b", "c"].map(k => `<div class="rrow ${k}"><span class="rname">${k === "b" ? "Baseline" : "Cap-aware"}</span><div class="rtrack"><i class="rfill" id="rf-${k}"></i></div><span class="rtime" id="rt-${k}">0.0 s</span><span class="rstat" id="rs-${k}"></span></div>`).join("")}
      <p class="rmsg" id="hv-racemsg"></p>
    </div>
  </div>

  <details class="panel fold" id="hv-steps">
    <summary>Show every step each agent took</summary>
    <div class="lanes">${["b", "c"].map(k => `
      <article class="lane ${k}" id="lane-${k}" aria-label="${k === "b" ? "Baseline" : "Cap-aware"} run">
        <div class="lane-h"><h3>${k === "b" ? "Baseline" : "Cap-aware"}</h3><span>${k === "b" ? "NanoAgent unchanged" : "recover_truncation + submit_at_last_step"}</span></div>
        <div class="tl" data-s="tl" aria-hidden="true"></div>
        <div class="now" data-s="now"><i></i><span>Ready.</span></div>
        <ol class="feed" data-s="feed" aria-live="off"></ol>
      </article>`).join("")}
    </div>
    <div class="tlkey" aria-hidden="true">
      <span><i style="background:var(--outer)"></i>outer chat agent</span>
      <span><i style="background:var(--base)"></i><i style="background:var(--cap);margin-left:-2px"></i>task agent reply</span>
      <span><i style="background:repeating-linear-gradient(135deg,var(--cut) 0 3px,transparent 3px 5px);outline:1px solid var(--cut)"></i>cut off at 2,048 tokens</span>
      <span><i style="background:var(--gap)"></i>forced submit (last step)</span>
      <span>brackets: task attempts (green valid, red failed)</span>
    </div>
  </details>

  <details class="panel fold"><summary>All ${n0(D.meta.runs)} runs in numbers</summary><div id="hv-sum"></div></details>
  <details class="panel fold"><summary>What exactly the harness changes</summary><div id="hv-how"></div></details>`;

/* ---------- State ---------- */
const P = { pair: null, T: 0, axis: 1, speed: 4, playing: false, last: 0, raf: 0, model: MODELS[0], featured: null, lanes: {} };

function pairsFor(inst, model) { return D.pairs.map((p, i) => ({ p, i })).filter(x => x.p.inst === inst && x.p.model === model); }

function fillInstances() {
  const task = $h("hv-task").value;
  const ids = Object.keys(D.instances).filter(id => D.instances[id].task === task).sort();
  const cur = $h("hv-inst").value;
  $h("hv-inst").innerHTML = ids.map(id => {
    const ps = pairsFor(id, P.model);
    const b = ps.filter(x => D.runs[x.p.b].ok).length, c = ps.filter(x => D.runs[x.p.c].ok).length;
    return `<option value="${escH(id)}">${escH(id.split("/")[1])} · passed ${b}/${ps.length} vs ${c}/${ps.length}</option>`;
  }).join("");
  if (ids.includes(cur)) $h("hv-inst").value = cur;
}
function fillTrials() {
  const ps = pairsFor($h("hv-inst").value, P.model);
  const cur = $h("hv-trial").value;
  $h("hv-trial").innerHTML = ps.map(x => `<option value="${x.i}">Trial ${x.p.trial}: ${s1(D.runs[x.p.b].lat)} s → ${s1(D.runs[x.p.c].lat)} s, ${KIND[x.p.kind]}</option>`).join("");
  if (ps.some(x => String(x.i) === cur)) $h("hv-trial").value = cur;
}
function syncControls(i) {
  const p = D.pairs[i];
  P.model = p.model;
  [...$h("hv-model").children].forEach(b => b.setAttribute("aria-pressed", b.dataset.m === p.model));
  $h("hv-task").value = D.instances[p.inst].task;
  fillInstances(); $h("hv-inst").value = p.inst;
  fillTrials(); $h("hv-trial").value = String(i);
}

/* ---------- Building a lane's timeline of items ---------- */
function joinClip(c) { return c[1] ? [c[0], c[1], c[2]] : [c[0], 0, ""]; }

function buildItems(run, variant) {
  const items = [];
  const seenAtt = new Set();
  let prevRec = {}, lastStepShown = {};
  run.ev.forEach((e, k) => {
    if (e.s === "i") {
      const a = e.a ?? 0;
      if (!seenAtt.has(a)) { seenAtt.add(a); }
      // What the harness itself added to this request.
      if (e.rec > (prevRec[a] || 0)) {
        items.push({ t: e.t, kind: "hmsg", note: `<span class="okc">harness: "make one tool call now"</span>`, html: `<div class="who"><span>Harness → model</span><span>recovery</span></div><q>${escH(M.recovery)}</q><div class="hint">The cut-off reply is kept only as its last ${n0(M.tail_chars)} characters, so the next reply has room to act.</div>` });
      }
      prevRec[a] = Math.max(prevRec[a] || 0, e.rec);
      if (e.fs && !lastStepShown[a]) {
        lastStepShown[a] = 1;
        items.push({ t: e.t, kind: "hmsg", note: "last step: only submit offered", html: `<div class="who"><span>Harness → model</span><span>last step, ${e.nto === 1 ? "only submit offered" : e.nto + " tools offered"}</span></div><q>${escH(M.last_step)}</q>` });
      } else if (e.ls && !e.fs && !lastStepShown[a]) {
        lastStepShown[a] = 1;
        items.push({ t: e.t, kind: "hmsg", base: true, note: "last step: tools withdrawn", html: `<div class="who"><span>Harness → model</span><span>last step, tools withdrawn</span></div><q>${escH(M.baseline_last_step)}</q><div class="hint">NanoAgent's own last-step prompt. The submit tool cannot be called, so an answer not yet submitted is lost.</div>` });
      }
    }
    items.push({ t: e.t, kind: "call", e, k });
  });
  run.attempts.forEach(a => { if (a.t1 != null) items.push({ t: a.t1, kind: "attend", a, ord: 1 }); });
  items.push({ t: run.lat, kind: "runend", ord: 2 });
  items.sort((x, y) => x.t - y.t || (x.ord || 0) - (y.ord || 0));
  return items;
}

function laneEl(k, s) { return $h("lane-" + k).querySelector(`[data-s="${s}"]`); }

function setupLane(k, run, variant) {
  const L = { k, run, variant, items: buildItems(run, variant), next: 0, live: [], tok: 0, calls: 0, cuts: 0, att: 0, done: false };
  laneEl(k, "feed").innerHTML = "";
  const tl = laneEl(k, "tl");
  const pct = t => (100 * t / P.axis).toFixed(3) + "%";
  tl.innerHTML = run.ev.map((e, i) => `<span class="blk ${e.s}${e.cut ? " cut" : ""}${e.fs ? " fs" : ""}" data-i="${i}" style="left:${pct(e.t)};width:${pct(Math.max(e.d, P.axis / 400))}" title="${e.s === "o" ? "outer agent" : "task agent"} · ${s1(e.d)} s · ${n0(e.ct)} output tokens${e.cut ? " · cut off" : ""}"></span>`).join("")
    + run.attempts.map(a => `<span class="att ${a.ok ? "ok" : "bad"}" data-a="${a.i}" style="left:${pct(a.t0)};width:${pct(Math.max(0, (a.t1 ?? run.lat) - a.t0))}"></span>`).join("")
    + `<span class="end" style="left:${pct(run.lat)}"></span><span class="head"></span>`;
  L.blks = [...tl.querySelectorAll(".blk")];
  L.atts = [...tl.querySelectorAll(".att")];
  L.head = tl.querySelector(".head");
  P.lanes[k] = L;
}

function callCard(L, e) {
  const li = document.createElement("li");
  const outer = e.s === "o";
  li.className = outer ? "outer" : "inner";
  const step = outer ? "Outer chat agent" : `Task agent · attempt ${(e.a ?? 0) + 1}`;
  li.innerHTML = `<div class="who"><span>${step}</span><span class="num" data-r="sec"></span></div>
    <div class="think" data-r="think"></div>
    <div class="meter" data-r="meter"><i style="width:0"></i></div>
    <div class="mlabel"><span class="num" data-r="tok">0 / ${n0(e.mx)} tokens</span><span data-r="msg"></span></div>
    <div data-r="out"></div>`;
  const rs = joinClip(e.rs);
  const think = { head: rs[0], gap: rs[1], tail: rs[2] };
  think.len = think.head.length + think.tail.length;
  return { li, e, think, el: { think: li.querySelector('[data-r="think"]'), meter: li.querySelector(".meter"), bar: li.querySelector(".meter i"), tok: li.querySelector('[data-r="tok"]'), msg: li.querySelector('[data-r="msg"]'), out: li.querySelector('[data-r="out"]'), sec: li.querySelector('[data-r="sec"]') }, shown: -1 };
}

function renderThink(c, f) {
  const n = Math.floor(c.think.len * f);
  if (n === c.shown) return;
  c.shown = n;
  const h = c.think.head, t = c.think.tail;
  let html = escH(h.slice(0, n));
  if (n > h.length || (f >= 1 && c.think.gap)) {
    if (c.think.gap) html += `<span class="gap">\n[… ${n0(c.think.gap)} more characters of reasoning, not bundled in this page …]\n</span>`;
    html += escH(t.slice(0, Math.max(0, n - h.length)));
  }
  c.el.think.innerHTML = html || `<span class="gap">(no reasoning text)</span>`;
  c.el.think.scrollTop = c.el.think.scrollHeight;
}

function updateCard(L, c, T) {
  const e = c.e;
  const f = e.d > 0 ? Math.min(1, Math.max(0, (T - e.t) / e.d)) : 1;
  renderThink(c, f);
  const ct = e.ct * f;
  c.el.bar.style.width = (100 * Math.min(1, ct / e.mx)).toFixed(1) + "%";
  c.el.tok.textContent = `${n0(ct)} / ${n0(e.mx)} tokens`;
  c.el.sec.textContent = `${s1(Math.min(e.d, Math.max(0, T - e.t)))} s`;
  if (f >= 1 && !c.final) finishCard(L, c);
}

function finishCard(L, c) {
  c.final = true;
  const e = c.e;
  L.tok += e.pt + e.ct;
  if (e.cut) { L.cuts++; L.note = `<span class="badc">✂ cut off</span>`; }
  if (e.cut) { c.el.meter.classList.add("cut"); c.el.msg.innerHTML = `<span class="cutmsg">✂ cut off at the ${n0(e.mx)}-token cap</span>`; }
  else c.el.msg.textContent = e.f === "tool_calls" ? "tool call" : (e.f || "");
  const tx = joinClip(e.tx);
  let out = "";
  if (e.tc.length) {
    out += e.tc.map(([name, args, len]) => {
      const isTask = e.s === "o" && TASKS[name];
      const shown = escH(args) + (len > args.length ? `<span class="more"> … (${n0(len)} characters)</span>` : "");
      return `<div class="tcall">→ <b>${escH(name)}</b>${isTask ? " <span class=\"more\">(starts a task attempt)</span>" : ""}(${shown})</div>`;
    }).join("");
    if (e.cut === 2) out += `<div class="tcall badc">The tool call's arguments were cut off mid-way (not valid JSON).</div>`;
  } else if (e.cut) {
    out += `<div class="tcall badc">No tool call: the reply ran out of room while still planning.</div>`;
  } else if (tx[0] || tx[2]) {
    out += `<div class="tcall">${e.s === "o" ? "Answer to the user" : "Text reply, no tool call"}: ${escH(tx[0])}${tx[1] ? ` … ${escH(tx[2])}` : ""}</div>`;
  }
  c.el.out.innerHTML = out;
  c.el.sec.textContent = `${s1(e.d)} s · in ${n0(e.pt)}${e.ca ? ` (${n0(e.ca)} cached)` : ""} · out ${n0(e.ct)}`;
}

function addLi(L, li) {
  const feed = laneEl(L.k, "feed");
  const stick = feed.scrollHeight - feed.scrollTop - feed.clientHeight < 60;
  feed.appendChild(li);
  if (stick) feed.scrollTop = feed.scrollHeight;
}

function startItem(L, it) {
  if (it.kind === "call") {
    const c = callCard(L, it.e);
    L.calls++;
    if (it.e.s === "i" && !L.attSeen?.has(it.e.a ?? 0)) { (L.attSeen ||= new Set()).add(it.e.a ?? 0); L.att++; }
    addLi(L, c.li); L.live.push(c);
  } else if (it.kind === "hmsg") {
    L.note = it.note;
    const li = document.createElement("li"); li.className = "harness" + (it.base ? " base" : ""); li.innerHTML = it.html; addLi(L, li);
  } else if (it.kind === "attend") {
    const a = it.a, li = document.createElement("li");
    li.className = a.ok ? "end-ok" : "end-bad";
    const what = a.ok ? `<span class="okc">valid ✓</span> ${escH(a.vm)}`
      : a.o === "valid" && !a.am ? `<span class="badc">valid, but on inputs the outer agent changed</span> (not counted as a success)`
      : `<span class="badc">${escH(ATT_END[a.fr] || a.o)}</span>${a.o === "invalid" && a.vm ? ` · ${escH(a.vm)}` : ""}`;
    const retry = !a.ok && L.run.attempts.some(b => b.i > a.i);
    L.note = a.ok ? `<span class="okc">attempt ${a.i + 1} passed ✓</span>` : `<span class="badc">attempt ${a.i + 1} failed: ${escH(ATT_SHORT[a.o === "valid" ? "changed" : a.fr] || a.o)}</span>${retry ? " → starts over" : ""}`;
    const extra = [a.rec ? `${a.rec} recover${a.rec > 1 ? "ies" : "y"}` : "", a.fs ? "submitted at the forced last step" : ""].filter(Boolean).join(" · ");
    li.innerHTML = `<div class="who"><span>Attempt ${a.i + 1} ends</span><span class="num">${s1(a.t1 - a.t0)} s</span></div>${what}${extra ? `<div class="hint">${extra}</div>` : ""}${!a.ok && L.run.attempts.some(b => b.i > a.i) ? `<div class="hint">The outer agent calls the task again in the same workspace. Budget already spent stays spent.</div>` : ""}`;
    addLi(L, li);
  } else if (it.kind === "runend") {
    const r = L.run, li = document.createElement("li");
    li.className = "final " + (r.ok ? "end-ok" : "end-bad");
    li.innerHTML = `${r.ok ? `<span class="okc">Run passed</span>` : `<span class="badc">Run failed</span>`} · ${s1(r.lat)} s · ${n0(r.tok)} tokens · $${r.cost.toFixed(4)}`;
    addLi(L, li); L.done = true;
  }
}

function stepLane(L, T) {
  while (L.next < L.items.length && L.items[L.next].t <= T) startItem(L, L.items[L.next++]);
  L.live = L.live.filter(c => { updateCard(L, c, T); return !c.final; });
  // Stats: tokens count finished calls plus the visible part of running ones.
  const running = L.live.reduce((s, c) => s + c.e.ct * Math.min(1, Math.max(0, (T - c.e.t) / (c.e.d || 1))), 0);
  $h("rs-" + L.k).innerHTML = T === 0 ? ""
    : `<span class="num">${n0(L.tok + running)}</span> tokens · attempt <span class="num">${Math.max(1, L.att)}</span> · <span class="${L.cuts ? "badc" : ""}">${L.cuts} cut-off${L.cuts === 1 ? "" : "s"}</span>${L.note ? ` · ${L.note}` : ""}`;
  L.blks.forEach((b, i) => b.classList.toggle("on", L.run.ev[i].t <= T));
  L.atts.forEach((b, i) => b.classList.toggle("on", L.run.attempts[i].t0 <= T));
  L.head.style.left = (100 * Math.min(T, P.axis) / P.axis).toFixed(3) + "%";
  const now = laneEl(L.k, "now");
  let txt;
  if (L.done) txt = L.run.ok ? "Finished: passed." : "Finished: failed.";
  else if (T === 0) txt = "Ready.";
  else if (L.live.length) { const c = L.live[L.live.length - 1]; txt = c.e.s === "o" ? "Outer chat agent is replying…" : "Task agent is reasoning…"; }
  else txt = "Running a tool, or waiting for the next request…";
  now.classList.toggle("live", !L.done && T > 0);
  now.querySelector("span").textContent = txt;
}

/* ---------- Playback ---------- */
function load(i, featured = null) {
  pause();
  P.pair = i; P.featured = featured; P.T = 0;
  const p = D.pairs[i], b = D.runs[p.b], c = D.runs[p.c];
  P.axis = Math.max(b.lat, c.lat) * 1.02;
  setupLane("b", b, "baseline"); setupLane("c", c, "cap_aware");
  syncControls(i);
  [...$h("hv-feat").children].forEach(btn => btn.setAttribute("aria-pressed", featured != null && btn.dataset.k === featured));
  const inst = D.instances[p.inst], task = TASKS[inst.task];
  const f = D.featured.find(x => x.key === featured);
  $h("hv-note").innerHTML = `${f ? `${escH(f.why)}<br>` : ""}<span class="hint">${escH(p.model)} · task <b>${escH(inst.task)}</b>: ${escH(task.what)} · trial ${p.trial}</span>`;
  renderScore();
  frame(0, true);
  $h("hv-play").textContent = "▶ Play";
}

function frame(dt, force) {
  if (dt) P.T = Math.min(P.axis, P.T + dt * P.speed);
  for (const k of ["b", "c"]) stepLane(P.lanes[k], P.T);
  renderRace();
  if (P.lanes.b.done && P.lanes.c.done) { if (P.playing) pause(); $h("hv-play").textContent = "↺ Replay"; }
}
function renderScore() {
  const p = D.pairs[P.pair], b = D.runs[p.b], c = D.runs[p.c];
  const pct = (x, y) => x ? `${y > x ? "+" : "−"}${Math.abs(Math.round(100 * (y - x) / x))}%` : "";
  const res = r => r.ok ? `<span class="okc">✓ passed</span>` : `<span class="badc">✗ failed</span>`;
  const side = (k, r) => `<div class="sc ${k}"><h4>${k === "b" ? "Baseline" : "Cap-aware"}</h4>
      <div class="sc-big num">${s1(r.lat)}<small> s</small></div>
      <div class="sc-sub">${res(r)} · ${n0(r.tok)} tokens · ${r.att} attempt${r.att > 1 ? "s" : ""} · ${r.cuts} cut-off${r.cuts === 1 ? "" : "s"}</div></div>`;
  const dt = c.lat - b.lat, dk = c.tok - b.tok, same = Math.abs(dt) < 1.5 && Math.abs(dk) < 0.05 * b.tok;
  const mid = same
    ? `<div class="sc-big num">≈</div><div class="sc-sub">about the same run</div>`
    : `<div class="sc-big num ${dt < 0 ? "better" : "worse"}">${dt < 0 ? "−" : "+"}${s1(Math.abs(dt))}<small> s</small></div>
       <div class="sc-sub"><b class="${dt < 0 ? "better" : "worse"}">${pct(b.lat, c.lat)} time</b>${dt < 0 && c.lat > 0 ? ` (${s1(b.lat / c.lat)}× as fast)` : ""}<br><b class="${dk < 0 ? "better" : "worse"}">${dk < 0 ? "−" : "+"}${n0(Math.abs(dk))} tokens (${pct(b.tok, dk + b.tok)})</b></div>`;
  const all = MODELS.map(m => {
    const S = D.summary[m], x = S.baseline, y = S.cap_aware;
    const tb = x.lat / x.ok, tc = y.lat / y.ok;
    return `<span><b>${escH(m)}</b>: <span class="num">${s1(tb)} s → ${s1(tc)} s</span> <b class="${tc < tb ? "better" : "worse"} num">(${tc < tb ? "−" : "+"}${s1(Math.abs(tc - tb))} s, ${pct(tb, tc)})</b></span>`;
  }).join("");
  $h("hv-score").innerHTML = `<h4 class="sc-title">Recorded time for this pair</h4>
    <div class="sc-row">${side("b", b)}<div class="sc d">${mid}</div>${side("c", c)}</div>
    <div class="sc-all"><span class="hint">All 440 runs, time per success (all run time ÷ successes):</span>${all}</div>`;
}

function renderRace() {
  const p = D.pairs[P.pair], R = { b: D.runs[p.b], c: D.runs[p.c] }, NAME = { b: "Baseline", c: "Cap-aware" };
  for (const k of ["b", "c"]) {
    const r = R[k], t = Math.min(P.T, r.lat), done = P.T >= r.lat;
    $h("rf-" + k).style.width = (100 * t / P.axis).toFixed(2) + "%";
    const el = $h("rt-" + k);
    el.textContent = done ? `${r.ok ? "✓ passed" : "✗ failed"} ${s1(r.lat)} s` : `${s1(t)} s`;
    el.className = "rtime num" + (done ? (r.ok ? " ok" : " bad") : "");
  }
  const msg = $h("hv-racemsg"), b = R.b, c = R.c;
  const first = b.lat <= c.lat ? "b" : "c", second = first === "b" ? "c" : "b";
  const gap = Math.abs(b.lat - c.lat), flags = c.cuts > 0 || c.attempts.some(a => a.rec || a.fs);
  if (P.T === 0) msg.textContent = flags ? "Press Play." : "Press Play. In this pair cap-aware's flags never fire (no cut-off, no forced submit), so expect the same run.";
  else if (P.T < R[first].lat) msg.textContent = "";
  else if (P.T < R[second].lat) msg.innerHTML = `<b>${NAME[first]}</b> finished at ${s1(R[first].lat)} s (${R[first].ok ? "passed" : "failed"}). ${NAME[second]} is still running: <b class="num">+${s1(P.T - R[first].lat)} s</b> and counting.`;
  else if (gap < 1.5 && Math.abs(b.tok - c.tok) < 0.05 * b.tok) msg.innerHTML = `Both finished within ${s1(gap)} s with about the same tokens. ${flags ? "" : "The flags never fired in this pair, so the harness made no difference here."}`;
  else {
    const fewer = b.tok - c.tok;
    msg.innerHTML = `<b class="${first === "c" ? "better" : ""}">${NAME[first]} finished ${s1(gap)} s earlier</b> ${first === "c" ? `(${s1(b.lat / c.lat)}× as fast) ` : ""}and cap-aware used <b class="num">${fewer >= 0 ? n0(fewer) + " fewer" : n0(-fewer) + " more"}</b> tokens. Outcome: baseline ${b.ok ? "passed" : "failed"}, cap-aware ${c.ok ? "passed" : "failed"}.`;
  }
}
function tick(ts) {
  if (!P.playing) return;
  const dt = P.last ? (ts - P.last) / 1000 : 0; P.last = ts;
  frame(Math.min(dt, 0.25));
  if (P.playing) P.raf = requestAnimationFrame(tick);
}
function play() {
  if (P.lanes.b.done && P.lanes.c.done) { load(P.pair, P.featured); }
  P.playing = true; P.last = 0; $h("hv-play").textContent = "❚❚ Pause";
  P.raf = requestAnimationFrame(tick);
}
function pause() { P.playing = false; cancelAnimationFrame(P.raf); if ($h("hv-play")) $h("hv-play").textContent = P.T > 0 ? "▶ Resume" : "▶ Play"; }

/* ---------- Totals over all recorded runs ---------- */
function renderSummary() {
  const card = model => {
    const S = D.summary[model], b = S.baseline, c = S.cap_aware, ci = S.ci;
    const ps = D.pairs.filter(p => p.model === model);
    const cnt = k => ps.filter(p => p.kind === k).length;
    const row = (name, x, col) => `<tr><td><b style="color:${col}">${name}</b></td>
      <td class="r num">${x.ok}/${x.runs} (${Math.round(100 * x.ok / x.runs)}%)</td>
      <td class="r num">${n0(x.tok / x.ok)}</td>
      <td class="r num">${s1(x.lat / x.ok)} s</td>
      <td class="r num">${(x.att / x.runs).toFixed(2)}</td>
      <td class="r num">${x.fail_cut}</td><td class="r num">${x.fail_d}</td></tr>`;
    const take = model === "gpt-oss-120b"
      ? `Same success rate, about <b>40% fewer tokens per success</b> and <b>44 s less per success</b>. Most of the saving comes from failed runs that stop sooner, after about one attempt instead of 3.7, not from successes getting cheaper.`
      : `Runs that failed because of a cut-off went from ${b.fail_cut} to 0, but success did not rise significantly (paired ${cnt("base_only")} baseline-only vs ${cnt("cap_only")} cap-aware-only passes, McNemar p = 0.19) and tokens per success did not change significantly (−3% [−16%, +13%]). Many recovered attempts go on to submit a wrong answer, and ${c.fail_d} runs were cut off while writing the forced submission.`;
    const tot = ps.length, seg = [["cap_only", "var(--cap)"], ["both_ok", "var(--line-strong)"], ["both_fail", "var(--line)"], ["base_only", "var(--base)"]];
    return `<div class="sumcard"><h4><span>${escH(model)}</span><span class="hint">${b.runs} + ${c.runs} runs, 5 trials per instance</span></h4>
      <div class="tablewrap" style="max-height:none"><table><thead><tr><th>Harness</th><th class="r">Success</th><th class="r">Tokens / success</th><th class="r">Time / success</th><th class="r">Attempts / run</th><th class="r" title="failed runs with an attempt cut off without a tool call">Failed: cut off</th><th class="r" title="failed runs cut off while writing the forced last-step submission">Failed: cut in forced submit</th></tr></thead>
      <tbody>${row("Baseline", b, "var(--base)")}${row("Cap-aware", c, "var(--cap)")}
      <tr class="diff"><td>Difference [95% CI]</td><td class="r num">${escH(ci.success_pp)} pp</td><td class="r num">${escH(ci.tokens_per_success_pct)}</td><td class="r num">${escH(ci.latency_per_success_s)} s</td><td class="r num">${((c.att - b.att) / b.runs).toFixed(2)}</td><td></td><td></td></tr></tbody></table></div>
      <div class="pbar" role="img" aria-label="Pair outcomes">${seg.map(([k, col]) => `<span style="width:${(100 * cnt(k) / tot).toFixed(2)}%;background:${col}" title="${KIND[k]}: ${cnt(k)}"></span>`).join("")}</div>
      <div class="pkey">${seg.map(([k, col]) => `<span><i style="background:${col}"></i>${KIND[k]}: ${cnt(k)}</span>`).join("")}</div>
      <div class="take">${take}</div></div>`;
  };
  const taskRows = MODELS.flatMap(m => TASK_ORDER.filter(t => D.summary[m].tasks[t]).map(t => {
    const x = D.summary[m].tasks[t], b = x.baseline, c = x.cap_aware;
    const tps = r => r.ok ? n0(r.tok / r.ok) : "–";
    return `<tr><td>${escH(m)}</td><td>${escH(t)}</td><td class="r num">${b.ok}/${b.runs} → ${c.ok}/${c.runs}</td><td class="r num">${tps(b)} → ${tps(c)}</td><td class="r num">${s1(b.lat / b.runs)} → ${s1(c.lat / c.runs)} s</td></tr>`;
  })).join("");
  $h("hv-sum").innerHTML = `
    <p class="hint">Main experiment, 22 instances × 2 models × 2 harnesses × 5 trials, the two runs of each pair back to back in random order, providers pinned, temperature 0. A success is a valid submission on the instance's own inputs. Per-success columns divide all tokens or time, failed runs included, by the number of successes. Intervals: 95% paired bootstrap over trials.</p>
    <div class="sumgrid">${MODELS.map(card).join("")}</div>
    <p style="margin-top:12px;font-size:13.5px"><b>Verdict.</b> Partly supported. Truncation recovery removes the failure it targets, and gpt-oss reaches the same success with much less work. Neither model's success rate rose significantly. On top-tfidf-terms, the control task, success stays at 100% and tokens are unchanged, so the flags add no measurable overhead where the baseline already succeeds.</p>
    <details class="pertask"><summary>Per task (for reference; 4 to 6 instances each, too few for claims)</summary>
      <div class="tablewrap" style="max-height:none;margin-top:8px"><table><thead><tr><th>Model</th><th>Task</th><th class="r">Success</th><th class="r">Tokens / success</th><th class="r">Time / run</th></tr></thead><tbody>${taskRows}</tbody></table></div>
    </details>`;
}

function renderHeadline() {
  // An interval "[lo, hi]" that excludes 0 counts as a real change; otherwise the tile says so.
  const sig = ci => { const m = ci.match(/\[([-+−\d.,]+)%?, ([-+−\d.,]+)%?\]/); if (!m) return false; const v = x => parseFloat(x.replace("−", "-").replace(",", "")); return v(m[1]) * v(m[2]) > 0; };
  $h("hv-heads").innerHTML = MODELS.map(m => {
    const S = D.summary[m], b = S.baseline, c = S.cap_aware;
    const tb = b.lat / b.ok, tc = c.lat / c.ok, kb = b.tok / b.ok, kc = c.tok / c.ok;
    const pct = (x, y) => `${y > x ? "+" : "−"}${Math.abs(Math.round(100 * (y - x) / x))}%`;
    const tSig = sig(S.ci.latency_per_success_s), kSig = sig(S.ci.tokens_per_success_pct), sSig = sig(S.ci.success_pp);
    return `<div class="ht">
      <div class="ht-model">${escH(m)}</div>
      <div class="ht-big ${tSig && tc < tb ? "better" : ""}">${pct(tb, tc)}</div>
      <div class="ht-lab">time per solved task<br><span class="num">${s1(tb)} s → ${s1(tc)} s</span></div>
      <ul class="ht-list">
        <li>Tokens per solved task: <b class="${kSig && kc < kb ? "better" : ""}">${pct(kb, kc)}</b>${kSig ? "" : " (no clear change)"}</li>
        <li>Tasks solved: ${Math.round(100 * b.ok / b.runs)}% → ${Math.round(100 * c.ok / c.runs)}%${sSig ? "" : " (no clear change)"}</li>
      </ul></div>`;
  }).join("") + `<p class="hint ht-note">Over all ${n0(D.meta.runs)} recorded runs (5 trials of 22 task instances per model and harness). "No clear change" means the 95% interval includes zero.</p>`;
}

function renderHow() {
  $h("hv-how").innerHTML = `
    <p class="hint">Two flags in NanoAgent's task agent (<code>core/agent.py</code>, <code>web/plugin_agent.py</code>), off by default, so the baseline sends exactly the requests it did before. The texts are fixed, the same for every task, and were frozen before the experiment ran.</p>
    <div class="how">
      <div><h4 style="color:var(--base)">Baseline</h4>A reply that hits the 2,048-token cap without a tool call is taken as the final answer. The attempt ends unsubmitted, and the outer chat agent may call the task again in the same workspace, where budgets already spent stay spent. On the last of 6 steps, NanoAgent withdraws all tools:<q>${escH(M.baseline_last_step)}</q></div>
      <div><h4 style="color:var(--cap)">recover_truncation</h4>A reply cut off before a usable tool call does not end the attempt. Only its last ${n0(M.tail_chars)} characters are kept, followed by:<q>${escH(M.recovery)}</q></div>
      <div><h4 style="color:var(--cap)">submit_at_last_step</h4>On the last step, the request offers only the task's submit tool, and this replaces the last-step prompt:<q>${escH(M.last_step)}</q>Its limit: the forced submission is itself a reply under the same cap, so a long answer can still be cut off.</div>
    </div>
    <p class="hint" style="margin-top:10px">Source: ${escH(D.meta.source)}. To keep the page small, reasoning text is cut to its first ${n0(D.meta.head)} and last ${n0(D.meta.tail)} characters (${n0(D.meta.fhead)} and ${n0(D.meta.ftail)} in the featured pairs), and the page marks what it left out. Token counts, timings and outcomes are complete. Tool results are not shown.</p>`;
}

/* ---------- Wiring ---------- */
stopPlayback = pause;
$h("hv-feat").innerHTML = D.featured.map(f => `<button type="button" data-k="${f.key}" aria-pressed="false" title="${escH(f.why)}">${escH(f.title)}</button>`).join("");
$h("hv-feat").onclick = e => { const b = e.target.closest("button"); if (!b) return; const f = D.featured.find(x => x.key === b.dataset.k); load(f.pair, f.key); };
$h("hv-model").onclick = e => {
  const b = e.target.closest("button"); if (!b) return;
  P.model = b.dataset.m;
  const ps = pairsFor($h("hv-inst").value, P.model);
  const same = ps.find(x => x.p.trial === D.pairs[P.pair].trial) || ps[0];
  load(same.i);
};
$h("hv-task").onchange = () => { fillInstances(); const ps = pairsFor($h("hv-inst").value, P.model); load(ps[0].i); };
$h("hv-inst").onchange = () => { const ps = pairsFor($h("hv-inst").value, P.model); load(ps[0].i); };
$h("hv-trial").onchange = () => load(+$h("hv-trial").value);
$h("hv-rand").onclick = () => { let i; do { i = Math.floor(Math.random() * D.pairs.length); } while (i === P.pair && D.pairs.length > 1); load(i); };
$h("hv-play").onclick = () => P.playing ? pause() : play();
$h("hv-skip").onclick = () => { pause(); P.T = P.axis; frame(0, true); };
const setSpeed = x => { P.speed = x; [...$h("hv-speed").children].forEach(b => b.setAttribute("aria-pressed", +b.dataset.x === x)); };
$h("hv-speed").onclick = e => { const b = e.target.closest("button"); if (b) setSpeed(+b.dataset.x); };
document.addEventListener("visibilitychange", () => { if (document.hidden) pause(); });

setSpeed(4);
renderHeadline();
renderSummary();
renderHow();
load(D.featured[0].pair, D.featured[0].key);
let v0 = location.hash === "#harness" ? "harness" : location.hash === "#gaps" ? "gaps" : null;
if (!v0) { try { v0 = localStorage.getItem("gapmap:view"); } catch {} }
showView(v0 === "harness" ? "harness" : "gaps");
})();
