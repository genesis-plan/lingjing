import test from "node:test";
import assert from "node:assert/strict";

import { updateBKT, predictCorrect, masteryInterval, binaryEntropy } from "../core/bkt.mjs";
import { calibrationReport, linearSlope, CONFIDENCE_PROB } from "../core/calibration.mjs";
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
  cleanCard,
  emptyLibrary,
  loadSeedLibrary,
  applyLibrarySeed,
} from "../core/library.mjs";
import { llmTeachProbes, llmCoachHint, llmQualityCheck } from "../core/agents.mjs";
import {
  validateLlmBaseUrl,
  isLocalBaseUrl,
  maskPII,
  ruleScreenCard,
  screenGeneratedText,
  AI_LABEL,
} from "../core/compliance.mjs";
import {
  saveLlmConfig,
  readSavedConfig,
  llmConfigFile,
  llmUsageFile,
  getProvider,
  publicProviders,
  getUsageSummary,
  clearLlmUsage,
  computeCost,
} from "../core/llm.mjs";
import { validateSchema, parseStructured, COACH_SCHEMA, MERGE_SCHEMA } from "../core/schema.mjs";
import {
  indexMemoryEvent,
  searchMemory,
  recentMemory,
  memoryStats,
  clearLearnerMemory,
  syncMemoryFromState,
  memoryBackendName,
} from "../core/memory.mjs";
import fs from "node:fs";
import http from "node:http";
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

test("大模型接入：OpenAI 兼容接口下的合并/追问/教练/质检，失败可降级", async () => {
  const srv = http.createServer((req, res) => {
    let body = "";
    req.on("data", (c) => (body += c));
    req.on("end", () => {
      const j = JSON.parse(body || "{}");
      const sys = j.messages?.[0]?.content || "";
      let content;
      if (sys.includes("技能库编辑")) {
        content = "```json\n" + JSON.stringify({
          oneLine: "把馅包进面皮里煮熟",
          steps: ["和面醒二十分钟", "调肉馅", "擀成中间厚边上薄的圆皮", "对折捏紧收口", "下锅煮到浮起来"],
          pitfalls: ["皮别擀太薄", "馅别放太多"],
          example: "上次包白菜猪肉馅一个都没破",
          conflicts: ["是否加鸡蛋，两位传授者说法不同"],
          note: "去掉了重复步骤，补上了醒面和煮到浮起来的细节",
        }) + "\n```";
      } else if (sys.includes("技能传授教练")) {
        content = JSON.stringify({ probes: ["你煮的时候水开了要点几次凉水？", "怎么判断饺子熟透了？", "皮擀多厚不容易破？"] });
      } else if (sys.includes("学伴教练")) {
        content = JSON.stringify({ hint: "想想你刚煮饺子时为什么要等它浮起来再点凉水——水温变化对皮和馅分别意味着什么？" });
      } else if (sys.includes("质检员")) {
        content = JSON.stringify({ ok: true, flags: [], summary: "未发现隐私、广告或高风险表述" });
      } else {
        content = JSON.stringify({ ok: true });
      }
      res.writeHead(200, { "Content-Type": "application/json" });
      res.end(JSON.stringify({ choices: [{ message: { content } }] }));
    });
  });
  await new Promise((r) => srv.listen(0, "127.0.0.1", r));
  const port = srv.address().port;
  const envKeys = ["LINGJING_LLM_BASE_URL", "LINGJING_LLM_MODEL", "LINGJING_LLM_API_KEY", "LINGJING_LIBRARY_FILE", "LINGJING_LLM_USAGE_FILE"];
  const prev = Object.fromEntries(envKeys.map((k) => [k, process.env[k]]));
  const tmp = path.join(os.tmpdir(), `lingjing-llm-test-${Date.now()}.json`);
  const tmpUsage = path.join(os.tmpdir(), `lingjing-llm-usage-${Date.now()}.json`);
  process.env.LINGJING_LLM_BASE_URL = `http://127.0.0.1:${port}/v1`;
  process.env.LINGJING_LLM_MODEL = "mock-model";
  process.env.LINGJING_LLM_API_KEY = "test-key";
  process.env.LINGJING_LIBRARY_FILE = tmp;
  process.env.LINGJING_LLM_USAGE_FILE = tmpUsage;
  clearLlmUsage();
  try {
    await contributeToLibrary({ title: "包饺子", author: "小王", at: "2026-12-24T08:00:00.000Z", useLLM: false, card: { oneLine: "把馅包进面皮里煮熟", steps: ["和面醒面", "调肉馅", "擀皮", "包好下锅煮"], pitfalls: ["皮别擀太薄"], example: "" } });
    const merged = await contributeToLibrary({ title: "包饺子", author: "小李", at: "2026-12-24T09:00:00.000Z", card: { oneLine: "把馅包进面皮里煮熟", steps: ["和面醒二十分钟", "擀成中间厚边上薄的圆皮", "下锅煮到浮起来"], pitfalls: ["馅别放太多"], example: "上次包白菜猪肉馅一个都没破" } });
    assert.equal(merged.changed, true);
    assert.equal(merged.entry.version, 2);
    const hist = merged.entry.history[merged.entry.history.length - 1];
    assert.equal(hist.mergedBy, "llm");
    assert.ok(hist.note.includes("大模型对比后"));
    assert.equal(hist.conflicts.length, 1);
    assert.ok(merged.entry.card.steps.length >= 4);

    const probes = await llmTeachProbes({ title: "包饺子", text: "先和面再包", card: merged.entry.card, missing: ["为什么", "举个例子"] });
    assert.equal(probes.probes.length, 3);
    assert.ok(probes.probes[0].includes("凉水"));

    const hint = await llmCoachHint({ lessonTitle: "包饺子", keyPoints: ["和面醒面"], missing: ["煮到浮起来"], userText: "先和面再包" });
    assert.ok(hint.hint.includes("浮起来"));

    const qc = await llmQualityCheck({ title: "包饺子", card: merged.entry.card });
    assert.equal(qc.ok, true);
    assert.equal(qc.flags.length, 0);
    const usage = getUsageSummary();
    assert.ok(usage.totals.calls >= 4, "每次成功调用都应记录本机用量");
    assert.ok(usage.totals.totalTokens > 0);
    assert.equal(usage.totals.cost, 0, "本机 mock 接口单价为 0");
    assert.ok(usage.recent.every((r) => !("messages" in r) && !("text" in r)), "用量记录不得保存对话内容");
  } finally {
    for (const k of envKeys) {
      if (prev[k] === undefined) delete process.env[k];
      else process.env[k] = prev[k];
    }
    try { fs.unlinkSync(tmp); } catch {}
    try { fs.unlinkSync(tmpUsage); } catch {}
    await new Promise((r) => srv.close(r));
  }
});

