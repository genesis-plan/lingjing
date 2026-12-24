import test from "node:test";
import assert from "node:assert/strict";

import { updateBKT, predictCorrect } from "../core/bkt.mjs";
import { reviewFSRS, retrievability } from "../core/fsrs.mjs";
import { sampleBeta, chooseByThompson } from "../core/bandit.mjs";
import { evaluateExplanation } from "../core/rubric.mjs";
import {
  loadContent,
  pickNext,
  submitExplanation,
  overallReport,
  publicLesson,
} from "../core/engine.mjs";
import { newState } from "../core/store.mjs";
import { evaluateTeach } from "../core/teach.mjs";
import { cardToLesson, encodeShareCode, decodeShareCode, marketCards } from "../core/market.mjs";
import {
  mergeEntry,
  compareContribution,
  contributeToLibrary,
  libraryList,
  libraryLessons,
} from "../core/library.mjs";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";

const NOW = new Date("2026-12-24T08:00:00Z");

test("BKT：答对/讲好会提升掌握度，讲砸会下降", () => {
  const up = updateBKT({ pKnown: 0.3 }, 1);
  const down = updateBKT({ pKnown: 0.3 }, 0);
  assert.ok(up.pKnown > 0.3, `expected >0.3, got ${up.pKnown}`);
  assert.ok(down.pKnown < 0.3, `expected <0.3, got ${down.pKnown}`);
  assert.ok(predictCorrect(0.8) > predictCorrect(0.2));
});

test("FSRS：首次复习有稳定度与到期日，复习后稳定度上升", () => {
  const first = reviewFSRS({}, 3, NOW);
  assert.equal(first.reps, 1);
  assert.ok(first.stability > 0);
  assert.ok(first.intervalDays >= 1);
  assert.ok(new Date(first.due).getTime() > NOW.getTime());

  const later = reviewFSRS(first, 3, new Date(NOW.getTime() + 5 * 86400000));
  assert.equal(later.reps, 2);
  assert.ok(later.stability > first.stability);

  const easy = reviewFSRS({}, 4, NOW);
  const hard = reviewFSRS({}, 2, NOW);
  assert.ok(easy.stability > hard.stability);

  assert.ok(retrievability(0, 10) === 1);
  assert.ok(retrievability(10, 10) > 0.85 && retrievability(10, 10) < 0.95);
  assert.ok(retrievability(400, 10) < 0.2);
});

test("Thompson 采样：Beta 输出在 0~1，候选会被选中", () => {
  for (let i = 0; i < 100; i += 1) {
    const v = sampleBeta(2, 5);
    assert.ok(v >= 0 && v <= 1);
  }
  const picked = chooseByThompson(
    [
      { id: "a", arm: { successes: 3, failures: 1 } },
      { id: "b", arm: { successes: 0, failures: 0 } },
      { id: "c", arm: { successes: 1, failures: 4 } },
    ],
    () => 0.5,
  );
  assert.ok(["a", "b", "c"].includes(picked.id));
});

test("盲区评估：讲到要点高分；空白低分；误区被标出", () => {
  const lessons = loadContent();
  const lesson = lessons[0];

  const full = lesson.keyPoints.map((k) => k.text).join("；") + "。首先要知道这些，然后一步一步做，因为这样才能不跑空。";
  const good = evaluateExplanation(lesson, full, 3);
  assert.ok(good.score >= 0.8, `score=${good.score}`);
  assert.equal(good.missing.length, 0);
  assert.equal(good.probes.length, 3);
  assert.ok(good.grade >= 3);

  const empty = evaluateExplanation(lesson, "", 2);
  assert.equal(empty.score, 0);
  assert.equal(empty.missing.length, lesson.keyPoints.length);
  assert.equal(empty.grade, 1);
  assert.equal(empty.probes.length, 3);

  const bad = evaluateExplanation(lesson, "不管什么病都挂专家号", 1);
  assert.ok(bad.misconceptions.length >= 1);
});

