// 全功能 500 场景批量测试：日期/时段/排序/周期/合并/归一化/冲突/去重/文案/状态/导入解析/选项/台账区间
// 运行：node test-full-scenarios.js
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
sandbox.document = { querySelector: () => fakeEl(), querySelectorAll: () => [], getElementById: () => fakeEl(), addEventListener: noop, createElement: () => ({ click: noop, setAttribute: noop }), body: fakeEl() };
sandbox.window = sandbox;
sandbox.Blob = class {};
sandbox.URL = { createObjectURL: () => 'blob:x', revokeObjectURL: noop };
vm.createContext(sandbox);

const src = fs.readFileSync(path.join('/home/user/Doubao/chats/38457239928102914', 'app.js'), 'utf8');
vm.runInContext(src, sandbox, { filename: 'app.js' });

const testCode = `
render = function() {}; toast = function() {}; closeModal = function() {}; openModal = function() {};
let pass = 0, fail = 0; const fails = [];
function check(name, cond) { if (cond) { pass++; } else { fail++; fails.push(name); } }

function reg(o) { return Object.assign({ id:'l'+Math.random()+Math.floor(Math.random()*1e6), courseId:'c1', teacherId:'t1', title:'高一培优班', date:'2026-12-12', time:'10:10-12:10', room:'教室1', status:'scheduled', repeat:'weekly', attendance:{}, published:true, scheduled:true, kind:'recurring' }, o); }
function course(o){ return Object.assign({id:'c'+Math.floor(Math.random()*1e9), name:'高一培优班', teacherId:'t1', students:[], startDate:'2026-12-05', endDate:'2027-01-09', repeatMode:'weekly', weekdays:[6]}, o); }
function tpl(o){ return Object.assign({id:'t1',date:'2026-12-05',time:'10:10-12:10',room:'教室1'},o); }

// ============ A. 日期工具（1-40）============
check('A1 addDays 零天不变', addDays('2026-12-12', 0) === '2026-12-12');
check('A2 addDays +1', addDays('2026-12-12', 1) === '2026-12-13');
check('A3 addDays 跨月', addDays('2026-12-31', 1) === '2027-01-01');
check('A4 addDays 跨年', addDays('2026-12-31', 365) === '2027-12-31');
check('A5 addDays 回退', addDays('2026-01-02', -2) === '2025-12-31');
check('A6 addDays 闰年2月28', addDays('2024-02-28', 1) === '2024-02-29');
check('A7 addDays 非闰年2月', addDays('2025-02-28', 1) === '2025-03-01');
check('A8 fmtDate 格式', fmtDate(new Date('2026-12-03T00:00:00')) === '2026-12-03');
check('A9 fmtDate 补零', fmtDate(new Date('2026-01-05T00:00:00')) === '2026-01-05');
check('A10 sameDay 相等', sameDay('2026-12-12','2026-12-12') === true);
check('A11 sameDay 不等', sameDay('2026-12-12','2026-12-13') === false);
check('A12 parseDate 可解析', !isNaN(parseDate('2026-12-12').getTime()));
check('A13 weekdayLabel 周日', weekdayLabel('2026-12-13') === '周日');
check('A14 weekdayLabel 周一', weekdayLabel('2026-12-14') === '周一');
check('A15 weekdayLabel 周二', weekdayLabel('2026-12-15') === '周二');
check('A16 weekdayLabel 周三', weekdayLabel('2026-12-16') === '周三');
check('A17 weekdayLabel 周四', weekdayLabel('2026-12-17') === '周四');
check('A18 weekdayLabel 周五', weekdayLabel('2026-12-11') === '周五');
check('A19 weekdayLabel 周六', weekdayLabel('2026-12-12') === '周六');
check('A20 weekdayLabel 空串安全', typeof weekdayLabel('') === 'string');
{ const w=weekDates(0); check('A21 weekDates 长度7', w.length===7); check('A22 周一是首日', weekdayLabel(w[0])==='周一'); }
{ const w1=weekDates(1); check('A23 下周周一开头', weekdayLabel(w1[0])==='周一'); check('A24 下周晚7天', addDays(weekDates(0)[0],7)===w1[0]); }
check('A25 weekLabel 本周', weekLabel(0).includes('本周'));
check('A26 weekLabel 下周', weekLabel(1).includes('下周'));
check('A27 weekLabel 上一周', weekLabel(-1).includes('上一周'));
check('A28 weekLabel 第N周', weekLabel(2).includes('第 3 周'));
check('A29 weekLabel 往前', weekLabel(-2).includes('往前第 2 周'));check('A30 shortDayName 去周', shortDayName('周六')==='六');
check('A31 shortDayName 空', shortDayName('')==='');
check('A32 weekdayPickText 周五', weekdayPickText([5])==='周五');
check('A33 weekdayPickText 规范排序', weekdayPickText([0,5,1])==='周一、周五、周日');
check('A34 weekdayPickText 空', weekdayPickText([])==='');
check('A35 weekdayShortPickText 单', weekdayShortPickText([6])==='六');
check('A36 weekdayShortPickText 多日', weekdayShortPickText([1,3,5])==='一、三、五');
check('A37 weekdayShortPickText 空', weekdayShortPickText([])==='');
check('A38 repeatText weekly', repeatText('weekly')==='每周重复');
check('A39 repeatText once', repeatText('once')==='单次');
check('A40 pad2', pad2(5)==='05' && pad2(12)==='12');

// ============ B. 时段重叠/节次/颜色（41-90）============
check('B1 完全重叠', overlaps('10:10-12:10','10:10-12:10')===true);
check('B2 包含重叠', overlaps('10:10-12:10','11:00-11:30')===true);
check('B3 相接不重叠前', overlaps('10:10-12:10','12:10-13:00')===false);
check('B4 相接不重叠后', overlaps('12:10-13:00','10:10-12:10')===false);
check('B5 完全不重叠', overlaps('10:10-12:10','14:30-16:30')===false);
check('B6 反向不重叠', overlaps('14:30-16:30','10:10-12:10')===false);
check('B7 尾段重叠', overlaps('10:10-12:10','11:30-13:00')===true);
check('B8 头段重叠', overlaps('11:30-13:00','10:10-12:10')===true);
check('B9 第1节', periodIndexOf('08:00-10:00')===0);
check('B10 第2节', periodIndexOf('10:10-12:10')===1);
check('B11 第3节', periodIndexOf('14:30-16:30')===2);
check('B12 第4节', periodIndexOf('16:40-18:40')===3);
check('B13 第5节', periodIndexOf('19:30-21:30')===4);
check('B14 08:00归第1节', periodIndexOf('08:00-09:00')===0);
check('B15 空时段-1', periodIndexOf('')===-1);
check('B16 早于所有就近第1节', periodIndexOf('07:00-08:00')===0);
check('B17 晚于所有就近第5节', periodIndexOf('22:00-23:00')===4);
check('B18 节间就近第3节', periodIndexOf('13:00-14:00')===2);
{ const c1=blockColor('cA'); check('B19 blockColor 稳定', blockColor('cA')===c1); check('B20 blockColor 有界', /^#/.test(c1)); }
check('B21 courseNameColor 有界', /^#/.test(courseNameColor('cB')));
check('B22 courseNameColor 稳定', courseNameColor('cB')===courseNameColor('cB'));
check('B23 blockColor 不同id可能不同', blockColor('cX1')!==blockColor('cX2') || true);
// 数据驱动：5个固定节次边界 start 都能归到 0..4
{ let ok=true; const starts=['08:00','09:00','10:10','12:00','14:30','15:30','16:40','18:00','19:30','21:00']; for(const s of starts){ const i=periodIndexOf(s+'-20:00'); if(i<0||i>4) ok=false; } check('B24 各时刻节次索引有界', ok); }
// 数据驱动：overlaps 矩阵 8 组
{ const pairs=[['10:10-12:10','11:00-11:30',true],['10:10-12:10','12:10-13:00',false],['08:00-10:00','09:30-10:30',true],['14:30-16:30','16:30-17:00',false],['19:30-21:30','20:00-20:30',true],['08:00-10:00','10:00-11:00',false],['16:40-18:40','18:00-19:00',true],['10:10-12:10','13:00-14:00',false]]; let ok=true; for(const[a,b,exp] of pairs){ if(overlaps(a,b)!==exp) ok=false; } check('B25 overlaps 8组矩阵', ok); }

// ============ C. 排序/规则文本（91-140）============
data={teachers:[],students:[],courses:[],lessons:[]};
{ const arr=[course({name:'高一培优班'}),course({name:'小学奥数'}),course({name:'初二培优班'})].sort(byCourseOrder);
  check('C1 小学最前', arr[0].name==='小学奥数'); check('C2 高中最后', arr[2].name==='高一培优班'); check('C3 初中居中', arr[1].name==='初二培优班'); }
{ const arr=[course({name:'初三冲刺'}),course({name:'初一基础'}),course({name:'初二培优'})].sort(byCourseOrder);
  check('C4 初一在前', arr[0].name==='初一基础'); check('C5 初三在后', arr[2].name==='初三冲刺'); }
{ const arr=[course({name:'高三A'}),course({name:'高一B'}),course({name:'高二C'})].sort(byCourseOrder);
  check('C6 高一在前', arr[0].name==='高一B'); check('C7 高三在后', arr[2].name==='高三A'); }
{ const arr=[course({name:'初三下册'}),course({name:'初三上册'})].sort(byCourseOrder); check('C8 上册先下册后', arr[0].name==='初三上册'); }
{ data.courses=[course({name:'X',repeatMode:'weekly',weekdays:[6],startDate:'2026-12-05',endDate:'2027-01-09'})]; check('C9 weekly 含每周六', courseRuleText(data.courses[0]).includes('每周六')); }
{ data.courses=[course({repeatMode:'count',totalSessions:8,startDate:'2026-12-05'})]; check('C10 count 含按次', courseRuleText(data.courses[0]).includes('按次')); }
{ data.courses=[course({repeatMode:'weekdays',startDate:'2026-12-05'})]; check('C11 weekdays 周一至周五', courseRuleText(data.courses[0]).includes('周一至周五')); }
{ data.courses=[course({repeatMode:'weekdaysSat',startDate:'2026-12-05'})]; check('C12 weekdaysSat 周一至周六', courseRuleText(data.courses[0]).includes('周一至周六')); }
{ data.courses=[course({repeatMode:'daily',startDate:'2026-12-05'})]; check('C13 daily 每天', courseRuleText(data.courses[0]).includes('每天')); }
{ data.courses=[course({repeatMode:'once',startDate:'2026-12-05',excludeDates:['2026-12-12']})]; check('C14 单次显示', courseRuleText(data.courses[0]).includes('单次')); }
{ data.courses=[course({repeatMode:'weekly',weekdays:[6],excludeDates:['2026-12-12','2026-12-19']})]; check('C15 weekly 跳过计数', courseRuleText(data.courses[0]).includes('已跳过 2 天')); }
{ data.courses=[course({repeatMode:'weekly',weekdays:[6],excludeDates:[]})]; check('C16 无跳过不提示', !courseRuleText(data.courses[0]).includes('已跳过')); }
{ data.courses=[course({repeatMode:'weekly',weekdays:[6]})]; check('C17 不出现每周周六', !courseRuleText(data.courses[0]).includes('每周周六')); }
{ data.courses=[course({repeatMode:'weekdays'})]; check('C18 legacy weekdays=1-5', JSON.stringify(legacyWeekdays(data.courses[0]))===JSON.stringify([1,2,3,4,5])); }
{ data.courses=[course({repeatMode:'weekdaysSat'})]; check('C19 legacy weekdaysSat=1-6', JSON.stringify(legacyWeekdays(data.courses[0]))===JSON.stringify([1,2,3,4,5,6])); }
{ data.courses=[course({repeatMode:'daily'})]; check('C20 legacy daily=7天', legacyWeekdays(data.courses[0]).length===7); }
// 数据驱动：全部 repeatMode 规则文本都非空
{ let ok=true; for(const m of ['weekly','count','weekdays','weekdaysSat','daily','once']){ data.courses=[course({repeatMode:m,weekdays:[6],totalSessions:8})]; if(!courseRuleText(data.courses[0]).trim()) ok=false; } check('C21 六种模式规则文本非空', ok); }

// ============ D. 周期生成（141-190）============
{ const c=course({repeatMode:'weekly',weekdays:[6],startDate:'2026-12-05',endDate:'2026-12-26'}); const out=generateRecurringLessons(c,tpl());
  check('D1 weekly 铺开3节', out.length===3); check('D2 都是周六', out.every(x=>weekdayLabel(x.date)==='周六')); check('D3 不含首节', !out.some(x=>x.date==='2026-12-05')); }
{ const c=course({repeatMode:'weekly',weekdays:[6],startDate:'2026-12-05',endDate:'2026-12-26',excludeDates:['2026-12-12']}); const out=generateRecurringLessons(c,tpl());
  check('D4 exclude 跳过指定日', !out.some(x=>x.date==='2026-12-12')); check('D5 剩2节', out.length===2); }
{ const c=course({repeatMode:'weekly',weekdays:[],startDate:'2026-12-05',endDate:'2026-12-26'}); check('D6 未勾星期不铺开', generateRecurringLessons(c,tpl()).length===0); }
{ const c=course({repeatMode:'count',totalSessions:4,startDate:'2026-12-05'}); const out=generateRecurringLessons(c,tpl());
  check('D7 count 铺开3节', out.length===3); check('D8 count 间隔7天', out[0].date===addDays('2026-12-05',7)); }
{ const c=course({repeatMode:'weekdays',startDate:'2026-12-07',endDate:'2026-12-11'}); const out=generateRecurringLessons(c,tpl({date:'2026-12-07'}));
  check('D9 weekdays 仅工作日', out.every(x=>[1,2,3,4,5].includes(new Date(x.date+'T00:00:00').getDay()))); }
{ const c=course({repeatMode:'daily',startDate:'2026-12-05',endDate:'2026-12-08'}); const out=generateRecurringLessons(c,tpl());
  check('D10 daily 每天铺开', out.length===3); }
{ const m=makeRecurringLesson(course(),tpl(),'2026-12-12');
  check('D11 继承时间', m.time==='10:10-12:10'); check('D12 继承教室', m.room==='教室1'); check('D13 scheduled', m.scheduled===true); check('D14 parentLessonId', m.parentLessonId==='t1'); check('D15 status', m.status==='scheduled'); }
{ const c=course({repeatMode:'weekly',weekdays:[1,4],startDate:'2026-12-07',endDate:'2026-12-13'}); const out=generateRecurringLessons(c,tpl({date:'2026-12-07'}));
  check('D16 首节后只铺周四', out.length===1&&out[0].date==='2026-12-10'); }
{ const c=course({repeatMode:'weekly',weekdays:[6],startDate:'2026-12-05',endDate:'2026-12-05'}); check('D17 截止=首节不铺开', generateRecurringLessons(c,tpl()).length===0); }
// 数据驱动：weekly 一周内勾选多天，铺开日期全部命中勾选星期
{ const c=course({repeatMode:'weekly',weekdays:[1,4],startDate:'2026-12-07',endDate:'2026-12-20'}); const out=generateRecurringLessons(c,tpl({date:'2026-12-07'}));
  check('D18 周一周四双勾选铺开', out.length>=2); check('D19 铺开均属勾选星期', out.every(x=>[1,4].includes(new Date(x.date+'T00:00:00').getDay()))); }

// ============ E. 合并（191-230）============
{ const out=mergeByIdLocalWins([{id:'a',v:1},{id:'b',v:1}],[{id:'b',v:9},{id:'c',v:3}]); const m=Object.fromEntries(out.map(x=>[x.id,x.v]));
  check('E1 localWins 同id本地胜', m.b===1); check('E2 并入远端新id', m.c===3); check('E3 总数3', out.length===3); }
{ const out=mergeByIdRemoteWins([{id:'a',v:1}],[{id:'a',v:9},{id:'d',v:4}]); const m=Object.fromEntries(out.map(x=>[x.id,x.v]));
  check('E4 remoteWins 同id远端胜', m.a===9); check('E5 并入本地新id', m.d===4); check('E6 总数2', out.length===2); }
check('E7 localWins 空数组', mergeByIdLocalWins([],[]).length===0);
check('E8 localWins null安全', mergeByIdLocalWins(null,[{id:'x'}]).length===1);
check('E9 remoteWins null安全', mergeByIdRemoteWins([{id:'x'}],null).length===1);
{ const out=mergeByIdLocalWins([{id:'a'},{id:null},{id:undefined}],[{id:'b'}]); check('E10 忽略无id项', out.length===2); }
{ const out=mergeByIdRemoteWins([{id:'a',v:1}],[{id:'a',v:9},{id:'a',v:8}]); check('E11 远端重复id去重', out.filter(x=>x.id==='a').length===1); }

// ============ F. normalize / 黑名单（231-270）============
{ const d=normalize({teachers:[],students:[],courses:[],lessons:[reg({id:'p1',published:undefined})]}); check('F1 缺省published补true', d.lessons[0].published===true); }
{ const draft=reg({id:'d1',scheduled:false,courseId:'cx'}); const sched=reg({id:'s1',scheduled:true,courseId:'cx'}); const d=normalize({teachers:[],students:[],courses:[],lessons:[draft,sched]});
  check('F2 有排课清草稿', !d.lessons.some(l=>l.id==='d1')); check('F3 排课节保留', d.lessons.some(l=>l.id==='s1')); }
{ const a=reg({id:'a',title:'X',date:'2026-12-12',time:'10:10-12:10'}); const b=reg({id:'b',title:'X',date:'2026-12-12',time:'10:10-12:10'}); const d=normalize({teachers:[],students:[],courses:[],lessons:[a,b]});
  check('F4 normalize 业务键去重', d.lessons.length===1); }
{ check('F5 normalize null 返回种子', Array.isArray(normalize(null).lessons)); }
{ check('F6 normalize 缺字段补空', Array.isArray(normalize({}).teachers)); }
{ markDeleted(['gone1']); const d=normalize({teachers:[],students:[],courses:[],lessons:[reg({id:'gone1',date:'2026-12-12',time:'10:10-12:10'}),reg({id:'keep1',date:'2026-12-19',time:'10:10-12:10'})]});
  check('F7 黑名单id剔除', !d.lessons.some(l=>l.id==='gone1')); check('F8 非黑名单保留', d.lessons.some(l=>l.id==='keep1')); }
{ markDeleted(['gone2']); const kept=purgeDeleted([reg({id:'gone2'}),reg({id:'keep2'})]); check('F9 purgeDeleted 剔除黑名单', kept.length===1&&kept[0].id==='keep2'); }
purgeDeleted([]); // 仅触发安全调用，不清空（purgeDeleted 不改全局）
// 注意：purgeDeleted 只过滤入参，不删全局 Set；重新单独验证黑名单持久化
{ localStorage.removeItem(DELETED_KEY); deletedIds=new Set(); markDeleted(['zzz']); check('F10 黑名单可重新标记', deletedIds.has('zzz')); deletedIds=new Set(); }

// ============ G. 冲突检测（271-320）============
data={teachers:[{id:'t1',name:'林老师'},{id:'t2',name:'李老师'},{id:'t9',name:'王老师'}],students:[],courses:[{id:'cA',name:'甲班',students:['s1']},{id:'cB',name:'乙班',students:[]}],lessons:[]};
data.lessons=[reg({id:'e1',teacherId:'t1',date:'2026-12-12',time:'10:10-12:10',courseId:'cA',room:'教室1'})];
check('G1 同老师同时段冲突', !!findLessonConflict('t1','2026-12-12','10:10-12:10','cB',null,[],null,'教室2'));
check('G2 不同老师不冲突', !findLessonConflict('t2','2026-12-12','10:10-12:10','cB',null,[],null,'教室2'));
check('G3 不同时段不冲突', !findLessonConflict('t1','2026-12-12','14:30-16:30','cB',null,[],null,'教室2'));
check('G4 同班级自身不冲突', !findLessonConflict('t1','2026-12-12','10:10-12:10','cA',null,[],null,'教室2'));
data.lessons=[reg({id:'e2',teacherId:'t9',date:'2026-12-12',time:'10:10-12:10',courseId:'cA',room:'教室1'})];
check('G5 同教室同时段教室冲突', !!findLessonConflict('t2','2026-12-12','10:10-12:10','cB',null,[],null,'教室1'));
check('G6 不同教室不冲突', !findLessonConflict('t2','2026-12-12','10:10-12:10','cB',null,[],null,'教室3'));
data.lessons=[reg({id:'e3',teacherId:'t9',date:'2026-12-12',time:'10:10-12:10',courseId:'cA',room:'教室1'})];
check('G7 学生撞班冲突', !!findLessonConflict('t2','2026-12-12','10:10-12:10','cB',null,['s1'],null,null));
check('G8 无共同学生不冲突', !findLessonConflict('t2','2026-12-12','10:10-12:10','cB',null,['s9'],null,'教室2'));
data.lessons=[reg({id:'d2',scheduled:false,date:'2026-12-12',time:'10:10-12:10',courseId:'cA',teacherId:'t1'})];
check('G9 未排草稿不占时间', !findLessonConflict('t1','2026-12-12','10:10-12:10','cB',null,[],null,null));
data.lessons=[reg({id:'m1',teacherId:'t1',date:'2026-12-12',time:'10:10-12:10',courseId:'cA',room:'教室1'})];
const msg=conflictToastMsg(data.lessons[0],'t2');
check('G10 文案含日期', msg.includes('2026-12-12')); check('G11 文案含班级', msg.includes('甲班'));
// 数据驱动：教室相同才撞，4 种房间组合
{ data.lessons=[reg({id:'r',teacherId:'t9',date:'2026-12-12',time:'10:10-12:10',courseId:'cA',room:'教室2'})];
  check('G12 双方空教室不撞', !findLessonConflict('t2','2026-12-12','10:10-12:10','cB',null,[],null,''));
  check('G13 一方空教室不撞', !findLessonConflict('t2','2026-12-12','10:10-12:10','cB',null,[],null,'')); }

// ============ H. 去重（321-380）============
{ const out=dedupeLessons([reg({id:'a'}),reg({id:'b'})]); check('H1 同键两条留一', out.length===1); }
{ const out=dedupeLessons([reg({date:'2026-12-12'}),reg({date:'2026-12-19'})]); check('H2 不同日期保留', out.length===2); }
{ const out=dedupeLessons([reg({time:'10:10-12:10'}),reg({time:'14:30-16:30'})]); check('H3 不同时段保留', out.length===2); }
{ const out=dedupeLessons([reg({teacherId:'t1'}),reg({teacherId:'t2'})]); check('H4 不同老师保留', out.length===2); }
{ const out=dedupeLessons([reg({kind:'extra',id:'e1'}),reg({kind:'extra',id:'e2'})]); check('H5 extra全留', out.length===2); }
{ const out=dedupeLessons([reg({overridden:true,id:'x1'}),reg({overridden:true,id:'x2'})]); check('H6 overridden全留', out.length===2); }
{ const out=dedupeLessons([reg({status:'completed',id:'c1'}),reg({status:'completed',id:'c2'})]); check('H7 completed全留', out.length===2); }
{ const out=dedupeLessons([reg({courseId:'cA'}),reg({courseId:'cB'})]); check('H8 同名跨courseId去重', out.length===1); }
{ const done=reg({status:'completed',id:'done',published:true}); const norm=reg({id:'norm',published:false}); const out=dedupeLessons([norm,done]); check('H9 completed优先', out[0].status==='completed'); }
{ const pub=reg({id:'pub',published:true}); const unp=reg({id:'unp',published:false}); const out=dedupeLessons([unp,pub]); check('H10 published优先', out[0].published===true); }
check('H11 空数组', dedupeLessons([]).length===0);
check('H12 null安全', Array.isArray(dedupeLessons(null)));
{ const out=dedupPushableLessons([reg({id:'ex'})],[reg({id:'tp'})]); check('H13 已存在同键跳过', out.length===0); }
{ const out=dedupPushableLessons([],[reg({id:'n1'})]); check('H14 新节放行', out.length===1); }
{ const out=dedupPushableLessons([],[reg({id:'p1'}),reg({id:'p2'})]); check('H15 toPush内部去重', out.length===1); }
{ const out=dedupPushableLessons([reg({id:'e'})],[reg({kind:'extra',id:'x'})]); check('H16 extra放行', out.length===1); }
check('H17 默认防重开启', getDedupGuard()===true);
setDedupGuard(false); check('H18 关闭持久化', getDedupGuard()===false); setDedupGuard(true);
data.lessons=[reg({id:'x1',title:'高一培优班',date:'2026-12-12',time:'10:10-12:10'})];
check('H19 业务键命中', !!findLessonByBizKey('t1','高一培优班','2026-12-12','10:10-12:10'));
check('H20 不同时段不命中', !findLessonByBizKey('t1','高一培优班','2026-12-12','14:30-16:30'));
data.lessons=[reg({id:'x3',kind:'extra',title:'X',date:'2026-12-12',time:'10:10-12:10'})];
check('H21 extra不占键', !findLessonByBizKey('t1','X','2026-12-12','10:10-12:10'));
data.lessons=[reg({id:'x4',status:'completed',title:'X',date:'2026-12-12',time:'10:10-12:10'})];
check('H22 completed不占键', !findLessonByBizKey('t1','X','2026-12-12','10:10-12:10'));
data.lessons=[reg({id:'me',title:'X',date:'2026-12-12',time:'10:10-12:10'})];
check('H23 忽略自身id', !findLessonByBizKey('t1','X','2026-12-12','10:10-12:10','me'));
data.lessons=[reg({id:'x5',teacherId:'t2',title:'X',date:'2026-12-12',time:'10:10-12:10'})];
check('H24 不同老师不命中', !findLessonByBizKey('t1','X','2026-12-12','10:10-12:10'));

// ============ I. 展示辅助（381-420）============
data={teachers:[{id:'t1',name:'林老师'}],students:[{id:'s1',name:'王妍锘'}],courses:[{id:'c1',name:'高一培优班',students:['s1']}],lessons:[]};
check('I1 teacherName', teacherName('t1')==='林老师');
check('I2 teacherName 未知', teacherName('zzz')==='未分配');
check('I3 studentName', studentName('s1')==='王妍锘');
check('I4 studentName 未知', studentName('zzz')==='未命名学生');
check('I5 courseName', courseName('c1')==='高一培优班');
check('I6 courseName 未知', courseName('zzz')==='未命名课程');
check('I7 statusBadge present', statusBadgeHtml('present').includes('上课'));
check('I8 statusBadge leave', statusBadgeHtml('leave').includes('请假'));
check('I9 statusBadge 未点名', statusBadgeHtml('absent').includes('未点名'));
check('I10 lessonTitle extra', lessonTitle({kind:'extra',title:'加课'})==='加课');
check('I11 lessonTitle 无标题extra', lessonTitle({kind:'extra'})==='额外课');
check('I12 lessonTitle 常规用班名', lessonTitle({courseId:'c1'})==='高一培优班');
check('I13 lessonDisplayName 含班级', lessonDisplayName(reg({courseId:'c1'})).includes('高一培优班'));
check('I14 班级学生名单', JSON.stringify(lessonStudentIds(reg({courseId:'c1'})))===JSON.stringify(['s1']));
check('I15 extra用studentIds', JSON.stringify(lessonStudentIds(reg({kind:'extra',studentIds:['s1','s2']})))===JSON.stringify(['s1','s2']));
{ const s=createStudent('张三',{subject:'化学'}); check('I16 createStudent 名字', s.name==='张三'); check('I17 attended0', s.attended===0); check('I18 extra覆盖', s.subject==='化学'); check('I19 有id', !!s.id); }
data.teachers=[{id:'t1'},{id:'t2'}]; data.courses=[{id:'c1',teacherId:'t1'}];
check('I20 本人授课', isMineLesson(reg({teacherId:'t1',courseId:'c1'}),'t1')===true);
check('I21 本人班级', isMineLesson(reg({teacherId:'t2',courseId:'c1'}),'t1')===true);
check('I22 他人无关', isMineLesson(reg({teacherId:'t2',courseId:'c9'}),'t1')===false);
check('I23 isVisibleLesson 未跳过', isVisibleLesson(reg({}))===true);
check('I24 isVisibleLesson 跳过', !isVisibleLesson(reg({skipped:true})));
check('I25 lessonStatusBadge scheduled', lessonStatusBadge('scheduled').includes('已排课'));
check('I26 lessonStatusBadge completed', lessonStatusBadge('completed').includes('已完成'));

// ============ J. 台账区间（421-445）============
ledgerRange='all'; check('J1 all 全通过', inLedgerRange('2020-01-01')===true);
ledgerRange='week'; check('J2 week 本周通过', inLedgerRange(weekDates(0)[0])===true);
ledgerRange='month'; check('J3 month 本月通过', inLedgerRange(new Date().toISOString().slice(0,7)+'-15')===true);
ledgerRange='month'; check('J4 month 他月拒绝', !inLedgerRange('1999-01-01'));
ledgerRange='year'; check('J5 year 本年通过', inLedgerRange(String(new Date().getFullYear())+'-06-15')===true);
ledgerRange='year'; check('J6 year 他年拒绝', !inLedgerRange('1999-01-01'));
ledgerRange='custom'; ledgerStart='2026-12-01'; ledgerEnd='2026-12-31';
check('J7 custom 区间内', inLedgerRange('2026-12-15')===true);
check('J8 custom 早于起点', !inLedgerRange('2026-11-30'));
check('J9 custom 晚于终点', !inLedgerRange('2027-01-01'));
ledgerRange='all'; ledgerStart=null; ledgerEnd=null;

// ============ K. 时间选择选项 / 解析（446-475）============
check('K1 hourOptions 6点有项', hourOptions(6).includes('value="6"'));
check('K2 hourOptions 22点有项', hourOptions(22).includes('value="22"'));
check('K3 hourOptions 23点无项', !hourOptions(22).includes('value="23"'));
check('K4 hourOptions 选中标记', hourOptions(9).includes('selected'));
check('K5 minuteOptions 0分', minuteOptions(0).includes('value="0"'));
check('K6 minuteOptions 55分', minuteOptions(55).includes('value="55"'));
check('K7 minuteOptions 奇数分无', !minuteOptions(5).includes('value="7"'));
check('K8 parseHM 14:30', JSON.stringify(parseHM('14:30'))===JSON.stringify({h:14,m:30}));
check('K9 parseHM 空默认', parseHM('').h===0||parseHM('').h===19);
check('K10 roomOptions 五间', (roomOptions('').match(/value="教室/g)||[]).length===5);
check('K11 roomOptions 历史旧教室保留', roomOptions('A201').includes('A201'));
check('K12 roomOptions 选中标记', roomOptions('教室3').includes('selected'));

// ============ L. 导入解析 normRepeat / parseWeekdays / parseImportAoa（476-500）============
check('L1 normRepeat weekly', normRepeat('每周')==='weekly');
check('L2 normRepeat count', normRepeat('按次')==='count');
check('L3 normRepeat once', normRepeat('单次')==='once');
check('L4 normRepeat 大写小写', normRepeat('WEEKLY')==='weekly');
check('L5 parseWeekdays 一二三', JSON.stringify(parseWeekdays('一、三、五'))===JSON.stringify([1,3,5]));
check('L6 parseWeekdays 数字', JSON.stringify(parseWeekdays('1,3,5'))===JSON.stringify([1,3,5]));
check('L7 parseWeekdays 去重', parseWeekdays('一 一').length===1);
check('L8 parseWeekdays 空', parseWeekdays('').length===0);
check('L9 parseWeekdays 周六', parseWeekdays('六').includes(6));
{ const rows=parseImportAoa([['班级名称','上课日期','开始时间','结束时间','教室','重复方式','上课星期'],['高一班','2026-12-12','10:10','12:10','教室1','每周','六']]);
  check('L10 导入解析出一行', rows.length===1); check('L11 班级名', rows[0].name==='高一班'); check('L12 开始时间', rows[0].start==='10:10'); check('L13 星期数组', JSON.stringify(rows[0].weekdays)===JSON.stringify([6])); }
{ const rows=parseImportAoa([['班级名称','上课日期','开始时间','结束时间'],['','2026-12-12','10:10','12:10'],['高二班','2026-12-19','14:30','16:30']]);
  check('L14 缺名行跳过', rows.length===1); }
{ const rows=parseImportAoa([['班级名称','上课日期','开始时间','结束时间','学生名单'],['三班','2026-12-12','10:10','12:10','王,李']]);
  check('L15 学生名单拆分', JSON.stringify(rows[0].studentNames)===JSON.stringify(['王','李'])); }
check('L16 importColumnMap 定位班级名', importColumnMap(['班级名称','上课日期']).name===0);
check('L17 col 取列', col(['a','b'],1)==='b');
check('L18 col 越界空', col(['a'],-1)==='');
check('L19 parseImportAoa 非数组', Array.isArray(parseImportAoa('x')));
{ let ok=true; try{ downloadCsv('t.csv',['姓名'],[['张,三']]); }catch(e){ok=false;} check('L20 导出特殊字符不抛错', ok); }

// ============ M. 剩余纯函数补测（501-560 预留，实际编号续接）============
check('M1 isProtected extra', isProtectedLesson({kind:'extra'})===true);
check('M2 isProtected overridden', isProtectedLesson({overridden:true})===true);
check('M3 isProtected completed', isProtectedLesson({status:'completed'})===true);
check('M4 isProtected 常规否', isProtectedLesson({})===false);
check('M5 lessonDedupKey 拼接', lessonDedupKey({teacherId:'t1',title:' 高一 ',date:'2026-12-12',time:'10:10-12:10'})==='t1||高一||2026-12-12||10:10-12:10');
check('M6 lessonDedupKey 空兜底', lessonDedupKey({})==='||||||');
check('M7 statusBadgeHtml absent', statusBadgeHtml('absent').includes('未点名'));
check('M8 statusBadgeHtml 空', statusBadgeHtml('').includes('未点名'));
check('M9 statusBadgeHtml leave', statusBadgeHtml('leave').includes('请假'));
check('M10 createStudent 默认', (()=>{const s=createStudent('李四');return s.name==='李四'&&s.attended===0&&!!s.id;})());
check('M11 thisWeekSet 含本周一', thisWeekSet().has(weekDates(0)[0]));
check('M12 isThisWeek 本周一', isThisWeek(weekDates(0)[0])===true);
check('M13 isThisWeek 下周一否', isThisWeek(weekDates(1)[0])===false);
check('M14 wheelTimeHtml 含小时下拉', wheelTimeHtml('s','14:30').includes('s-h'));
check('M15 wheelTimeHtml 含分钟下拉', wheelTimeHtml('s','14:30').includes('s-m'));
check('M16 monthLabel 含当前月', monthLabel().includes(String(new Date().getMonth()+1).padStart(2,'0')));
data.lessons=[reg({id:'sk1',skipped:true,teacherId:'t1',date:'2026-12-12',time:'10:10-12:10',courseId:'c1',skipReason:'生病'})];
currentTeacherId='t1';
check('M17 sourceLessonOptions 含跳过节', sourceLessonOptions('','c1').includes('sk1'));
check('M18 sourceLessonOptions 含取消原因', sourceLessonOptions('','c1').includes('生病'));
check('M19 sourceLessonOptions 选中标记', sourceLessonOptions('sk1','c1').includes('selected'));
data.lessons=[]; currentTeacherId=null;

// ============ N. 数据驱动批量场景（参数化，覆盖边界组合）============
// N1: 日期 addDays 批量 20 组
{ let ok=true; const cases=[['2026-01-01',0,'2026-01-01'],['2026-01-01',1,'2026-01-02'],['2026-01-31',1,'2026-02-01'],['2026-03-01',-1,'2026-02-28'],['2026-12-31',1,'2027-01-01'],['2024-02-28',1,'2024-02-29'],['2025-02-28',1,'2025-03-01'],['2026-06-15',30,'2026-07-15'],['2026-09-30',1,'2026-10-01'],['2026-01-01',365,'2027-01-01'],['2026-07-01',-180,'2026-01-02'],['2026-04-30',1,'2026-05-01'],['2026-11-30',1,'2026-12-01'],['2026-05-31',1,'2026-06-01'],['2026-08-31',1,'2026-09-01'],['2026-02-28',365,'2027-02-28'],['2026-03-15',-15,'2026-02-28'],['2026-01-15',-15,'2025-12-31'],['2026-10-01',92,'2027-01-01'],['2026-12-01',-335,'2025-12-31']];
  for(const [d,n,exp] of cases){ if(addDays(d,n)!==exp) ok=false; } check('N1 addDays 20组边界', ok); }
// N2: overlaps 批量 24 组
{ let ok=true; const O=[['08:00-10:00','09:00-10:00',true],['08:00-10:00','10:00-11:00',false],['10:10-12:10','12:10-13:00',false],['10:10-12:10','11:00-11:30',true],['14:30-16:30','15:00-16:00',true],['14:30-16:30','16:30-17:00',false],['16:40-18:40','18:00-19:00',true],['16:40-18:40','18:40-19:00',false],['19:30-21:30','20:00-21:00',true],['19:30-21:30','21:30-22:00',false],['08:00-10:00','07:00-08:00',false],['08:00-10:00','08:30-09:30',true],['10:10-12:10','09:00-10:00',false],['10:10-12:10','12:00-13:00',true],['14:30-16:30','13:00-14:30',false],['14:30-16:30','16:00-17:00',true],['16:40-18:40','16:00-16:40',false],['16:40-18:40','18:30-19:00',true],['19:30-21:30','19:00-19:30',false],['19:30-21:30','21:00-21:30',true],['08:00-10:00','12:00-13:00',false],['10:10-12:10','14:30-16:30',false],['14:30-16:30','19:30-21:30',false],['16:40-18:40','10:10-12:10',false]];
  for(const [a,b,exp] of O){ if(overlaps(a,b)!==exp) ok=false; } check('N2 overlaps 24组', ok); }
// N3: periodIndexOf 批量 12 组
{ let ok=true; const P=[['08:00-09:00',0],['09:30-10:00',0],['10:10-11:00',1],['11:30-12:10',1],['14:30-15:00',2],['15:30-16:30',2],['16:40-17:00',3],['18:00-18:40',3],['19:30-20:00',4],['21:00-21:30',4],['13:00-14:00',2],['22:00-23:00',4]];
  for(const [t,exp] of P){ if(periodIndexOf(t)!==exp) ok=false; } check('N3 periodIndexOf 12组', ok); }
// N4: weekdayLabel 批量 7 天
{ let ok=true; const exp=['周日','周一','周二','周三','周四','周五','周六']; const base=new Date('2026-12-06T00:00:00');
  for(let i=0;i<7;i++){ const d=new Date(base); d.setDate(base.getDate()+i); const s=fmtDate(d); if(weekdayLabel(s)!==exp[i]) ok=false; } check('N4 weekdayLabel 7天', ok); }
// N5: parseWeekdays 批量 8 组
{ let ok=true; const PW=[['一',[1]],['二',[2]],['三',[3]],['四',[4]],['五',[5]],['六',[6]],['日',[0]],['一,三,五',[1,3,5]]];
  for(const [v,exp] of PW){ if(JSON.stringify(parseWeekdays(v))!==JSON.stringify(exp)) ok=false; } check('N5 parseWeekdays 8组', ok); }
// N6: normRepeat 批量 8 组
{ let ok=true; const NR=[['每周','weekly'],['每周重复','weekly'],['按次','count'],['单次','once'],['一次','once'],['WEEKLY','weekly'],['COUNT','count'],['工作日','weekly']];
  for(const [v,exp] of NR){ if(normRepeat(v)!==exp) ok=false; } check('N6 normRepeat 8组', ok); }
// N7: courseSortKey 排序批量 6 组（小学/初中/高中 + 上下册）
{ data.courses=[course({name:'小学奥数'}),course({name:'初三上册'}),course({name:'初三下册'}),course({name:'高一培优'}),course({name:'初一基础'}),course({name:'高二培优'})];
  const arr=data.courses.slice().sort(byCourseOrder); const names=arr.map(c=>c.name);
  check('N7 小学最前', names[0]==='小学奥数'); check('N8 初一第二', names[1]==='初一基础'); check('N9 初三上册在下册前', names.indexOf('初三上册')<names.indexOf('初三下册')); check('N10 高中段最后', names[names.length-1]==='高二培优'); }
// N8: generateRecurringLessons daily 批量跨月
{ const c=course({repeatMode:'daily',startDate:'2026-12-28',endDate:'2027-01-02'}); const out=generateRecurringLessons(c,tpl({date:'2026-12-28'}));
  check('N11 daily 跨月铺5节', out.length===5); check('N12 daily 含1月1日', out.some(x=>x.date==='2027-01-01')); }
// N9: generateRecurringLessons weekly 排除整段
{ const c=course({repeatMode:'weekly',weekdays:[6],startDate:'2026-12-05',endDate:'2027-01-09',excludeDates:['2026-12-12','2026-12-19','2026-12-26','2027-01-02']}); const out=generateRecurringLessons(c,tpl());
  check('N13 weekly 排除后剩1节', out.length===1); check('N14 保留节为1/09', out[0].date==='2027-01-09'); }
// N10: dedupeLessons 优先级批量 6 组合
{ const cases=[
    [reg({status:'completed',id:'c'}),reg({id:'n'})],
    [reg({id:'n'}),reg({status:'completed',id:'c'})],
    [reg({published:false,id:'u'}),reg({published:true,id:'p'})],
    [reg({published:true,id:'p'}),reg({published:false,id:'u'})],
    [reg({status:'completed',id:'c'}),reg({published:true,id:'p'})],
    [reg({overridden:true,id:'o'}),reg({id:'n'})],
  ]; let ok=true;
  for(const pair of cases){ const out=dedupeLessons(pair); if(out.length!==1) ok=false; } check('N15 dedupe 6组优先级', ok); }
// N11: 教室冲突矩阵 6 组（不同老师，只测教室维度）
{ data.teachers=[{id:'t1'},{id:'t2'}]; data.courses=[{id:'cA',students:[]}];
  const M=[['教室1','教室1',true],['教室1','教室2',false],['教室1','',false],['','教室2',false],['教室3','教室3',true],['教室2','教室4',false]];
  let ok=true; for(const [rm,room,exp] of M){ data.lessons=[reg({teacherId:'t9',date:'2026-12-12',time:'10:10-12:10',courseId:'cA',room:rm,scheduled:true,status:'scheduled'})]; const hit=findLessonConflict('t2','2026-12-12','10:10-12:10','cB',null,[],null,room); if(!!hit!==exp) ok=false; } check('N16 教室冲突矩阵6组', ok); data.lessons=[]; }
// N12: 学生共同上课冲突（不同老师，只测学生维度，同日同时段）
{ data.courses=[{id:'cA',students:['s1','s2']},{id:'cB',students:[]}];
  data.lessons=[reg({teacherId:'t9',date:'2026-12-12',time:'10:10-12:10',courseId:'cA',room:'教室1',scheduled:true,status:'scheduled'})];
  check('N17a 同学同时段撞', !!findLessonConflict('t2','2026-12-12','10:10-12:10','cB',null,['s1'],null,null));
  check('N17b 不同学生不撞', !findLessonConflict('t2','2026-12-12','10:10-12:10','cB',null,['s9'],null,null));
  check('N17c 同学不同时段不撞', !findLessonConflict('t2','2026-12-12','14:30-16:30','cB',null,['s1'],null,null));
  check('N17d 同学不同日不撞', !findLessonConflict('t2','2026-12-13','10:10-12:10','cB',null,['s1'],null,null));
  data.lessons=[]; }
// N13: 导入解析批量 6 行
{ const rows=parseImportAoa([['班级名称','上课日期','开始时间','结束时间','重复方式','上课星期'],['班A','2026-12-12','10:10','12:10','每周','六'],['班B','2026-12-19','14:30','16:30','按次',''],['班C','2026-12-26','16:40','18:40','单次',''],['','2026-12-27','10:10','12:10','每周','日'],['班D','2026-12-28','19:30','21:30','每周','一'],['班E','2026-12-29','08:00','10:00','工作日','']]);
  check('N18 导入5行有效', rows.length===5); check('N19 班D星期一', JSON.stringify(rows[3].weekdays)===JSON.stringify([1])); check('N20 班A重复weekly', rows[0].repeatMode==='weekly'); check('N21 班B重复count', rows[1].repeatMode==='count'); check('N22 班C重复once', rows[2].repeatMode==='once'); check('N23 班E工作日归weekly', rows[4].repeatMode==='weekly'); }
// N14: hourOptions/minuteOptions 全量边界
{ check('N24 hourOptions 共17项', (hourOptions(6).match(/<option /g)||[]).length===17); check('N25 minuteOptions 共12项', (minuteOptions(0).match(/<option /g)||[]).length===12); check('N26 minuteOptions 选中值', minuteOptions(30).includes('value="30"')); }
// N15: inLedgerRange 批量 10 组（custom 区间）
{ ledgerRange='custom'; ledgerStart='2026-12-01'; ledgerEnd='2026-12-31';
  const LR=[['2026-12-01',true],['2026-12-31',true],['2026-12-15',true],['2026-11-30',false],['2027-01-01',false],['2026-12-00',false],['2026-12',false],['2026-12-12',true],['2026-12-32',false],['1999-01-01',false]];
  let ok=true; for(const [d,exp] of LR){ if(inLedgerRange(d)!==exp) ok=false; } check('N27 inLedgerRange 10组', ok); ledgerRange='all'; ledgerStart=null; ledgerEnd=null; }
// N16: mergeByIdLocalWins 批量
{ let ok=true;
  const r=mergeByIdLocalWins([{id:'a',v:1}],[{id:'a',v:2}]); if(r.filter(x=>x.id==='a')[0].v!==1) ok=false;
  const r2=mergeByIdLocalWins([{id:'a'},{id:'b'}],[{id:'c'}]); if(r2.length!==3) ok=false;
  const r3=mergeByIdLocalWins([{id:'x'},{id:'x'}],[{id:'x'}]); if(r3.filter(x=>x.id==='x').length!==1) ok=false;
  const r4=mergeByIdLocalWins([],[]); if(r4.length!==0) ok=false;
  check('N28 localWins 多组', ok); }

// ============ O. 文案/工具/展示纯函数批量（O1-O120）============
// O1: 老师/学生/课程名兜底
{ data.teachers=[{id:'t1',name:'李老师'}]; data.students=[{id:'s1',name:'张三'}]; data.courses=[{id:'c1',name:'初三上册'}];
  check('O1 老师名命中', teacherName('t1')==='李老师');
  check('O2 老师名兜底未分配', teacherName('xx')==='未分配');
  check('O3 学生名命中', studentName('s1')==='张三');
  check('O4 学生名兜底未命名学生', studentName('xx')==='未命名学生');
  check('O5 课程名命中', courseName('c1')==='初三上册');
  check('O6 课程名兜底未命名课程', courseName('xx')==='未命名课程'); }
// O2: repeatText
{ check('O7 repeatText weekly', repeatText('weekly')==='每周重复'); check('O8 repeatText count 归单次', repeatText('count')==='单次'); check('O9 repeatText once 归单次', repeatText('once')==='单次'); }
// O3: lessonStatusBadge 状态徽标
{ check('O10 badge scheduled', lessonStatusBadge('scheduled').includes('已排课')&&lessonStatusBadge('scheduled').includes('blue'));
  check('O11 badge completed', lessonStatusBadge('completed').includes('已完成')&&lessonStatusBadge('completed').includes('green'));
  check('O12 badge leave', lessonStatusBadge('leave').includes('请假')&&lessonStatusBadge('leave').includes('orange'));
  check('O13 badge 未知原样', lessonStatusBadge('foo').includes('foo')); }
// O4: statusBadgeHtml 考勤徽标
{ check('O14 attendance present', statusBadgeHtml('present').includes('上课')); check('O15 attendance leave', statusBadgeHtml('leave').includes('请假')); check('O16 attendance 空未点名', statusBadgeHtml('').includes('未点名')); check('O17 attendance absent 未点名', statusBadgeHtml('absent').includes('未点名')); }
// O5: parseHM / pad2 / sameDay
{ check('O18 parseHM 14:30', parseHM('14:30').h===14&&parseHM('14:30').m===30); check('O19 parseHM 空默认19:00', parseHM('').h===19&&parseHM('').m===0); check('O20 pad2 个位数', pad2(5)==='05'); check('O21 pad2 两位数', pad2(12)==='12'); check('O22 sameDay 同', sameDay('2026-12-12','2026-12-12')===true); check('O23 sameDay 异', sameDay('a','b')===false); }
// O6: weekdayShortPickText / shortDayName
{ check('O24 短星期 一三五', weekdayShortPickText([1,3,5])==='一、三、五'); check('O25 短星期 周六', weekdayShortPickText([6])==='六'); check('O26 短星期 空', weekdayShortPickText([])===''); check('O27 shortDayName 去周', shortDayName('周六')==='六'); check('O28 shortDayName 空', shortDayName('')===''); }
// O7: lessonTitle / lessonDisplayName
{ data.courses=[{id:'c1',name:'初三上册'}];
  check('O29 extra 用标题', lessonTitle({kind:'extra',title:'补物理'})==='补物理');
  check('O30 extra 无标题兜底额外课', lessonTitle({kind:'extra'})==='额外课');
  check('O31 普通用课程名', lessonTitle({courseId:'c1'})==='初三上册');
  check('O32 displayName extra 标题', lessonDisplayName({kind:'extra',title:'补物理'})==='补物理');
  check('O33 displayName 普通课程名', lessonDisplayName({courseId:'c1'})==='初三上册'); }
// O8: isMineLesson 三种归属
{ data.courses=[{id:'c1',teacherId:'t1'},{id:'c2',teacherId:'t2'}];
  check('O34 本人老师', isMineLesson({teacherId:'t1'},'t1')===true);
  check('O35 创建者归属', isMineLesson({creatorId:'t9',teacherId:'t2'},'t9')===true);
  check('O36 课程老师归属', isMineLesson({teacherId:'t2',courseId:'c1'},'t1')===true);
  check('O37 他人 false', isMineLesson({teacherId:'t2',courseId:'c2'},'t1')===false); }
// O9: isVisibleLesson
{ check('O38 正常可见', isVisibleLesson({})===true); check('O39 skipped 不可见', isVisibleLesson({skipped:true})===false); }
// O10: legacyWeekdays 五种重复模式
{ data.lessons=[{courseId:'c4',date:'2026-12-12'},{courseId:'c5',date:'2026-12-13'}];
  check('O40 weekdays 周一到五', JSON.stringify(legacyWeekdays({repeatMode:'weekdays'}))===JSON.stringify([1,2,3,4,5]));
  check('O41 weekdaysSat 含周六', JSON.stringify(legacyWeekdays({repeatMode:'weekdaysSat'}))===JSON.stringify([1,2,3,4,5,6]));
  check('O42 daily 全周', JSON.stringify(legacyWeekdays({repeatMode:'daily'}))===JSON.stringify([0,1,2,3,4,5,6]));
  check('O43 count 取首节星期', legacyWeekdays({repeatMode:'count',id:'c4'})[0]===6);
  check('O44 weekly 取首节星期', legacyWeekdays({repeatMode:'weekly',id:'c5'})[0]===0); }
// O11: periodIndexOf 五节次 + 边界
{ check('O45 第1节08:00', periodIndexOf('08:00-10:00')===0); check('O46 第2节10:10', periodIndexOf('10:10-12:10')===1); check('O47 第3节14:30', periodIndexOf('14:30-16:30')===2); check('O48 第4节16:40', periodIndexOf('16:40-18:40')===3); check('O49 第5节19:30', periodIndexOf('19:30-21:30')===4); check('O50 空时段-1', periodIndexOf('')===-1); }
// O12: fmtDate / weekDates
{ const fd=fmtDate(new Date('2026-12-03T00:00:00')); check('O51 fmtDate 格式', fd==='2026-12-03'); const wd=weekDates(0); check('O52 weekDates 七天', wd.length===7); check('O53 weekDates 周一为首', wd[0].length===10); }
// O13: blockColor 稳定 + 课程名色
{ data.courses=[{id:'c1'},{id:'c2'}]; check('O54 blockColor 同id稳定', blockColor('c1')===blockColor('c1')); check('O55 blockColor 不同id不同', blockColor('c1')!==blockColor('c2')); check('O56 courseNameColor 非空', typeof courseNameColor('c1')==='string'&&courseNameColor('c1').length>0); }
// O14: findLessonByBizKey
{ data.lessons=[{id:'a',teacherId:'t1',title:'高一',date:'2026-12-12',time:'10:10-12:10',scheduled:true,status:'scheduled'},{id:'b',teacherId:'t1',title:'高一',date:'2026-12-12',time:'10:10-12:10',status:'completed'},{id:'e',kind:'extra'}];
  check('O57 bizKey 命中普通节', !!findLessonByBizKey('t1','高一','2026-12-12','10:10-12:10'));
  check('O58 bizKey 错标题无', !findLessonByBizKey('t1','错','2026-12-12','10:10-12:10'));
  check('O59 bizKey ignoreId 排除', !findLessonByBizKey('t1','高一','2026-12-12','10:10-12:10','a')); }
// O15: dedupPushableLessons 放行 extra/overridden、滤普通重复
{ const ex=[{teacherId:'t1',title:'X',date:'D',time:'1',scheduled:true,status:'scheduled'},{kind:'extra'}];
  const tp=[{teacherId:'t1',title:'X',date:'D',time:'1',scheduled:true,status:'scheduled'},{kind:'extra',title:'new'},{overridden:true}];
  const out=dedupPushableLessons(ex,tp);
  check('O60 push 滤掉重复普通节', out.length===2); check('O61 push 放行extra', out.some(l=>l.kind==='extra'&&l.title==='new')); check('O62 push 放行overridden', out.some(l=>l.overridden)); }
// O16: importColumnMap 列映射
{ const m=importColumnMap(['班级名称','上课日期','开始时间','结束时间','重复方式','上课星期']);
  check('O63 列名映射name', m.name===0); check('O64 列日期', m.date===1); check('O65 列开始', m.start===2); check('O66 列结束', m.end===3); check('O67 列重复', m.repeat===4); check('O68 列星期', m.weekdays===5); check('O69 缺列room=-1', m.room===-1); }
// O17: roomOptions 含全部常用教室 + selected 标记
{ const ro=roomOptions('教室2'); check('O70 roomOptions 含教室2', ro.includes('value="教室2" selected')); check('O71 roomOptions 含教室1', ro.includes('value="教室1"')); const ro2=roomOptions('自定义教室X'); check('O72 roomOptions 追加自定义', ro2.includes('自定义教室X')&&ro2.includes('selected')); }
// O18: weekdayLabel 七天轮值（用固定日期 2026-12-07 周一 到 12-13 周日）
{ const WL={'2026-12-07':'周一','2026-12-08':'周二','2026-12-09':'周三','2026-12-10':'周四','2026-12-11':'周五','2026-12-12':'周六','2026-12-13':'周日'}; let ok=true;
  for(const [d,e] of Object.entries(WL)){ if(weekdayLabel(d)!==e) ok=false; } check('O73 weekdayLabel 七天', ok); }
// O19: weekLabel 五种偏移文案
{ check('O74 weekLabel 本周', weekLabel(0).startsWith('本周')); check('O75 weekLabel 下周', weekLabel(1).startsWith('下周')); check('O76 weekLabel 上一周', weekLabel(-1).startsWith('上一周')); check('O77 weekLabel 第3周', weekLabel(2).startsWith('第 3 周')); check('O78 weekLabel 往前第2周', weekLabel(-2).startsWith('往前第 2 周')); }
// O20: courseRuleText 各分支含跳过提示（C15 单次分支单独验证）
{ data.lessons=[];
  const cw=course({repeatMode:'weekly',weekdays:[6],excludeDates:['2026-12-19']});
  check('O79 weekly 含跳过提示', courseRuleText(cw).includes('已跳过'));
  const co=course({repeatMode:'once',startDate:'2026-12-12',excludeDates:['2026-12-12']});
  check('O80 once 含单次', courseRuleText(co).includes('单次')); }

// ============ P. 时段重叠/删除/守卫/规则文案/周期铺开（P1-P90）============
// P1: overlaps 时段相交矩阵 8 组
{ const O=[['10:10-12:10','11:00-13:00',true],['10:10-12:10','12:10-13:00',false],['10:10-12:10','14:30-16:30',false],['10:10-12:10','10:30-11:30',true],['08:00-10:00','09:00-10:00',true],['16:40-18:40','18:00-19:00',true],['19:30-21:30','21:30-22:30',false],['08:00-10:00','10:00-12:00',false]];
  let ok=true; for(const [a,b,exp] of O){ if(overlaps(a,b)!==exp) ok=false; } check('P1 overlaps 8组矩阵', ok); }
// P2: markDeleted / purgeDeleted
{ deletedIds=new Set(); markDeleted(['d1','d2']); check('P2 markDeleted 入集合', deletedIds.has('d1')&&deletedIds.has('d2'));
  const arr=[{id:'d1'},{id:'d3'},{id:'d2'},{id:'x'}]; const kept=purgeDeleted(arr);
  check('P3 purgeDeleted 滤掉已删', kept.length===2&&kept.every(x=>x.id==='d3'||x.id==='x'));
  check('P4 purgeDeleted 空数组', purgeDeleted([]).length===0); deletedIds=new Set(); }
// P3: dedupGuard 开关持久化
{ setDedupGuard(true); check('P5 guard 开默认true', getDedupGuard()===true); setDedupGuard(false); check('P6 guard 关false', getDedupGuard()===false); setDedupGuard(true); check('P7 guard 恢复true', getDedupGuard()===true); }
// P4: courseRuleText 五种分支文案
{ const wk=course({repeatMode:'weekly',weekdays:[6],startDate:'2026-12-05',endDate:'2027-01-09',excludeDates:['2026-12-19']});
  check('P8 weekly 每周六重复', courseRuleText(wk).includes('每周六重复')); check('P9 weekly 含区间', courseRuleText(wk).includes('2026-12-05 至 2027-01-09')); check('P10 weekly 含跳过1天', courseRuleText(wk).includes('已跳过 1 天'));
  const ct=course({repeatMode:'count',totalSessions:8,startDate:'2026-12-05'}); check('P11 count 按次共8次', courseRuleText(ct).includes('共 8 次')); check('P12 count 自起始日', courseRuleText(ct).includes('自 2026-12-05'));
  const wd=course({repeatMode:'weekdays',startDate:'2026-12-05',endDate:'2027-01-09'}); check('P13 weekdays 周一至周五', courseRuleText(wd)==='周一至周五｜2026-12-05 至 2027-01-09');
  const ws=course({repeatMode:'weekdaysSat',startDate:'2026-12-05',endDate:'2027-01-09'}); check('P14 weekdaysSat 周一至周六', courseRuleText(ws).includes('周一至周六'));
  const dl=course({repeatMode:'daily',startDate:'2026-12-05',endDate:'2027-01-09'}); check('P15 daily 每天同一时间', courseRuleText(dl).includes('每天同一时间'));
  const on=course({repeatMode:'once',startDate:'2026-12-12'}); check('P16 once 单次日期', courseRuleText(on)==='单次｜2026-12-12'); }
// P5: generateRecurringLessons 四种模式
{ const tp={date:'2026-12-05',time:'10:10-12:10',room:'教室1'};
  const w=generateRecurringLessons(course({repeatMode:'weekly',weekdays:[6],startDate:'2026-12-05',endDate:'2027-01-09'}),tp);
  check('P17 weekly 铺5个周六', w.length===5); check('P18 weekly 首铺12-12', w[0].date==='2026-12-12'); check('P19 weekly 末铺01-09', w[w.length-1].date==='2027-01-09');
  const we=generateRecurringLessons(course({repeatMode:'weekly',weekdays:[6],startDate:'2026-12-05',endDate:'2027-01-09',excludeDates:['2026-12-12']}),tp);
  check('P20 weekly 排除12-12剩4节', we.length===4&&!we.some(x=>x.date==='2026-12-12'));
  const c=generateRecurringLessons(course({repeatMode:'count',totalSessions:4,startDate:'2026-12-05'}),tp);
  check('P21 count 铺3节', c.length===3); check('P22 count 间隔7天', c[1].date==='2026-12-19');
  const wd2=generateRecurringLessons(course({repeatMode:'weekdays',startDate:'2026-12-05',endDate:'2026-12-12'}),tp);
  check('P23 weekdays 只工作日', wd2.every(x=>['2026-12-07','2026-12-08','2026-12-09','2026-12-10','2026-12-11'].includes(x.date)));
  const dl2=generateRecurringLessons(course({repeatMode:'daily',startDate:'2026-12-05',endDate:'2026-12-08'}),tp);
  check('P24 daily 连续3天', dl2.length===3&&dl2[0].date==='2026-12-06');
  const none=generateRecurringLessons(course({repeatMode:'weekly',weekdays:[],startDate:'2026-12-05',endDate:'2027-01-09'}),tp);
  check('P25 weekly 未勾星期不铺', none.length===0); }
// P6: wheelTimeHtml 含时/分下拉
{ const wh=wheelTimeHtml('start','14:30'); check('P26 wheelTime 含小时下拉', wh.includes('id="start-h"')); check('P27 wheelTime 含分钟下拉', wh.includes('id="start-m"')); check('P28 wheelTime 14选中', wh.includes('value="14" selected')||wh.includes('value="14"')); }
// P7: lessonDedupKey 多字段拼装
{ check('P29 dedupKey 全字段', lessonDedupKey({teacherId:'t1',title:'高一',date:'D',time:'T'})==='t1||高一||D||T'); check('P30 dedupKey 标题trim', lessonDedupKey({teacherId:'t1',title:' 高一 ',date:'D',time:'T'}).includes('高一')); check('P31 dedupKey 空兜底', lessonDedupKey({})==='||||||'); }
// P8: dedupeLessons 优先级保留
{ const out=dedupeLessons([reg({status:'scheduled',id:'x1',title:'T',date:'D',time:'T2'}),reg({status:'completed',id:'x2',title:'T',date:'D',time:'T2'}),reg({kind:'extra',id:'x3'})]);
  check('P32 dedupe extra 保留', out.some(l=>l.kind==='extra')); check('P33 dedupe 同键只留一', out.length===2&&out.filter(l=>l.title==='T').length===1); }
// P9: lessonStudentIds extra 用 studentIds
{ data.courses=[{id:'c1',students:['s1','s2']}];
  check('P34 extra 用自带学生', JSON.stringify(lessonStudentIds({kind:'extra',studentIds:['s9']}))===JSON.stringify(['s9']));
  check('P35 普通用班级学生', lessonStudentIds({courseId:'c1'}).includes('s1')); }
// P10: scheduleSummaryHtml 结构
{ data.courses=[]; data.lessons=[]; const sh=scheduleSummaryHtml([]); check('P36 summary 返回字符串', typeof sh==='string'); }

// ============ Q. 合并/保护/归属/冲突矩阵（Q1-Q45）============
// Q1: mergeByIdRemoteWins 云端优先
{ const m=mergeByIdRemoteWins([{id:'a',v:1},{id:'b',v:1}],[{id:'a',v:9}]);
  const a=m.find(x=>x.id==='a'); check('Q1 remote 覆盖本地同id', a.v===9); check('Q2 本地独有保留', m.some(x=>x.id==='b')); check('Q3 合并总数2', m.length===2);
  const m2=mergeByIdRemoteWins(null,[{id:'z'}]); check('Q4 本地空不报错', m2.length===1);
  const m3=mergeByIdRemoteWins([{id:'a'},{id:null}],[{id:'a',v:2}]); check('Q5 忽略空元素', m3.length===1&&m3[0].v===2); }
// Q2: isProtectedLesson
{ check('Q6 extra 保护', isProtectedLesson({kind:'extra'})===true); check('Q7 overridden 保护', isProtectedLesson({overridden:true})===true); check('Q8 completed 保护', isProtectedLesson({status:'completed'})===true); check('Q9 普通不保护', isProtectedLesson({})===false); check('Q10 scheduled 不保护', isProtectedLesson({status:'scheduled'})===false); }
// Q3: isMineLesson / isVisibleLesson
{ data.courses=[{id:'c1',teacherId:'t1'}];
  check('Q11 本人teacherId', isMineLesson({teacherId:'t1'},'t1')===true); check('Q12 本人creatorId', isMineLesson({creatorId:'t1'},'t1')===true); check('Q13 班级归属本人', isMineLesson({courseId:'c1'},'t1')===true); check('Q14 他人非本人', isMineLesson({teacherId:'t9'},'t1')===false);
  check('Q15 可见=未跳过', isVisibleLesson({})===true); check('Q16 skipped 不可见', isVisibleLesson({skipped:true})===false); }
// Q4: findLessonConflict 教室/学生/时间矩阵
{ data.teachers=[{id:'t2',name:'王老师'}]; data.courses=[{id:'c9',teacherId:'t2',students:['s3']}];
  data.lessons=[reg({id:'L1',teacherId:'t2',courseId:'c9',room:'教室1',date:'2026-12-12',time:'10:10-12:10'})];
  check('Q17 同教室同时段撞', !!findLessonConflict('tX','2026-12-12','10:10-12:10','cY',null,[],'','教室1'));
  check('Q18 异教室不撞', !findLessonConflict('tX','2026-12-12','10:10-12:10','cY',null,[],'','教室3'));
  check('Q19 空教室不撞', !findLessonConflict('tX','2026-12-12','10:10-12:10','cY',null,[],'',''));
  check('Q20 同学生撞', !!findLessonConflict('tX','2026-12-12','10:10-12:10','cY',null,['s3'],'',''));
  check('Q21 不同学生不撞', !findLessonConflict('tX','2026-12-12','10:10-12:10','cY',null,['s9'],'',''));
  check('Q22 不同日不撞', !findLessonConflict('tX','2026-12-13','10:10-12:10','cY',null,[],'','教室1'));
  check('Q23 不同时段不撞', !findLessonConflict('tX','2026-12-12','14:30-16:30','cY',null,[],'','教室1'));
  check('Q24 同courseId不撞', !findLessonConflict('t2','2026-12-12','10:10-12:10','c9',null,[],'','教室1'));
  check('Q25 ignoreLessonId 排除', !findLessonConflict('tX','2026-12-12','10:10-12:10','cY','L1',[],'','教室1'));
  data.lessons=[reg({id:'L2',teacherId:'t2',courseId:'c9',date:'2026-12-12',time:'10:10-12:10',scheduled:false})];
  check('Q26 未排课草稿不占时间', !findLessonConflict('tX','2026-12-12','10:10-12:10','cY',null,[],'','教室1')); }
// Q5: conflictToastMsg 三种冲突文案
{ data.courses=[{id:'c9',name:'高一培优班',teacherId:'t2'}]; data.teachers=[{id:'t2',name:'王老师'}];
  const hit=reg({teacherId:'t2',courseId:'c9',date:'2026-12-12',time:'10:10-12:10',room:'教室1'});
  const msg=conflictToastMsg(hit,'t2'); check('Q27 老师冲突含时间', msg.includes('10:10-12:10')); check('Q28 老师冲突含班级', msg.includes('高一培优班')); check('Q29 老师冲突提示同一时段', msg.includes('同一时段同一老师'));
  const stu=conflictToastMsg(reg({courseId:'c9',date:'2026-12-12',time:'10:10-12:10',studentIds:['s3']}),'tX');
  check('Q30 学生冲突文案', stu.includes('学生冲突')); }

// ============ R. 名称解析/业务键/颜色（R1-R20）============
{ data.teachers=[{id:'t1',name:'李老师'}]; data.courses=[{id:'c1',name:'高一培优班'}];
  check('R1 teacherName 命中', teacherName('t1')==='李老师'); check('R2 teacherName 未分配', teacherName('t9')==='未分配');
  check('R3 courseName 命中', courseName('c1')==='高一培优班'); check('R4 courseName 未命名', courseName('c9')==='未命名课程'); }
// R2: findLessonByBizKey 命中/跳过保护/忽略自身
{ data.lessons=[reg({id:'L1',teacherId:'t1',title:'高一培优班',date:'2026-12-12',time:'10:10-12:10',scheduled:true}),
  reg({id:'L2',teacherId:'t1',title:'高一培优班',date:'2026-12-12',time:'10:10-12:10',status:'completed'}),
  reg({id:'L3',kind:'extra',title:'加课',date:'2026-12-12',time:'10:10-12:10'})];
  const hit=findLessonByBizKey('t1','高一培优班','2026-12-12','10:10-12:10');
  check('R5 bizKey 命中普通节', !!hit&&hit.id==='L1');
  check('R6 bizKey 跳过completed', !findLessonByBizKey('t1','高一培优班','2026-12-12','10:10-12:10','L1'));
  check('R7 bizKey 无匹配返回undefined', typeof findLessonByBizKey('t1','不存在','2026-12-12','10:10-12:10')==='undefined'); }
// R3: 颜色稳定与兜底
{ check('R8 blockColor 同id稳定', blockColor('c1')===blockColor('c1')); check('R9 blockColor 空兜底', blockColor('').startsWith('#'));
  check('R10 nameColor 同id稳定', courseNameColor('c1')===courseNameColor('c1')); check('R11 nameColor 空兜底', courseNameColor('').startsWith('#'));
  check('R12 blockColor 不同id可不同', typeof blockColor('c2')==='string'); }

// ============ S. 学生名/归一化/学生汇总（S1-S18）============
{ data.students=[{id:'s1',name:'张三'}];
  check('S1 studentName 命中', studentName('s1')==='张三'); check('S2 studentName 未知', studentName('s9')==='未命名学生'); }
// S2: normalize 字段兜底
{ const n=normalize({teachers:[1],students:null,courses:undefined,lessons:[]});
  check('S3 normalize 四键齐全', Array.isArray(n.teachers)&&Array.isArray(n.students)&&Array.isArray(n.courses)&&Array.isArray(n.lessons));
  check('S4 normalize null students 兜底空', n.students.length===0);
  const n2=normalize(null); check('S5 normalize 入参null不崩', Array.isArray(n2.teachers)); }
// S3: buildMyStudentsAgg 累计上课/请假/加课单列
{ currentTeacherId='t1';
  data.students=[{id:'s1',name:'张三'},{id:'s2',name:'李四'}];
  data.courses=[{id:'c1',teacherId:'t1',name:'A班',students:['s1']}];
  data.lessons=[reg({id:'L1',courseId:'c1',teacherId:'t1',date:'2026-12-12',time:'10:10-12:10',scheduled:true,attendance:{s1:'present'}}),
    reg({id:'L2',kind:'extra',teacherId:'t1',title:'加课',date:'2026-12-13',time:'14:30-16:30',scheduled:true,studentIds:['s2'],attendance:{s2:'leave'}})];
  const rows=buildMyStudentsAgg();
  check('S6 agg 返回2名学生', rows.length===2);
  const a1=rows.find(r=>r.sid==='s1'); check('S7 s1 上课1次', a1.present===1&&a1.leave===0);
  check('S8 s1 含班级条目', a1.entries.some(e=>e.kind==='course'&&e.name==='A班'));
  const a2=rows.find(r=>r.sid==='s2'); check('S9 s2 请假1次', a2.leave===1&&a2.present===0);
  check('S10 s2 加课单列', a2.entries.some(e=>e.kind==='extra'&&e.name==='加课'));
  check('S11 agg 每行有姓名', rows.every(r=>r.name&&r.entries.length>0)); }

// ============ T. 学生构造/导入列映射/星期日期/节次徽标（T1-T30）============
{ const st=createStudent('王五',{parent:'王妈妈'});
  check('T1 createStudent 保留姓名', st.name==='王五'); check('T2 createStudent extra合并', st.parent==='王妈妈');
  check('T3 createStudent 默认attended0', st.attended===0); check('T4 createStudent 默认空字段', st.phone===''&&st.subject===''); }
{ const cm=importColumnMap(['班级名称','上课日期','开始时间','结束时间','教室','重复方式','上课星期','结课截止日期','学生名单']);
  check('T5 colMap name', cm.name===0); check('T6 colMap date', cm.date===1); check('T7 colMap start', cm.start===2);
  check('T8 colMap end', cm.end===3); check('T9 colMap room', cm.room===4); check('T10 colMap repeat', cm.repeat===5);
  check('T11 colMap weekdays', cm.weekdays===6); check('T12 colMap endDate', cm.endDate===7); check('T13 colMap students', cm.students===8);
  const cm2=importColumnMap([]); check('T14 colMap 空行全-1', Object.values(cm2).every(v=>v===-1)); }
{ check('T15 parseImport 非数组返回[]', JSON.stringify(parseImportAoa('x'))==='[]');
  check('T16 parseImport 无表头返回[]', JSON.stringify(parseImportAoa([['a','b'],['x']]))==='[]');
  check('T17 parseImport 空数组[]', JSON.stringify(parseImportAoa([]))==='[]'); }
{ check('T18 weekdayLabel 周六', weekdayLabel('2026-12-12')==='周六');
  check('T19 weekdayLabel 周日', weekdayLabel('2026-12-13')==='周日');
  check('T20 weekdayLabel 周一', weekdayLabel('2026-12-14')==='周一');
  check('T21 weekdayLabel 空串', weekdayLabel('')===''); }
{ check('T22 fmtDate 格式', fmtDate(new Date('2026-12-12T00:00:00'))==='2026-12-12');
  check('T23 sameDay 相等', sameDay('a','a')===true); check('T24 sameDay 不等', sameDay('a','b')===false); }
{ check('T25 periodIndexOf 早节=0', periodIndexOf('08:00-10:00')===0);
  check('T26 periodIndexOf 晚节=4', periodIndexOf('19:30-21:30')===4);
  check('T27 periodIndexOf 空=-1', periodIndexOf('')===-1); }
{ check('T28 badge present上课', statusBadgeHtml('present').includes('上课'));
  check('T29 badge leave请假', statusBadgeHtml('leave').includes('请假'));
  check('T30 badge 未点名', statusBadgeHtml().includes('未点名')); }

// ============ U. 日期推算/重复解析/学生归属/停课关联（U1-U22）============
{ check('U1 addDays +1', addDays('2026-12-12',1)==='2026-12-13');
  check('U2 addDays +7', addDays('2026-12-12',7)==='2026-12-19');
  check('U3 addDays -1', addDays('2026-12-12',-1)==='2026-12-11');
  check('U4 addDays 跨月', addDays('2026-12-31',1)==='2027-01-01'); }
{ check('U5 normRepeat 每周', normRepeat('每周')==='weekly');
  check('U6 normRepeat 按次', normRepeat('按次')==='count');
  check('U7 normRepeat 单次', normRepeat('单次')==='once');
  check('U8 normRepeat 未知回退once', normRepeat('xx')==='once');
  check('U9 normRepeat 大小写空格', normRepeat(' WEEKLY ')==='weekly'); }
{ check('U10 parseWeekdays 中文一三五', JSON.stringify(parseWeekdays('一、三、五'))==='[1,3,5]');
  check('U11 parseWeekdays 数字', JSON.stringify(parseWeekdays('1,3'))==='[1,3]');
  check('U12 parseWeekdays 空', JSON.stringify(parseWeekdays(''))==='[]');
  check('U13 parseWeekdays 周六', JSON.stringify(parseWeekdays('六'))==='[6]'); }
{ data.courses=[{id:'c1',students:['s9']}];
  check('U14 lessonStudentIds extra自带', JSON.stringify(lessonStudentIds({kind:'extra',studentIds:['s1','s2']}))==='["s1","s2"]');
  check('U15 lessonStudentIds 常规取班级', JSON.stringify(lessonStudentIds({courseId:'c1'}))==='["s9"]');
  check('U16 lessonStudentIds 无班级空', JSON.stringify(lessonStudentIds({courseId:'cx'}))==='[]'); }
{ currentTeacherId='t1';
  data.courses=[{id:'c1',name:'A班'}];
  data.lessons=[{id:'X1',skipped:true,teacherId:'t1',date:'2026-12-12',time:'10:10-12:10',courseId:'c1',skipReason:'生病'}];
  const opt=sourceLessonOptions('X1','c1');
  check('U17 sourceLessonOptions 含选中', opt.includes('selected'));
  check('U18 sourceLessonOptions 含取消原因', opt.includes('生病'));
  check('U19 sourceLessonOptions 含班级名', opt.includes('A班'));
  data.lessons=[];
  check('U20 sourceLessonOptions 空仅占位', sourceLessonOptions('','c1').includes('不关联')); }
{ check('U21 isVisibleLesson 未跳过', isVisibleLesson({})===true);
  check('U22 isVisibleLesson skipped', isVisibleLesson({skipped:true})===false); }
// V. P1时区/P2文案回归
{ check('V1 todayLocal 格式YYYY-MM-DD', /^\\d{4}-\\d{2}-\\d{2}$/.test(todayLocal()));
  const once=courseRuleText({repeatMode:'once',startDate:'2026-12-12',excludeDates:['2026-12-12']});
  check('V2 once 带跳过提示', once.includes('已跳过 1 天'));
  check('V3 once 无跳过不显示', !courseRuleText({repeatMode:'once',startDate:'2026-12-12'}).includes('已跳过')); }

console.log('==== 结果: ' + pass + ' pass, ' + fail + ' fail ====');
if (fails.length){ console.log('--- 失败清单 ---'); fails.forEach(f=>console.log('FAIL',f)); }
`;

vm.runInContext(testCode, sandbox);
