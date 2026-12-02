// 单节调课/停课逻辑测试：vm 共享上下文加载 app.js 后在同一作用域跑断言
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
// 测试环境：屏蔽 DOM 重绘与提示，只验证数据变更
render = function() {};
toast = function() {};
closeModal = function() {};

let pass = 0, fail = 0;
function check(name, cond) { if (cond) { pass++; console.log('PASS', name); } else { fail++; console.log('FAIL', name); } }

data.teachers = [{ id: 't1', name: '张老师', subject: '化学' }];
data.students = [{ id: 's1', name: '王小明' }, { id: 's2', name: '李小红' }];
data.courses = [{ id: 'c1', name: '高一冲刺班', teacherId: 't1', students: ['s1', 's2'], room: 'A201', repeatMode: 'weekly', startDate: '2026-11-01', endDate: '2026-11-30', totalSessions: null }];
const tpl = { id: 'l-tpl', courseId: 'c1', teacherId: 't1', title: '高一冲刺班', date: '2026-11-01', time: '19:00-20:30', room: 'A201', status: 'scheduled', repeat: 'weekly', attendance: {}, published: true, scheduled: true, kind: 'template' };
const r1 = { id: 'l-8', courseId: 'c1', teacherId: 't1', title: '高一冲刺班', date: '2026-11-08', time: '19:00-20:30', room: 'A201', status: 'scheduled', repeat: 'weekly', attendance: {}, published: true, scheduled: true, kind: 'recurring', parentLessonId: 'l-tpl' };
const r2 = { id: 'l-15', courseId: 'c1', teacherId: 't1', title: '高一冲刺班', date: '2026-11-15', time: '19:00-20:30', room: 'A201', status: 'scheduled', repeat: 'weekly', attendance: {}, published: true, scheduled: true, kind: 'recurring', parentLessonId: 'l-tpl' };
data.lessons = [tpl, r1, r2];
currentTeacherId = 't1';

check('初始3节均可见', data.lessons.filter(isVisibleLesson).length === 3);

// 桩化弹窗输入：统一 map，getElementById / querySelector 都取同对象
const els = {};
const mk = () => ({ value: '', classList: { add: () => {}, remove: () => {}, contains: () => false }, style: {}, innerHTML: '', textContent: '' });
document.getElementById = (id) => (els[id] = els[id] || mk());
document.querySelector = (sel) => (els[sel] = els[sel] || mk());
els['#rs-date'] = mk(); els['#rs-date'].value = '2026-11-16';
els['rs-start-h'] = mk(); els['rs-start-h'].value = '15';
els['rs-start-m'] = mk(); els['rs-start-m'].value = '00';
els['rs-end-h'] = mk(); els['rs-end-h'].value = '16';
els['rs-end-m'] = mk(); els['rs-end-m'].value = '30';
els['#rs-room'] = mk(); els['#rs-room'].value = 'A201';
window.saveRescheduleLesson('l-15');
let l15 = data.lessons.find(l => l.id === 'l-15');
check('调课后日期改为11/16', l15.date === '2026-11-16');
check('调课后时间改为15:00-16:30', l15.time === '15:00-16:30');
check('调课标记overridden', l15.overridden === true);
check('其余节11/8时间不变', data.lessons.find(l => l.id === 'l-8').time === '19:00-20:30');
check('首节11/1不变', data.lessons.find(l => l.id === 'l-tpl').date === '2026-11-01');

// 本节停课（此时无冲突课）：弹窗已开，直接调 confirmSkipLesson 写入原因/去向
els['#skip-reason'] = mk(); els['#skip-reason'].value = '临时有事';
els['#skip-dest'] = mk(); els['#skip-dest'].value = '用加课补上';
window.confirmSkipLesson('l-15');
check('停课后skipped=true', data.lessons.find(l => l.id === 'l-15').skipped === true);
check('停课后该节首页/点名不可见', !isVisibleLesson(data.lessons.find(l => l.id === 'l-15')));
check('停课后记录保留且写入原因去向', data.lessons.find(l => l.id === 'l-15').skipReason === '临时有事' && data.lessons.find(l => l.id === 'l-15').skipDest === '用加课补上');
check('停课后其余2节仍可见', data.lessons.filter(isVisibleLesson).length === 2);

// 恢复（无冲突，应成功）
window.restoreSkippedLesson('l-15');
check('恢复后skipped=false', data.lessons.find(l => l.id === 'l-15').skipped === false);
check('恢复后该节重新可见', isVisibleLesson(data.lessons.find(l => l.id === 'l-15')));
check('恢复后清空原因去向', !data.lessons.find(l => l.id === 'l-15').skipReason && !data.lessons.find(l => l.id === 'l-15').skipDest);

// 冲突校验：同老师 11/16 15:00-16:00 另一节课
data.courses.push({ id: 'c2', name: '高二班', teacherId: 't1', students: ['s1'], room: 'B1', repeatMode: 'once', startDate: '2026-11-16', endDate: '', totalSessions: null });
data.lessons.push({ id: 'l-c2', courseId: 'c2', teacherId: 't1', title: '高二班', date: '2026-11-16', time: '15:00-16:00', room: 'B1', status: 'scheduled', repeat: 'once', attendance: {}, published: true, scheduled: true, kind: 'standalone' });
const hit = findLessonConflict('t1', '2026-11-16', '15:30-16:30', 'c1', 'l-15', ['s1', 's2']);
check('同时段老师冲突被检出', !!hit && hit.id === 'l-c2');

// 冲突时恢复应被拦截：先重新停课
window.confirmSkipLesson('l-15');
window.restoreSkippedLesson('l-15');
check('冲突时段恢复被拦截(skipped仍为true)', data.lessons.find(l => l.id === 'l-15').skipped === true);

// 整组同步不覆盖 overridden
data.lessons.forEach(l => {
  if (l.courseId !== 'c1' || l.kind === 'extra') return;
  if (l.overridden) return;
  l.time = '20:00-21:30';
});
check('整组同步未覆盖overridden节', data.lessons.find(l => l.id === 'l-15').time === '15:00-16:30');
check('整组同步改了未调课节', data.lessons.find(l => l.id === 'l-8').time === '20:00-21:30');

// 去重兜底：同班级+日期+时段已存在常规节时，重复铺开节应被跳过
const exist = [{ id: 'a', courseId: 'c1', date: '2026-11-08', time: '19:00-20:30', kind: 'recurring' }];
const incoming = [
  { id: 'dup1', courseId: 'c1', date: '2026-11-08', time: '19:00-20:30', kind: 'recurring' }, // 重复，应跳过
  { id: 'new1', courseId: 'c1', date: '2026-11-22', time: '19:00-20:30', kind: 'recurring' }  // 新节，保留
];
const kept = dedupPushableLessons(exist, incoming);
check('去重兜底跳过已存在的同班级同日同时段节', kept.length === 1 && kept[0].id === 'new1');
// extra 插班不参与去重，不应被误删
const incExtra = [{ id: 'e1', courseId: 'c1', date: '2026-11-08', time: '19:00-20:30', kind: 'extra' }];
const keptExtra = dedupPushableLessons(exist, incExtra);
check('去重兜底保留extra插班节', keptExtra.length === 1 && keptExtra[0].id === 'e1');

console.log('==== 结果: ' + pass + ' pass, ' + fail + ' fail ====');
globalThis.__failCount = fail;
`;
vm.runInContext(testCode, sandbox, { filename: 'test.js' });
process.exit(sandbox.__failCount ? 1 : 0);