test("学习引擎：新学员 → 推荐第 1 课 → 讲解后掌握度上升 → 报告正确", () => {
  const lessons = loadContent();
  const state = newState("test-learner");

  const next = pickNext(state, lessons, NOW, { rng: () => 0.5 });
  assert.equal(next.reason, "new");
  assert.equal(next.lesson.id, lessons[0].id);

  const pub = publicLesson(next.lesson, lessons);
  assert.equal(pub.keyPoints, undefined);
  assert.ok(pub.teach.length >= 3);

  const full = next.lesson.keyPoints.map((k) => k.text).join("；") + "。先做这个，然后做那个，最后确认。";
  const report = submitExplanation(state, next.lesson, full, 3, NOW);
  assert.ok(report.score >= 0.8);
  assert.ok(report.mastery > 0.2);
  assert.ok(report.masteryDelta > 0);
  assert.ok(report.nextReviewAt);
  assert.ok(report.nextReviewInDays >= 1);

  const all = overallReport(state, lessons, NOW);
  assert.equal(all.learnedCount, 1);
  assert.equal(all.historyCount, 1);
  assert.equal(all.streakDays, 1);

  // 同一天：没有到期复习 → 进入下一课
  const next2 = pickNext(state, lessons, NOW, { rng: () => 0.5 });
  assert.equal(next2.reason, "new");
  assert.equal(next2.lesson.id, lessons[1].id);

  // 30 天后：第 1 课到期，优先复习
  const later = new Date(NOW.getTime() + 30 * 86400000);
  const next3 = pickNext(state, lessons, later, { rng: () => 0.5 });
  assert.equal(next3.reason, "review");
  assert.equal(next3.lesson.id, next.lesson.id);
});

test("课程内容完整性：7 课、每课有要点/误区/追问", () => {
  const lessons = loadContent();
  assert.equal(lessons.length, 7);
  for (const l of lessons) {
    assert.ok(l.id && l.title && l.goal);
    assert.ok(Array.isArray(l.teach) && l.teach.length >= 3);
    assert.ok(l.keyPoints.length >= 3, `${l.id} keyPoints`);
    assert.ok(l.misconceptions.length >= 1, `${l.id} misconceptions`);
    const probeKps = new Set((l.probes || []).map((p) => p.kp));
    for (const kp of l.keyPoints) {
      assert.ok(probeKps.has(kp.id), `${l.id} missing probe for ${kp.id}`);
      assert.ok(Array.isArray(kp.keywords) && kp.keywords.length >= 1);
    }
  }
});

test("传授技能：五维评估、缺口追问、从原话摘出技能卡", () => {
  const full = evaluateTeach({
    title: "包饺子",
    text: "包饺子说白了就是和面、拌馅、包起来再煮。首先先把面和好醒着，然后调肉馅，接着把皮擀圆，最后包好下锅煮。注意千万别把皮擀太薄，容易破。因为煮的时候水沸腾会破皮，所以要留一点厚度。比如上次我包白菜猪肉馅，皮稍微厚一点就没破。",
  });
  assert.equal(full.completeness, 1);
  assert.equal(full.missing.length, 0);
  assert.ok(full.card.steps.length >= 2);
  assert.ok(full.card.pitfalls.length >= 1);
  assert.ok(full.card.example.includes("上次"));

  const partial = evaluateTeach({
    title: "补胎",
    text: "先找到漏气的地方，然后把内胎拉出来放水里看气泡。",
  });
  assert.ok(partial.missing.length >= 2);
  assert.ok(partial.probes.length === 3);
  assert.ok(partial.probes[0].includes("？"));
  assert.ok(partial.completeness < 1);
  assert.ok(partial.summary.includes("还差"));
  assert.ok(partial.card.oneLine.length > 0);
});
test("技能广场：技能卡变微课、口令分享码可校验、学卡也能评分记掌握度", () => {
  const fullText = "包饺子说白了就是把馅包进面皮里再煮熟。首先把面粉加水和成面团，醒二十分钟；然后调馅，肉馅里加葱姜、生抽和一点水，顺着一个方向搅；接着把面团擀成中间厚边上薄的圆皮；最后放馅对折，捏紧边，下锅煮到浮起来再点两次凉水。注意千万别把皮擀太薄，容易破；也别把馅放太多，收口会捏不住。比如上次我包白菜猪肉馅，皮留厚一点，一个都没破。";
  const ev = evaluateTeach({ title: "包饺子", text: fullText });
  const record = { id: "t-1", at: ev.at, title: ev.title, completeness: ev.completeness, card: ev.card };

  const code = encodeShareCode(record);
  assert.ok(code.startsWith("LJ1-"));
  const decoded = decodeShareCode(code);
  assert.equal(decoded.title, "包饺子");
  assert.equal(decoded.card.steps.length, ev.card.steps.length);
  assert.ok(decoded.card.pitfalls.length >= 1);
  assert.throws(() => decodeShareCode("随便一串字"));
  assert.throws(() => decodeShareCode("LJ1-!!!bad!!!"));

  const lesson = cardToLesson(record);
  assert.equal(lesson.id, "card:t-1");
  assert.ok(lesson.keyPoints.length >= 4);
  assert.ok(lesson.teach.length >= 2);

  // 学这张卡并复述：应得分并更新掌握度/历史
  const state = newState("market-test");
  const r = submitExplanation(state, lesson, fullText, 2, NOW);
  assert.ok(r.score > 0.5, `score=${r.score}`);
  assert.ok(state.skills["card:t-1"].attempts === 1);
  assert.ok(state.skills["card:t-1"].bkt.pKnown > 0.3);

  // 广场列表：自己的卡 + 导入的卡
  state.taught.push({ ...record, author: "我" });
  state.imported.push({ id: "imp-1", title: "补胎", author: "朋友", at: ev.at, completeness: 0.6, card: { oneLine: "先找漏气点", steps: ["浇水看气泡"], pitfalls: [], example: "" } });
  const cards = marketCards(state);
  assert.equal(cards.length, 2);
  assert.equal(cards[0].author, "朋友");
  assert.ok(cards.some((c) => c.mine === true));
});