test("技能卡抽取与清洗：避坑只摘提醒小句、不整句复制步骤，跨字段不误删步骤", () => {
  const ev = evaluateTeach({
    title: "用手机拍清楚证件照",
    text: "把身份证放在白纸上，找个光线亮的地方，手机正对着拍，别开闪光灯，拍完检查四个角都在画面里。",
  });
  assert.equal(ev.card.steps.length, 1);
  assert.ok(ev.card.steps[0].includes("别开闪光灯"));
  assert.deepEqual(ev.card.pitfalls, ["别开闪光灯"]);

  const cleaned = cleanCard({
    oneLine: "拍证件照",
    steps: ["把身份证放在白纸上，手机正对着拍，别开闪光灯，拍完检查四个角都在画面里。"],
    pitfalls: ["别开闪光灯"],
    example: "",
  });
  assert.equal(cleaned.steps.length, 1, "步骤里含一个短避坑小句不应被整条删掉");
  assert.equal(cleaned.pitfalls.length, 1);

  const dup = cleanCard({
    oneLine: "",
    steps: ["别用热水淘米"],
    pitfalls: ["别用热水淘米", "淘米别用热水"],
    example: "",
  });
  assert.equal(dup.steps.length, 0, "整句和避坑重复的步骤去掉");
  assert.equal(dup.pitfalls.length, 1, "语序不同的同义避坑合并成一条");
});

