/**
 * 灵境 · 智能学伴 —— 命令行演示
 * 运行：node scripts/demo.mjs
 * 走一遍：选课 → 学 → 讲给学伴听 → 盲区报告 → 下一课
 */

import fs from "node:fs";
import os from "node:os";
import path from "node:path";

const tmpDir = path.join(os.tmpdir(), `lingjing-demo-${Date.now()}`);
process.env.LINGJING_DATA_DIR = tmpDir;

const { loadContent, pickNext, submitExplanation, overallReport } = await import("../core/engine.mjs");
const { newState, loadState, saveState } = await import("../core/store.mjs");

const lessons = loadContent();
const state = newState("demo-cli");
const now = new Date();
const rng = () => 0.5;

const picked = pickNext(state, lessons, now, { rng });
const lesson = picked.lesson;
console.log(`\n== 今日一课（${picked.reason}）：${lesson.title} ==`);
console.log(lesson.hook);
console.log("\n[讲解要点已隐藏在服务端，这里为了演示，用课程要点模拟一段学习者的复述]");

const explanation =
  lesson.keyPoints.map((k) => k.text).join("；") +
  "。首先把这几件事记住，然后一步一步做，因为这样才不会出错。";

const report = submitExplanation(state, lesson, explanation, 3, now);
saveState(state);

console.log(`\n== 学伴的反馈 ==`);
console.log(`得分：${report.score}（${report.gradeLabel}）`);
console.log(`讲到了：${report.covered.map((k) => k.text).join(" / ") || "无"}`);
console.log(`还可以补：${report.missing.map((k) => k.text).join(" / ") || "无"}`);
console.log(`学伴追问：\n - ${report.probes.join("\n - ")}`);
console.log(`掌握度：${report.masteryBefore} → ${report.mastery}（+${report.masteryDelta}）`);
console.log(`下一次复习：${report.nextReviewInDays} 天后（${report.nextReviewAt.slice(0, 10)}）`);

const next = pickNext(loadState("demo-cli"), lessons, now, { rng });
console.log(`\n下一课推荐（${next.reason}）：${next.lesson.title}`);

const all = overallReport(loadState("demo-cli"), lessons, now);
console.log(`\n总报告：学过 ${all.learnedCount} 课 / 掌握 ${all.masteredCount} 课 / 连续 ${all.streakDays} 天`);

fs.rmSync(tmpDir, { recursive: true, force: true });