test("技能库：同一个技能多人来教，对比合并后主卡从第 1 版升到第 2 版", async () => {
  const lib = { skills: {} };
  const at1 = "2026-12-24T08:00:00.000Z";
  const at2 = "2026-12-24T09:00:00.000Z";
  const at3 = "2026-12-24T10:00:00.000Z";

  const first = mergeEntry(lib, {
    title: "包饺子",
    author: "小王",
    at: at1,
    card: {
      oneLine: "把馅包进面皮里煮熟",
      steps: ["和面醒面", "调肉馅", "擀皮", "包好下锅煮"],
      pitfalls: ["皮别擀太薄"],
      example: "",
    },
  });
  assert.equal(first.isNew, true);
  assert.equal(first.entry.version, 1);

  const second = mergeEntry(lib, {
    title: " 包饺子 ",
    author: "小李",
    at: at2,
    card: {
      oneLine: "把调好的馅包进擀好的面皮里，捏紧收口再下锅煮熟",
      steps: ["把面粉加水和成面团，醒二十分钟", "调肉馅", "擀成中间厚边上薄的圆皮", "放馅对折捏紧边再下锅煮"],
      pitfalls: ["皮别擀太薄，容易破", "馅别放太多，否则收口捏不住"],
      example: "上次包白菜猪肉馅，皮稍微厚一点一个都没破",
    },
  });
  assert.equal(second.isNew, false);
  assert.equal(second.changed, true);
  assert.equal(second.entry.version, 2);
  assert.deepEqual(second.entry.contributors, ["小王", "小李"]);
  assert.ok(second.added.steps.length >= 2, `新增步骤 ${second.added.steps.length}`);
  assert.ok(second.added.pitfalls.length >= 1);
  assert.equal(second.entry.card.example.includes("白菜猪肉"), true);
  assert.ok(second.entry.card.steps.length > 4);
  assert.ok(second.entry.history.length === 2);
  assert.equal(second.entry.history[1].kind, "merge");

  // 第三个人讲的内容第二个人已经涵盖 → 不算升级，但贡献次数 +1
  const third = mergeEntry(lib, {
    title: "包饺子",
    author: "小王",
    at: at3,
    card: second.entry.card,
  });
  assert.equal(third.changed, false);
  assert.equal(third.entry.version, 2);
  assert.equal(third.entry.contributions, 3);
  assert.equal(third.entry.history[2].kind, "same");

  // 确定性对比：完全相同的卡不会重复加步骤
  const diff = compareContribution(second.entry, second.entry.card);
  assert.equal(diff.changed, false);
  assert.equal(diff.added.steps.length, 0);

  // 落盘路径：写到临时文件，同技能两次贡献 → 列表只有 1 个技能、第 2 版、2 位传授者
  const tmp = path.join(os.tmpdir(), `lingjing-lib-test-${Date.now()}.json`);
  const prevEnv = process.env.LINGJING_LIBRARY_FILE;
  process.env.LINGJING_LIBRARY_FILE = tmp;
  try {
    await contributeToLibrary({ title: "补胎", author: "甲", at: at1, useLLM: false, card: { oneLine: "先找漏气点再补", steps: ["把内胎拆出来"], pitfalls: [], example: "" } });
    await contributeToLibrary({ title: "补胎", author: "乙", at: at2, useLLM: false, card: { oneLine: "先找漏气点再补", steps: ["把内胎拆出来放水里看气泡", "打磨破口涂胶贴片"], pitfalls: ["贴片要压紧等胶干"], example: "自行车胎被钉子扎了这样补" } });
    const list = libraryList();
    assert.equal(list.length, 1);
    assert.equal(list[0].title, "补胎");
    assert.equal(list[0].version, 2);
    assert.equal(list[0].contributors, 2);
    assert.equal(list[0].contributions, 2);
    assert.ok(list[0].stepCount >= 2);
    const lessons = libraryLessons();
    assert.equal(lessons.length, 1);
    assert.equal(lessons[0].id, "card:lib:" + list[0].key);
  } finally {
    if (prevEnv === undefined) delete process.env.LINGJING_LIBRARY_FILE;
    else process.env.LINGJING_LIBRARY_FILE = prevEnv;
    try { fs.unlinkSync(tmp); } catch {}
  }
});