test("合规护栏：外部接口校验、外发 PII 脱敏、规则质检兜底、输出过滤、外部接口须显式同意", () => {
  // 1) 接口地址校验：本机 http 允许，外部必须 https，不允许夹带账号密码
  assert.equal(isLocalBaseUrl("http://127.0.0.1:11434/v1"), true);
  assert.equal(isLocalBaseUrl("http://localhost:11434/v1"), true);
  assert.equal(validateLlmBaseUrl("http://127.0.0.1:11434/v1").ok, true);
  assert.equal(validateLlmBaseUrl("http://example.com/v1").ok, false, "外部 http 明文必须拒绝");
  const okHttps = validateLlmBaseUrl("https://api.example.com/v1/");
  assert.equal(okHttps.ok, true);
  assert.equal(okHttps.isLocal, false);
  assert.equal(okHttps.url, "https://api.example.com/v1");
  assert.equal(validateLlmBaseUrl("https://user:pass@api.example.com/v1").ok, false);
  assert.equal(validateLlmBaseUrl("ftp://example.com").ok, false);
  assert.equal(validateLlmBaseUrl("").ok, true);

  // 2) PII 脱敏：手机号 / 身份证 / 银行卡 / 邮箱
  const masked = maskPII("电话 13812345678，身份证 110101199001011234，卡号 6222021234567890123，邮箱 zhangsan@example.com");
  assert.ok(!masked.includes("13812345678"));
  assert.ok(masked.includes("138****5678"));
  assert.ok(!masked.includes("110101199001011234"));
  assert.ok(!masked.includes("6222021234567890123"));
  assert.ok(!masked.includes("zhangsan@example.com"));
  assert.ok(masked.includes("z***@example.com"));
  assert.equal(maskPII("把水烧开再下米，中火煮 20 分钟。"), "把水烧开再下米，中火煮 20 分钟。");

  // 3) 确定性规则质检：干净卡不误报；隐私 / 广告 / 高风险命中
  const clean = ruleScreenCard({
    title: "煮米饭",
    card: { oneLine: "米和水按比例下锅煮熟", steps: ["淘米两遍", "加水到食指第一节", "中火煮 20 分钟"], pitfalls: ["别用热水淘米"], example: "" },
  });
  assert.equal(clean.length, 0, "正常生活技能卡不应误报");

  const risky = ruleScreenCard({
    title: "加微信学炒股",
    card: {
      oneLine: "加我微信 vx: abc123，扫码进群",
      steps: ["联系手机 13812345678 报名", "每天吃 3 片根治高血压", "跟着老师买内幕消息稳赚保本"],
      pitfalls: ["访问 https://spam.example.com/offer"],
      example: "身份证 110101199001011234 发给我",
    },
  });
  const types = new Set(risky.map((f) => f.type));
  assert.ok(types.has("隐私"), "应识别手机号/身份证");
  assert.ok(types.has("广告"), "应识别微信引流和外部链接");
  assert.ok(types.has("风险"), "应识别医疗断言、荐股和稳赚承诺");
  assert.ok(risky.every((f) => f.rule === true));
  assert.ok(risky.every((f) => !f.message.includes("13812345678") && !f.message.includes("110101199001011234")), "质检提示里不能回显完整隐私号码");

  // 4) 模型输出过滤
  assert.equal(screenGeneratedText("试试用生活里的例子想想：煮饭时水放多了会怎样？").ok, true);
  assert.equal(screenGeneratedText("可以教你怎么下注赌球").ok, false);
  assert.equal(screenGeneratedText("把木马发给对方就能盗号").ok, false);
  assert.equal(AI_LABEL.includes("AI"), true);

  // 5) 外部接口保存：须 https + 显式同意；本地接口无需同意
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "lingjing-compliance-"));
  const prevCfg = process.env.LINGJING_LLM_CONFIG;
  process.env.LINGJING_LLM_CONFIG = path.join(dir, "llm.json");
  try {
    assert.throws(
      () => saveLlmConfig({ enabled: true, baseUrl: "http://api.example.com/v1", model: "m" }),
      /https/,
    );
    const err = (() => {
      try {
        saveLlmConfig({ enabled: true, baseUrl: "https://api.example.com/v1", model: "m", apiKey: "sk-test" });
        return null;
      } catch (e) {
        return e;
      }
    })();
    assert.ok(err && err.code === "NEED_EXTERNAL_CONSENT", "外部接口未同意应拒绝保存");
    const saved = saveLlmConfig({
      enabled: true,
      baseUrl: "https://api.example.com/v1",
      model: "m",
      apiKey: "sk-test",
      confirmExternal: true,
    });
    assert.equal(saved.externalAckHost, "api.example.com");
    const back = readSavedConfig();
    assert.equal(back.baseUrl, "https://api.example.com/v1");
    assert.equal(back.apiKey, "sk-test");
    assert.ok(back.externalAckAt);
    // 同一外部主机再次保存（如换模型）不重复要求同意；换到另一主机则要重新同意
    const again = saveLlmConfig({ enabled: true, baseUrl: "https://api.example.com/v1", model: "m2", apiKey: "" });
    assert.equal(again.model, "m2");
    assert.equal(again.apiKey, "sk-test", "留空不改已保存的 Key");
    assert.throws(
      () => saveLlmConfig({ enabled: true, baseUrl: "https://other.example.com/v1", model: "m2" }),
      /勾选/,
    );
    // 本地接口（http://127.0.0.1）直接保存，无需外部同意
    const local = saveLlmConfig({ enabled: true, baseUrl: "http://127.0.0.1:11434/v1", model: "qwen2.5:3b" });
    assert.equal(local.externalAckHost, "");
    assert.ok(fs.existsSync(llmConfigFile()));
  } finally {
    if (prevCfg === undefined) delete process.env.LINGJING_LLM_CONFIG;
    else process.env.LINGJING_LLM_CONFIG = prevCfg;
    try { fs.rmSync(dir, { recursive: true, force: true }); } catch {}
  }
});

