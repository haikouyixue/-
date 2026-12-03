// 新规则专项：逐条冲突校验（老师/学生/班级/教室独立判定）+ 保存前弹窗拦截
// 运行：node test-conflict-rules.js
const fs = require('fs');
const path = require('path');
const vm = require('vm');

const store = {};
const sandbox = {
  console,
  localStorage: { getItem: k => (k in store ? store[k] : null), setItem: (k, v) => { store[k] = String(v); }, removeItem: k => { delete store[k]; } },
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
render = function() {}; toast = function() {}; closeModal = function() {};
let modalBody = ''; let modalTitle = ''; openModal = function(t, b) { modalTitle = t; modalBody = b; };
let pass = 0, fail = 0; const fails = [];
function check(name, cond) { if (cond) { pass++; } else { fail++; fails.push(name); } }

// 基础数据：t1 老师，cA 班（学生 s1,s2），cB 班（学生 s3）
data.teachers = [{id:'t1',name:'李老师'},{id:'t2',name:'王老师'}];
data.students = [{id:'s1',name:'张三'},{id:'s2',name:'李四'},{id:'s3',name:'王五'}];
data.courses = [
  {id:'cA',name:'初三培优班',teacherId:'t1',students:['s1','s2']},
  {id:'cB',name:'高一竞赛班',teacherId:'t2',students:['s3']},
];
// 已有：t1 在 2026-12-12 10:10-12:10 教室1 排了 cA
data.lessons = [
  {id:'L1',courseId:'cA',teacherId:'t1',title:'初三培优班',date:'2026-12-12',time:'10:10-12:10',room:'教室1',scheduled:true,status:'scheduled',kind:'recurring',studentIds:['s1','s2']},
];

// ① 老师冲突：同老师同日同时段 → teacher
{ const r = checkScheduleConflicts('t1','2026-12-12','10:10-12:10','cX',null,[],null,'教室2',true);
  check('R1 同老师同时段命中 teacher', r.some(c=>c.type==='teacher')); }
// 不同老师、不同班、学生无交集，即使同日同时段也不冲突
{ const r = checkScheduleConflicts('t2','2026-12-12','10:10-12:10','cB',null,['s3'],null,'教室3',true);
  check('R2 不同老师不同班无交集不冲突', r.length===0); }
// 学生冲突：t2 老师带 s1（s1 已在 t1 的 cA）同日同时段 → student，并列出冲突学生
{ const r = checkScheduleConflicts('t2','2026-12-12','10:10-12:10','cB',null,['s1'],null,null,true);
  const st = r.find(c=>c.type==='student');
  check('R3 学生撞班命中 student', !!st);
  check('R4 列出冲突学生 s1', st && st.sharedStudents.includes('s1')); }
// 班级冲突：同班级（同名规范化）同日同时段 → course
{ const r = checkScheduleConflicts('t1','2026-12-12','10:10-12:10','cA',null,[],null,'教室2',true);
  check('R5 同 courseId 自身已被排除不算', !r.some(c=>c.type==='course')); }
{ const r = checkScheduleConflicts('t1','2026-12-12','10:10-12:10','cNEW',null,[],null,'教室2',true);
  // cNEW 无对应 course，按名匹配不到；这里用同名标题场景
  check('R6 空 courseId 不误判班级', !r.some(c=>c.type==='course')); }
// 同名班级（不同 courseId，名字规范化相同）→ course 冲突（用不同老师避免先命中 teacher）
data.courses.push({id:'cDUP',name:'初三培优班',teacherId:'t2',students:[]});
{ const r = checkScheduleConflicts('t2','2026-12-12','10:10-12:10','cDUP',null,[],null,'教室2',true);
  check('R7 同名不同courseId 命中 course', r.some(c=>c.type==='course')); }
// 教室冲突：同教室同时段 → room
{ const r = checkScheduleConflicts('t2','2026-12-12','10:10-12:10','cB',null,['s3'],null,'教室1',true);
  check('R8 同教室同时段命中 room', r.some(c=>c.type==='room')); }
// 不同教室不冲突
{ const r = checkScheduleConflicts('t2','2026-12-12','10:10-12:10','cB',null,['s3'],null,'教室5',true);
  check('R9 不同教室不冲突', !r.some(c=>c.type==='room')); }
// 名单未定 checkStudents=false：只校验老师/班级/教室，跳过学生
{ const r = checkScheduleConflicts('t2','2026-12-12','10:10-12:10','cB',null,['s1'],null,null,false);
  check('R10 名单未定跳过学生冲突', !r.some(c=>c.type==='student')); }
// 不同日不冲突
{ const r = checkScheduleConflicts('t1','2026-12-13','10:10-12:10','cX',null,[],null,'教室2',true);
  check('R11 不同日不冲突', r.length===0); }
// 不同时段不冲突
{ const r = checkScheduleConflicts('t1','2026-12-12','14:30-16:30','cX',null,[],null,'教室2',true);
  check('R12 不同时段不冲突', r.length===0); }
// 未排课草稿不占时间
data.lessons.push({id:'L2',courseId:'cZ',teacherId:'t1',title:'草稿',date:'2026-12-12',time:'10:10-12:10',room:'教室1',scheduled:false,status:'scheduled'});
{ const r = checkScheduleConflicts('t1','2026-12-12','10:10-12:10','cX',null,[],null,'教室2',true);
  check('R13 未排草稿不占时间', r.filter(c=>c.lesson.id==='L2').length===0); }
// 弹窗拦截：blockOnConflict 有冲突返回 true 且打开弹窗，弹窗含冲突学生名
{ const r = checkScheduleConflicts('t2','2026-12-12','10:10-12:10','cB',null,['s1'],null,null,true);
  const blocked = blockOnConflict(r);
  check('R14 blockOnConflict 命中返回true', blocked===true);
  check('R15 弹窗列出冲突学生姓名', modalBody.includes('张三'));
  check('R16 弹窗标题为未保存', modalTitle.includes('未保存')); }
// 无冲突 blockOnConflict 返回 false 且不弹窗
{ modalBody=''; const blocked = blockOnConflict([]);
  check('R17 无冲突不拦截', blocked===false);
  check('R18 无冲突不弹窗', modalBody===''); }
// 兼容旧接口 findLessonConflict 返回命中节
{ const hit = findLessonConflict('t1','2026-12-12','10:10-12:10','cX',null,[],null,'教室2');
  check('R19 findLessonConflict 仍返回命中节', !!hit && hit.id==='L1'); }
// 多类同时命中不互斥：同老师 + 同教室 同时撞同一节 → teacher 与 room 都要收集（教室不再被吞）
{ const r = checkScheduleConflicts('t1','2026-12-12','10:10-12:10','cX',null,[],null,'教室1',true);
  check('R20 老师+教室同节同时命中 teacher', r.some(c=>c.type==='teacher'));
  check('R21 老师+教室同节同时命中 room（不被短路吞掉）', r.some(c=>c.type==='room')); }
// 学生 + 同教室 同时撞同一节 → student 与 room 都要收集
{ const r = checkScheduleConflicts('t2','2026-12-12','10:10-12:10','cB',null,['s1'],null,'教室1',true);
  check('R22 学生+教室同节同时命中 student', r.some(c=>c.type==='student'));
  check('R23 学生+教室同节同时命中 room（不被短路吞掉）', r.some(c=>c.type==='room')); }
// 弹窗同时列出老师冲突与教室冲突两类文案
{ const r = checkScheduleConflicts('t1','2026-12-12','10:10-12:10','cX',null,[],null,'教室1',true);
  modalBody=''; blockOnConflict(r);
  check('R24 弹窗含老师冲突文案', modalBody.includes('老师冲突'));
  check('R25 弹窗含教室冲突文案', modalBody.includes('教室冲突')); }

console.log('==== 结果: ' + pass + ' pass, ' + fail + ' fail ====');
if (fails.length) { console.log('失败项:'); fails.forEach(f=>console.log('  ✗ '+f)); }
`;

vm.runInContext(testCode, sandbox);
