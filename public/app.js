const $ = (id) => document.getElementById(id);
const params = new URLSearchParams(location.search);
const learner = params.get("learner") || "default";

const state = { lesson: null, confidence: 2, lastText: "" };

const SCREENS = ["loading", "learn", "explain", "report"];
function show(name) {
  for (const s of SCREENS) $("screen-" + s).classList.toggle("hidden", s !== name);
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
  $("lesson-goal").textContent = "学完你能：" + l.goal;
  $("teach").innerHTML = l.teach
    .map((b) => `<section><h3>${esc(b.h)}</h3><p>${esc(b.p)}</p></section>`)
    .join("");
  $("lesson-practice").textContent = l.practice;
}

function openExplain(prefill = "") {
  const l = state.lesson;
  $("explain-kicker").textContent = `第 ${l.day} 天 · ${l.title}`;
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
    const data = await api("/api/explain", {
      method: "POST",
      body: JSON.stringify({
        learner,
        lessonId: state.lesson.id,
        text,
        confidence: state.confidence,
      }),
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

function bindVoice() {
  const SR = window.SpeechRecognition || window.webkitSpeechRecognition;
  if (!SR) return;
  const btn = $("btn-voice");
  const tip = $("voice-tip");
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
    const base = $("explain-text").value;
    rec.onresult = (e) => {
      let t = "";
      for (let i = e.resultIndex; i < e.results.length; i += 1) t += e.results[i][0].transcript;
      $("explain-text").value = base + t;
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

async function openOverall() {
  try {
    const r = await api(`/api/report?learner=${encodeURIComponent(learner)}`);
    const body = $("overall-body");
    if (!r.learnedCount) {
      body.innerHTML = "<p>还没有学完第一课。今天开始，讲一遍就算。</p>";
    } else {
      const stats = [
        [r.learnedCount, "学过的课"],
        [r.masteredCount, "已经掌握"],
        [r.dueCount, "今天该复习"],
        [r.streakDays, "连续学习天数"],
      ];
      body.innerHTML = `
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
    $("modal-report").classList.remove("hidden");
  } catch (err) {
    alert(err.message);
  }
}

function init() {
  bindConfidence();
  bindVoice();

  $("btn-learned").addEventListener("click", () => openExplain(""));
  $("btn-submit").addEventListener("click", submitExplanation);
  $("btn-retry").addEventListener("click", () => openExplain(state.lastText));
  $("btn-next").addEventListener("click", loadNext);
  $("btn-report").addEventListener("click", openOverall);
  $("btn-close-report").addEventListener("click", () => $("modal-report").classList.add("hidden"));
  $("modal-report").addEventListener("click", (e) => {
    if (e.target === $("modal-report")) $("modal-report").classList.add("hidden");
  });

  loadNext();
}

init();