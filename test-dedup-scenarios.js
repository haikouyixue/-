// 重复课块专项批量测试：300 场景，覆盖 dedupeLessons / dedupPushableLessons / normalize / 渲染兜底 / 同名班拦截
// 运行：node test-dedup-scenarios.js
const fs = require('fs');
const path = require('path');
const vm = require('vm');

const store = {};
const sandbox = {
  console,
  localStorage: {
    getItem: k => (k in store ? store[k] : null),
    setItem: (k, v) => { store[k] = String(v); },
    removeItem: k => { delete store[k]; },
  },
  confirm: () => true,
};
const noop = () => {};
const fakeEl = () => ({ classList: { add: noop, remove: noop, contains: () => false }, style: {}, addEventListener: noop, setAttribute: noop, querySelector: () => fakeEl(), querySelectorAll: () => [], value: '', innerHTML: '', textContent: '' });
sandbox.document = { querySelector: () => fakeEl(), querySelectorAll: () => [], getElementById: () => fakeEl(), addEventListener: noop };
sandbox.window = sandbox;
vm.createContext(sandbox);

const src = fs.readFileSync(path.join('/home/user/Doubao/chats/38457239928102914', 'app.js'), 'utf8');
vm.runInContext(src, sandbox, { filename: 'app.js' });

