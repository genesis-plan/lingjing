// 灵境·课室 挑战模式 —— 判定引擎回归（node 直接跑，不开浏览器）
// 运行： node tools/test_judge_engine.mjs
// 为什么必须有：挑战模式的胜负全押在 judge() 上。它判错了游戏就是黑的，而且**不会报错**。
import { judge, wantOf, RULES } from '../public/judge.js';

const cases = [
  // [探测类型, 玩家回答, 期望过关, 说明]
  ['example', '去年冬天我在菜市场买排骨，老板说二十八块一斤，我掏五十他找回二十二', true, '实例＋数字＋场景 → 过'],
  ['example', '举个例子就知道了', false, '光说「举个例子」没有事 → 不过'],
  ['example', '这个道理很深，要好好体会', false, '纯口号 → 不过'],
  ['example', '我妈在家里做红烧肉，先炒糖色再下肉', true, '具名关系＋场景＋步骤 → 过'],
  ['example', '学ale挺有用的', false, '短＋无具体 → 不过'],
  ['example', '', false, '一个字没说 → 不过'],
  ['counter', '上回听人说这事，反着来的例子我也碰到过：摊主说赔三倍', true, '反例也是实例 → 过'],

  ['bound', '如果超过一百块就不划算，除非是老顾客', true, '条件句＋除非 → 过'],
  ['bound', '只有在晴天照到光的时候才有效', true, '「只有在…才…」→ 过（踩过一次漏判）'],
  ['bound', '至少得三天才行', true, '下限 → 过'],
  ['bound', '不一定都成立', true, '否定限定（6 字短句）→ 过（踩过一次被长度门槛误杀）'],
  ['bound', '这个东西很有用，大家都能用', false, '无界线 → 不过'],
  ['bound', '大概差不多吧', false, '含糊 → 不过'],

  ['mechanism', '说白了，就是先弄懂再动手，就像学骑自行车，说再多不如摔一跤', true, '结论＋类比＋小事 → 过'],
  ['mechanism', '就像我外婆做的那个汤，一看就懂', true, '类比＋具体小事 → 过'],
  ['mechanism', '这个问题具有重要的现实意义与理论价值', false, '书面套话 → 不过'],
  ['mechanism', '本质上是一种结构性范式转换', false, '全是术语 → 不过'],
  ['apply', '先买菜再做饭', true, '步骤＋动作 → 过'],
  ['apply', '它本质上是认知框架的重构', false, '术语堆砌 → 不过'],
  ['land', '这话听着对，可你没说它到底指什么', false, '反问不是「讲」→ 不过'],
  ['land', '我说的是上回买菜那件事，老板多找了我两块钱', true, '落地＝拿具体事说明白 → 过'],

  ['distinct', '跟别的不一样的地方在于：它是活的，会变', true, '差别说清了 → 过'],
  ['distinct', '反正就是不一样', false, '空话 → 不过'],
];

let fail = 0;
console.log(`【判定引擎用例】（${cases.length} 条）`);
for (const [type, text, want, why] of cases) {
  const r = judge(text, type);
  const good = r.ok === want;
  if (!good) fail++;
  console.log(`  ${good ? '✅' : '❌'} [${type}] ${why}`);
  if (!good) console.log(`       实际 ok=${r.ok} · why=${r.why}`);
}

console.log('\n【关卡映射：七类探测 → 三种讲法】');
const map = {};
let mfail = 0;
for (const t of ['counter', 'bound', 'example', 'distinct', 'mechanism', 'apply', 'land']) {
  const w = wantOf(t);
  if (!w || !w.act || !w.label) { mfail++; console.log('  ❌ ' + t + ' 没有对应讲法'); continue; }
  (map[w.act] = map[w.act] || []).push(t);
}
for (const [act, list] of Object.entries(map)) {
  console.log(`  ✅ ${act} ← ${list.join(' / ')}`);
}
if (Object.keys(map).length !== 3) { mfail++; console.log('  ❌ 三种讲法应各自覆盖到探测类型'); }

console.log('\n【判据不能写死课题词】');
const joined = JSON.stringify(RULES) + Object.values(RULES).flat().map(String).join('');
const bad = ['思维', '解题', '方程', '函数'].filter((w) => joined.includes(w));
if (bad.length) { mfail++; console.log('  ❌ 规则里写死了课题词：' + bad.join('/')); }
else console.log('  ✅ 规则对任何课题中立');

console.log('\n【确定性：同输入必同输出（不许随机）】');
const a = judge('如果超过一百块就不划算，除非是老顾客', 'bound');
const b = judge('如果超过一百块就不划算，除非是老顾客', 'bound');
if (JSON.stringify(a) === JSON.stringify(b)) console.log('  ✅ 两次判定完全一致');
else { mfail++; console.log('  ❌ 判定不确定'); }

console.log(fail + mfail ? `\n❌ ${fail + mfail} 项失败` : '\n全部通过 ✅');
process.exit(fail + mfail ? 1 : 0);