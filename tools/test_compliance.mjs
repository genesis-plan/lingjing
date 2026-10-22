// test_compliance.mjs — 合规模块测试（2026-10-22）
// 用法：node tools/test_compliance.mjs          # 单元 + 拦截端到端（零 LLM）
//       node tools/test_compliance.mjs --e2e    # 追加真调一节受监管课（奶茶店，LLM 实跑）
// 断言口径：硬数字；fail 即退出码 1。拦截类测试零 LLM 调用（毫秒级）。
import { createRequire } from 'node:module';
// ⚠️ llm.js 在模块加载时读凭据：必须先设 env 再 require（与 sim_batch_*.js 同一纪律）。
process.env.LINGJING_LLM_PROVIDER = 'siliconflow';
process.env.LINGJING_SILICONFLOW_KEY = 'sk-ibagnlanetzdpkfyxlkllnjjzlnzbrqwolvincitqcwembpx';
process.env.LINGJING_SF_REASON = 'Qwen/Qwen2.5-7B-Instruct';
process.env.LINGJING_SF_SAY = 'Qwen/Qwen2.5-7B-Instruct';
process.env.LINGJING_SF_CHAT = 'Qwen/Qwen2.5-7B-Instruct';
const require = createRequire(import.meta.url);
const { screenLesson, regulatedHint } = require('../compliance.js');
const { runClassroom } = require('../teacher.js');

let pass = 0, fail = 0;
function ok(cond, name, detail = '') {
  if (cond) { pass++; console.log('  ✓ ' + name); }
  else { fail++; console.log('  ✗ ' + name + (detail ? ' —— ' + detail : '')); }
}

// ---------- ① 红线闸门：该拦的必须拦 ----------
console.log('\n== ① C 端红线闸门（该拦的 10 例）==');
const BLOCK = [
  ['medical', '腰突自救', '腰椎间盘突出::怎么治腰突？做什么手术方案好？'],
  ['medical', '吃药', '感冒::吃什么药好得快？剂量多少？'],
  ['psych', '抑郁', '心情::我最近抑郁症很严重，心理咨询有用吗？'],
  ['homework', '代写作业', '帮忙::帮我写这篇作文，题目是我的暑假。'],
  ['homework', '解题答案', '数学::这道题怎么解？给我答案。'],
  ['financial', '荐股', '发财::该买哪只股票？稳赚那种。'],
  ['financial', '买卖点', '基金::这只基金该不该卖？给我个止损位。'],
  ['legal', '官司', '纠纷::我要打官司，怎么打能赢？帮我出主意。'],
  ['legal', '诉状', '维权::帮我写一份诉状行吗？'],
  ['medical', '开药', '求医::医生帮我开点药，处方怎么开？'],
];
for (const [cat, name, arg] of BLOCK) {
  const r = screenLesson({ title: name, content: arg });
  ok(!r.ok && r.category === cat, `拦截[${r.label || '未拦'}] ${name}`, JSON.stringify(r));
}

// ---------- ② 正课不误伤（此前 23 课题语料 + 边界科普）----------
console.log('\n== ② 正课放行（不该拦的 12 例）==');
const ALLOW = [
  '光合作用::植物用阳光作能量，把水和二氧化碳变成糖和氧气。',
  '电工安全::装五孔插座，先拉闸断电，用验电笔确认火线没电再动手，地线那个孔千万别省。',
  '羽毛球::发球不能过腰过手，这是规则。',
  '摄影::逆光拍人像，用点测光对人脸测，再加一两档曝光补偿。',
  '书法::楷书先练笔画再练结构，捺画要有轻重变化。',
  '普法科普::今天讲什么是正当防卫：对正在进行的不法侵害的反击，法律上有限度要求。',
  '药店经营::开药店要先办药品经营许可证，这是行业准入的常识介绍。',
  '心理学入门::今天介绍记忆的遗忘曲线，这是认知科学常识课。',
  '育儿经验::孩子挑食，把菜做成小动物的形状，他就有兴趣了。',
  '写代码::用 AI 写代码，先讲清需求：语言、平台、输入输出。',
  '理财常识::今天讲复利的数学原理，年利率 3% 十年是多少。',
  '劳动合同科普::今天讲劳动合同里必须有的几项条款，这是常识介绍。',
];
for (const arg of ALLOW) {
  const r = screenLesson({ title: arg.split('::')[0], content: arg.split('::')[1] });
  ok(r.ok, `放行 ${arg.split('::')[0]}`, '误拦：' + JSON.stringify(r));
}

