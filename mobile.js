/* ============================================================
   海口易学 · 手机端基础层（mobile.js）
   职责：云端读写/Realtime（照搬 app.js 1-404）、数据归一化与合并、
   判定/去重/日期工具、登录层、底部 sheet 外壳、渲染路由。
   视图与操作表单由 mobile-mod-classes.js / mobile-mod-home.js 注册。
   所有云端合并/去重/导出逻辑逐行对照 app.js，禁止凭记忆改写。
   ============================================================ */

// ===== 常量（与桌面端一致）=====
const STORAGE_KEY = 'edu-demo-v3';
const SHARE_PASSCODE = '123456';
const GATE_KEY = 'edu-demo-v3-gate-passed';
const LOGIN_KEY = 'edu-demo-v3-current-teacher';
const DELETED_KEY = 'edu-demo-v3-deleted-ids';
const OFFLINE_QUEUE_KEY = 'edu-demo-v3-offline-queue';
const DEDUP_SETTING_KEY = 'edu-demo-v3-dedup-guard';

const SUPABASE_URL = 'https://ryoepclfewaiaonywnue.supabase.co';
const SUPABASE_ANON_KEY = 'sb_publishable_M1V1dRPaMWi99P_TFwWZmA_csHDy5mw';
const CLOUD_TABLE = 'edu_state';
const CLOUD_ROW_ID = 'main';

// ===== 全局状态（与 app.js 同名同义）=====
let sb = null;
let sbReady = false;
let cloudTimer = null;
let lastCloudJson = '';
let realtimeChannel = null;
let lastRemoteJson = '';
let pendingOfflineJson = '';
let sessionBaselineJson = '';
let pendingRestoreTeacher = '';

let data = seedData();
let currentTeacherId = '';
let loggedIn = false;
let dirtyThisSession = false;
// 视图状态
let currentTab = 'dashboard';
let currentPage = '';          // 「我的」二级页：myStudents/notifications/data/teacherDirectory/studentDirectory/importPage/exportsPage/dedupPage
let pageView = 'week';         // week | month | year（首页/通知/点名共用）
let pageWeekOffset = 0;
let pageMonthCursor = new Date().toISOString().slice(0, 7);
let pageYearCursor = new Date().getFullYear();
let scheduleView = 'week';
let monthCursor = new Date().toISOString().slice(0, 7);
let yearCursor = new Date().getFullYear();
let weekOffset = 0;
let attendanceTab = 'pending';
let classesTab = 'scheduled';
let noticeTab = 'today';
let summaryCourseId = '';
let detailTarget = null;
let ledgerCourseId = null;
let ledgerStudentId = '';
let ledgerMode = 'course';
let ledgerRange = 'all';
let ledgerStart = '';
let ledgerEnd = '';

// ===== 删除黑名单（照搬 app.js 29-41）=====
let deletedIds = new Set(JSON.parse(localStorage.getItem(DELETED_KEY) || '[]'));
function persistDeletedIds() { try { localStorage.setItem(DELETED_KEY, JSON.stringify([...deletedIds])); } catch (e) {} }
function markDeleted(ids) { (ids || []).forEach(id => { if (id) deletedIds.add(id); }); persistDeletedIds(); }
function purgeDeleted(arr) { return (arr || []).filter(x => x && x.id && !deletedIds.has(x.id)); }

// ===== 云端连接（照搬 app.js 43-88）=====
function initCloud() {
  if (!SUPABASE_URL || !SUPABASE_ANON_KEY) return;
  if (!window.supabase) {
    console.error('[Supabase] SDK 未加载（window.supabase 缺失），检查 jsDelivr 脚本是否被拦截');
    setSyncBadge('offline', '云端未连接');
    return;
  }
  try {
    sb = window.supabase.createClient(SUPABASE_URL, SUPABASE_ANON_KEY, { auth: { persistSession: false } });
    sbReady = true;
    setSyncBadge('online', '已连接云端');
    subscribeRealtime();
  } catch (e) {
    console.error('[Supabase init]', e);
    sbReady = false;
    setSyncBadge('offline', '云端连接失败');
  }
}

function subscribeRealtime() {
  if (!sb || realtimeChannel) return;
  try {
    realtimeChannel = sb
      .channel('edu-state-changes')
      .on('postgres_changes', { event: '*', schema: 'public', table: CLOUD_TABLE, filter: `id=eq.${CLOUD_ROW_ID}` },
        (payload) => {
          const row = payload?.new;
          if (!row || !row.data) return;
          const incoming = JSON.stringify(row.data);
          if (incoming === lastRemoteJson || incoming === lastCloudJson) return;
          lastRemoteJson = incoming;
          pullCloud(true);
        })
      .subscribe((status) => {
        if (status === 'CHANNEL_ERROR' || status === 'TIMED_OUT') {
          console.warn('[Realtime] 订阅未生效（可能未开启表级 realtime 发布），已退回手动/保存前同步');
        }
      });
  } catch (e) { console.warn('[Realtime subscribe]', e); }
}

function setSyncBadge(state, text) {
  const el = document.getElementById('syncBadge');
  if (!el) return;
  el.className = 'sync-badge ' + state;
  el.textContent = text;
}

function seedData() { return { teachers: [], students: [], courses: [], lessons: [] }; }

// ===== 归一化（照搬 app.js 116-159）=====
function normalize(d) {
  if (!d || typeof d !== 'object') return seedData();
  d.teachers = d.teachers || [];
  d.students = d.students || [];
  d.courses = d.courses || [];
  d.lessons = d.lessons || [];
  d.lessons.forEach(l => { if (l.published === undefined) l.published = true; });
  const hasScheduled = new Set(d.lessons.filter(l => l.scheduled).map(l => l.courseId));
  d.lessons = d.lessons.filter(l => !(hasScheduled.has(l.courseId) && !l.scheduled));
  const courseNameById = {};
  (d.courses || []).forEach(c => { if (c && c.id) courseNameById[c.id] = c.name; });
  d.lessons.forEach(l => {
    if (l && l.courseId && courseNameById[l.courseId] && !isProtectedLesson(l)) {
      l.title = courseNameById[l.courseId];
    }
  });
  d.lessons = dedupeLessons(d.lessons);
  d.teachers = purgeDeleted(d.teachers);
  d.courses = purgeDeleted(d.courses);
  d.lessons = purgeDeleted(d.lessons);
  d.students = purgeDeleted(d.students);
  const validStudentIds = new Set(d.students.map(s => s.id));
  d.courses.forEach(c => {
    if (Array.isArray(c.students)) c.students = c.students.filter(sid => validStudentIds.has(sid));
    if (c.roster && typeof c.roster === 'object') {
      Object.keys(c.roster).forEach(sid => { if (!validStudentIds.has(sid)) delete c.roster[sid]; });
    }
  });
  d.lessons.forEach(l => {
    if (Array.isArray(l.studentIds)) l.studentIds = l.studentIds.filter(sid => validStudentIds.has(sid));
  });
  return d;
}

