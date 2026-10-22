// 灵境·课室 —— 挑战模式的判定引擎（挑战模式 = 讲台条上的一个入口）
//
// 为什么它存在：课室本来就是「镜子逼你讲透」。挑战模式不重做课室、不重做学生，
// 只在**你回话的那一刻**加一层确定性判定——这一手到底算不算「讲清了」。
//
// ⚠️ 三条纪律（都踩过坑）：
//   ① 纯确定性：正则 + 长度，**不调模型、不联网、不随机**。判据必须可复现、可回归。
//   ② 不打「好不好」的分数，只判「有没有讲清这一类」——那是事实，不是评价。
//   ③ 量词类规则必须跟数字（「这个道理」里的「个」不算具体的事；踩过一次）。
//   ④ 条件句必须收齐「只要/只有/唯有/一旦/要是」——漏了「只有在…才…」会被误判成无界线。

const RULES = {
  // 具体：数字 / 时间 / 具名关系 / 生活场景 / 带数量的量词
  concrete: [
    /\d/,
    // ⚠️「上回／上次／那回／有一回」是口语里最高频的时间指向，别漏
    //    （漏了会被判成"没有一件能看见的事"——用例 '上回听人说…摊主说赔三倍' 打出来的）。
    /昨天|前天|上周|上次|上回|那回|有一回|刚才|那天|今年|去年|前几天|当年|那天夜里/,
    /我妈|我爸|儿子|女儿|同事|邻居|老师|客人|老板|客户|徒弟|摊主|掌柜/,
    /菜市场|超市|路边|店里|教室|办公室|车间|医院|地铁|饭桌|厨房|操场/,
    /找我|找零|买菜|买肉|付钱|付款|排队|开会|接电话|发货|搬|修|煮|炒|炖|写代码|接单/,
    // 量词必须跟数字，否则「这个道理」「一次机会」里的「个/次」会被误当成「具体的事」。
    /(\d|[一二三四五六七八九十百千万两]+)\s*(块|元|角|分|个|只|次|米|斤|页|遍|天|小时|分钟|道|单|倍|成|份|条|张|件|台|套)/,
  ],
  // 边界：条件句式 / 界限 / 否定限定
  bound: [
    /(只要|只有|唯有|一旦|要是|如果).{0,14}(就|才|便|就再|就不|那)/,
    /超过|不到|少于|多于|至少|至多|上限|下限|范围|界限|边界|临界|例外|除外|除非/,
    /不是所有|不一定|未必|不一定都|只对|仅当|前提是|条件是|得看|要看/,
    /(大|小|多|少|高|低|快|慢|新|旧|满|空).{0,6}(才|就|就再|就不)/,
  ],
  // 人话：结论 → 类比 → 落到小事 / 有步骤 / 说清了差别
  plain: [
    /就像|好比|好像|相当于|打个比方|也就是说|换句话说|说白了|简单讲|其实就是|就好比/,
    /因为|所以|因此|于是|结果是|才能|就得|先得|其实/,
    /\d/,
    /(先|第一步|然后|接着|最后|再把|先看|先想)/,
    // ⚠️ 区分句式必须**带对照物**才算数：「跟别的不一样」是有效区分，
    //    「反正就是不一样」是空话（用例打出来的）。所以只认带参照/定位的写法。
    /跟.{1,8}(不一样|不同)|和.{1,8}(不一样|不同)|区别在于|差别在于|差别就在|不同的地方在|另一个说法|老是混|分不清/,
  ],
  // 口号：只有立场，没有能验的东西
  slogan: [
    /^(就是|其实本质上?|归根结底|说到底|反正)/,
    /很重要|很有意义|很有价值|要坚持|必须要|很关键|习惯了就好|贵在坚持|多练习就好了/,
  ],
};

const rx = (list, s) => list.some((r) => r.test(s));
const zhLen = (s) => (String(s || '').match(/[\u4e00-\u9fa5]/g) || []).length;

// 每一关要什么讲法。key 与探测类型一一对应（探测类型见 teaching.js PROBE_TYPES）。
const WANT = {
  example: { act: 'example', label: '讲一件你真见过的事', hint: '谁、在哪儿、什么时候、多少钱、结果如何' },
  counter: { act: 'example', label: '讲一件真见过的事', hint: '举一个反着来的真事——传闻出去过没有' },
  bound: { act: 'bound', label: '讲清楚什么情况下不成立', hint: '只要…就…／除非…／超过…就不…' },
  mechanism: { act: 'plain', label: '换个说法讲人话', hint: '先说结论，再说「就像…」，落到一件小事上' },
  distinct: { act: 'plain', label: '换个说法讲人话', hint: '它跟另一个说法差在哪？用一句话说清差别' },
  apply: { act: 'plain', label: '换个说法讲人话', hint: '换个条件还成立吗？把它落到一件真事上' },
  land: { act: 'example', label: '拿一件具体的事说明白', hint: '这话到底什么意思？拿一件真发生过的事说清楚' },
};
const wantOf = (probeType) => WANT[probeType] || WANT.mechanism;

/**
 * judge(text, probeType) → { ok, why, act, label }
 * 只判「这一关要求的讲法给到了没有」，不打总分、不评价好坏。
 * text 为空或过短 = 你没讲（不是「讲得差」）。
 */
function judge(text, probeType) {
  const w = wantOf(probeType);
  const s = String(text || '').trim();
  const L = zhLen(s);
  if (!s) return { ok: false, act: w.act, label: w.label, why: '你这次没回话——学生自己再想想。' };
  // 长度门槛只挡「没讲」，不挡「讲得短」：「不一定都成立」6 个字是有效边界（踩过一次）。
  if (L < 5) return { ok: false, act: w.act, label: w.label, why: `只有 ${L} 个字，太短了，这不算「讲」。` };

  const hasSlogan = rx(RULES.slogan, s);
  const hasC = rx(RULES.concrete, s), hasB = rx(RULES.bound, s), hasP = rx(RULES.plain, s);

  // 满嘴立场：无论哪一关都判不过（但只要夹带了能验的东西，就不误杀）
  if (hasSlogan && !hasC && !hasB && !hasP) {
    return { ok: false, act: w.act, label: w.label, why: '听着像口号，但里面没有能验的东西。' };
  }

  if (w.act === 'example') {
    if (hasC) return { ok: true, act: w.act, label: w.label, why: '有具体的事、有数字或场景——过关。' };
    return { ok: false, act: w.act, label: w.label, why: '你讲的还是道理，没有一件能看见的事。', hint: w.hint };
  }
  if (w.act === 'bound') {
    if (hasB) return { ok: true, act: w.act, label: w.label, why: '界线给出来了，这就可验了——过关。' };
    return { ok: false, act: w.act, label: w.label, why: '你没说它什么时候不成立，界线缺失。', hint: w.hint };
  }
  if (hasP && hasC) return { ok: true, act: w.act, label: w.label, why: '结论 + 比喻 + 小事，他跟上了——过关。' };
  if (hasP) return { ok: true, act: w.act, label: w.label, why: '勉强跟上了，但没落到具体事上。', hint: w.hint };
  return { ok: false, act: w.act, label: w.label, why: '你只是换了个说法，没让人真的听懂。', hint: w.hint };
}

export { judge, wantOf, RULES };
if (typeof window !== 'undefined') window.__LJ_JUDGE = { judge, wantOf, RULES };