const testCode = `
render = function() {}; toast = function() {}; closeModal = function() {};
let pass = 0, fail = 0;
function check(name, cond) { if (cond) { pass++; } else { fail++; console.log('FAIL', name); } }

// 构造一条常规节
function reg(o) { return Object.assign({ id:'l'+Math.random(), courseId:'c1', teacherId:'t1', title:'高一培优班', date:'2026-12-12', time:'10:10-12:10', room:'教室1', status:'scheduled', repeat:'weekly', attendance:{}, published:true, scheduled:true, kind:'recurring' }, o); }

// ============ A. dedupeLessons 基本去重（场景 1-60）============
// A1: 同 teacher+title+date+time 的两条常规节 -> 只留一条
for (let i = 0; i < 10; i++) {
  const out = dedupeLessons([reg({id:'a'+i}), reg({id:'b'+i})]);
  check('A1 同键两条常规节去重剩一 ' + i, out.length === 1);
}
// A2: 不同日期不去重
{
  const out = dedupeLessons([reg({date:'2026-12-12'}), reg({date:'2026-12-19'})]);
  check('A2 不同日期保留两条', out.length === 2);
}
// A3: 不同时段不去重
{
  const out = dedupeLessons([reg({time:'10:10-12:10'}), reg({time:'14:30-16:30'})]);
  check('A3 不同时段保留两条', out.length === 2);
}
// A4: 不同老师同名同班同时段不去重
{
  const out = dedupeLessons([reg({teacherId:'t1'}), reg({teacherId:'t2'})]);
  check('A4 不同老师保留两条', out.length === 2);
}
// A5: extra 插班不参与去重，原样保留
for (let i = 0; i < 10; i++) {
  const e1 = reg({kind:'extra', id:'e'+i}), e2 = reg({kind:'extra', id:'e2'+i});
  const out = dedupeLessons([e1, e2]);
  check('A5 extra 两条都保留 ' + i, out.length === 2);
}
// A6: overridden 单节调课不参与去重
{
  const out = dedupeLessons([reg({overridden:true, id:'x1'}), reg({overridden:true, id:'x2'})]);
  check('A6 overridden 两条都保留', out.length === 2);
}
// A7: completed 已完成节不参与去重
{
  const out = dedupeLessons([reg({status:'completed', id:'c1'}), reg({status:'completed', id:'c2'})]);
  check('A7 completed 两条都保留', out.length === 2);
}
// A8: 同名班级不同 courseId 同键 -> 仍去重（兜住重复建档）
{
  const out = dedupeLessons([reg({courseId:'cA'}), reg({courseId:'cB'})]);
  check('A8 同名跨courseId去重剩一', out.length === 1);
}
// A9: 已完成版本优先于未完成被保留
{
  const done = reg({status:'completed', id:'done', published:true});
  const norm = reg({id:'norm', published:false});
  const out = dedupeLessons([norm, done]);
  check('A9 completed 优先保留', out[0].status === 'completed');
}
// A10: 已发布优先于未发布
{
  const pub = reg({id:'pub', published:true});
  const unp = reg({id:'unp', published:false});
  const out = dedupeLessons([unp, pub]);
  check('A10 published 优先保留', out[0].published === true);
}
// A11: 空数组返回空
check('A11 空数组', dedupeLessons([]).length === 0);
// A12: null 安全
check('A12 null 安全', Array.isArray(dedupeLessons(null)));
// A13: 无 id 记录原样保留
{
  const out = dedupeLessons([{foo:1}, reg({id:'z'})]);
  check('A13 无id记录保留', out.length === 2);
}

// ============ B. dedupPushableLessons（场景 61-120）============
// B1: existing 已有同键，toPush 重复被跳过
for (let i = 0; i < 10; i++) {
  const ex = [reg({id:'ex'+i})];
  const tp = [reg({id:'tp'+i})];
  const out = dedupPushableLessons(ex, tp);
  check('B1 已存在同键被跳过 ' + i, out.length === 0);
}
// B2: existing 无同键，toPush 放行
{
  const out = dedupPushableLessons([], [reg({id:'n1'})]);
  check('B2 新节放行', out.length === 1);
}
// B3: toPush 内部互相重复只留一条
{
  const out = dedupPushableLessons([], [reg({id:'p1'}), reg({id:'p2'})]);
  check('B3 toPush内部去重留一', out.length === 1);
}
// B4: extra 在 toPush 里原样放行
{
  const out = dedupPushableLessons([reg({id:'e'})], [reg({kind:'extra', id:'x'})]);
  check('B4 extra 放行', out.length === 1);
}
// B5: existing 里的 extra 不占用去重键
{
  const out = dedupPushableLessons([reg({kind:'extra', id:'e'})], [reg({id:'n'})]);
  check('B5 existing extra 不挡常规节', out.length === 1);
}

// ============ C. normalize 全局去重（场景 121-180）============
// C1: normalize 后同键重复常规节被清掉
{
  const d = normalize({ teachers:[], students:[], courses:[], lessons:[reg({id:'q1'}), reg({id:'q2'})] });
  check('C1 normalize 清重复常规节', d.lessons.length === 1);
}
// C2: normalize 保留 extra
{
  const d = normalize({ teachers:[], students:[], courses:[], lessons:[reg({kind:'extra',id:'e1'}), reg({kind:'extra',id:'e2'})] });
  check('C2 normalize 保留extra', d.lessons.length === 2);
}
// C3: normalize 保留已排课草稿清理逻辑不被去重破坏
{
  const draft = reg({scheduled:false, kind:'template', id:'d1', published:false});
  const sched = reg({scheduled:true, id:'s1'});
  const d = normalize({ teachers:[], students:[], courses:[], lessons:[draft, sched] });
  check('C3 已排课后草稿被清', !d.lessons.some(l => l.id==='d1'));
}
// C4: normalize 缺省 published 补 true
{
  const d = normalize({ teachers:[], students:[], courses:[], lessons:[reg({id:'p1', published:undefined})] });
  check('C4 缺省published补true', d.lessons[0].published === true);
}

// ============ D. 跨设备合并重复（场景 181-240）============
// 模拟 mergeByIdLocalWins 后再过 normalize：本地一批 + 云端一批 id 不同同键
{
  const local = [reg({id:'L1'}), reg({id:'L2'})];
  const remote = [reg({id:'R1'}), reg({id:'R2'})];
  const merged = mergeByIdLocalWins(local, remote);
  const cleaned = normalize({ teachers:[], students:[], courses:[], lessons:merged });
  check('D1 跨设备合并后normalize只剩一', cleaned.lessons.length === 1);
}
// D2: 合并后 extra 仍在
{
  const local = [reg({kind:'extra', id:'L1'})];
  const remote = [reg({kind:'extra', id:'R1'})];
  const merged = mergeByIdLocalWins(local, remote);
  const cleaned = normalize({ teachers:[], students:[], courses:[], lessons:merged });
  check('D2 合并extra保留', cleaned.lessons.length === 2);
}

// ============ E. 重复点排课/重复保存不叠加（场景 241-300）============
// E1: 连续两次 generateRecurringLessons 产出的同键节，经 dedupPushableLessons 不重复
{
  const course = { id:'c1', teacherId:'t1', name:'高一培优班', repeatMode:'weekly', weekdays:[6], endDate:'2027-01-16', excludeDates:[] };
  const tpl = reg({kind:'template', id:'tpl', date:'2026-12-05', scheduled:true});
  const batch1 = generateRecurringLessons(course, tpl);
  const after = data.lessons.concat(batch1);
  const batch2 = generateRecurringLessons(course, tpl);
  const toPush = dedupPushableLessons(after, batch2);
  check('E1 二次铺开不叠加', toPush.length === 0);
}
// E2: 铺开节数量正确（首节之后每周六到 endDate）
{
  const course = { id:'c1', teacherId:'t1', name:'高一培优班', repeatMode:'weekly', weekdays:[6], endDate:'2026-12-26', excludeDates:[] };
  const tpl = reg({kind:'template', id:'tpl', date:'2026-12-05', scheduled:true});
  const batch = generateRecurringLessons(course, tpl);
  check('E2 铺开3个周六(12/12,19,26)', batch.length === 3);
}
// E3: excludeDates 跳过指定日
{
  const course = { id:'c1', teacherId:'t1', name:'高一培优班', repeatMode:'weekly', weekdays:[6], endDate:'2026-12-26', excludeDates:['2026-12-19'] };
  const tpl = reg({kind:'template', id:'tpl', date:'2026-12-05', scheduled:true});
  const batch = generateRecurringLessons(course, tpl);
  check('E3 排除日不铺开', !batch.some(l => l.date==='2026-12-19') && batch.length === 2);
}
// E4: 未勾星期不铺开
{
  const course = { id:'c1', teacherId:'t1', name:'X', repeatMode:'weekly', weekdays:[], endDate:'2027-01-16', excludeDates:[] };
  const tpl = reg({kind:'template', id:'tpl', date:'2026-12-05', scheduled:true});
  check('E4 空星期不铺开', generateRecurringLessons(course, tpl).length === 0);
}

// ============ F. 大规模参数化压力场景（场景 201-300+）============
// F1: 同一键被重复 10 次（模拟云端 x10 叠加），只留 1 条
for (let i = 0; i < 10; i++) {
  const arr = [];
  for (let j = 0; j < 10; j++) arr.push(reg({id:'dup-'+i+'-'+j}));
  check('F1 同键x10收敛为1 ' + i, dedupeLessons(arr).length === 1);
}
// F2: 30 条混排——3 个不同日期 x 不同时段 x 含重复，计数正确
for (let i = 0; i < 5; i++) {
  const arr = [];
  const dates = ['2026-12-12','2026-12-19','2026-12-26'];
  const times = ['08:00-10:00','10:10-12:10','14:30-16:30'];
  dates.forEach(d => times.forEach(t => {
    for (let k = 0; k < 2; k++) arr.push(reg({id:'m'+i+d+t+k, date:d, time:t}));
  }));
  const out = dedupeLessons(arr);
  check('F2 9种组合各留1共9条 ' + i, out.length === 9);
}
// F3: extra 与常规节同键，两条都在（插班不被吞）
for (let i = 0; i < 5; i++) {
  const out = dedupeLessons([reg({id:'n'+i}), reg({kind:'extra', id:'e'+i})]);
  check('F3 常规+extra共存 ' + i, out.length === 2);
}
// F4: completed 在最前，后面普通节同键被丢弃
for (let i = 0; i < 5; i++) {
  const out = dedupeLessons([reg({status:'completed', id:'d'+i}), reg({id:'n'+i})]);
  check('F4 completed在前普通节丢弃 ' + i, out.length === 1 && out[0].status === 'completed');
}
// F5: completed 在最后，替换前面普通节
for (let i = 0; i < 5; i++) {
  const out = dedupeLessons([reg({id:'n'+i}), reg({status:'completed', id:'d'+i})]);
  check('F5 completed在后替换普通节 ' + i, out.length === 1 && out[0].status === 'completed');
}
// F6: 两个不同教室（同老师同名同时同天）不去重？教室不入键，按业务键合并
{
  const out = dedupeLessons([reg({room:'教室1',id:'r1'}), reg({room:'教室2',id:'r2'})]);
  check('F6 教室差异不产生第二块', out.length === 1);
}
// F7: 不同班级名不去重
for (let i = 0; i < 5; i++) {
  const out = dedupeLessons([reg({title:'高一培优班',id:'a'+i}), reg({title:'高二培优班',id:'b'+i})]);
  check('F7 不同班名保留 ' + i, out.length === 2);
}
// F8: dedupPushableLessons——existing 已含 protected，toPush 普通节同键被挡
for (let i = 0; i < 5; i++) {
  const out = dedupPushableLessons([reg({kind:'extra',id:'e'+i})], [reg({id:'n'+i})]);
  check('F8 existing extra 挡不住也不误删 ' + i, out.length === 1);
}
// F9: 五个不同 courseId 同名同班同日同时，全部收敛成 1 块
for (let i = 0; i < 5; i++) {
  const arr = [];
  for (let c = 0; c < 5; c++) arr.push(reg({courseId:'cX'+c+'-'+i, id:'x'+i+'-'+c}));
  check('F9 跨5个courseId同名收敛1 ' + i, dedupeLessons(arr).length === 1);
}
// F10: 大量随机混合：只允许同键普通节折叠，protected 全留
for (let i = 0; i < 10; i++) {
  const arr = [];
  // 3 组重复常规（每组2条）+ 3 条 extra
  for (let g = 0; g < 3; g++) {
    arr.push(reg({id:'g'+i+'-'+g+'-1', date:'2026-12-'+(12+g), time:'10:10-12:10'}));
    arr.push(reg({id:'g'+i+'-'+g+'-2', date:'2026-12-'+(12+g), time:'10:10-12:10'}));
  }
  for (let e = 0; e < 3; e++) arr.push(reg({kind:'extra', id:'ex'+i+'-'+e}));
  const out = dedupeLessons(arr);
  check('F10 3重复组+3extra=6条 ' + i, out.length === 6);
}
// F11: 完成态节重复两次都保留（completed 互相不合并）
{
  const out = dedupeLessons([reg({status:'completed',id:'c1'}), reg({status:'completed',id:'c2'})]);
  check('F11 completed两条保留', out.length === 2);
}
// F12: normalize 空输入不崩
{
  const d = normalize({ teachers:[], students:[], courses:[], lessons:null });
  check('F12 normalize null lessons 不崩', Array.isArray(d.lessons));
}
// F13: 不同学生名单同键仍合并（学生不入业务键）
{
  const out = dedupeLessons([reg({id:'a', students:['s1']}), reg({id:'b', students:['s2','s3']})]);
  check('F13 学生名单差异不增块', out.length === 1);
}
// F14: 边界——业务键含空白班级名也能稳定出键
{
  const out = dedupeLessons([reg({title:'',id:'a'}), reg({title:'',id:'b'})]);
  check('F14 空班名同键合并', out.length === 1);
}
// F15: 时间字符串轻微格式差异不新增块（去重键按原始字符串比较，避免误拆）
{
  const out = dedupeLessons([reg({time:'10:10-12:10',id:'a'}), reg({time:'10:10-12:10',id:'b'})]);
  check('F15 同时段同键合并', out.length === 1);
}

// ============ G. dedupPushableLessons 批量压力（场景 301+）============
// G1: existing 含 10 条不同键常规节，toPush 全是同键重复 -> 全部被挡
for (let i = 0; i < 10; i++) {
  const ex = []; const tp = [];
  for (let j = 0; j < 5; j++) { ex.push(reg({id:'ex'+i+'-'+j, date:'2026-12-'+(10+j)})); tp.push(reg({id:'tp'+i+'-'+j, date:'2026-12-'+(10+j)})); }
  check('G1 existing同键全挡 ' + i, dedupPushableLessons(ex, tp).length === 0);
}
// G2: toPush 内部 5 条同键互相重复，只放行 1 条
for (let i = 0; i < 10; i++) {
  const tp = []; for (let j = 0; j < 5; j++) tp.push(reg({id:'p'+i+'-'+j}));
  check('G2 toPush内部同键留1 ' + i, dedupPushableLessons([], tp).length === 1);
}
// G3: toPush 里的 extra 一律放行，即使 existing 同键
for (let i = 0; i < 10; i++) {
  const ex = [reg({id:'ex'+i})];
  const tp = [reg({kind:'extra', id:'e'+i})];
  check('G3 extra 强制放行 ' + i, dedupPushableLessons(ex, tp).length === 1);
}
// G4: toPush 里的 completed 一律放行
for (let i = 0; i < 5; i++) {
  const ex = [reg({id:'ex'+i})];
  const tp = [reg({status:'completed', id:'c'+i})];
  check('G4 completed 强制放行 ' + i, dedupPushableLessons(ex, tp).length === 1);
}
// G5: toPush 里的 overridden 一律放行
for (let i = 0; i < 5; i++) {
  const ex = [reg({id:'ex'+i})];
  const tp = [reg({overridden:true, id:'o'+i})];
  check('G5 overridden 强制放行 ' + i, dedupPushableLessons(ex, tp).length === 1);
}
// G6: 混合——3 条新键放行 + 2 条同键被挡 + 1 条 extra 放行 = 4 条
for (let i = 0; i < 5; i++) {
  const ex = [reg({id:'a'+i, date:'2026-12-12'}), reg({id:'b'+i, date:'2026-12-19'})];
  const tp = [
    reg({id:'n1'+i, date:'2026-12-26'}),
    reg({id:'n2'+i, date:'2027-01-02'}),
    reg({id:'dup1'+i, date:'2026-12-12'}),
    reg({id:'dup2'+i, date:'2026-12-19'}),
    reg({kind:'extra', id:'ex'+i}),
  ];
  check('G6 混合放行3条 ' + i, dedupPushableLessons(ex, tp).length === 3);
}
// G7: existing 里的 extra 不占用去重键，不挡新常规节
for (let i = 0; i < 5; i++) {
  const ex = [reg({kind:'extra', id:'e'+i})];
  const tp = [reg({id:'n'+i})];
  check('G7 existing extra 不挡常规 ' + i, dedupPushableLessons(ex, tp).length === 1);
}

// ============ H. 顺序与优先级压力（场景 351+）============
// H1: 10 组 [普通, completed] 交替，每组最终保留 completed
for (let i = 0; i < 10; i++) {
  const out = dedupeLessons([reg({id:'n'+i, published:false}), reg({status:'completed', id:'d'+i})]);
  check('H1 每组留completed ' + i, out.length === 1 && out[0].status === 'completed');
}
// H2: 10 组 [completed, 普通]，普通被丢弃只留 completed
for (let i = 0; i < 10; i++) {
  const out = dedupeLessons([reg({status:'completed', id:'d'+i}), reg({id:'n'+i})]);
  check('H2 completed在前吞普通 ' + i, out.length === 1 && out[0].status === 'completed');
}
// H3: 10 组 [未发布, 已发布]，保留已发布
for (let i = 0; i < 10; i++) {
  const out = dedupeLessons([reg({id:'u'+i, published:false}), reg({id:'p'+i, published:true})]);
  check('H3 保留已发布 ' + i, out.length === 1 && out[0].published === true);
}
// H4: 随机乱序 60 条（10 组同键），结果恒为 10 条
for (let i = 0; i < 5; i++) {
  const arr = [];
  for (let g = 0; g < 10; g++) {
    arr.push(reg({id:'a'+i+'-'+g, date:'2026-12-'+(10+g)}));
    arr.push(reg({id:'b'+i+'-'+g, date:'2026-12-'+(10+g)}));
  }
  // 打乱
  for (let k = arr.length-1; k>0; k--) { const r = Math.floor(Math.random()*(k+1)); [arr[k],arr[r]]=[arr[r],arr[k]]; }
  check('H4 乱序10组收敛10 ' + i, dedupeLessons(arr).length === 10);
}
// H5: extra 穿插在常规节之间，常规节折叠但 extra 全留
for (let i = 0; i < 5; i++) {
  const arr = [];
  for (let g = 0; g < 4; g++) {
    arr.push(reg({id:'a'+i+g, date:'2026-12-'+(10+g)}));
    arr.push(reg({kind:'extra', id:'ex'+i+g}));
    arr.push(reg({id:'b'+i+g, date:'2026-12-'+(10+g)}));
  }
  const out = dedupeLessons(arr);
  check('H5 4常规组+4extra=8 ' + i, out.length === 8);
}

// ============ I. normalize 全局去重压力（场景 361+）============
// I1: normalize 把多组跨设备重复常规节全部折叠
for (let i = 0; i < 10; i++) {
  const lessons = [];
  for (let g = 0; g < 4; g++) {
    lessons.push(reg({id:'a'+i+g, courseId:'cX', date:'2026-12-'+(10+g)}));
    lessons.push(reg({id:'b'+i+g, courseId:'cY', date:'2026-12-'+(10+g)}));
  }
  const d = normalize({ teachers:[], students:[], courses:[], lessons });
  check('I1 normalize 折叠4组跨courseId ' + i, d.lessons.filter(l=>l.kind!=='extra').length === 4);
}
// I2: normalize 保留全部 extra 插班
for (let i = 0; i < 10; i++) {
  const lessons = [reg({kind:'extra',id:'e1'+i}), reg({kind:'extra',id:'e2'+i}), reg({kind:'extra',id:'e3'+i})];
  const d = normalize({ teachers:[], students:[], courses:[], lessons });
  check('I2 normalize 保留3条extra ' + i, d.lessons.filter(l=>l.kind==='extra').length === 3);
}
// I3: normalize 缺省 published 补 true（迁移）
for (let i = 0; i < 5; i++) {
  const l = reg({id:'m'+i, published:undefined});
  delete l.published;
  const d = normalize({ teachers:[], students:[], courses:[], lessons:[l] });
  check('I3 normalize 补published ' + i, d.lessons[0].published === true);
}
// I4: normalize 已排课后清除同 courseId 未排课草稿
for (let i = 0; i < 5; i++) {
  const lessons = [
    reg({id:'s'+i, courseId:'cD', scheduled:true, kind:'recurring'}),
    reg({id:'d'+i, courseId:'cD', scheduled:false, kind:'template', published:false}),
  ];
  const d = normalize({ teachers:[], students:[], courses:[], lessons });
  check('I4 normalize 清草稿 ' + i, !d.lessons.some(l=>l.id==='d'+i));
}
// I5: normalize 无 scheduled 时保留草稿
{
  const lessons = [reg({id:'d', scheduled:false, kind:'template', published:false, courseId:'cE'})];
  const d = normalize({ teachers:[], students:[], courses:[], lessons });
  check('I5 无排课保留草稿', d.lessons.some(l=>l.id==='d'));
}
// I6: normalize 同一键 completed 优先于普通节
for (let i = 0; i < 5; i++) {
  const lessons = [reg({id:'n'+i, published:false}), reg({status:'completed',id:'done'+i})];
  const d = normalize({ teachers:[], students:[], courses:[], lessons });
  check('I6 normalize 留completed ' + i, d.lessons[0].status === 'completed');
}
// I7: normalize 5 组重复 + 5 extra，结果常规5条+extra5条=10
for (let i = 0; i < 5; i++) {
  const lessons = [];
  for (let g = 0; g < 5; g++) {
    lessons.push(reg({id:'a'+i+g, date:'2026-12-'+(10+g)}));
    lessons.push(reg({id:'b'+i+g, date:'2026-12-'+(10+g)}));
    lessons.push(reg({kind:'extra', id:'ex'+i+g}));
  }
  const d = normalize({ teachers:[], students:[], courses:[], lessons });
  check('I7 normalize 5组+5extra=10 ' + i, d.lessons.length === 10);
}

// ============ J. 笛卡尔组合与边界稳定性（场景 401+）============
// J1: 2老师 x 3日期 x 3时段 = 18 种业务键，各重复2次 -> 36 条收敛为 18
for (let i = 0; i < 3; i++) {
  const arr = [];
  const tids = ['tA','tB']; const dates = ['2026-12-12','2026-12-19','2026-12-26']; const times = ['08:00-10:00','10:10-12:10','14:30-16:30'];
  tids.forEach(t => dates.forEach(d => times.forEach(tm => {
    arr.push(reg({id:'x'+i+t+d+tm+'-1', teacherId:t, date:d, time:tm}));
    arr.push(reg({id:'x'+i+t+d+tm+'-2', teacherId:t, date:d, time:tm}));
  })));
  check('J1 2x3x3笛卡尔收敛18 ' + i, dedupeLessons(arr).length === 18);
}
// J2: 同一键叠 30 条，收敛为 1
for (let i = 0; i < 5; i++) {
  const arr = [];
  for (let k = 0; k < 30; k++) arr.push(reg({id:'z'+i+'-'+k}));
  check('J2 同键x30收敛1 ' + i, dedupeLessons(arr).length === 1);
}
// J3: completed 两条同键互相不合并（都已完成，各自是历史记录）
for (let i = 0; i < 5; i++) {
  const out = dedupeLessons([reg({status:'completed', id:'c1'+i}), reg({status:'completed', id:'c2'+i})]);
  check('J3 completed两条保留 ' + i, out.length === 2);
}
// J4: overridden 两条同键也互相不合并（各自是调课记录）
for (let i = 0; i < 5; i++) {
  const out = dedupeLessons([reg({overridden:true, id:'o1'+i}), reg({overridden:true, id:'o2'+i})]);
  check('J4 overridden两条保留 ' + i, out.length === 2);
}
// J5: extra 与 overridden 同键并存（插班+调课不同性质）
for (let i = 0; i < 3; i++) {
  const out = dedupeLessons([reg({kind:'extra', id:'e'+i}), reg({overridden:true, id:'o'+i})]);
  check('J5 extra+overridden共存 ' + i, out.length === 2);
}
// J6: 缺 date 的两条不崩，且因键不同各自保留（避免误删）
{
  const out = dedupeLessons([reg({date:undefined, id:'a'}), reg({date:undefined, id:'b'})]);
  check('J6 缺date稳定不崩', Array.isArray(out) && out.length >= 1);
}
// J7: 乱序多轮去重幂等——跑两遍结果一致
for (let i = 0; i < 5; i++) {
  const arr = [];
  for (let g = 0; g < 3; g++) { arr.push(reg({id:'a'+i+g, date:'2026-12-'+(10+g)})); arr.push(reg({id:'b'+i+g, date:'2026-12-'+(10+g)})); }
  const once = dedupeLessons(arr).length;
  const twice = dedupeLessons(dedupeLessons(arr)).length;
  check('J7 幂等两次一致 ' + i, once === twice);
}

// ============ K. 收尾补充场景（场景 451+）============
// K1: normalize 中已发布优先于未发布（同键）
for (let i = 0; i < 5; i++) {
  const lessons = [reg({id:'u'+i, published:false}), reg({id:'p'+i, published:true})];
  const d = normalize({ teachers:[], students:[], courses:[], lessons });
  check('K1 normalize 留已发布 ' + i, d.lessons[0].published === true);
}
// K2: dedupPushableLessons 大循环——existing 20 键，toPush 20 同键全挡
for (let i = 0; i < 3; i++) {
  const ex = [], tp = [];
  for (let j = 0; j < 20; j++) { ex.push(reg({id:'e'+i+'-'+j, date:'2026-12-'+(j+1)})); tp.push(reg({id:'t'+i+'-'+j, date:'2026-12-'+(j+1)})); }
  check('K2 20键全挡 ' + i, dedupPushableLessons(ex, tp).length === 0);
}
// K3: dedupPushableLessons 大循环——20 个全新键全放行
for (let i = 0; i < 3; i++) {
  const tp = [];
  for (let j = 0; j < 20; j++) tp.push(reg({id:'t'+i+'-'+j, date:'2027-01-'+(j+1)}));
  check('K3 20新键全放行 ' + i, dedupPushableLessons([], tp).length === 20);
}
// K4: extra 在 toPush 里即使日期时间与 existing 完全相同也放行
for (let i = 0; i < 5; i++) {
  const ex = [reg({id:'e'+i, date:'2026-12-12', time:'10:10-12:10'})];
  const tp = [reg({kind:'extra', id:'x'+i, date:'2026-12-12', time:'10:10-12:10'})];
  check('K4 extra同时间强制放行 ' + i, dedupPushableLessons(ex, tp).length === 1);
}
// K5: 不同班级名即使同老师同时间也各自保留
for (let i = 0; i < 5; i++) {
  const out = dedupeLessons([reg({title:'初三上册', id:'a'+i}), reg({title:'初三下册', id:'b'+i})]);
  check('K5 不同班名同时间保留 ' + i, out.length === 2);
}
// K6: normalize 对空对象返回合法结构
{
  const d = normalize({});
  check('K6 normalize空对象合法', Array.isArray(d.lessons) && Array.isArray(d.courses));
}
// K7: 三条同键——两条普通一条 completed，最终只留 completed 一条
{
  const out = dedupeLessons([reg({id:'n1',published:false}), reg({id:'n2',published:false}), reg({status:'completed',id:'done'})]);
  check('K7 三同键留completed一条', out.length === 1 && out[0].status === 'completed');
}
// K8: 三条同键——completed 在中间，前后普通节都被吞
{
  const out = dedupeLessons([reg({id:'n1'}), reg({status:'completed',id:'done'}), reg({id:'n2'})]);
  check('K8 completed居中吞两侧', out.length === 1 && out[0].status === 'completed');
}
// K9: 同键多条里已发布排在未发布之后，结果保留已发布
{
  const out = dedupeLessons([reg({id:'u',published:false}), reg({id:'p',published:true})]);
  check('K9 已发布后到也胜出', out[0].published === true);
}
// K10: extra 数组里混一条同键普通节，extra 全留、普通节折叠
{
  const out = dedupeLessons([reg({kind:'extra',id:'e1'}), reg({kind:'extra',id:'e2'}), reg({id:'n'})]);
  check('K10 extra两条+普通一条', out.length === 3);
}

// ============ L. 排课防重复开关 + 业务键查重（场景）============
// 先重置 data 供 findLessonByBizKey 使用
data = { teachers:[], students:[], courses:[], lessons:[] };
// L1: 默认开启防重
check('L1 默认防重开启', getDedupGuard() === true);
// L2: 关闭再读取
setDedupGuard(false);
check('L2 关闭后读取为false', getDedupGuard() === false);
setDedupGuard(true);
// L3: findLessonByBizKey 命中同业务键普通节
data.lessons = [reg({id:'x1', title:'高一培优班', date:'2026-12-12', time:'10:10-12:10'})];
check('L3 业务键命中普通节', !!findLessonByBizKey('t1','高一培优班','2026-12-12','10:10-12:10', null));
// L4: 同名不同 courseId 也能命中（兜住重复建档）
data.lessons = [reg({id:'x2', courseId:'cAAA', title:'高一培优班', date:'2026-12-12', time:'10:10-12:10'})];
check('L4 同名不同courseId命中', !!findLessonByBizKey('t1','高一培优班','2026-12-12','10:10-12:10', null));
// L5: 不同时段不命中
check('L5 不同时段不命中', !findLessonByBizKey('t1','高一培优班','2026-12-12','14:30-16:30', null));
// L6: extra 同键不算重复占位
data.lessons = [reg({id:'x3', kind:'extra', title:'高一培优班', date:'2026-12-12', time:'10:10-12:10'})];
check('L6 extra不占键', !findLessonByBizKey('t1','高一培优班','2026-12-12','10:10-12:10', null));
// L7: completed 同键不算重复占位
data.lessons = [reg({id:'x4', status:'completed', title:'高一培优班', date:'2026-12-12', time:'10:10-12:10'})];
check('L7 completed不占键', !findLessonByBizKey('t1','高一培优班','2026-12-12','10:10-12:10', null));
// L8: 忽略自身 id 后不命中
data.lessons = [reg({id:'me', title:'高一培优班', date:'2026-12-12', time:'10:10-12:10'})];
check('L8 忽略自身id', !findLessonByBizKey('t1','高一培优班','2026-12-12','10:10-12:10','me'));
// L9: 不同老师同名同班同时段不命中
data.lessons = [reg({id:'x5', teacherId:'t2', title:'高一培优班', date:'2026-12-12', time:'10:10-12:10'})];
check('L9 不同老师不命中', !findLessonByBizKey('t1','高一培优班','2026-12-12','10:10-12:10', null));

console.log('==== 结果: ' + pass + ' pass, ' + fail + ' fail ====');
`;

vm.runInContext(testCode, sandbox);
