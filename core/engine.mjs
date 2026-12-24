/**
 * 灵境 · 智能学伴 —— 学习引擎
 * 把 BKT（掌握度）× FSRS（复习调度）× Thompson 采样（选课）× 盲区评估 串成一个学习闭环：
 *   学 → 讲 → 被追问 → 盲区报告 → 按遗忘曲线再回来
 */

import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { BKT_DEFAULTS, updateBKT, masteryOf, masteryInterval, round } from "./bkt.mjs";
import { reviewFSRS, currentRecall } from "./fsrs.mjs";
import { chooseByThompson } from "./bandit.mjs";
import { evaluateExplanation } from "./rubric.mjs";
import { calibrationReport } from "./calibration.mjs";

const ROOT_DIR = fileURLToPath(new URL("..", import.meta.url));
const CONTENT_DIR = path.join(ROOT_DIR, "content", "lessons");

let contentCache = null;

export function loadContent() {
  if (contentCache) return contentCache;
  const files = fs
    .readdirSync(CONTENT_DIR)
    .filter((f) => f.endsWith(".json"))
    .sort();
  const lessons = files.map((f) =>
    JSON.parse(fs.readFileSync(path.join(CONTENT_DIR, f), "utf8")),
  );
  contentCache = lessons;
  return lessons;
}

/** 给前端的课程摘要：不提前泄露 keyPoints（要点），要点只在评分后以反馈形式出现 */
export function publicLesson(lesson, lessons = loadContent()) {
  const titleById = new Map(lessons.map((l) => [l.id, l.title]));
  return {
    id: lesson.id,
    day: lesson.day,
    title: lesson.title,
    hook: lesson.hook || "",
    goal: lesson.goal,
    minutes: lesson.minutes,
    teach: lesson.teach,
    practice: lesson.practice,
    prerequisites: (lesson.prerequisites || []).map((id) => ({
      id,
      title: titleById.get(id) || id,
    })),
  };
}

function skillRecord(state, lessonId) {
  if (!state.skills[lessonId]) {
    state.skills[lessonId] = {
      bkt: { ...BKT_DEFAULTS, pKnown: BKT_DEFAULTS.pL0, attempts: 0 },
      fsrs: {
        stability: 0,
        difficulty: 0,
        reps: 0,
        lapses: 0,
        lastReview: null,
        due: null,
        intervalDays: 0,
      },
      attempts: 0,
    };
  }
  return state.skills[lessonId];
}

function isEligibleNew(state, lesson, threshold = 0.6) {
  if (state.skills[lesson.id]?.attempts > 0) return false;
  return (lesson.prerequisites || []).every((pre) => {
    const s = state.skills[pre];
    return s && masteryOf(s) >= threshold;
  });
}

/**
 * 选下一课。
 * 1) 有到期复习 → 先复习（FSRS due 最早的）
 * 2) 没有到期 → 在「先修已过门槛」的新课里用 Thompson 采样抽一条
 * 3) 没有可学新课 → 挑掌握度最低的旧课再讲一遍
 */
export function pickNext(state, lessons = loadContent(), now = new Date(), opts = {}) {
  const rng = opts.rng || Math.random;
  const threshold = opts.prereqThreshold ?? 0.6;
  const nowMs = new Date(now).getTime();

  const due = [];
  for (const lesson of lessons) {
    const s = state.skills[lesson.id];
    if (s?.attempts > 0 && s.fsrs?.due) {
      const dueMs = new Date(s.fsrs.due).getTime();
      if (dueMs <= nowMs) due.push({ lesson, dueMs });
    }
  }
  if (due.length) {
    due.sort((a, b) => a.dueMs - b.dueMs);
    return { lesson: due[0].lesson, reason: "review", dueAt: new Date(due[0].dueMs).toISOString() };
  }

  const fresh = lessons.filter((l) => isEligibleNew(state, l, threshold));
  if (fresh.length) {
    const chosen = chooseByThompson(
      fresh.map((l) => ({ id: l.id, arm: state.arms?.[l.id] || {}, lesson: l })),
      rng,
    );
    return { lesson: chosen.lesson, reason: "new" };
  }

  const started = lessons
    .filter((l) => state.skills[l.id]?.attempts > 0)
    .sort((a, b) => masteryOf(state.skills[a.id]) - masteryOf(state.skills[b.id]));
  if (started.length) {
    return { lesson: started[0], reason: "weakest" };
  }
  return { lesson: null, reason: "empty" };
}

const GRADE_LABELS = {
  1: "再讲一遍会更好",
  2: "还差一点点",
  3: "基本讲明白了",
  4: "讲得很清楚",
};

/**
 * 提交一次「讲给学伴听」的复述，更新 BKT / FSRS / Thompson，返回盲区报告。
 */