test("自带 API Key（BYOK）：外部接口必须填自己的 Key、换厂商不沿用旧 Key、单价校验", () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "lingjing-byok-"));
  const prevCfg = process.env.LINGJING_LLM_CONFIG;
  process.env.LINGJING_LLM_CONFIG = path.join(dir, "llm.json");
  try {
    assert.throws(
      () => saveLlmConfig({
        enabled: true,
        provider: "aliyun",
        baseUrl: "https://dashscope.aliyuncs.com/compatible-mode/v1",
        model: "qwen3.5-35b-a3b",
        confirmExternal: true,
      }),
      (err) => err.code === "NEED_API_KEY",
      "外部接口没有自己的 Key 应拒绝保存",
    );
    const saved = saveLlmConfig({
      enabled: true,
      provider: "aliyun",
      baseUrl: "https://dashscope.aliyuncs.com/compatible-mode/v1",
      model: "qwen3.5-35b-a3b",
      apiKey: "sk-aliyun-test",
      priceIn: 0.4,
      priceOut: 3.2,
      confirmExternal: true,
    });
    assert.equal(saved.provider, "aliyun");
    assert.equal(saved.priceIn, 0.4);
    assert.equal(saved.priceOut, 3.2);
    // 换到另一家厂商：即使带了同意，也不能把阿里云的旧 Key 发给火山方舟
    assert.throws(
      () => saveLlmConfig({
        enabled: true,
        provider: "volcano",
        baseUrl: "https://ark.cn-beijing.volces.com/api/v3",
        model: "doubao-seed-2.1-lite",
        confirmExternal: true,
      }),
      (err) => err.code === "NEED_API_KEY",
      "换厂商不能沿用旧 Key",
    );
    assert.throws(
      () => saveLlmConfig({
        enabled: true,
        provider: "aliyun",
        baseUrl: "https://dashscope.aliyuncs.com/compatible-mode/v1",
        model: "qwen3.5-35b-a3b",
        apiKey: "sk-aliyun-test",
        priceIn: -1,
        confirmExternal: true,
      }),
      (err) => err.code === "INVALID_PRICE",
    );
    assert.equal(getProvider("aliyun").needsKey, true);
    assert.ok(publicProviders().some((p) => p.id === "volcano"));
    assert.ok(publicProviders().every((p) => p.id === "local" || p.needsKey === true));
  } finally {
    if (prevCfg === undefined) delete process.env.LINGJING_LLM_CONFIG;
    else process.env.LINGJING_LLM_CONFIG = prevCfg;
    try { fs.rmSync(dir, { recursive: true, force: true }); } catch {}
  }
});