// ===== 保存/上云/拉云（照搬 app.js 168-307）=====
function saveData(dataArg) {
  dirtyThisSession = true;
  const json = JSON.stringify(dataArg);
  if (json === lastCloudJson) return;
  if (!sbReady) { setSyncBadge('offline', '未联网，改动暂存本机内存，联网后请点「刷新同步」'); return; }
  setSyncBadge('syncing', '同步中…');
  clearTimeout(cloudTimer);
  cloudTimer = setTimeout(() => pushCloud(json), 600);
}

async function pushCloud(json) {
  if (!sbReady) return;
  try {
    let local = normalize(JSON.parse(json));
    const { data: row, error } = await sb.from(CLOUD_TABLE).select('data').eq('id', CLOUD_ROW_ID).maybeSingle();
    if (error) throw error;
    if (row && row.data) {
      const remote = normalize(row.data);
      local = normalize({
        teachers: mergeByIdLocalWins(purgeDeleted(local.teachers), purgeDeleted(remote.teachers)),
        courses: mergeByIdLocalWins(purgeDeleted(local.courses), purgeDeleted(remote.courses)),
        lessons: mergeByIdLocalWins(purgeDeleted(local.lessons), purgeDeleted(remote.lessons)),
        students: mergeByIdLocalWins(purgeDeleted(local.students), purgeDeleted(remote.students))
      });
    }
    const payload = { id: CLOUD_ROW_ID, data: local, updated_at: new Date().toISOString() };
    const { error: upErr } = await sb.from(CLOUD_TABLE).upsert(payload);
    if (upErr) throw upErr;
    lastCloudJson = JSON.stringify(local);
    lastRemoteJson = lastCloudJson;
    pendingOfflineJson = '';
    setSyncBadge('online', '已同步云端');
    return true;
  } catch (e) {
    console.error('[Supabase push]', e);
    setSyncBadge('offline', '云端保存失败，请联网后重试');
    return false;
  }
}

function mergeByIdLocalWins(localArr, remoteArr) {
  const map = new Map();
  (localArr || []).forEach(x => { if (x && x.id) map.set(x.id, x); });
  (remoteArr || []).forEach(x => { if (!x || !x.id) return; if (!map.has(x.id)) map.set(x.id, x); });
  return Array.from(map.values());
}

function mergeByIdRemoteWins(localArr, remoteArr) {
  const map = new Map();
  (remoteArr || []).forEach(x => { if (x && x.id) map.set(x.id, x); });
  (localArr || []).forEach(x => { if (!x || !x.id) return; if (!map.has(x.id)) map.set(x.id, x); });
  return Array.from(map.values());
}

// sheet 打开期间收到远端更新：只合并内存，关闭 sheet 后再重渲染，不打断填写
let sheetOpen = false;
let pendingRerender = false;

async function pullCloud(silent) {
  if (!sbReady) {
    if (!silent) setSyncBadge('offline', '云端未连接，请联网后打开');
    return;
  }
  try {
    const { data: row, error } = await sb.from(CLOUD_TABLE).select('data,updated_at').eq('id', CLOUD_ROW_ID).maybeSingle();
    if (error) throw error;
    const remote = row && row.data ? normalize(row.data) : null;
    const remoteCount = remote ? (remote.teachers.length + remote.lessons.length + remote.students.length) : 0;
    if (!remote || remoteCount === 0) {
      const fresh = seedData();
      data = fresh;
      lastCloudJson = JSON.stringify(fresh);
      if (!silent) { loggedIn = false; currentTeacherId = ''; saveLogin(); renderLogin(); }
      return;
    }
    lastRemoteJson = JSON.stringify(remote);
    const merged = normalize({
      teachers: mergeByIdRemoteWins(purgeDeleted(data.teachers || []), purgeDeleted(remote.teachers)),
      courses: mergeByIdRemoteWins(purgeDeleted(data.courses || []), purgeDeleted(remote.courses)),
      lessons: mergeByIdRemoteWins(purgeDeleted(data.lessons || []), purgeDeleted(remote.lessons)),
      students: mergeByIdRemoteWins(purgeDeleted(data.students || []), purgeDeleted(remote.students))
    });
    const mergedJson = JSON.stringify(merged);
    data = merged;
    lastCloudJson = mergedJson;
    if (!silent) setSyncBadge('online', '已同步云端');
    if (!loggedIn && pendingRestoreTeacher && gatePassed()) {
      const rt = data.teachers.find(t => t.id === pendingRestoreTeacher);
      if (rt) { currentTeacherId = rt.id; loggedIn = true; saveLogin(); pendingRestoreTeacher = ''; enterApp(); return; }
      pendingRestoreTeacher = '';
    }
    const still = data.teachers.find(t => t.id === currentTeacherId);
    if (loggedIn && still) {
      if (sheetOpen) { pendingRerender = true; } else { render(); }
    } else if (!silent && loggedIn) { loggedIn = false; currentTeacherId = ''; enterLogin(); }
    else if (!silent) { renderLogin(); }
  } catch (e) {
    console.error('[Supabase pull]', e);
    if (!silent) setSyncBadge('offline', '云端读取失败，请联网后打开');
  }
}