export function submitExplanation(
  state,
  lesson,
  text,
  confidence = 2,
  now = new Date(),
) {
  const nowIso = new Date(now).toISOString();
  const evaluation = evaluateExplanation(lesson, text, confidence);
  const skill = skillRecord(state, lesson.id);
  const before = masteryOf(skill);

  skill.bkt = updateBKT(skill.bkt, evaluation.score);
  skill.fsrs = reviewFSRS(skill.fsrs, evaluation.grade, now);
  skill.attempts = (skill.attempts || 0) + 1;
  skill.lastScore = evaluation.score;
  skill.updatedAt = nowIso;

  const arm = state.arms[lesson.id] || { successes: 0, failures: 0 };
  if (evaluation.score >= 0.65) arm.successes += 1;
  else arm.failures += 1;
  state.arms[lesson.id] = arm;

  state.history.push({
    at: nowIso,
    lessonId: lesson.id,
    score: evaluation.score,
    grade: evaluation.grade,
    confidence: evaluation.confidence,
    coveredIds: evaluation.covered.map((k) => k.id),
    missingIds: evaluation.missing.map((k) => k.id),
  });
  // 只保留最近 1000 条，避免文件无限增长
  if (state.history.length > 1000) state.history = state.history.slice(-1000);

  const after = skill.bkt.pKnown;
  const delta = round(after - before, 3);

  return {
    lessonId: lesson.id,
    lessonTitle: lesson.title,
    at: nowIso,
    ...evaluation,
    gradeLabel: GRADE_LABELS[evaluation.grade],
    masteryBefore: before,
    mastery: after,
    masteryDelta: delta,
    nextReviewAt: skill.fsrs.due,
    nextReviewInDays: skill.fsrs.intervalDays,
    summary:
      evaluation.missing.length === 0
        ? "要点都讲到了。按计划再回来复习一次，就牢了。"
        : `还差 ${evaluation.missing.length} 个要点没讲到，按学伴的问题再讲一遍试试。`,
  };
}

function localDate(iso) {
  const d = new Date(iso);
  const shifted = new Date(d.getTime() - d.getTimezoneOffset() * 60000);
  return shifted.toISOString().slice(0, 10);
}

function calcStreak(history, now) {
  const days = new Set(history.map((h) => localDate(h.at)));
  const cursor = new Date(now);
  cursor.setHours(0, 0, 0, 0);
  const today = localDate(cursor.toISOString());
  if (!days.has(today)) cursor.setDate(cursor.getDate() - 1);
  let streak = 0;
  for (;;) {
    const key = localDate(cursor.toISOString());
    if (!days.has(key)) break;
    streak += 1;
    cursor.setDate(cursor.getDate() - 1);
  }
  return streak;
}

/** 学习者总报告：整体掌握度、到期复习、薄弱点 */
export function overallReport(state, lessons = loadContent(), now = new Date()) {
  const nowMs = new Date(now).getTime();
  const learned = lessons.filter((l) => state.skills[l.id]?.attempts > 0);
  const skills = learned.map((l) => {
    const s = state.skills[l.id];
    const dueMs = s.fsrs?.due ? new Date(s.fsrs.due).getTime() : null;
    const recall = s.fsrs?.stability ? round(currentRecall(s.fsrs, now), 3) : 0;
    return {
      id: l.id,
      title: l.title,
      mastery: masteryOf(s),
      masteryInterval: masteryInterval(s),
      attempts: s.attempts,
      lastScore: s.lastScore ?? null,
      recall,
      dueAt: s.fsrs?.due || null,
      due: dueMs !== null && dueMs <= nowMs,
      intervalDays: s.fsrs?.intervalDays ?? 0,
    };
  });
  skills.sort((a, b) => a.mastery - b.mastery);

  const avg = skills.length
    ? round(skills.reduce((sum, s) => sum + s.mastery, 0) / skills.length, 3)
    : 0;
  const avgRecall = skills.length
    ? round(skills.reduce((sum, s) => sum + s.recall, 0) / skills.length, 3)
    : 0;

  return {
    learnerId: state.learnerId,
    totalLessons: lessons.length,
    learnedCount: learned.length,
    masteredCount: skills.filter((s) => s.mastery >= 0.8).length,
    averageMastery: avg,
    averageRecall: avgRecall,
    dueCount: skills.filter((s) => s.due).length,
    due: skills.filter((s) => s.due).map((s) => ({ id: s.id, title: s.title, dueAt: s.dueAt })),
    weakest: skills.slice(0, 3),
    streakDays: calcStreak(state.history, now),
    historyCount: state.history.length,
    calibration: calibrationReport(state.history),
    skills,
    taught: (state.taught || []).map((t) => ({
      id: t.id,
      title: t.title,
      at: t.at,
      completeness: t.completeness,
      stepCount: t.card?.steps?.length || 0,
    })),
    taughtCount: (state.taught || []).length,
  };
}