test("用量估算：按用户填写的单价计算；未填单价不估算；只删本机统计文件", () => {
  assert.equal(computeCost(1_000_000, 1_000_000, 0.4, 3.2), 3.6);
  assert.equal(computeCost(1000, 500, null, null), null);
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "lingjing-usage-"));
  const prevUsage = process.env.LINGJING_LLM_USAGE_FILE;
  process.env.LINGJING_LLM_USAGE_FILE = path.join(dir, "llm-usage.json");
  try {
    fs.writeFileSync(llmUsageFile(), JSON.stringify({ version: 1, totals: { calls: 1 }, days: {}, recent: [] }));
    assert.equal(clearLlmUsage(), true);
    assert.equal(fs.existsSync(llmUsageFile()), false);
    assert.equal(getUsageSummary().totals.calls, 0);
  } finally {
    if (prevUsage === undefined) delete process.env.LINGJING_LLM_USAGE_FILE;
    else process.env.LINGJING_LLM_USAGE_FILE = prevUsage;
    try { fs.rmSync(dir, { recursive: true, force: true }); } catch {}
  }
});

test("结构化输出：JSON Schema 校验、围栏/<think> 解析、缺字段与额外字段被拒", () => {
  const ok = validateSchema({ hint: "想一想水开了会怎样" }, COACH_SCHEMA);
  assert.equal(ok.ok, true);
  const missing = validateSchema({}, COACH_SCHEMA);
  assert.equal(missing.ok, false);
  assert.ok(missing.errors.some((e) => e.includes("hint")));
  const extra = validateSchema({ hint: "ok", extra: 1 }, COACH_SCHEMA);
  assert.equal(extra.ok, false);
  const badType = validateSchema({ hint: 123 }, COACH_SCHEMA);
  assert.equal(badType.ok, false);

  const fenced = "```json\n<think>先想一下</think>" + JSON.stringify({ hint: "试试倒着推" }) + "\n```";
  const parsed = parseStructured(fenced, COACH_SCHEMA);
  assert.equal(parsed.ok, true);
  assert.equal(parsed.value.hint, "试试倒着推");

  const merge = parseStructured(
    JSON.stringify({
      oneLine: "一句话",
      steps: ["先做甲", "再做乙"],
      pitfalls: ["别做丙"],
      example: "",
      conflicts: [],
      note: "补了乙",
    }),
    MERGE_SCHEMA,
  );
  assert.equal(merge.ok, true);
  const badMerge = parseStructured(JSON.stringify({ oneLine: "缺步骤" }), MERGE_SCHEMA);
  assert.equal(badMerge.ok, false);
});

test("本机学习记忆：SQLite FTS5 + 本地向量混合检索、学习者隔离、同步与清除", async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "lingjing-memory-"));
  const prev = process.env.LINGJING_MEMORY_DIR;
  process.env.LINGJING_MEMORY_DIR = dir;
  try {
    await clearLearnerMemory("mem-a");
    await clearLearnerMemory("mem-b");
    await clearLearnerMemory("mem-c");
    assert.ok(["sqlite-fts5", "json-fallback"].includes(await memoryBackendName()));

    await indexMemoryEvent("mem-a", {
      kind: "explain",
      title: "用手机预约挂号",
      text: "先在微信搜医院公众号，绑定医保卡，然后选科室和医生，最后按时段取号。",
      score: 0.8,
      at: "2026-12-24T01:00:00Z",
    });
    await indexMemoryEvent("mem-a", {
      kind: "explain",
      title: "用手机预约挂号",
      text: "提前一天在公众号选好科室，带好医保卡。",
      score: 0.9,
      at: "2026-12-25T01:00:00Z",
    });
    await indexMemoryEvent("mem-a", {
      kind: "teach",
      title: "包饺子",
      text: "先和面醒二十分钟，再擀皮包馅，最后下锅煮到浮起来。",
      score: 0.6,
      at: "2026-12-24T02:00:00Z",
    });
    await indexMemoryEvent("mem-b", {
      kind: "explain",
      title: "别人家的记录",
      text: "医保卡挂号只属于另一个学习者，不应被 mem-a 搜到。",
      at: "2026-12-24T03:00:00Z",
    });

    assert.equal((await memoryStats("mem-a")).count, 3);
    assert.equal((await memoryStats("mem-b")).count, 1);

    const resA = await searchMemory("mem-a", "医保卡怎么挂号", { limit: 3 });
    assert.ok(resA.length >= 1);
    assert.equal(resA[0].title, "用手机预约挂号");
    assert.ok(resA[0].match.lexical || resA[0].match.vector);
    assert.ok(resA.every((r) => r.title !== "别人家的记录"), "不能跨学习者检索");

    const recent = await recentMemory("mem-a", 2);
    assert.equal(recent.length, 2);
    assert.equal(recent[0].title, "用手机预约挂号");

    const synced = await syncMemoryFromState(
      "mem-c",
      {
        history: [{ at: "2026-12-24T04:00:00Z", lessonId: "l1", score: 0.7, grade: 3, confidence: 2 }],
        taught: [{ id: "t-1", at: "2026-12-24T05:00:00Z", title: "修自行车补胎", text: "先找漏气点再打磨贴片", completeness: 0.8, card: { steps: ["找漏气点", "贴片压紧"] } }],
        imported: [],
      },
      new Map([["l1", "第一课：用手机挂号"]]),
    );
    assert.equal(synced.indexed, 2);
    const resC = await searchMemory("mem-c", "自行车补胎", { limit: 3 });
    assert.ok(resC.some((r) => r.title === "修自行车补胎"));

    assert.equal(await clearLearnerMemory("mem-a"), true);
    assert.equal((await memoryStats("mem-a")).count, 0);
    assert.equal((await memoryStats("mem-b")).count, 1, "只清除当前学习者的记忆");
  } finally {
    if (prev === undefined) delete process.env.LINGJING_MEMORY_DIR;
    else process.env.LINGJING_MEMORY_DIR = prev;
    try { fs.rmSync(dir, { recursive: true, force: true }); } catch {}
  }
});

