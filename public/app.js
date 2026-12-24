const $ = (id) => document.getElementById(id);
const params = new URLSearchParams(location.search);
const learner = params.get("learner") || "default";

const state = { lesson: null, confidence: 2, lastText: "", teachTitle: "", lastTeach: null, market: [], marketCard: null, libraryItem: null, reportContext: null, probeSeq: 0 };

const SCREENS = ["home", "loading", "learn", "explain", "report", "teach-start", "teach-write", "teach-card", "market", "library-item", "card-learn", "llm"];
function show(name) {
  for (const s of SCREENS) $("screen-" + s).classList.toggle("hidden", s !== name);
  window.scrollTo({ top: 0, behavior: "instant" });
}

async function api(path, options = {}) {
  const res = await fetch(path, {
    headers: { "Content-Type": "application/json" },
    ...options,
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(data.error || "网络出了点小问题，再试一次");
  return data;
}

function esc(s) {
  return String(s ?? "").replace(/[&<>"']/g, (c) => ({
    "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;",
  })[c]);
}

function fmtDate(iso) {
  if (!iso) return "";
  const d = new Date(iso);
  return `${d.getFullYear()} 年 ${d.getMonth() + 1} 月 ${d.getDate()} 日`;
}

/* ============ 学习技能 ============ */

async function loadNext() {
  show("loading");
  try {
    const data = await api(`/api/next?learner=${encodeURIComponent(learner)}`);
    if (!data.lesson) {
      $("screen-loading").innerHTML = '<p class="loading">今天的课都学完了。明天再来复习吧。</p>';
      return;
    }
    state.lesson = data.lesson;
    renderLesson();
    show("learn");
  } catch (err) {
    $("screen-loading").innerHTML = `<p class="loading">${esc(err.message)}</p>`;
  }
}

function renderLesson() {
  const l = state.lesson;
  $("lesson-kicker").textContent = `第 ${l.day} 天 · 约 ${l.minutes} 分钟`;
  $("lesson-title").textContent = l.title;
  $("lesson-hook").textContent = l.hook;
  $("lesson-goal").textContent = l.goal;
  $("teach").innerHTML = l.teach
    .map((b) => `<section><h3>${esc(b.h)}</h3><p>${esc(b.p)}</p></section>`)
    .join("");
  $("lesson-practice").textContent = l.practice;
}

function openExplain(prefill = "") {
  const l = state.lesson;
  $("explain-kicker").textContent = l.isCard ? `技能卡微课 · ${l.title}` : `第 ${l.day} 天 · ${l.title}`;
  $("explain-prompts").innerHTML = [
    "今天这一课，最重要的是哪几件事？",
    "按顺序说：先做什么，然后做什么，最后做什么？",
    "要是室友或同事问你，你会怎么讲给他听？",
  ].map((p) => `<li>${p}</li>`).join("");
  $("explain-text").value = prefill;
  $("explain-error").textContent = "";
  show("explain");
}

function renderReport(data) {
  const l = state.lesson || {};
  state.reportContext = l.isCard ? { cardId: l.id } : { lessonId: l.id };
  $("coach-hint").hidden = true;
  $("coach-hint").textContent = "";
  $("coach-memory-note").hidden = true;
  $("coach-memory-note").textContent = "";
  $("btn-coach").disabled = false;
  $("btn-coach").textContent = "让教练点拨一下";
  $("report-title").textContent = `「${data.lessonTitle}」`;
  $("report-grade").textContent = data.gradeLabel;
  $("report-summary").textContent = data.summary;

  const covered = data.covered || [];
  $("report-covered").innerHTML = covered.length
    ? covered.map((k) => `<li>${esc(k.text)}</li>`).join("")
    : '<li>这次还没讲到要点，没关系，再讲一遍就会好。</li>';

  const missing = data.missing || [];
  $("report-missing-wrap").hidden = missing.length === 0;
  $("report-missing").innerHTML = missing
    .map((k) => `<li>${esc(k.text)}${k.hint ? `<span class="hint-line">提示：${esc(k.hint)}</span>` : ""}</li>`)
    .join("");

  $("report-probes").innerHTML = (data.probes || [])
    .map((q) => `<li>${esc(q)}</li>`)
    .join("");

  const mis = data.misconceptions || [];
  $("report-misconception-wrap").hidden = mis.length === 0;
  $("report-misconceptions").innerHTML = mis
    .map((m) => `<li>${esc(m.text)}${m.fix ? `<span class="hint-line">${esc(m.fix)}</span>` : ""}</li>`)
    .join("");

  $("report-review").textContent = `下一次复习：${data.nextReviewInDays} 天后（${fmtDate(data.nextReviewAt)}）`;
  $("report-mastery").textContent = `学伴估计：你掌握到 ${Math.round(data.mastery * 100)}%`;
}

async function submitExplanation() {
  const text = $("explain-text").value.trim();
  if (text.length < 2) {
    $("explain-error").textContent = "先用自己的话讲两句吧。";
    return;
  }
  const btn = $("btn-submit");
  btn.disabled = true;
  btn.textContent = "学伴在听……";
  try {
    const isCard = Boolean(state.lesson.isCard);
    const data = await api(isCard ? "/api/market/explain" : "/api/explain", {
      method: "POST",
      body: JSON.stringify(
        isCard
          ? { learner, cardId: state.lesson.id, text, confidence: state.confidence }
          : { learner, lessonId: state.lesson.id, text, confidence: state.confidence },
      ),
    });
    state.lastText = text;
    renderReport(data);
    show("report");
  } catch (err) {
    $("explain-error").textContent = err.message;
  } finally {
    btn.disabled = false;
    btn.textContent = "提交，让学伴追问";
  }
}

async function askCoach() {
  const ctx = state.reportContext;
  if (!ctx) return;
  const btn = $("btn-coach");
  const out = $("coach-hint");
  btn.disabled = true;
  btn.textContent = "教练在想怎么点拨你……";
  try {
    const data = await api("/api/coach", {
      method: "POST",
      body: JSON.stringify({ learner, text: state.lastText || "", ...ctx }),
    });
    if (data.usedLLM && data.hint) {
      out.innerHTML = `${esc(data.hint)}<span class="ai-tag">${esc(data.aiLabel || "AI 辅助生成 · 仅供参考")}</span>`;
      out.hidden = false;
      const note = $("coach-memory-note");
      if (data.memoryCount > 0) {
        note.textContent = `参考了你之前的 ${data.memoryCount} 条本机学习记录（只在本机检索，不上传）。`;
        note.hidden = false;
      } else {
        note.hidden = true;
      }
    } else {
      out.textContent = "还没有接入大模型。到首页下面点「模型设置」接入本地模型或你自己的接口后，教练就能针对你的盲区点拨了。";
      out.hidden = false;
    }
  } catch (err) {
    out.textContent = err.message;
    out.hidden = false;
  } finally {
    btn.disabled = false;
    btn.textContent = "再点拨一次";
  }
}

function bindConfidence() {
  $("conf-options").addEventListener("click", (e) => {
    const btn = e.target.closest("button[data-confidence]");
    if (!btn) return;
    state.confidence = Number(btn.dataset.confidence);
    $("conf-options").querySelectorAll("button").forEach((b) => b.classList.toggle("active", b === btn));
  });
}

/* ============ 传授你的技能 ============ */

function openTeachStart() {
  $("teach-start-error").textContent = "";
  show("teach-start");
  $("teach-title").focus();
}

function startTeach() {
  const title = $("teach-title").value.trim();
  if (title.length < 2) {
    $("teach-start-error").textContent = "先写一下你想传授的技能名称（至少 2 个字）。";
    return;
  }
  state.teachTitle = title;
  $("teach-write-kicker").textContent = "传授你的技能 · 讲给学伴听";
  $("teach-write-title").textContent = `「${title}」`;
  $("teach-text").value = "";
  $("teach-error").textContent = "";
  show("teach-write");
  $("teach-text").focus();
}

async function submitTeach() {
  const text = $("teach-text").value.trim();
  if (text.length < 8) {
    $("teach-error").textContent = "再多讲两句吧：它是什么、怎么做、要注意什么。";
    return;
  }
  const btn = $("btn-teach-submit");
  btn.disabled = true;
  btn.textContent = "学伴在整理技能卡……";
  try {
    const data = await api("/api/teach", {
      method: "POST",
      body: JSON.stringify({ learner, title: state.teachTitle, text }),
    });
    state.lastTeach = { title: state.teachTitle, text };
    renderTeachCard(data);
    show("teach-card");
  } catch (err) {
    $("teach-error").textContent = err.message;
  } finally {
    btn.disabled = false;
    btn.textContent = "讲完了，生成技能卡";
  }
}

function renderTeachCard(data) {
  $("card-title").textContent = `「${data.title}」`;
  $("card-grade").textContent = data.gradeLabel;
  $("card-summary").textContent = data.summary;
  $("card-oneline").textContent = data.card.oneLine || "";

  const steps = data.card.steps || [];
  $("card-steps-wrap").hidden = steps.length === 0;
  $("card-steps").innerHTML = steps.map((s) => `<li>${esc(s)}</li>`).join("");

  const pitfalls = data.card.pitfalls || [];
  $("card-pitfalls-wrap").hidden = pitfalls.length === 0;
  $("card-pitfalls").innerHTML = pitfalls.map((s) => `<li>${esc(s)}</li>`).join("");

  const example = data.card.example || "";
  $("card-example-wrap").hidden = !example;
  $("card-example").textContent = example;

  $("card-probes").innerHTML = (data.probes || []).map((q) => `<li>${esc(q)}</li>`).join("");
  $("card-completeness").textContent = `学伴估计：技能卡完整度 ${Math.round(data.completeness * 100)}%`;
  $("card-dimensions").textContent = `讲到的维度：${(data.covered || []).map((d) => d.label).join("、") || "还没有"}`;

  const lib = data.library;
  const noteEl = $("card-library-note");
  if (lib) {
    const added = lib.added || {};
    const parts = [];
    if (lib.isNew) {
      parts.push(`已收进技能库 · 第 1 版（你是第一个教「${lib.title}」的人）`);
    } else {
      parts.push(`已并入技能库「${lib.title}」· 现在第 ${lib.version} 版，${lib.contributors} 位传授者一起完善`);
      if (lib.changed) {
        const what = [];
        if (added.oneLine?.length) what.push("一句话");
        if (added.steps?.length) what.push(`步骤 ${added.steps.length} 条`);
        if (added.pitfalls?.length) what.push(`避坑 ${added.pitfalls.length} 条`);
        if (added.example?.length) what.push("例子");
        parts.push(what.length ? `你这次补上了：${what.join("、")}` : "你让这个技能的表达更完整了");
      } else {
        parts.push("技能库里已有的内容你都讲到了，这次没有新增");
      }
    }
    noteEl.textContent = parts.join("；");
  } else {
    noteEl.textContent = "";
  }
  enhanceTeachProbes(data);
}

async function enhanceTeachProbes(data) {
  const seq = ++state.probeSeq;
  const tip = $("card-probes-tip");
  tip.textContent = "正在结合你的原话，想更贴切的追问……";
  try {
    const r = await api("/api/teach/probes", {
      method: "POST",
      body: JSON.stringify({
        title: data.title,
        text: state.lastTeach?.text || "",
        card: data.card || {},
        missing: (data.missing || []).map((m) => m.label || m),
      }),
    });
    if (seq !== state.probeSeq) return;
    if (r.usedLLM && Array.isArray(r.probes) && r.probes.length >= 2) {
      $("card-probes").innerHTML = r.probes.map((q) => `<li>${esc(q)}</li>`).join("");
      tip.innerHTML = `<span class="ai-tag">${esc(r.aiLabel || "AI 辅助生成 · 仅供参考")}</span>`;
    } else {
      tip.textContent = "";
    }
  } catch {
    if (seq === state.probeSeq) tip.textContent = "";
  }
}

/* ============ 技能库（同一技能众人共建、越教越完善） ============ */

function renderLibrary(skills) {
  state.market = skills || [];
  const box = $("market-list");
  if (!state.market.length) {
    box.innerHTML =
      '<p class="muted-p">技能库还是空的。回首页选「传授你的技能」，随便教一门你会的，它就会成为技能库的第 1 号技能；以后再有人教同一个技能，就会在主卡上继续补全。</p>';
    return;
  }
  box.innerHTML = state.market
    .map(
      (s) => `
      <div class="market-item">
        <div class="market-item-head">
          <b>${esc(s.title)}</b>
          <span class="market-tags">${s.pinned ? `<span class="market-tag official">${esc(s.pinLabel || "置顶")}</span>` : ""}<span class="market-tag">第 ${s.version} 版</span></span>
        </div>
        <p class="market-desc">${esc(s.oneLine || "（还没有一句话介绍，等大家来补）")}</p>
        <div class="market-meta">${s.contributions} 次传授 · ${s.contributors} 位传授者 · ${s.stepCount} 个步骤 · ${s.pitfallCount} 条避坑</div>
        <div class="row wrap market-actions">
          <button class="primary market-btn" data-open="${esc(s.key)}" type="button">看这个技能 →</button>
        </div>
      </div>`,
    )
    .join("");
}

async function openMarket() {
  show("market");
  try {
    const data = await api("/api/library");
    renderLibrary(data.skills);
  } catch (err) {
    $("market-list").innerHTML = `<p class="error">${esc(err.message)}</p>`;
  }
}

async function openLibraryItem(key) {
  try {
    const data = await api(`/api/library/item?key=${encodeURIComponent(key)}`);
    state.libraryItem = data.skill;
    renderLibraryItem(data.skill);
    show("library-item");
  } catch (err) {
    $("market-list").innerHTML = `<p class="error">${esc(err.message)}</p>`;
    show("market");
  }
}

function renderLibraryItem(s) {
  const card = s.card || {};
  $("lib-item-title").textContent = s.title;
  const lead = s.pinned ? `${s.pinLabel || "置顶"} · ` : "";
  $("lib-item-meta").textContent = `${lead}第 ${s.version} 版 · ${s.contributions} 次传授 · ${(s.contributors || []).length} 位传授者一起完善`;
  $("lib-item-oneline").textContent = card.oneLine || "";
  const steps = card.steps || [];
  $("lib-item-steps-wrap").hidden = steps.length === 0;
  $("lib-item-steps").innerHTML = steps.map((x) => `<li>${esc(x)}</li>`).join("");
  const pitfalls = card.pitfalls || [];
  $("lib-item-pitfalls-wrap").hidden = pitfalls.length === 0;
  $("lib-item-pitfalls").innerHTML = pitfalls.map((x) => `<li>${esc(x)}</li>`).join("");
  $("lib-item-example-wrap").hidden = !card.example;
  $("lib-item-example").textContent = card.example || "";
  const hist = (s.history || []).slice().reverse();
  $("lib-item-history").innerHTML = hist
    .map((h) => {
      const conflict = Array.isArray(h.conflicts) && h.conflicts.length
        ? `<span class="hint-line">说法有分歧：${h.conflicts.map(esc).join("；")}</span>`
        : "";
      return `<li><b>v${h.version}</b> ${esc(h.note || "")}${h.mergedBy === "llm" ? '<span class="ai-tag">AI 辅助生成 · 仅供参考</span>' : ""}${conflict}<span class="hint-line">${fmtDate(h.at)}</span></li>`;
    })
    .join("");
  renderQc(s.qc || null);
}

function renderQc(qc) {
  const box = $("lib-qc-result");
  const btn = $("btn-lib-qc");
  btn.textContent = qc ? "重新体检" : "体检这个技能";
  if (!qc) {
    box.hidden = true;
    box.innerHTML = "";
    return;
  }
  const flags = qc.flags || [];
  const tag = qc.aiGenerated
    ? `<span class="ai-tag">${esc(qc.aiLabel || "AI 辅助生成 · 仅供参考")}</span>`
    : `<span class="ai-tag rule">规则检查</span>`;
  box.innerHTML = `
    <p class="qc-summary ${qc.ok ? "ok" : "warn"}">${qc.ok ? "✓ " : "⚠ "}${esc(qc.summary || (qc.ok ? "未发现问题" : "发现需要留意的地方"))}</p>
    ${flags.length ? `<ul class="qc-flags">${flags.map((f) => `<li><b>${esc(f.type)}</b> ${esc(f.message)}</li>`).join("")}</ul>` : ""}
    <p class="hint-line">${fmtDate(qc.checkedAt)} 检查${qc.model ? " · " + esc(qc.model) : ""} ${tag}</p>`;
  box.hidden = false;
}

async function askQc() {
  const s = state.libraryItem;
  if (!s) return;
  const btn = $("btn-lib-qc");
  btn.disabled = true;
  btn.textContent = "正在体检……";
  try {
    const data = await api("/api/library/qc", { method: "POST", body: JSON.stringify({ key: s.key }) });
    if (data.qc) {
      s.qc = data.qc;
      renderQc(data.qc);
    } else {
      const box = $("lib-qc-result");
      box.innerHTML = '<p class="qc-summary warn">体检没有返回结果，请稍后再试。</p>';
      box.hidden = false;
      btn.textContent = "体检这个技能";
    }
  } catch (err) {
    const box = $("lib-qc-result");
    box.textContent = err.message;
    box.hidden = false;
    btn.textContent = "体检这个技能";
  } finally {
    btn.disabled = false;
  }
}

function renderCardLearn(c) {
  state.marketCard = c;
  $("card-learn-kicker").textContent = c.kicker || "技能卡微课";
  $("card-learn-title").textContent = c.title;
  $("card-learn-hook").textContent = c.card?.oneLine || "";
  const blocks = [];
  if (c.card?.steps?.length) blocks.push({ h: "关键步骤", p: c.card.steps.map((x, i) => `${i + 1}. ${x}`).join("\n") });
  if (c.card?.pitfalls?.length) blocks.push({ h: "避坑提醒", p: c.card.pitfalls.join("\n") });
  if (c.card?.example) blocks.push({ h: "场景 / 例子", p: c.card.example });
  $("card-learn-body").innerHTML = blocks
    .map((b) => `<section><h3>${esc(b.h)}</h3><p>${esc(b.p)}</p></section>`)
    .join("");
  show("card-learn");
}

function openLibraryLearn() {
  const s = state.libraryItem;
  if (!s) return;
  renderCardLearn({
    id: "lib:" + s.key,
    title: s.title,
    kicker: `技能库第 ${s.version} 版 · ${s.contributions} 次传授共建`,
    card: s.card || {},
  });
}

function contributeToLibraryFromDetail() {
  const s = state.libraryItem;
  if (!s) return;
  $("teach-title").value = s.title;
  openTeachStart();
}

function startCardExplain() {
  const c = state.marketCard;
  if (!c) return;
  state.lesson = { id: c.id, title: c.title, isCard: true };
  openExplain("");
}

/* ============ 通用：语音输入 ============ */

function setupVoice(btnId, textareaId, tipId) {
  const SR = window.SpeechRecognition || window.webkitSpeechRecognition;
  if (!SR) return;
  const btn = $(btnId);
  const ta = $(textareaId);
  const tip = $(tipId);
  btn.hidden = false;
  let rec = null;
  let listening = false;

  btn.addEventListener("click", () => {
    if (listening) {
      rec?.stop();
      return;
    }
    rec = new SR();
    rec.lang = "zh-CN";
    rec.interimResults = true;
    rec.continuous = true;
    const base = ta.value;
    rec.onresult = (e) => {
      let t = "";
      for (let i = e.resultIndex; i < e.results.length; i += 1) t += e.results[i][0].transcript;
      ta.value = base + t;
    };
    rec.onend = () => {
      listening = false;
      btn.textContent = "🎤 说话输入";
      tip.textContent = "";
    };
    rec.onerror = () => {
      tip.textContent = "语音输入用不了，直接打字也行。";
    };
    listening = true;
    btn.textContent = "⏹ 说完了，停下";
    tip.textContent = "请慢慢说，说完点“停下”。";
    rec.start();
  });
}

/* ============ 通用：我的学习 ============ */

function renderMathDashboard(r) {
  const box = $("math-dashboard");
  if (!box) return;
  const c = r.calibration || {};
  const skills = r.skills || [];
  if (!r.learnedCount || !c.n) {
    box.classList.add("hidden");
    box.innerHTML = "";
    return;
  }
  const pct = (x) => `${Math.round(Number(x || 0) * 100)}%`;
  const brier = c.brier == null ? "—" : Number(c.brier).toFixed(3);
  const bssText =
    c.bss == null
      ? ""
      : c.bss >= 0
        ? `比“按平均通过率瞎猜”准 ${Math.round(c.bss * 100)}%`
        : "暂时还没超过“按平均通过率瞎猜”";
  const avgRecall = r.averageRecall ?? 0;
  const trend = c.trend || {};
  const trendValue =
    trend.slope == null ? "—" : `${trend.deltaPoints >= 0 ? "+" : ""}${trend.deltaPoints} 分/次`;
  const trendSub =
    trend.n >= 2 ? `最近 ${trend.n} 次复述 · ${trend.label}` : "再讲一次就能算出趋势";
  const bucketsHtml = (c.buckets || [])
    .map((b) => {
      if (!b.count) {
        return `<div class="math-bucket"><div class="math-bucket-head"><b>${esc(b.label)}</b><span>还没有记录</span></div></div>`;
      }
      const actual = Math.round((b.passRate || 0) * 100);
      return `<div class="math-bucket">
        <div class="math-bucket-head"><b>${esc(b.label)}</b><span>${b.count} 次 · 实际讲明白 ${pct(b.passRate)}</span></div>
        <div class="math-bar-row"><span>自评</span><div class="math-bar-track"><div class="math-bar-fill" style="width:${Math.round(b.predicted * 100)}%"></div></div><em>${pct(b.predicted)}</em></div>
        <div class="math-bar-row"><span>实际</span><div class="math-bar-track"><div class="math-bar-fill actual" style="width:${actual}%"></div></div><em>${pct(b.passRate)}</em></div>
      </div>`;
    })
    .join("");
  box.innerHTML = `
    <h3>数学仪表盘</h3>
    <p class="hint">不调用大模型：用 Brier 校准、Beta 可信区间、FSRS 遗忘曲线和最小二乘趋势，量化你的学习状态。</p>
    <div class="math-grid">
      <div class="math-card">
        <div class="math-label">把握校准 · Brier 分数</div>
        <div class="math-value">${brier}</div>
        <div class="math-sub">${esc(c.label || "")} · 0 最好 · 共 ${c.n} 次复述${bssText ? `<br>${esc(bssText)}` : ""}</div>
      </div>
      <div class="math-card">
        <div class="math-label">记忆保持率 · FSRS</div>
        <div class="math-value">${pct(avgRecall)}</div>
        <div class="math-sub">按遗忘曲线估算，现在平均还能记住多少；低于 70% 就该先复习。</div>
      </div>
      <div class="math-card">
        <div class="math-label">最近趋势 · 最小二乘</div>
        <div class="math-value">${trendValue}</div>
        <div class="math-sub">${esc(trendSub)}</div>
      </div>
    </div>
    <div class="math-calib">
      <h4>自评把握 vs 实际讲明白</h4>
      <div class="math-legend"><span><i class="dot predicted"></i>自评映射概率</span><span><i class="dot actual"></i>实际通过率</span></div>
      ${bucketsHtml}
      <p class="math-advice">${esc(c.advice || "")}</p>
    </div>`;
  box.classList.remove("hidden");
}

async function openOverall() {
  try {
    const r = await api(`/api/report?learner=${encodeURIComponent(learner)}`);
    const body = $("overall-body");
    const taught = r.taught || [];
    if (!r.learnedCount && !taught.length) {
      body.innerHTML = "<p>还没有学完第一课，也还没传授过技能。今天开始，讲一遍就算。</p>";
    } else {
      let html = "";
      if (r.learnedCount) {
        const stats = [
          [r.learnedCount, "学过的课"],
          [r.masteredCount, "已经掌握"],
          [r.dueCount, "今天该复习"],
          [r.streakDays, "连续学习天数"],
        ];
        html += `
          <div class="stat-grid">
            ${stats.map(([n, label]) => `<div class="stat"><b>${n}</b><span>${label}</span></div>`).join("")}
          </div>
          <ul class="skill-list">
            ${r.skills
              .map(
                (s) => {
                  const mi = s.masteryInterval || {};
                  const band = mi.low != null ? `（95% 区间 ${Math.round(mi.low * 100)}–${Math.round(mi.high * 100)}%）` : "";
                  const recall = s.recall != null && s.recall > 0 ? ` · 现在记住约 ${Math.round(s.recall * 100)}%` : "";
                  return `<li><span>${esc(s.title)}</span><small>掌握 ${Math.round(s.mastery * 100)}%${band}${recall}${s.due ? " · 该复习了" : ""}</small></li>`;
                },
              )
              .join("")}
          </ul>`;
      }
      if (taught.length) {
        html += `
          <h3 class="modal-h3">我传授的技能（${taught.length}）</h3>
          <ul class="skill-list">
            ${taught
              .slice()
              .reverse()
              .map((t) => `<li><span>${esc(t.title)}</span><small>技能卡完整度 ${Math.round(t.completeness * 100)}%</small></li>`)
              .join("")}
          </ul>`;
      } else {
        html += '<p class="muted-p">还没传授过技能。回到首页选「传授你的技能」，把你会的教给学伴试试。</p>';
      }
      body.innerHTML = html;
    }
    renderMathDashboard(r);
    $("modal-report").classList.remove("hidden");
    $("memory-query").value = "";
    await loadMemory("");
  } catch (err) {
    alert(err.message);
  }
}

/* ============ 本机学习记忆 ============ */

const MEMORY_KIND_LABEL = {
  explain: "复述",
  teach: "传授",
  import: "导入技能卡",
  "card-explain": "学技能卡",
};

async function loadMemory(query = "") {
  const list = $("memory-list");
  const sum = $("memory-summary");
  if (!list || !sum) return;
  const q = String(query || "").trim();
  list.innerHTML = "<p class=\"hint-line\">正在读取本机学习记忆……</p>";
  try {
    const data = await api(`/api/memory?learner=${encodeURIComponent(learner)}&q=${encodeURIComponent(q)}&limit=8`);
    const stats = data.stats || {};
    const backend = data.backend === "sqlite-fts5" ? "SQLite FTS5 + 本地向量 + RRF" : "本地 JSON 降级模式";
    sum.textContent = `共 ${stats.count || 0} 条学习记忆 · 检索方式：${backend} · 只在本机、不上传`;
    const items = data.items || [];
    list.innerHTML = "";
    if (!items.length) {
      const p = document.createElement("p");
      p.className = "hint-line";
      p.textContent = q ? `没有搜到与「${q}」相关的学习记忆。` : "还没有学习记忆。学完一课讲一遍，或传授一门技能，这里就会留下记录。";
      list.appendChild(p);
      return;
    }
    for (const m of items) {
      const div = document.createElement("div");
      div.className = "memory-item";
      const when = m.at ? new Date(m.at).toLocaleString("zh-CN", { hour12: false }) : "";
      const kind = MEMORY_KIND_LABEL[m.kind] || "学习";
      const badge = m.match ? ` <span class="memory-match">${m.match.lexical && m.match.vector ? "关键词+相似度" : m.match.lexical ? "关键词" : "相似度"}</span>` : "";
      div.innerHTML = `<div class="memory-head"><b>${esc(m.title || "学习记录")}</b><span class="memory-kind">${esc(kind)}${badge}</span><span class="memory-time">${esc(when)}</span></div><p>${esc(m.snippet || "")}</p>`;
      list.appendChild(div);
    }
  } catch (err) {
    sum.textContent = "读取学习记忆失败。";
    list.innerHTML = `<p class="hint-line">${esc(err.message)}</p>`;
  }
}

async function clearMemoryFromUI() {
  const ok = window.confirm("确定清除本机的学习记忆吗？\n\n会删除 data/memory/ 里你（当前学习者）的检索索引与历史摘要，不会删除学习档案、技能库和调用统计。");
  if (!ok) return;
  const btn = $("btn-memory-clear");
  btn.disabled = true;
  btn.textContent = "正在清除……";
  try {
    await api("/api/memory/clear", { method: "POST", body: JSON.stringify({ learner }) });
    $("memory-query").value = "";
    await loadMemory("");
  } catch (err) {
    $("memory-list").innerHTML = `<p class="hint-line">${esc(err.message)}</p>`;
  } finally {
    btn.disabled = false;
    btn.textContent = "清除学习记忆";
  }
}

/* ============ 模型设置（本地模型 / 自带 API Key） ============ */

function looksLocalUrl(raw) {
  try {
    const u = new URL(String(raw || "").trim());
    const host = u.hostname.toLowerCase();
    return host === "localhost" || host === "127.0.0.1" || host === "::1" || host === "[::1]" || host.endsWith(".localhost");
  } catch {
    return false;
  }
}

function updateExternalBox() {
  const raw = $("llm-base").value.trim();
  const box = $("llm-external-box");
  const external = Boolean(raw) && !looksLocalUrl(raw);
  box.hidden = !external;
  return external;
}

function providerList() {
  return Array.isArray(state.llmProviders) ? state.llmProviders : [];
}

function currentProvider() {
  const id = $("llm-provider").value;
  return providerList().find((p) => p.id === id) || null;
}

function fmtTokens(n) {
  return Number(n || 0).toLocaleString("zh-CN");
}

function fmtCny(n) {
  if (n === null || n === undefined || !Number.isFinite(Number(n))) return null;
  const v = Number(n);
  if (v === 0) return "¥0";
  if (v < 0.01) return "¥" + v.toFixed(6).replace(/0+$/, "").replace(/\.$/, "");
  return "¥" + v.toFixed(4).replace(/0+$/, "").replace(/\.$/, "");
}

function renderProviderNote(p) {
  $("llm-provider-note").textContent = p?.priceNote || "";
  const link = $("llm-console-link");
  if (p?.consoleUrl) {
    link.href = p.consoleUrl;
    link.hidden = false;
  } else {
    link.hidden = true;
    link.removeAttribute("href");
  }
}

function renderProviderOptions(selectedId) {
  const sel = $("llm-provider");
  const list = providerList();
  sel.innerHTML = list.map((p) => `<option value="${esc(p.id)}">${esc(p.name)}</option>`).join("");
  if (selectedId && !list.some((p) => p.id === selectedId)) {
    const o = document.createElement("option");
    o.value = selectedId;
    o.textContent = selectedId;
    sel.appendChild(o);
  }
  sel.value = selectedId || list[0]?.id || "local";
}

function applyProviderPreset(providerId, { fillModel = true } = {}) {
  const p = providerList().find((x) => x.id === providerId);
  if (!p) return;
  $("llm-base").value = p.baseUrl || "";
  if (fillModel) $("llm-model").value = p.defaultModel || "";
  $("llm-price-in").value = p.priceIn === null || p.priceIn === undefined ? "" : String(p.priceIn);
  $("llm-price-out").value = p.priceOut === null || p.priceOut === undefined ? "" : String(p.priceOut);
  $("llm-key").placeholder = p.needsKey ? "你自己的 API Key（只存本机）" : "本地模型不用填";
  renderProviderNote(p);
  updateExternalBox();
}

function renderLlmStatus(s) {
  const dot = $("llm-status-dot");
  dot.classList.toggle("on", Boolean(s.enabled));
  dot.classList.toggle("off", !s.enabled);
  if (s.enabled) {
    const where = s.dataLeavesDevice ? "外部接口 · 自带 Key 直连服务商 · 费用直付厂商" : "本地 · 数据不出这台电脑";
    $("llm-status").textContent = `已接入 · ${s.sourceLabel} · ${s.modelLabel || s.model} · ${where}`;
  } else if (s.localAvailable) {
    $("llm-status").textContent = `未启用 · 本机检测到模型 ${s.localModelLabel || s.localModel}，勾选启用即可`;
  } else {
    $("llm-status").textContent = "未接入 · 没检测到本机模型；可选择国内厂商并填写你自己的 API Key";
  }
}

function renderUsage(usage) {
  const sum = $("llm-usage-summary");
  const listEl = $("llm-usage-recent");
  listEl.innerHTML = "";
  if (!usage || !usage.totals) {
    sum.textContent = "还没有调用记录。";
    return;
  }
  const t = usage.totals;
  const today = usage.today || {};
  const costLabel = (x) => {
    if (!x || !x.calls) return "¥0";
    if (x.unpricedCalls > 0 && !x.cost) return "未填单价，未估算";
    return fmtCny(x.cost) || "未填单价";
  };
  sum.textContent = `今日 ${today.calls || 0} 次 / ${fmtTokens(today.totalTokens)} tokens / 估算 ${costLabel(today)}；累计 ${t.calls || 0} 次 / ${fmtTokens(t.totalTokens)} tokens / 估算 ${costLabel(t)}${t.unpricedCalls ? `（${t.unpricedCalls} 次未填单价）` : ""}`;
  const recent = Array.isArray(usage.recent) ? usage.recent : [];
  for (const rec of recent) {
    const div = document.createElement("div");
    div.className = "usage-item";
    const time = rec.at ? new Date(rec.at).toLocaleString("zh-CN", { hour12: false }) : "";
    const cost = rec.cost === null || rec.cost === undefined ? "未估算" : fmtCny(rec.cost);
    const est = rec.estimated ? "（token 为估算）" : "";
    div.innerHTML = `<b>${esc(rec.model || "模型")}</b><span>${esc(time)}</span><span>输入 ${fmtTokens(rec.promptTokens)} / 输出 ${fmtTokens(rec.completionTokens)} tokens</span><span>估算 ${esc(cost)}${est}</span>`;
    listEl.appendChild(div);
  }
  if (!recent.length) {
    const p = document.createElement("p");
    p.className = "hint-line";
    p.textContent = usage.note || "只在本机记录 token 数与估算费用，不保存对话内容。";
    listEl.appendChild(p);
  }
}

async function openLlm() {
  show("llm");
  $("llm-msg").textContent = "正在检查模型状态……";
  $("privacy-msg").textContent = "";
  try {
    const s = await api("/api/llm");
    state.llm = s;
    state.llmProviders = Array.isArray(s.providers) ? s.providers : [];
    renderLlmStatus(s);
    renderProviderOptions(s.provider || "local");
    const p = currentProvider();
    $("llm-enabled").checked = Boolean(s.enabled);
    $("llm-base").value = s.baseUrl || p?.baseUrl || "http://127.0.0.1:11434/v1";
    $("llm-model").value = s.model || "";
    $("llm-price-in").value = s.priceIn === null || s.priceIn === undefined ? "" : String(s.priceIn);
    $("llm-price-out").value = s.priceOut === null || s.priceOut === undefined ? "" : String(s.priceOut);
    $("llm-key").value = "";
    $("llm-key").placeholder = s.hasKey ? `已保存（${s.keyMasked}），留空不改` : (s.external ? "你自己的 API Key（只存本机）" : "本地模型不用填");
    $("llm-external-ack").checked = Boolean(s.external && s.externalAck);
    renderProviderNote(p);
    updateExternalBox();
    renderUsage(s.usage);
    $("llm-msg").textContent = s.localAvailable && !s.model ? `本机可用模型：${(s.localModels || []).join("、")}` : "";
  } catch (err) {
    $("llm-msg").textContent = err.message;
  }
}

async function saveLlm() {
  const baseUrl = $("llm-base").value.trim();
  const external = Boolean(baseUrl) && !looksLocalUrl(baseUrl);
  if (external && $("llm-enabled").checked && !$("llm-external-ack").checked) {
    $("llm-msg").textContent = "外部接口需要先勾选「我已知晓并同意使用外部接口」才能保存。";
    return;
  }
  const inRaw = $("llm-price-in").value.trim();
  const outRaw = $("llm-price-out").value.trim();
  const btn = $("btn-llm-save");
  btn.disabled = true;
  btn.textContent = "正在保存并测试……";
  try {
    const data = await api("/api/llm/config", {
      method: "POST",
      body: JSON.stringify({
        enabled: $("llm-enabled").checked,
        provider: $("llm-provider").value,
        baseUrl,
        model: $("llm-model").value.trim(),
        apiKey: $("llm-key").value,
        priceIn: inRaw === "" ? null : Number(inRaw),
        priceOut: outRaw === "" ? null : Number(outRaw),
        confirmExternal: $("llm-external-ack").checked,
      }),
    });
    state.llm = data.status;
    renderLlmStatus(data.status);
    $("llm-key").value = "";
    if (data.status.hasKey) $("llm-key").placeholder = `已保存（${data.status.keyMasked}），留空不改`;
    $("llm-external-ack").checked = Boolean(data.status.external && data.status.externalAck);
    if (data.status.provider) $("llm-provider").value = data.status.provider;
    renderProviderNote(currentProvider());
    updateExternalBox();
    renderUsage(data.status.usage);
    if (!data.status.enabled) {
      $("llm-msg").textContent = "已保存：大模型增强已关闭，产品按本地规则运行。";
    } else if (data.test?.ok) {
      $("llm-msg").textContent = `已保存并连通：${data.status.modelLabel || data.status.model}（${data.test.ms} 毫秒）· ${data.status.billingLabel}`;
    } else if (data.test) {
      $("llm-msg").textContent = `已保存，但连接测试没通过：${data.test.error}`;
    } else {
      $("llm-msg").textContent = "已保存。";
    }
  } catch (err) {
    $("llm-msg").textContent = err.message;
  } finally {
    btn.disabled = false;
    btn.textContent = "保存并测试连接";
  }
}

async function clearPrivacy() {
  const ok = window.confirm("确定清除「我」在本机的学习数据吗？\n\n会删除你的学习档案、本机学习记忆检索索引、已教技能卡和复习进度；技能库中已经收录的公共技能卡不会自动删除。此操作不可恢复。");
  if (!ok) return;
  const btn = $("btn-privacy-clear");
  btn.disabled = true;
  btn.textContent = "正在清除……";
  try {
    const r = await api("/api/privacy/clear", { method: "POST", body: JSON.stringify({ learner }) });
    $("privacy-msg").textContent = r.cleared
      ? `已清除本机学习档案${r.memoryCleared ? "与学习记忆" : ""}。`
      : "本机没有找到你的学习档案（可能已经清空）。";
    state.reportContext = null;
    state.lastText = "";
  } catch (err) {
    $("privacy-msg").textContent = err.message;
  } finally {
    btn.disabled = false;
    btn.textContent = "清除我的学习数据";
  }
}

async function testLlm() {
  const btn = $("btn-llm-test");
  btn.disabled = true;
  btn.textContent = "正在测试……";
  try {
    const r = await api("/api/llm/test", { method: "POST", body: JSON.stringify({}) });
    $("llm-msg").textContent = r.ok ? `连接正常：${r.modelLabel || r.model}（${r.ms} 毫秒）` : `没连通：${r.error}`;
    if (r.usage) renderUsage(r.usage);
  } catch (err) {
    $("llm-msg").textContent = err.message;
  } finally {
    btn.disabled = false;
    btn.textContent = "只测试当前配置";
  }
}

async function refreshLlmUsage() {
  try {
    const s = await api("/api/llm");
    state.llm = s;
    renderUsage(s.usage);
    $("llm-msg").textContent = "已刷新本机调用统计。";
  } catch (err) {
    $("llm-msg").textContent = err.message;
  }
}

async function clearLlmUsageFromUI() {
  const ok = window.confirm("确定清除本机的调用统计吗？\n\n只会删除本机的调用次数、token 数与估算费用记录；不会删除学习档案或技能库。");
  if (!ok) return;
  try {
    const r = await api("/api/llm/usage/clear", { method: "POST", body: JSON.stringify({}) });
    if (state.llm) state.llm.usage = r.usage;
    renderUsage(r.usage);
    $("llm-msg").textContent = "已清除本机调用统计。";
  } catch (err) {
    $("llm-msg").textContent = err.message;
  }
}

/* ============ 启动 ============ */

function init() {
  bindConfidence();
  setupVoice("btn-voice", "explain-text", "voice-tip");
  setupVoice("btn-voice-teach", "teach-text", "voice-tip-teach");

  // 首页两个入口
  $("btn-mode-learn").addEventListener("click", loadNext);
  $("btn-mode-teach").addEventListener("click", openTeachStart);
  $("btn-home").addEventListener("click", () => show("home"));
  $("btn-back-home-learn").addEventListener("click", () => show("home"));
  $("btn-back-explain").addEventListener("click", () => (state.lesson ? show("learn") : show("home")));
  $("btn-back-report").addEventListener("click", () => show("home"));
  $("btn-back-teach-start").addEventListener("click", () => show("home"));
  $("btn-back-teach").addEventListener("click", () => show("teach-start"));
  $("btn-back-teach-card").addEventListener("click", () => show("home"));

  // 学习技能
  $("btn-learned").addEventListener("click", () => openExplain(""));
  $("btn-submit").addEventListener("click", submitExplanation);
  $("btn-retry").addEventListener("click", () => openExplain(state.lastText));
  $("btn-next").addEventListener("click", loadNext);

  // 传授技能
  $("teach-suggest").addEventListener("click", (e) => {
    const btn = e.target.closest("button[data-skill]");
    if (!btn) return;
    $("teach-title").value = btn.dataset.skill;
    $("teach-start-error").textContent = "";
  });
  $("btn-teach-start").addEventListener("click", startTeach);
  $("btn-teach-submit").addEventListener("click", submitTeach);
  $("btn-teach-again").addEventListener("click", () => {
    $("teach-text").value = state.lastTeach?.text || "";
    $("teach-error").textContent = "";
    show("teach-write");
    $("teach-text").focus();
  });
  $("btn-teach-done").addEventListener("click", () => show("home"));
  $("btn-teach-write-back").addEventListener("click", () => {
    $("teach-start-error").textContent = "";
    show("teach-start");
  });

  // 技能库（同一技能众人共建）
  $("btn-open-market").addEventListener("click", openMarket);
  $("btn-back-market").addEventListener("click", () => show("home"));
  $("btn-back-card-learn").addEventListener("click", () => {
    const c = state.marketCard;
    if (c && c.id.startsWith("lib:") && state.libraryItem) {
      renderLibraryItem(state.libraryItem);
      show("library-item");
    } else {
      openMarket();
    }
  });
  $("btn-card-learned").addEventListener("click", startCardExplain);
  $("btn-back-library-item").addEventListener("click", openMarket);
  $("btn-lib-learn").addEventListener("click", openLibraryLearn);
  $("btn-lib-contribute").addEventListener("click", contributeToLibraryFromDetail);
  $("btn-lib-qc").addEventListener("click", askQc);
  $("market-list").addEventListener("click", (e) => {
    const open = e.target.closest("button[data-open]");
    if (open) return openLibraryItem(open.dataset.open);
    return undefined;
  });

  // 模型设置 & 学伴教练
  $("btn-coach").addEventListener("click", askCoach);
  $("btn-open-llm").addEventListener("click", openLlm);
  $("btn-back-llm").addEventListener("click", () => show("home"));
  $("btn-llm-save").addEventListener("click", saveLlm);
  $("btn-llm-test").addEventListener("click", testLlm);
  $("btn-llm-usage-refresh").addEventListener("click", refreshLlmUsage);
  $("btn-llm-usage-clear").addEventListener("click", clearLlmUsageFromUI);
  $("llm-provider").addEventListener("change", () => {
    $("llm-external-ack").checked = false;
    $("llm-key").value = "";
    applyProviderPreset($("llm-provider").value);
  });
  $("btn-privacy-clear").addEventListener("click", clearPrivacy);
  $("llm-base").addEventListener("input", () => {
    updateExternalBox();
    const cur = $("llm-base").value.trim().replace(/\/+$/, "");
    const saved = (state.llm?.baseUrl || "").replace(/\/+$/, "");
    if (cur !== saved) $("llm-external-ack").checked = false;
  });

  // 我的学习
  $("btn-report").addEventListener("click", openOverall);
  $("btn-close-report").addEventListener("click", () => $("modal-report").classList.add("hidden"));
  $("modal-report").addEventListener("click", (e) => {
    if (e.target === $("modal-report")) $("modal-report").classList.add("hidden");
  });
  $("btn-memory-search").addEventListener("click", () => loadMemory($("memory-query").value));
  $("memory-query").addEventListener("keydown", (e) => {
    if (e.key === "Enter") loadMemory($("memory-query").value);
  });
  $("btn-memory-clear").addEventListener("click", clearMemoryFromUI);

  // 进来先停在首页，让用户选「学习技能」还是「传授你的技能」
  show("home");
}

init();