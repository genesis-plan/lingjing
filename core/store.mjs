/**
 * 灵境 · 智能学伴 —— 本地学习档案存储
 * 每个学习者一个 JSON 文件，默认落在 仓库/data/learners/<id>.json，不上传。
 * 可用环境变量 LINGJING_DATA_DIR 改目录（测试/部署时用）。
 */

import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const ROOT_DIR = fileURLToPath(new URL("..", import.meta.url));
export const DATA_DIR =
  process.env.LINGJING_DATA_DIR || path.join(ROOT_DIR, "data", "learners");

export function sanitizeLearnerId(id) {
  const cleaned = String(id ?? "default")
    .trim()
    .replace(/[^\w\u4e00-\u9fff-]/g, "_")
    .slice(0, 48);
  return cleaned || "default";
}

export function newState(learnerId = "default") {
  return {
    learnerId: sanitizeLearnerId(learnerId),
    createdAt: new Date().toISOString(),
    profile: {},
    skills: {},
    arms: {},
    taught: [],
    imported: [],
    history: [],
  };
}

export function statePath(learnerId) {
  return path.join(DATA_DIR, `${sanitizeLearnerId(learnerId)}.json`);
}

export function loadState(learnerId) {
  const file = statePath(learnerId);
  if (!fs.existsSync(file)) return newState(learnerId);
  try {
    const state = JSON.parse(fs.readFileSync(file, "utf8"));
    return {
      ...newState(learnerId),
      ...state,
      skills: state.skills || {},
      arms: state.arms || {},
      taught: state.taught || [],
      imported: state.imported || [],
      history: state.history || [],
    };
  } catch {
    return newState(learnerId);
  }
}

export function saveState(state) {
  fs.mkdirSync(DATA_DIR, { recursive: true });
  const file = statePath(state.learnerId);
  const tmp = `${file}.tmp`;
  fs.writeFileSync(tmp, JSON.stringify(state, null, 2), "utf8");
  fs.renameSync(tmp, file);
}

export function listLearners() {
  try {
    return fs
      .readdirSync(DATA_DIR)
      .filter((f) => f.endsWith(".json"))
      .map((f) => f.replace(/\.json$/, ""));
  } catch {
    return [];
  }
}

/** 删除某个学习者的本地学习档案（个人信息删除权的最小实现；技能库公共卡片不在此文件） */
export function deleteState(learnerId) {
  let removed = false;
  for (const file of [statePath(learnerId), `${statePath(learnerId)}.tmp`]) {
    try {
      if (fs.existsSync(file)) {
        fs.unlinkSync(file);
        removed = true;
      }
    } catch {}
  }
  return removed;
}