test("结构化输出链路：json_schema 不被支持时自动降级 json_object；教练提示可带本机记忆", async () => {
  const seen = [];
  let rejectSchema = true;
  let lastUser = "";
  const srv = http.createServer((req, res) => {
    let body = "";
    req.on("data", (c) => (body += c));
    req.on("end", () => {
      const j = JSON.parse(body || "{}");
      const fmt = j.response_format?.type || "none";
      seen.push(fmt);
      lastUser = j.messages?.[1]?.content || "";
      if (fmt === "json_schema" && rejectSchema) {
        res.writeHead(400, { "Content-Type": "application/json" });
        res.end(JSON.stringify({ error: "response_format json_schema not supported" }));
        return;
      }
      const content = JSON.stringify({ hint: "想想你刚煮饺子时为什么要等它浮起来再点凉水——水温变化对皮和馅分别意味着什么？" });
      res.writeHead(200, { "Content-Type": "application/json" });
      res.end(JSON.stringify({ choices: [{ message: { content } }], usage: { prompt_tokens: 100, completion_tokens: 30 } }));
    });
  });
  await new Promise((r) => srv.listen(0, "127.0.0.1", r));
  const port = srv.address().port;
  const envKeys = ["LINGJING_LLM_BASE_URL", "LINGJING_LLM_MODEL", "LINGJING_LLM_API_KEY", "LINGJING_LLM_USAGE_FILE"];
  const prev = Object.fromEntries(envKeys.map((k) => [k, process.env[k]]));
  const tmpUsage = path.join(os.tmpdir(), `lingjing-llm-schema-${Date.now()}.json`);
  process.env.LINGJING_LLM_BASE_URL = `http://127.0.0.1:${port}/v1`;
  process.env.LINGJING_LLM_MODEL = "mock-model";
  process.env.LINGJING_LLM_API_KEY = "test-key";
  process.env.LINGJING_LLM_USAGE_FILE = tmpUsage;
  clearLlmUsage();
  try {
    const hint = await llmCoachHint({
      lessonTitle: "包饺子",
      keyPoints: ["和面"],
      missing: ["煮到浮起来"],
      userText: "先和面再包",
      memory: [{ at: "2026-12-20T00:00:00Z", kind: "explain", title: "包饺子旧课", snippet: "上次复述时漏掉了煮饺子的步骤。" }],
    });
    assert.ok(hint?.hint.includes("浮起来"));
    assert.deepEqual(seen, ["json_schema", "json_object"], "json_schema 返回 400 后应降级到 json_object");
    assert.ok(lastUser.includes("包饺子旧课") && lastUser.includes("上次复述时漏掉了煮饺子的步骤"));

    rejectSchema = false;
    seen.length = 0;
    const hint2 = await llmCoachHint({ lessonTitle: "包饺子", userText: "先和面再包" });
    assert.ok(hint2?.hint.includes("浮起来"));
    assert.deepEqual(seen, ["json_schema"], "服务商支持时应直接使用 json_schema 约束解码");
  } finally {
    for (const k of envKeys) {
      if (prev[k] === undefined) delete process.env[k];
      else process.env[k] = prev[k];
    }
    try { fs.unlinkSync(tmpUsage); } catch {}
    await new Promise((r) => srv.close(r));
  }
});

