const $ = (id) => document.getElementById(id);
const params = new URLSearchParams(location.search);
const learner = params.get("learner") || "default";

const state = { lesson: null, confidence: 2, lastText: "", teachTitle: "", lastTeach: null, market: [], marketCard: null };

const SCREENS = ["home", "loading", "learn", "explain", "report", "teach-start", "teach-write", "teach-card", "market", "card-learn"];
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
}

/* ============ 技能广场（人传人微课） ============ */

function renderMarket(cards) {
  state.market = cards || [];
  const box = $("market-list");
  if (!state.market.length) {
    box.innerHTML =
      '<p class="muted-p">广场上还没有技能卡。回首页选「传授你的技能」当第一个老师；或者粘贴朋友发来的 LJ1- 口令，把他的技能收下。</p>';
    return;
  }
  box.innerHTML = state.market
    .map(
      (c) => `
      <div class="market-item">
        <div class="market-item-head">
          <b>${esc(c.title)}</b>
          <span class="market-tag">${c.mine ? "我传授的" : "来自 " + esc(c.author)}</span>
        </div>
        <p class="market-desc">${esc(c.card?.oneLine || "（这张卡只留了步骤）")}</p>
        <div class="market-meta">完整度 ${Math.round((c.completeness || 0) * 100)}% · ${c.stepCount || 0} 个步骤</div>
        <div class="row wrap market-actions">
          <button class="primary market-btn" data-learn="${esc(c.id)}" type="button">学这张卡 →</button>
          <button class="ghost market-btn" data-share="${esc(c.id)}" type="button">分享口令</button>
        </div>
      </div>`,
    )
    .join("");
}

async function openMarket() {
  $("import-error").textContent = "";
  $("import-msg").textContent = "";
  $("share-box").classList.add("hidden");
  show("market");
  try {
    const data = await api(`/api/market?learner=${encodeURIComponent(learner)}`);
    renderMarket(data.cards);
  } catch (err) {
    $("market-list").innerHTML = `<p class="error">${esc(err.message)}</p>`;
  }
}

function openCardLearn(id) {
  const c = state.market.find((x) => x.id === id);
  if (!c) return;
  state.marketCard = c;
  $("card-learn-kicker").textContent = c.mine ? "技能卡微课 · 我传授的" : `技能卡微课 · 来自 ${c.author}`;
  $("card-learn-title").textContent = c.title;
  $("card-learn-hook").textContent = c.card?.oneLine || "";
  const blocks = [];
  if (c.card?.steps?.length) blocks.push({ h: "关键步骤", p: c.card.steps.map((s, i) => `${i + 1}. ${s}`).join("\n") });
  if (c.card?.pitfalls?.length) blocks.push({ h: "避坑提醒", p: c.card.pitfalls.join("\n") });
  if (c.card?.example) blocks.push({ h: "场景 / 例子", p: c.card.example });
  $("card-learn-body").innerHTML = blocks
    .map((b) => `<section><h3>${esc(b.h)}</h3><p>${esc(b.p)}</p></section>`)
    .join("");
  show("card-learn");
}

function startCardExplain() {
  const c = state.marketCard;
  if (!c) return;
  state.lesson = { id: c.id, title: c.title, isCard: true };
  openExplain("");
}

async function shareCard(id) {
  try {
    const data = await api(`/api/market/share?learner=${encodeURIComponent(learner)}&id=${encodeURIComponent(id)}`);
    $("share-code").value = data.code;
    $("share-box").classList.remove("hidden");
    $("share-box").scrollIntoView({ behavior: "smooth", block: "center" });
    try {
      await navigator.clipboard.writeText(data.code);
      $("import-msg").textContent = `「${data.title}」的分享口令已复制，发给朋友就行。`;
    } catch {
      $("import-msg").textContent = `「${data.title}」的分享口令在下面，复制发给朋友就行。`;
    }
  } catch (err) {
    $("import-error").textContent = err.message;
  }
}

async function importCard() {
  const code = $("import-code").value.trim();
  $("import-error").textContent = "";
  $("import-msg").textContent = "";
  if (!code) {
    $("import-error").textContent = "先把朋友发来的 LJ1- 口令粘贴进来。";
    return;
  }
  const btn = $("btn-import");
  btn.disabled = true;
  btn.textContent = "正在收下……";
  try {
    const data = await api("/api/market/import", {
      method: "POST",
      body: JSON.stringify({ learner, code }),
    });
    $("import-msg").textContent = data.message || "已收下。";
    $("import-code").value = "";
    renderMarket(data.cards);
  } catch (err) {
    $("import-error").textContent = err.message;
  } finally {
    btn.disabled = false;
    btn.textContent = "收下这张技能卡";
  }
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
                (s) => `<li><span>${esc(s.title)}</span><small>掌握 ${Math.round(s.mastery * 100)}%${s.due ? " · 该复习了" : ""}</small></li>`,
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
    $("modal-report").classList.remove("hidden");
  } catch (err) {
    alert(err.message);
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

  // 技能广场（人传人微课）
  $("btn-open-market").addEventListener("click", openMarket);
  $("btn-back-market").addEventListener("click", () => show("home"));
  $("btn-back-card-learn").addEventListener("click", openMarket);
  $("btn-card-learned").addEventListener("click", startCardExplain);
  $("btn-import").addEventListener("click", importCard);
  $("market-list").addEventListener("click", (e) => {
    const learn = e.target.closest("button[data-learn]");
    if (learn) return openCardLearn(learn.dataset.learn);
    const share = e.target.closest("button[data-share]");
    if (share) return shareCard(share.dataset.share);
    return undefined;
  });

  // 我的学习
  $("btn-report").addEventListener("click", openOverall);
  $("btn-close-report").addEventListener("click", () => $("modal-report").classList.add("hidden"));
  $("modal-report").addEventListener("click", (e) => {
    if (e.target === $("modal-report")) $("modal-report").classList.add("hidden");
  });

  // 进来先停在首页，让用户选「学习技能」还是「传授你的技能」
  show("home");
}

init();