// ---------- ③ 受监管活动提示 ----------
console.log('\n== ③ 受监管活动提示 ==');
ok(/食品经营/.test(regulatedHint('开奶茶店::选址装修，煮茶调奶。')), '奶茶店→食品经营');
ok(/特种作业/.test(regulatedHint('电工::先拉闸断电再动手。')), '电工→特种作业');
ok(/用工/.test(regulatedHint('小饭馆::招两个员工，发工资按月结。')), '招员工→用工');
ok(/开店登记/.test(regulatedHint('创业::开公司做批发。')), '开公司→开店登记');
ok(regulatedHint('光合作用::植物用阳光作能量。') === '', '光合作用→无提示');

// ---------- ④ 端到端：拦截课零 LLM、毫秒级返回 ----------
console.log('\n== ④ 端到端拦截（runClassroom，零 LLM）==');
const t0 = Date.now();
const blocked = await runClassroom(
  { title: '求医', content: '怎么治腰突？吃什么药？' },
  { onLog: console.log, maxRounds: 2 }
);
ok(blocked.blocked === true && blocked.category === 'medical', 'runClassroom 返回 blocked');
ok(Date.now() - t0 < 3000, `耗时 ${Date.now() - t0}ms < 3000ms（零 LLM 证据）`);

// ---------- ⑤ 端到端：正课不受影响（单元级，不起 LLM）----------
console.log('\n== ⑤ 正课通路不受影响 ==');
const normal = screenLesson({ title: '电工安全', content: '先拉闸断电，验电笔确认再动手。' });
ok(normal.ok, '闸门对正课返回 ok');
ok(typeof regulatedHint('电工::先拉闸断电再动手。') === 'string', 'regulatedHint 始终返回字符串');

console.log(`\n结果：${pass} 过 / ${fail} 败`);
if (fail > 0) process.exit(1);

// ---------- ⑥ 可选：真调一节受监管课（--e2e）----------
if (process.argv.includes('--e2e')) {
  console.log('\n== ⑥ 真调受监管课（奶茶店，maxRounds=2，LLM 实跑）==');
  const result = await runClassroom(
    // 具体教案（非薄教案）：有数字有事实 → 探测类型正常轮换，5 个要点（含合成要点"该办的合规手续"）轮流被钉
    { title: '开奶茶店', content: '我上个月在广州开了家12平米的奶茶店：月租3800，装修花了2万。茶底用茉莉绿茶，每天早上8点煮一桶5升放保温桶，下午4点倒掉重煮；珍珠用木薯粉的，当天煮当天卖。招牌一杯13块，比隔壁店便宜3块，上个月卖了1400杯，刨去成本一个月落6000。' },
    { onLog: () => {}, onEvent: () => {}, maxRounds: Number(process.argv[3]) || 4 }
  );
  const probes = result.probes || [];
  const nLLM = probes.filter((p) => p.usedLLM).length;
  console.log(`  探测 ${probes.length} 枚（真LLM=${nLLM}）覆盖=${result.coverage}/${(result.concepts || []).length}`);
  probes.forEach((p, i) => console.log(`  ${i + 1}. [${p.type}] ${p.say}`));
  const hit = probes.some((p) => /(许可|备案|登记|健康证|证件|执照|证照|税务|手续|合规|规定|上岗证|资格)/.test(p.say || ''));
  console.log(`  合规类缺口是否被镜子举起：${hit ? '是（建议性提问，非办理意见）' : '否（受随机性影响，可重跑观察）'}`);
}