test("数学内核：Beta 可信区间随练习次数收窄；二元熵在 0.5 处最大", () => {
  const few = masteryInterval({ bkt: { pKnown: 0.6, attempts: 1 } });
  const many = masteryInterval({ bkt: { pKnown: 0.6, attempts: 20 } });
  assert.ok(few.low < 0.6 && few.high > 0.6);
  assert.ok(many.width < few.width, "练习越多，可信区间应越窄");
  assert.ok(few.width > 0.6 && many.width < 0.5 && many.width < few.width / 2);
  assert.ok(binaryEntropy(0.5) > 0.999 && binaryEntropy(0.5) <= 1.0001);
  assert.ok(binaryEntropy(0.01) < 0.2);
  assert.ok(few.entropyBits > 0.95 && few.entropyBits <= 1);
});

test("数学内核：Brier 校准识别高估、趋势回归与总体报告接入", () => {
  const over = Array.from({ length: 4 }, (_, i) => ({
    at: new Date(NOW.getTime() + i * 1000).toISOString(),
    lessonId: "01-guahao",
    score: 0.3,
    grade: 1,
    confidence: 3,
  }));
  const r = calibrationReport(over);
  assert.equal(r.n, 4);
  assert.ok(Math.abs(r.brier - 0.723) < 0.002, `brier=${r.brier}`);
  assert.ok(r.bias > 0.8, "自评很有把握但没讲明白，bias 应为正");
  assert.equal(r.label, "容易高估自己");
  const b3 = r.buckets.find((b) => b.confidence === 3);
  assert.equal(b3.count, 4);
  assert.equal(b3.predicted, CONFIDENCE_PROB[3]);
  assert.equal(b3.passRate, 0);

  // 传授记录和 grade=0 不进入校准样本
  assert.equal(calibrationReport([{ kind: "teach", score: 1, confidence: 3 }]).n, 0);
  assert.equal(calibrationReport([{ lessonId: "x", score: 0, grade: 0, confidence: 2 }]).n, 0);

  // 最小二乘趋势
  assert.ok(Math.abs(linearSlope([0.2, 0.5, 0.8]) - 0.3) < 1e-9);
  assert.ok(Math.abs(linearSlope([0.8, 0.5, 0.2]) + 0.3) < 1e-9);
  assert.equal(linearSlope([0.5]), null);
  const up = calibrationReport([
    { lessonId: "a", score: 0.2, grade: 1, confidence: 1 },
    { lessonId: "a", score: 0.5, grade: 2, confidence: 2 },
    { lessonId: "a", score: 0.8, grade: 4, confidence: 2 },
  ]);
  assert.equal(up.trend.label, "上升");
  assert.ok(up.trend.slope > 0.25);

  // 接入 overallReport：每课带可信区间、记忆保持率，总报告带 calibration
  const lessons = loadContent();
  const state = newState("math-learner");
  const lesson = lessons[0];
  const full = lesson.keyPoints.map((k) => k.text).join("；") + "。先做这个，然后做那个，最后确认。";
  submitExplanation(state, lesson, full, 2, NOW);
  const all = overallReport(state, lessons, NOW);
  assert.equal(all.calibration.n, 1);
  assert.ok(all.averageRecall >= 0 && all.averageRecall <= 1);
  const skill = all.skills[0];
  assert.ok(skill.masteryInterval && skill.masteryInterval.low <= skill.mastery);
  assert.ok(skill.masteryInterval.high >= skill.mastery);
  assert.ok(skill.recall > 0.9, "刚讲完的课记忆保持率应接近 1");
});