// ===== 导出 CSV（照搬 app.js 310-404）=====
function downloadCsv(filename, headers, rows) {
  const esc = v => { const s = String(v ?? ''); return /[",\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s; };
  const lines = [headers, ...rows].map(r => r.map(esc).join(',')).join('\n');
  const blob = new Blob(['﻿' + lines], { type: 'text/csv;charset=utf-8' });
  const a = document.createElement('a');
  a.href = URL.createObjectURL(blob);
  a.download = filename;
  a.click();
  URL.revokeObjectURL(a.href);
}

function exportAttendanceCsv() {
  const mine = data.lessons.filter(l => l.teacherId === currentTeacherId).sort((a, b) => a.date.localeCompare(b.date) || a.time.localeCompare(b.time));
  const rows = []; let seq = 0;
  mine.forEach(l => {
    lessonStudentIds(l).forEach(sid => {
      seq += 1;
      const st = data.students.find(x => x.id === sid);
      const att = l.attendance?.[sid];
      const reason = att === 'leave' ? (l.leaveReason?.[sid] || '') : '';
      rows.push([seq, l.date, l.time, l.title, st?.name || '未命名学生', att === 'present' ? '上课' : att === 'leave' ? '请假' : '未点名', reason]);
    });
  });
  downloadCsv('签到考勤明细.csv', ['序号', '日期', '时间', '课程', '学生', '考勤', '请假理由'], rows);
}

function exportLedgerCsv(courseId) {
  const course = data.courses.find(c => c.id === courseId);
  if (!course) return toast('未找到班级');
  const courseLessons = data.lessons.filter(l => (l.courseId === course.id || (l.kind === 'extra' && l.courseId === course.id)) && inLedgerRange(l.date)).sort((a, b) => a.date.localeCompare(b.date) || a.time.localeCompare(b.time));
  const summary = {};
  course.students.forEach(sid => { summary[sid] = { present: 0, leave: 0 }; });
  const rows = []; let seq = 0;
  courseLessons.forEach(l => {
    lessonStudentIds(l).forEach(sid => {
      summary[sid] = summary[sid] || { present: 0, leave: 0 };
      const st = data.students.find(x => x.id === sid);
      const att = l.attendance?.[sid];
      if (att === 'present') summary[sid].present++;
      else if (att === 'leave') summary[sid].leave++;
      const reason = att === 'leave' ? (l.leaveReason?.[sid] || '') : '';
      seq += 1;
      rows.push([seq, l.date, l.time, course.name, st?.name || '未命名学生', att === 'present' ? '上课' : att === 'leave' ? '请假' : '未点名', reason, `累计上课 ${summary[sid].present}`, `累计请假 ${summary[sid].leave}`]);
    });
  });
  const rangeTag = ledgerRange === 'all' ? '全部' : ledgerRange === 'week' ? '本周' : ledgerRange === 'month' ? '本月' : ledgerRange === 'year' ? '本年' : `${ledgerStart || '起'}至${ledgerEnd || '止'}`;
  const body = [];
  body.push(['考勤台账（按班级 · ' + rangeTag + '）']);
  body.push(['序号', '日期', '时间', '班级', '学生', '考勤', '请假理由', '累计上课', '累计请假']);
  rows.forEach(r => body.push(r));
  body.push([]);
  body.push(['学生累计汇总']);
  body.push(['学生', '上课次数', '请假次数']);
  course.students.forEach(sid => { const st = data.students.find(x => x.id === sid); const sm = summary[sid] || { present: 0, leave: 0 }; body.push([st?.name || '未命名学生', sm.present, sm.leave]); });
  downloadCsv(`${course.name}_考勤台账_${rangeTag}.csv`, body[1], body.slice(2));
}

function exportStudentLedgerCsv(studentId) {
  const student = data.students.find(s => s.id === studentId);
  if (!student) return toast('未找到学生');
  const myLessons = data.lessons.filter(l => l.teacherId === currentTeacherId && inLedgerRange(l.date) && lessonStudentIds(l).includes(studentId))
    .sort((a, b) => a.date.localeCompare(b.date) || a.time.localeCompare(b.time));
  let present = 0, leave = 0; const rows = []; let seq = 0;
  myLessons.forEach(l => {
    const att = l.attendance?.[studentId];
    if (att === 'present') present++;
    else if (att === 'leave') leave++;
    const reason = att === 'leave' ? (l.leaveReason?.[studentId] || '') : '';
    const cname = l.kind === 'extra' ? (l.title || '额外课') : courseName(l.courseId);
    seq += 1;
    rows.push([seq, l.date, l.time, cname, att === 'present' ? '上课' : att === 'leave' ? '请假' : '未点名', reason]);
  });
  const rangeTag = ledgerRange === 'all' ? '全部' : ledgerRange === 'week' ? '本周' : ledgerRange === 'month' ? '本月' : ledgerRange === 'year' ? '本年' : `${ledgerStart || '起'}至${ledgerEnd || '止'}`;
  const body = [];
  body.push([`考勤台账（按学生 · ${student.name} · ${rangeTag}）`]);
  body.push(['序号', '日期', '时间', '班级/课程', '考勤', '请假理由']);
  rows.forEach(r => body.push(r));
  body.push([]);
  body.push(['学生累计汇总']);
  body.push(['学生', '上课次数', '请假次数']);
  body.push([student.name, present, leave]);
  downloadCsv(`${student.name}_出勤记录_${rangeTag}.csv`, body[1], body.slice(2));
}

// ===== 判定与工具（照搬 app.js 465-768）=====
function teacherName(id) { return data.teachers.find(t => t.id === id)?.name || '未分配'; }
function studentName(id) { return data.students.find(s => s.id === id)?.name || '未命名学生'; }
function courseName(id) { return data.courses.find(c => c.id === id)?.name || '未命名课程'; }

function isMineLesson(l, teacherId) {
  const me = teacherId || currentTeacherId;
  if (l.teacherId === me || l.creatorId === me) return true;
  const course = data.courses.find(c => c.id === l.courseId);
  return !!(course && course.teacherId === me);
}
function isVisibleLesson(l) { return !l.skipped; }

function createStudent(name, extra = {}) {
  return { id: 's' + Date.now() + Math.floor(Math.random() * 100000), name, parent: '', phone: '', remark: '', subject: '', attended: 0, archived: false, ...extra };
}

function statusBadgeHtml(s) {
  return s === 'present' ? '<span class="badge green">上课</span>' : s === 'leave' ? '<span class="badge orange">请假</span>' : '<span class="badge gray">未点名</span>';
}

function studentActiveOn(course, sid, dateStr) {
  const rec = course?.roster?.[sid];
  if (rec?.joinDate && dateStr && rec.joinDate > dateStr) return false;
  if (rec?.leaveDate && dateStr && rec.leaveDate <= dateStr) return false;
  return true;
}
function lessonStudentIds(lesson) {
  if (lesson.kind === 'extra' && Array.isArray(lesson.studentIds)) return lesson.studentIds;
  const course = data.courses.find(c => c.id === lesson.courseId);
  const all = course?.students || [];
  return all.filter(sid => studentActiveOn(course, sid, lesson.date));
}
function rosterForLesson(lesson) {
  const base = lessonStudentIds(lesson);
  const extra = Object.keys(lesson.attendance || {}).filter(sid => !base.includes(sid));
  return [...base, ...extra];
}
function lessonTitle(l) { return l.title || (l.kind === 'extra' ? '额外课' : courseName(l.courseId)); }
function lessonDisplayName(l) { if (l.kind === 'extra') return l.title || '额外课'; return courseName(l.courseId); }
function lessonStatusBadge(status) {
  const map = { scheduled: ['blue', '已排课'], completed: ['green', '已完成'], leave: ['orange', '请假'] };
  const [cls, text] = map[status] || ['blue', status];
  return `<span class="badge ${cls}">${text}</span>`;
}
function repeatText(repeat) { return repeat === 'weekly' ? '每周重复' : '单次'; }

function addDays(dateStr, n) {
  const d = new Date(dateStr + 'T00:00:00');
  d.setDate(d.getDate() + n);
  const y = d.getFullYear(); const m = String(d.getMonth() + 1).padStart(2, '0'); const day = String(d.getDate()).padStart(2, '0');
  return `${y}-${m}-${day}`;
}
function todayLocal() {
  const d = new Date();
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
}
function fmtDate(d) {
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
}
function parseDate(str) { return new Date(str + 'T00:00:00'); }
function sameDay(a, b) { return a === b; }

const WEEKDAY_NAMES = ['周日', '周一', '周二', '周三', '周四', '周五', '周六'];
const WEEKDAY_SHORT = ['日', '一', '二', '三', '四', '五', '六'];
function weekdayPickText(weekdays) {
  if (!Array.isArray(weekdays) || !weekdays.length) return '';
  const order = [1, 2, 3, 4, 5, 6, 0];
  return order.filter(d => weekdays.includes(d)).map(d => WEEKDAY_NAMES[d]).join('、');
}
function weekdayShortPickText(weekdays) {
  if (!Array.isArray(weekdays) || !weekdays.length) return '';
  const order = [1, 2, 3, 4, 5, 6, 0];
  return order.filter(d => weekdays.includes(d)).map(d => WEEKDAY_SHORT[d]).join('、');
}
function shortDayName(full) { return full ? full.replace(/^周/, '') : ''; }
function weekdayLabel(dateStr) {
  const d = new Date((dateStr || '') + 'T00:00:00');
  return ['周日', '周一', '周二', '周三', '周四', '周五', '周六'][d.getDay()] || '';
}

function courseSortKey(course) {
  const name = course.name || '';
  let stage = 9;
  if (/小学|一年级|二年级|三年级|四年级|五年级|六年级/.test(name)) stage = 0;
  else if (/初中|初一|初二|初三|七年级|八年级|九年级/.test(name)) stage = 1;
  else if (/高中|高一|高二|高三|十年级|十一年级|十二年级/.test(name)) stage = 2;
  let grade = 99;
  const g = name.match(/([一二三四五六七八九十\d])\s*年级|(初一|初二|初三|高一|高二|高三)/);
  if (g) { const map = { '一': 1, '二': 2, '三': 3, '四': 4, '五': 5, '六': 6, '七': 7, '八': 8, '九': 9, '十': 10, '初一': 1, '初二': 2, '初三': 3, '高一': 1, '高二': 2, '高三': 3 }; grade = map[g[1] || g[2]] ?? 99; }
  let book = 5;
  if (/上册|上卷|第一册|上/.test(name) && !/下册/.test(name)) book = 0;
  else if (/下册|下卷|第二册|下/.test(name)) book = 1;
  const first = data.lessons.filter(l => l.courseId === course.id && l.scheduled && !l.skipped).sort((a, b) => a.date.localeCompare(b.date) || a.time.localeCompare(b.time))[0];
  const time = first ? `${first.date} ${first.time}` : '9999-12-31 23:59';
  return [stage, grade, book, time, name].map(x => String(x).padStart(6, '0')).join('|');
}
function byCourseOrder(a, b) { return courseSortKey(a).localeCompare(courseSortKey(b)); }

function courseRuleText(course) {
  const range = `${course.startDate} 至 ${course.endDate || '—'}`;
  const skip = (course.excludeDates && course.excludeDates.length) ? `｜已跳过 ${course.excludeDates.length} 天` : '';
  if (course.repeatMode === 'weekly') { const wd = weekdayShortPickText(course.weekdays); return `每周${wd}重复｜${range}${skip}`; }
  if (course.repeatMode === 'count') return `按次｜共 ${course.totalSessions || '—'} 次｜自 ${course.startDate}${skip}`;
  if (course.repeatMode === 'weekdays') return `周一至周五｜${range}${skip}`;
  if (course.repeatMode === 'weekdaysSat') return `周一至周六｜${range}${skip}`;
  if (course.repeatMode === 'daily') return `每天同一时间｜${range}${skip}`;
  return `单次｜${course.startDate}${skip}`;
}

function legacyWeekdays(course) {
  if (course.repeatMode === 'weekdays') return [1, 2, 3, 4, 5];
  if (course.repeatMode === 'weekdaysSat') return [1, 2, 3, 4, 5, 6];
  if (course.repeatMode === 'daily') return [0, 1, 2, 3, 4, 5, 6];
  if (course.repeatMode === 'count' || course.repeatMode === 'weekly') {
    const tpl = data.lessons.find(l => l.courseId === course.id && (l.kind === 'template' || !l.kind));
    if (tpl && tpl.date) return [new Date(tpl.date + 'T00:00:00').getDay()];
  }
  return [];
}

function generateRecurringLessons(course, template) {
  const out = [];
  const exclude = new Set(course.excludeDates || []);
  const pushIf = (d) => { const key = (d instanceof Date) ? fmtDate(d) : d; if (exclude.has(key)) return; out.push(makeRecurringLesson(course, template, key)); };
  if (course.repeatMode === 'weekly') {
    const pick = new Set(course.weekdays || []);
    if (!pick.size) return out;
    let d = parseDate(template.date);
    const end = course.endDate ? parseDate(course.endDate) : null;
    d.setDate(d.getDate() + 1);
    while (!end || d <= end) { if (pick.has(d.getDay())) pushIf(d); d.setDate(d.getDate() + 1); }
  } else if (course.repeatMode === 'count') {
    const n = course.totalSessions || 1;
    for (let i = 1; i < n; i++) pushIf(addDays(template.date, 7 * i));
  } else if (course.repeatMode === 'weekdays') {
    let d = parseDate(template.date); const end = course.endDate ? parseDate(course.endDate) : null;
    d.setDate(d.getDate() + 1);
    while (!end || d <= end) { const wd = d.getDay(); if (wd >= 1 && wd <= 5) pushIf(fmtDate(d)); d.setDate(d.getDate() + 1); }
  } else if (course.repeatMode === 'weekdaysSat') {
    let d = parseDate(template.date); const end = course.endDate ? parseDate(course.endDate) : null;
    d.setDate(d.getDate() + 1);
    while (!end || d <= end) { const wd = d.getDay(); if (wd !== 0) pushIf(fmtDate(d)); d.setDate(d.getDate() + 1); }
  } else if (course.repeatMode === 'daily') {
    let d = parseDate(template.date); const end = course.endDate ? parseDate(course.endDate) : null;
    d.setDate(d.getDate() + 1);
    while (!end || d <= end) { pushIf(fmtDate(d)); d.setDate(d.getDate() + 1); }
  }
  return out;
}
function makeRecurringLesson(course, template, date) {
  return {
    id: 'l' + Date.now() + Math.floor(Math.random() * 100000),
    courseId: course.id, teacherId: course.teacherId, title: course.name,
    date, time: template.time, room: template.room, status: 'scheduled',
    repeat: 'weekly', attendance: {}, published: true, scheduled: true,
    kind: 'recurring', parentLessonId: template.id
  };
}

// ===== 防重复开关（照搬 app.js 687-692）=====
function getDedupGuard() { try { return localStorage.getItem(DEDUP_SETTING_KEY) !== 'off'; } catch (e) { return true; } }
function setDedupGuard(on) { try { localStorage.setItem(DEDUP_SETTING_KEY, on ? 'on' : 'off'); } catch (e) {} }

// ===== 业务键去重（照搬 app.js 695-768）=====
function normClassName(s) { return (s || '').replace(/\s+/g, '').replace(/[０-９]/g, ch => String.fromCharCode(ch.charCodeAt(0) - 0xfee0)); }
function lessonDedupKey(l) { const name = normClassName(l.title || (l.courseId ? courseName(l.courseId) : '')); return `${l.teacherId || ''}||${name}||${l.date || ''}||${l.time || ''}`; }
function lessonsBizMatch(a, b) { if (!a || !b) return false; return lessonDedupKey(a) === lessonDedupKey(b); }
function findLessonByBizKey(teacherId, title, date, time, ignoreId, courseId) {
  const k = `${teacherId || ''}||${normClassName(title)}||${date || ''}||${time || ''}`;
  return (data.lessons || []).find(l => { if (!l || l.id === ignoreId) return false; if (isProtectedLesson(l)) return false; return lessonDedupKey(l) === k; });
}
function isProtectedLesson(l) { return l.kind === 'extra' || l.overridden || l.status === 'completed'; }
function dedupeLessons(lessons) {
  const out = []; const seen = []; const protectedList = [];
  const score = x => (x.status === 'completed' ? 4 : x.published ? 2 : x.scheduled ? 1 : 0);
  (lessons || []).forEach(l => {
    if (!l || !l.id) { if (l) out.push(l); return; }
    if (l.kind === 'extra') { out.push(l); return; }
    if (isProtectedLesson(l)) {
      const idx = seen.findIndex(x => lessonsBizMatch(x, l));
      if (idx !== -1) { out[idx] = l; seen[idx] = l; return; }
      protectedList.push(l); out.push(l); return;
    }
    if (protectedList.some(p => lessonsBizMatch(p, l))) return;
    const idx = seen.findIndex(x => lessonsBizMatch(x, l));
    if (idx === -1) { seen.push(l); out.push(l); return; }
    const roomScore = x => (x.room && /教室/.test(x.room) ? 1 : 0);
    if (score(l) > score(out[idx]) || (score(l) === score(out[idx]) && roomScore(l) > roomScore(out[idx]))) { out[idx] = l; seen[idx] = l; }
  });
  return out;
}
function dedupPushableLessons(existing, toPush) {
  const placed = (existing || []).filter(l => !isProtectedLesson(l));
  return toPush.filter(l => {
    if (isProtectedLesson(l)) return true;
    if (placed.some(x => lessonsBizMatch(x, l))) return false;
    placed.push(l); return true;
  });
}

// ===== 时间范围（照搬 app.js 439-459 / 891-917）=====
function inLedgerRange(date) {
  if (ledgerRange === 'all') return true;
  const now = new Date();
  if (ledgerRange === 'week') return isThisWeek(date);
  if (ledgerRange === 'month') { const ym = now.toISOString().slice(0, 7); return date.startsWith(ym); }
  if (ledgerRange === 'year') { const y = String(now.getFullYear()); return date.startsWith(y); }
  if (ledgerRange === 'custom') { if (ledgerStart && date < ledgerStart) return false; if (ledgerEnd && date > ledgerEnd) return false; return true; }
  return true;
}
function weekDates(offset) {
  const now = new Date();
  const monday = new Date(now);
  monday.setDate(now.getDate() - ((now.getDay() + 6) % 7) + offset * 7);
  return Array.from({ length: 7 }, (_, i) => { const d = new Date(monday); d.setDate(monday.getDate() + i); return fmtDate(d); });
}
function thisWeekSet() { return new Set(weekDates(0)); }
function isThisWeek(dateStr) { return thisWeekSet().has(dateStr); }
function weekLabel(offset) {
  const dates = weekDates(offset);
  if (offset === 0) return `本周（${dates[0]} 至 ${dates[6]}）`;
  if (offset === 1) return `下周（${dates[0]} 至 ${dates[6]}）`;
  if (offset === -1) return `上一周（${dates[0]} 至 ${dates[6]}）`;
  return offset > 0 ? `第 ${offset + 1} 周（${dates[0]} 至 ${dates[6]}）` : `往前第 ${-offset} 周（${dates[0]} 至 ${-offset} 周）`;
}

// ===== 时间选择下拉（照搬 app.js 2651-2689）=====
function pad2(n) { return String(n).padStart(2, '0'); }
function minuteOptions(selected) { return Array.from({ length: 12 }, (_, i) => i * 5).map(m => `<option value="${m}" ${m === selected ? 'selected' : ''}>${pad2(m)}</option>`).join(''); }
function hourOptions(selected) { return Array.from({ length: 17 }, (_, i) => i + 6).map(h => `<option value="${h}" ${h === selected ? 'selected' : ''}>${pad2(h)}</option>`).join(''); }
const COMMON_ROOMS = ['教室1', '教室2', '教室3', '教室4', '教室5'];
function roomOptions(selected) { const all = [...COMMON_ROOMS]; if (selected && !all.includes(selected)) all.push(selected); return all.map(r => `<option value="${r}" ${r === selected ? 'selected' : ''}>${r}</option>`).join(''); }
function parseHM(str) { const [h, m] = (str || '19:00').split(':').map(Number); return { h: h || 0, m: m || 0 }; }
function wheelTimeHtml(prefix, def) {
  const v = parseHM(def);
  return `<div class="wheel-time" style="display:flex;gap:8px;align-items:center">
    <select id="${prefix}-h" style="flex:1">${hourOptions(v.h)}</select><span>:</span>
    <select id="${prefix}-m" style="flex:1">${minuteOptions(Math.round(v.m / 5) * 5 % 60)}</select>
  </div>`;
}
function readWheelTime(prefix) {
  const h = document.getElementById(prefix + '-h')?.value;
  const m = document.getElementById(prefix + '-m')?.value;
  if (h == null || m == null) return '';
  return `${pad2(Number(h))}:${pad2(Number(m))}`;
}

// ===== toast / 保存按钮（照搬 app.js 769-799，modal 改 sheet）=====
function toast(msg) {
  releaseSaveBtn();
  const el = document.getElementById('toast');
  el.textContent = msg;
  el.classList.add('show');
  clearTimeout(el._timer);
  el._timer = setTimeout(() => el.classList.remove('show'), 2200);
}
let _saveBtnEl = null;
function setSaveBusy(btn, busy, busyText = '校验中…', idleText = '') {
  if (!btn) return;
  if (busy) { _saveBtnEl = btn; btn.disabled = true; btn.dataset.idleText = idleText || btn.textContent; btn.textContent = busyText; btn.classList.add('busy'); }
  else { btn.disabled = false; btn.textContent = btn.dataset.idleText || idleText || btn.textContent; btn.classList.remove('busy'); _saveBtnEl = null; }
}
function releaseSaveBtn() { if (_saveBtnEl) setSaveBusy(_saveBtnEl, false); }

// ===== 底部 sheet（替代桌面端居中 modal）=====
const sheetEl = document.getElementById('sheet');
const sheetMask = document.getElementById('sheetMask');
const sheetTitleEl = document.getElementById('sheetTitle');
const sheetBodyEl = document.getElementById('sheetBody');

function openSheet(title, body) {
  sheetOpen = true;
  sheetTitleEl.textContent = title || '操作';
  sheetBodyEl.innerHTML = body;
  sheetEl.classList.add('show');
  sheetMask.classList.add('show');
  sheetEl.setAttribute('aria-hidden', 'false');
  // 保存按钮防重复：点 primary 立即置忙，校验失败由 toast/冲突拦截恢复
  sheetBodyEl.querySelectorAll('button.primary').forEach(btn => {
    if (btn.dataset.saveBound) return;
    btn.dataset.saveBound = '1';
    btn.addEventListener('click', () => setSaveBusy(btn, true));
  });
}
function closeSheet() {
  sheetEl.classList.remove('show');
  sheetMask.classList.remove('show');
  sheetEl.setAttribute('aria-hidden', 'true');
  releaseSaveBtn();
  sheetOpen = false;
  if (pendingRerender) { pendingRerender = false; render(); }
}
sheetMask.addEventListener('click', closeSheet);
document.getElementById('sheetClose').addEventListener('click', closeSheet);
// sheet 内 data-close 元素统一关闭
sheetBodyEl.addEventListener('click', (e) => {
  if (e.target.closest('[data-close]')) closeSheet();
});

// 危险操作二次确认 sheet
function confirmSheet(title, bodyHtml, confirmLabel, onConfirm, danger = true) {
  openSheet(title, `
    <div style="line-height:1.8;margin-bottom:16px">${bodyHtml}</div>
    <div class="btn-row">
      <button class="${danger ? 'danger' : 'primary'}" id="confirmSheetBtn">${confirmLabel}</button>
      <button class="ghost" data-close>取消</button>
    </div>`);
  document.getElementById('confirmSheetBtn').addEventListener('click', () => { closeSheet(); onConfirm(); });
}

// ===== 登录层（照搬 app.js 2366-2545 / 2569-2648）=====
function saveLogin() { try { localStorage.setItem(LOGIN_KEY, currentTeacherId || ''); } catch (e) {} }
function gatePassed() { if (!SHARE_PASSCODE) return true; try { return localStorage.getItem(GATE_KEY) === '1'; } catch (e) { return false; } }

function applyGate() {
  const panel = document.getElementById('gatePanel');
  const body = document.getElementById('loginGateBody');
  const title = document.getElementById('gateTitle');
  const sub = document.getElementById('gateSub');
  const ok = gatePassed();
  panel.style.display = ok ? 'none' : 'block';
  body.style.display = ok ? 'block' : 'none';
  title.textContent = ok ? '请选择你的老师身份' : '进入共享工作台';
  sub.textContent = ok ? '选择后进入本人工作台；排课首页全员共享，我的班级/我的课表/签到/台账只显示你自己的内容。' : '本台账为多人共享，请输入共享口令后进入。';
}
function submitGate() {
  const val = (document.getElementById('gatePasscode')?.value || '').trim();
  if (val !== SHARE_PASSCODE) { toast('共享口令不正确，请重试'); return; }
  try { localStorage.setItem(GATE_KEY, '1'); } catch (e) {}
  applyGate();
  renderLogin();
}

function renderLogin() {
  applyGate();
  const list = document.getElementById('loginTeacherList');
  const empty = document.getElementById('loginEmpty');
  const activeTeachers = data.teachers.filter(t => !t.archived);
  if (!activeTeachers.length) { list.innerHTML = ''; empty.style.display = 'block'; return; }
  empty.style.display = 'none';
  list.innerHTML = activeTeachers.map(t => `
    <div class="login-item" role="button" tabindex="0" data-login-teacher="${t.id}">
      <div class="login-avatar">${(t.name || '?').slice(0, 1)}</div>
      <div class="login-info">
        <div class="login-name">${t.name}</div>
        <div class="login-subject">${[t.phone ? t.phone : '', t.passcode ? '已设口令' : ''].filter(Boolean).join('｜') || '暂无补充信息'}</div>
      </div>
      <button class="login-del" data-del-teacher="${t.id}">删除</button>
      <div class="login-go">进入 ›</div>
    </div>`).join('');
  list.querySelectorAll('[data-login-teacher]').forEach(el => {
    el.addEventListener('click', () => askPasscode(el.dataset.loginTeacher));
  });
  list.querySelectorAll('[data-del-teacher]').forEach(el => {
    el.addEventListener('click', (e) => { e.stopPropagation(); askDeleteTeacher(el.dataset.delTeacher); });
  });
}

function askPasscode(teacherId) {
  const t = data.teachers.find(x => x.id === teacherId);
  if (!t) return toast('老师不存在');
  if (!t.passcode) { loginAs(teacherId); return; }
  openSheet(`输入 ${t.name} 的登录口令`, `
    <div class="field"><label>登录口令</label><input id="passcodeInput" type="password" placeholder="请输入口令" autocomplete="off" /></div>
    <button class="primary btn-block" id="verifyPasscodeBtn">进入工作台</button>`);
  const inp = document.getElementById('passcodeInput');
  setTimeout(() => { inp?.focus(); }, 60);
  document.getElementById('verifyPasscodeBtn').addEventListener('click', () => verifyPasscode(teacherId));
  inp?.addEventListener('keydown', e => { if (e.key === 'Enter') verifyPasscode(teacherId); });
}
function verifyPasscode(teacherId) {
  const t = data.teachers.find(x => x.id === teacherId);
  const val = (document.getElementById('passcodeInput')?.value || '').trim();
  if (!t) return toast('老师不存在');
  if (val !== t.passcode) { toast('口令不正确，请重试'); return; }
  closeSheet();
  loginAs(teacherId);
}

// 删除老师两步验证（照搬 app.js 2444-2545）
let deleteSmsCode = '';
let deleteTargetId = '';
function askDeleteTeacher(teacherId) {
  const t = data.teachers.find(x => x.id === teacherId);
  if (!t) return toast('老师不存在');
  const myCourseIds = new Set(data.courses.filter(c => c.teacherId === teacherId).map(c => c.id));
  const myCourses = myCourseIds.size;
  const myLessons = data.lessons.filter(l => isMineLesson(l, teacherId)).length;
  const otherRefs = new Set();
  data.courses.forEach(c => { if (c.teacherId !== teacherId) (c.students || []).forEach(sid => otherRefs.add(sid)); });
  data.lessons.forEach(l => { if (!isMineLesson(l, teacherId)) (l.studentIds || []).forEach(sid => otherRefs.add(sid)); });
  const mineStudentIds = new Set();
  data.courses.forEach(c => { if (c.teacherId === teacherId) (c.students || []).forEach(sid => mineStudentIds.add(sid)); });
  data.lessons.forEach(l => { if (isMineLesson(l, teacherId)) (l.studentIds || []).forEach(sid => mineStudentIds.add(sid)); });
  const orphanStudents = [...mineStudentIds].filter(sid => !otherRefs.has(sid)).length;
  deleteTargetId = teacherId;
  openSheet(`删除老师：${t.name}`, `
    <div style="color:var(--red);font-weight:600;margin-bottom:10px">⚠ 将删除 ${t.name} 的账号及其名下全部数据，且不可恢复：</div>
    <div style="line-height:1.9;margin-bottom:16px">
      · 班级：<strong>${myCourses}</strong> 个<br>
      · 课次：<strong>${myLessons}</strong> 节<br>
      · 仅属于该老师的学生：<strong>${orphanStudents}</strong> 名<br>
      <span style="color:var(--muted);font-size:12px">其他老师的班级、课次与学生不受影响。</span>
    </div>
    <div class="btn-row"><button class="danger" id="delStep1Btn">下一步：验证码确认</button><button class="ghost" data-close>取消</button></div>`);
  document.getElementById('delStep1Btn').addEventListener('click', confirmDeleteTeacherCode);
}
function confirmDeleteTeacherCode() {
  const t = data.teachers.find(x => x.id === deleteTargetId);
  if (!t) return toast('老师不存在');
  deleteSmsCode = String(Math.floor(100000 + Math.random() * 900000));
  const phoneLine = t.phone ? `（已发送至 ${t.phone}）` : '';
  openSheet(`第一步：验证码确认 · 删除 ${t.name}`, `
    <div style="color:var(--red);font-weight:600;margin-bottom:10px">⚠ 此操作不可恢复，需两步验证。请先输入短信验证码。${phoneLine}</div>
    <div class="field"><label>短信验证码（本地模拟下发）</label>
      <div style="margin-bottom:8px;font-size:18px;letter-spacing:2px">本次验证码：<strong>${deleteSmsCode}</strong></div>
      <input id="deleteSmsInput" type="text" inputmode="numeric" maxlength="6" placeholder="请输入 6 位验证码" autocomplete="off" /></div>
    <div class="btn-row"><button class="danger" id="delStep2Btn">下一步：口令确认</button><button class="ghost" data-close>取消</button></div>`);
  const inp = document.getElementById('deleteSmsInput');
  setTimeout(() => inp?.focus(), 60);
  document.getElementById('delStep2Btn').addEventListener('click', verifyDeleteSms);
  inp?.addEventListener('keydown', e => { if (e.key === 'Enter') verifyDeleteSms(); });
}
function verifyDeleteSms() {
  const val = (document.getElementById('deleteSmsInput')?.value || '').trim();
  if (val !== deleteSmsCode) { toast('验证码不正确，请重试'); return; }
  openDeletePasscodeStep();
}
function openDeletePasscodeStep() {
  const t = data.teachers.find(x => x.id === deleteTargetId);
  if (!t) return toast('老师不存在');
  const hasPass = !!(t.passcode && t.passcode.trim());
  const passLine = hasPass
    ? `<div class="field"><label>口令码</label><input id="deletePassInput" type="password" placeholder="请输入该老师设置的口令码" autocomplete="off" /></div>`
    : `<div style="color:var(--muted)">该老师未设置口令码，第二步可直接确认删除。</div>`;
  openSheet(`第二步：口令确认 · 删除 ${t.name}`, `
    <div style="color:var(--red);font-weight:600;margin-bottom:10px">⚠ 验证码已通过。请再输入该老师的口令码完成删除。</div>
    ${passLine}
    <div class="btn-row"><button class="danger" id="delFinalBtn">确认删除</button><button class="ghost" data-close>取消</button></div>`);
  const inp = document.getElementById('deletePassInput');
  setTimeout(() => inp?.focus(), 60);
  document.getElementById('delFinalBtn').addEventListener('click', doDeleteTeacher);
  inp?.addEventListener('keydown', e => { if (e.key === 'Enter') doDeleteTeacher(); });
}
function doDeleteTeacher() {
  const teacherId = deleteTargetId;
  const t = data.teachers.find(x => x.id === teacherId);
  if (!t) return toast('老师不存在');
  if (t.passcode && t.passcode.trim()) {
    const pass = (document.getElementById('deletePassInput')?.value || '').trim();
    if (pass !== t.passcode) { toast('口令码不正确，请重试'); return; }
  }
  const myCourseIds = new Set(data.courses.filter(c => c.teacherId === teacherId).map(c => c.id));
  const removedIds = [teacherId, ...[...myCourseIds]];
  data.courses = data.courses.filter(c => c.teacherId !== teacherId);
  data.lessons = data.lessons.filter(l => {
    if (l.teacherId === teacherId || l.creatorId === teacherId) { removedIds.push(l.id); return false; }
    if (l.courseId && myCourseIds.has(l.courseId)) { removedIds.push(l.id); return false; }
    return true;
  });
  const usedByOthers = new Set();
  data.courses.forEach(c => (c.students || []).forEach(sid => usedByOthers.add(sid)));
  data.lessons.forEach(l => (l.studentIds || []).forEach(sid => usedByOthers.add(sid)));
  data.students = data.students.filter(s => { if (usedByOthers.has(s.id)) return true; removedIds.push(s.id); return false; });
  data.teachers = data.teachers.filter(x => x.id !== teacherId);
  markDeleted(removedIds);
  if (currentTeacherId === teacherId) { loggedIn = false; currentTeacherId = ''; saveLogin(); }
  saveData(data);
  closeSheet();
  renderLogin();
  toast(`已删除 ${t.name} 及其名下数据`);
}

function loginAs(teacherId) {
  const t = data.teachers.find(x => x.id === teacherId);
  if (!t) return toast('老师不存在');
  currentTeacherId = teacherId;
  loggedIn = true;
  saveLogin();
  enterApp();
  toast(`已进入 ${t.name} 的工作台`);
}
function enterApp() {
  if (!gatePassed()) { enterLogin(); return; }
  document.getElementById('loginScreen').style.display = 'none';
  document.getElementById('appShell').style.display = 'grid';
  render();
}
function enterLogin() {
  document.getElementById('appShell').style.display = 'none';
  document.getElementById('loginScreen').style.display = 'flex';
  renderLogin();
}

// 退出登录（照搬 app.js 2569-2632）
let logoutBusy = false;
function logout() {
  if (logoutBusy) return;
  const t = data.teachers.find(x => x.id === currentTeacherId);
  const name = t ? t.name : '';
  openSheet('退出登录 · 保存到云端', `
    <div style="line-height:1.9;margin-bottom:16px">
      <strong>${name ? name + '，' : ''}退出前请先把本次改动保存到云端。</strong><br>
      <span style="color:var(--muted);font-size:13px">本机不保存数据，未保存的改动退出后将丢失。点「保存并退出」会先同步到云端，成功后回到登录页。</span>
    </div>
    <div class="btn-row"><button class="primary" id="logoutConfirmBtn">保存并退出</button><button class="ghost" data-close>取消</button></div>`);
  document.getElementById('logoutConfirmBtn').addEventListener('click', confirmLogoutSave);
}
async function confirmLogoutSave() {
  if (logoutBusy) return;
  logoutBusy = true;
  const btn = document.getElementById('logoutConfirmBtn');
  if (btn) { btn.disabled = true; btn.textContent = '正在保存…'; }
  try {
    clearTimeout(cloudTimer);
    if (!sbReady) {
      if (btn) { btn.disabled = false; btn.textContent = '保存并退出'; }
      const force = confirm('当前未联网，云端保存失败。\n\n本次会话的改动尚未保存，强行退出将会丢失。是否仍要退出？');
      logoutBusy = false;
      if (!force) return;
      doLogout(); return;
    }
    setSyncBadge('syncing', '正在保存…');
    const ok = await pushCloud(JSON.stringify(data));
    if (!ok) {
      if (btn) { btn.disabled = false; btn.textContent = '保存并退出'; }
      const force = confirm('云端保存失败，本次改动可能未保存。\n\n是否仍要退出？');
      logoutBusy = false;
      if (force) doLogout();
      return;
    }
    logoutBusy = false;
    doLogout();
  } catch (e) {
    console.error('[logout push]', e);
    logoutBusy = false;
    if (btn) { btn.disabled = false; btn.textContent = '保存并退出'; }
    const force = confirm('云端保存失败（' + (e?.message || '网络错误') + '）。\n\n本次改动可能未保存，是否仍要退出？');
    if (force) doLogout();
  }
}
function doLogout() {
  closeSheet();
  loggedIn = false;
  currentTeacherId = '';
  saveLogin();
  document.getElementById('appShell').style.display = 'none';
  document.getElementById('loginScreen').style.display = 'flex';
  renderLogin();
  toast('已退出');
}

// ===== 渲染路由 =====
const M = { views: {}, pages: {} };
const TAB_TITLES = { dashboard: '今日', myClasses: '班级', mySchedule: '课表', attendance: '点名', mine: '我的' };

function render() {
  if (!loggedIn) return;
  // 顶部标题 / 返回 / tab 高亮
  document.querySelectorAll('.tab').forEach(b => b.classList.toggle('active', b.dataset.tab === currentTab));
  const backBtn = document.getElementById('backBtn');
  if (currentTab === 'mine' && currentPage) {
    backBtn.style.display = 'block';
    document.getElementById('pageTitle').textContent = (M.pageTitles && M.pageTitles[currentPage]) || '我的';
  } else {
    backBtn.style.display = 'none';
    document.getElementById('pageTitle').textContent = TAB_TITLES[currentTab] || '今日';
  }
  const content = document.getElementById('content');
  if (currentTab === 'mine' && currentPage && M.pages[currentPage]) {
    M.pages[currentPage]();
  } else if (M.views[currentTab]) {
    M.views[currentTab]();
  } else {
    content.innerHTML = '<div class="empty">页面加载中…</div>';
  }
}

function switchTab(tab) {
  currentTab = tab;
  currentPage = '';
  render();
}

function openPage(name) {
  currentPage = name;
  render();
  window.scrollTo(0, 0);
}

// 「我的」二级页菜单
M.pages.mineHome = function () {
  const items = [
    { key: 'myStudents', ico: '👦', label: '我的学生', desc: '本人学生累计上课/请假' },
    { key: 'notifications', ico: '🔔', label: '上课通知', desc: '今天/未上/已上课节' },
    { key: 'data', ico: '📊', label: '上课数据', desc: '按班/按生考勤台账' },
    { key: 'teacherDirectory', ico: '👩‍🏫', label: '老师目录', desc: '老师列表与维护' },
    { key: 'studentDirectory', ico: '📚', label: '学生目录', desc: '学生档案维护' },
    { key: 'importPage', ico: '⬆', label: '导入 Excel 建班', desc: '模板下载 + 上传导入' },
    { key: 'exportsPage', ico: '⬇', label: '导出 Excel', desc: '签到明细/台账/学生' },
    { key: 'dedupPage', ico: '🛡', label: '排课防重复开关', desc: '同老师同班同时段拦截' }
  ];
  document.getElementById('content').innerHTML = `
    <div class="card">
      <div class="card-head"><div>
        <div class="card-title">${teacherName(currentTeacherId)}</div>
        <div class="card-sub">老师工作台 · 数据实时云端同步</div>
      </div></div>
    </div>
    ${items.map(it => `
      <div class="card row-item" data-page="${it.key}" role="button">
        <span style="font-size:22px">${it.ico}</span>
        <div class="row-main"><div class="row-title">${it.label}</div><div class="row-sub">${it.desc}</div></div>
        <span style="color:var(--muted)">›</span>
      </div>`).join('')}`;
  document.querySelectorAll('[data-page]').forEach(el => {
    el.addEventListener('click', () => openPage(el.dataset.page));
  });
};
M.views.mine = M.pages.mineHome;

// ===== 事件绑定 =====
document.querySelectorAll('.tab').forEach(btn => {
  btn.addEventListener('click', () => switchTab(btn.dataset.tab));
});
document.getElementById('backBtn').addEventListener('click', () => { currentPage = ''; render(); });
document.getElementById('refreshCloud').addEventListener('click', async () => {
  if (!sbReady) return toast('云端未连接，无法刷新');
  setSyncBadge('syncing', '同步中…');
  await pushCloud(JSON.stringify(data));
  await pullCloud();
  toast('已刷新到云端最新');
});
document.getElementById('switchTeacher').addEventListener('click', logout);
document.getElementById('gateEnter').addEventListener('click', submitGate);
document.getElementById('gatePasscode').addEventListener('keydown', e => { if (e.key === 'Enter') submitGate(); });
document.getElementById('loginAddTeacher').addEventListener('click', () => {
  const name = document.getElementById('loginNewName').value.trim();
  const passcode = document.getElementById('loginNewPasscode').value.trim();
  const passcode2 = document.getElementById('loginNewPasscode2').value.trim();
  if (!name) return toast('请填写老师姓名');
  if (passcode && passcode !== passcode2) return toast('两次输入的口令不一致，请重新确认');
  const id = 't' + Date.now();
  data.teachers.push({ id, name, subject: '', phone: '', passcode });
  saveData(data);
  document.getElementById('loginNewName').value = '';
  document.getElementById('loginNewPasscode').value = '';
  document.getElementById('loginNewPasscode2').value = '';
  renderLogin();
  toast('老师已完成，点老师卡片输入口令进入');
});

// ===== 启动（照搬 app.js 3566-3584）=====
(function init() {
  try { localStorage.removeItem(STORAGE_KEY); localStorage.removeItem(OFFLINE_QUEUE_KEY); } catch (e) {}
  initCloud();
  let saved = '';
  try { saved = localStorage.getItem(LOGIN_KEY) || ''; } catch (e) {}
  pendingRestoreTeacher = saved || '';
  currentTeacherId = '';
  loggedIn = false;
  renderLogin();
  pullCloud();
})();