test("技能库种子：首个技能「人工智能简单了解入门」随仓库分发、简洁可学且不覆盖后续版本", () => {
  const seed = loadSeedLibrary();
  const entry = seed.skills["人工智能简单了解入门"];
  assert.ok(entry, "种子里应有首个技能");
  assert.equal(entry.title, "人工智能简单了解入门");
  assert.equal(entry.pinned, true);
  assert.equal(entry.version, 1);
  assert.equal(entry.card.steps.length, 5, "步骤控制在 5 条");
  assert.equal(entry.card.pitfalls.length, 3, "避坑控制在 3 条");
  for (const s of entry.card.steps) assert.ok(s.length <= 60, `步骤太长：${s.length}`);
  for (const p of entry.card.pitfalls) assert.ok(p.length <= 50, `避坑太长：${p.length}`);
  assert.ok(entry.card.oneLine.length <= 60, "一句话介绍要短");
  assert.ok(entry.card.example.length <= 140, "例子要短");
  const cleaned = cleanCard(entry.card);
  assert.equal(cleaned.steps.length, 5, "清洗规则不应误删任何步骤");
  assert.equal(cleaned.pitfalls.length, 3, "清洗规则不应误删任何避坑");

  const lib = emptyLibrary();
  applyLibrarySeed(lib);
  assert.equal(lib.skills["人工智能简单了解入门"].version, 1);
  // 其他人后来把它改到 v3，再加载种子不能把内容还原
  lib.skills["人工智能简单了解入门"].version = 3;
  lib.skills["人工智能简单了解入门"].card.steps.push("后来大家补上的一条新步骤");
  applyLibrarySeed(lib);
  assert.equal(lib.skills["人工智能简单了解入门"].version, 3);
  assert.equal(lib.skills["人工智能简单了解入门"].card.steps.length, 6);

  // 即使别的技能更新时间更晚，首个技能仍排在列表最前
  lib.skills["别的技能"] = { key: "别的技能", title: "别的技能", updatedAt: "2099-01-01T00:00:00.000Z", card: { steps: [] } };
  const list = libraryList(lib);
  assert.equal(list[0].title, "人工智能简单了解入门");
  assert.equal(list[0].pinned, true);

  const lessons = libraryLessons(lib);
  const intro = lessons.find((l) => l.title === "人工智能简单了解入门");
  assert.ok(intro, "技能库种子应能转成可学习的微课");
  assert.ok(intro.keyPoints.length >= 6);
  assert.ok(intro.teach.some((t) => t.h.includes("一句话")));
});

test("技能库种子：第 2 个技能「Python编程入门」整理自 30 课手册并排在首个技能之后", () => {
  const seed = loadSeedLibrary();
  const entry = seed.skills["Python编程入门"];
  assert.ok(entry, "种子里应有第 2 个技能");
  assert.equal(entry.title, "Python编程入门");
  assert.equal(entry.pinned, true);
  assert.equal(entry.pinOrder, 2);
  assert.equal(entry.pinLabel, "第 2 个技能");
  assert.equal(entry.version, 1);
  assert.ok(entry.history[0].note.includes("第 1–30 课"), "应注明整理自 30 课手册");
  assert.equal(entry.card.steps.length, 5, "步骤控制在 5 条");
  assert.equal(entry.card.pitfalls.length, 3, "避坑控制在 3 条");
  for (const s of entry.card.steps) assert.ok(s.length <= 60, `步骤太长：${s.length}`);
  for (const p of entry.card.pitfalls) assert.ok(p.length <= 50, `避坑太长：${p.length}`);
  assert.ok(entry.card.oneLine.length <= 60, "一句话介绍要短");
  assert.ok(entry.card.example.length <= 140, "例子要短");
  const cleaned = cleanCard(entry.card);
  assert.equal(cleaned.steps.length, 5, "清洗规则不应误删 Python 步骤");
  assert.equal(cleaned.pitfalls.length, 3, "清洗规则不应误删 Python 避坑");

  const lib = emptyLibrary();
  applyLibrarySeed(lib);
  assert.equal(lib.skills["Python编程入门"].version, 1);
  // 别人后来把它改到 v2，再加载种子不能覆盖
  lib.skills["Python编程入门"].version = 2;
  applyLibrarySeed(lib);
  assert.equal(lib.skills["Python编程入门"].version, 2);

  const list = libraryList(lib);
  assert.equal(list[0].title, "人工智能简单了解入门");
  assert.equal(list[0].pinLabel, "首个技能");
  assert.equal(list[1].title, "Python编程入门");
  assert.equal(list[1].pinLabel, "第 2 个技能");

  const lessons = libraryLessons(lib);
  const py = lessons.find((l) => l.title === "Python编程入门");
  assert.ok(py, "Python 技能应能转成可学习的微课");
  assert.ok(py.keyPoints.length >= 6);
  assert.ok(py.teach.some((t) => t.h.includes("一句话")));
});
