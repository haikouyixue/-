const STORAGE_KEY = 'edu-demo-v3';
// 全局共享口令门：打开链接先输此口令才能看到老师列表。
// 留空 '' 表示不启用口令门（直接显示老师列表）。改这里即可更换口令。
const SHARE_PASSCODE = '123456';
const GATE_KEY = 'edu-demo-v3-gate-passed';
// 单一老师工作台：无机构端/管理员角色，首页即课表概览
const VIEWS = ['dashboard', 'myClasses', 'mySchedule', 'myStudents', 'attendance', 'notifications', 'data'];

// ===== 云端共享存储（Supabase）=====
// 把下面两项填好即可开启跨设备共享；留空则退回本机单机模式。
// 建库步骤见 README「云端共享」一节。
const SUPABASE_URL = 'https://ryoepclfewaiaonywnue.supabase.co';
const SUPABASE_ANON_KEY = 'sb_publishable_M1V1dRPaMWi99P_TFwWZmA_csHDy5mw';
const CLOUD_TABLE = 'edu_state'; // 表名（与建表 SQL 一致）
const CLOUD_ROW_ID = 'main';    // 全机构共用一条记录
const DELETED_KEY = 'edu-demo-v3-deleted-ids'; // 已删除记录 id 黑名单（防云端合并回灌）
const OFFLINE_QUEUE_KEY = 'edu-demo-v3-offline-queue'; // 断网期间待补传的改动（独立于业务缓存）

let sb = null;
let sbReady = false;
let cloudTimer = null;
let lastCloudJson = ''; // 上次成功上云的快照，避免重复写
let realtimeChannel = null; // Realtime 订阅句柄
let lastRemoteJson = ''; // 上次收到的云端快照，避免自写自触发循环
let pendingOfflineJson = ''; // 纯云端模式保留占位，不再从本地读取断网队列
// 纯云端：sessionBaselineJson 仅保留占位，不再读取本地快照
let sessionBaselineJson = '';
let pendingRestoreTeacher = ''; // 启动时暂存的上次老师 id，云端拉到后核对自动进入
// 已被本机删除的记录 id 黑名单：合并云端时跳过这些 id，避免本地删除后被云端同 id 旧记录并回。
// 覆盖 teachers / courses / lessons / students 全部集合；持久化到本地，刷新后仍生效。
let deletedIds = new Set(JSON.parse(localStorage.getItem(DELETED_KEY) || '[]'));
function persistDeletedIds() {
  try { localStorage.setItem(DELETED_KEY, JSON.stringify([...deletedIds])); } catch (e) {}
}
function markDeleted(ids) {
  (ids || []).forEach(id => { if (id) deletedIds.add(id); });
  persistDeletedIds();
}
function purgeDeleted(arr) {
  return (arr || []).filter(x => x && x.id && !deletedIds.has(x.id));
}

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

// 订阅云端表变更：别的设备改了数据，本机即时合并重渲染，缩小并发覆盖窗口。
// 若数据库侧未开启 Realtime 发布，订阅静默失败，自动退回「保存前重拉 + 手动刷新」。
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
          // 本机刚写上去的快照不重复触发，避免自写自合并抖动
          if (incoming === lastRemoteJson || incoming === lastCloudJson) return;
          lastRemoteJson = incoming;
          // 云端有更新：合并进内存并重渲染（不打断当前操作）
          pullCloud(true);
        })
      .subscribe((status) => {
        if (status === 'CHANNEL_ERROR' || status === 'TIMED_OUT') {
          console.warn('[Realtime] 订阅未生效（可能未开启表级 realtime 发布），已退回手动/保存前同步');
        }
      });
  } catch (e) {
    console.warn('[Realtime subscribe]', e);
  }
}

function setSyncBadge(state, text) {
  const el = document.getElementById('syncBadge');
  if (!el) return;
  el.className = 'sync-badge ' + state;
  el.textContent = text;
}

// 纯云端模式：业务数据只存在云端，本机不持久化。
// readLocal 永远返回空（旧缓存不参与渲染、不回灌）；writeLocal 不再写业务缓存。
function readLocal() {
  return null;
}
function writeLocal(data) {
  // 纯云端：不落本地业务缓存，避免旧设备残留数据与云端互相覆盖。
}

function seedData() {
  // 空机构：首次打开为干净数据，真实老师/学生/班级/课程由用户提供后录入
  return {
    teachers: [],
    students: [],
    courses: [],
    lessons: []
  };
}

function normalize(d) {
  if (!d || typeof d !== 'object') return seedData();
  d.teachers = d.teachers || [];
  d.students = d.students || [];
  d.courses = d.courses || [];
  d.lessons = d.lessons || [];
  // 旧数据迁移：课次补 published 字段（缺省视为已发布，避免历史课次从首页消失）
  d.lessons.forEach(l => { if (l.published === undefined) l.published = true; });
  // 规整：同一班级只要已有任意已排课次，就移除残留的未排课草稿，避免课表同时间出现「已同步 + 未同步」两张卡片
  const hasScheduled = new Set(d.lessons.filter(l => l.scheduled).map(l => l.courseId));
  d.lessons = d.lessons.filter(l => !(hasScheduled.has(l.courseId) && !l.scheduled));
  // 标题回填：同一 courseId 的课次，标题统一回填为班级当前名称，避免历史/旧设备回灌把同班写成
  // 「初三」「初三下册」等不同字面，导致业务键不一致、去重与排课拦截漏判、首页同格叠两块。
  const courseNameById = {};
  (d.courses || []).forEach(c => { if (c && c.id) courseNameById[c.id] = c.name; });
  d.lessons.forEach(l => {
    if (l && l.courseId && courseNameById[l.courseId] && !isProtectedLesson(l)) {
      l.title = courseNameById[l.courseId];
    }
  });
  // 全局业务键去重：跨设备合并、重复保存、重复点排课都会产生 id 不同但同 老师+班级+日期+时段 的重复节。
  // 以 teacherId + 班级名(title) + date + time 为业务键，常规节只保留第一条（优先已发布/已点名的版本），
  // extra 插班、overridden 单节调课、completed 已完成节不参与去重，原样保留。
  d.lessons = dedupeLessons(d.lessons);
  // 最后一道防线：剔除已被本机删除的 id（黑名单），防止任何来源的旧记录残留
  d.teachers = purgeDeleted(d.teachers);
  d.courses = purgeDeleted(d.courses);
  d.lessons = purgeDeleted(d.lessons);
  d.students = purgeDeleted(d.students);
  // 悬空引用兜底：班级名册、课次点名、考勤里若挂了 students 表中不存在的 sid
  // （历史脏数据/并发合并残留），统一剔除，避免页面显示裸 ID 或「未命名学生」。
  // 有历史考勤的 sid 即使档案缺失也保留在 attendance 上，不抹掉历史记录。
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

function loadData() {
  const local = normalize(readLocal());
  return local;
}

// 保存：纯云端模式，内存为权威，改动防抖直推云端；本机不存业务缓存。
// 云端不可达时不暂存业务数据（避免旧设备离线副本日后回灌覆盖），仅提示联网后重存。
function saveData(data) {
  dirtyThisSession = true; // 本会话用户产生了改动
  const json = JSON.stringify(data);
  if (json === lastCloudJson) return;
  if (!sbReady) {
    setSyncBadge('offline', '未联网，改动暂存本机内存，联网后请点「刷新同步」');
    return;
  }
  setSyncBadge('syncing', '同步中…');
  clearTimeout(cloudTimer);
  cloudTimer = setTimeout(() => pushCloud(json), 600);
}

async function pushCloud(json) {
  if (!sbReady) return;
  try {
    // 推之前先拉云端：把其他老师刚改、本机内存里还没有的记录并入，避免整份覆盖他人改动。
    // 本机本次会话刚编辑的记录（同 id）以本机为准；云端多出、本机没有的记录并入。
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
    // 纯云端：不写本地业务缓存，联网后重新保存或点「刷新同步」
    setSyncBadge('offline', '云端保存失败，请联网后重试');
    return false;
  }
}

// 网络恢复后自动补传断网期间暂存的改动
async function flushPendingOffline() {
  if (!sbReady || !pendingOfflineJson) return;
  const json = pendingOfflineJson;
  pendingOfflineJson = '';
  setSyncBadge('syncing', '补传中…');
  await pushCloud(json);
}

// 按记录合并：把云端 remote 与本地 local 逐 id 合并。
// 各集合（teachers/courses/lessons/students）以 id 为键。
// push（本机保存后上云）：同 id 以本机 local 版本为准——本机刚保存的排课/编辑/
// 考勤改动优先保留，不被云端旧版本反向覆盖；云端多出、本机没有的记录才并入。
function mergeByIdLocalWins(localArr, remoteArr) {
  const map = new Map();
  (localArr || []).forEach(x => { if (x && x.id) map.set(x.id, x); });
  (remoteArr || []).forEach(x => {
    if (!x || !x.id) return;
    if (!map.has(x.id)) map.set(x.id, x);
  });
  return Array.from(map.values());
}

// pull（打开/刷新时拉云端）：同 id 以云端 remote 版本为准——打开页面要拿最新云端，
// 本机尚未同步的旧副本不遮挡云端新值；本机多出、云端没有的记录才并入。
function mergeByIdRemoteWins(localArr, remoteArr) {
  const map = new Map();
  (remoteArr || []).forEach(x => { if (x && x.id) map.set(x.id, x); });
  (localArr || []).forEach(x => {
    if (!x || !x.id) return;
    if (!map.has(x.id)) map.set(x.id, x);
  });
  return Array.from(map.values());
}

// 打开时/实时推送时从云端拉取最新；纯云端模式：以云端为唯一权威，本机旧缓存不参与。
// silent=true 用于 Realtime 后台合并：不改动徽标、不在未登录时强切界面。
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
    // 云端整份为空：以云端(空)为准，不回灌本机残留，停在干净登录层
    if (!remote || remoteCount === 0) {
      const fresh = seedData();
      data = fresh;
      lastCloudJson = JSON.stringify(fresh);
      if (!silent) {
        loggedIn = false; currentTeacherId = ''; saveLogin();
        renderLogin();
      }
      return;
    }
    lastRemoteJson = JSON.stringify(remote);
    // 以云端最新为准：同 id 云端覆盖本机旧副本；本机多出、云端没有的记录并入；
    // 已被本机删除的 id 一律跳过，不回灌。本机内存为本次会话编辑源，不读本地旧缓存。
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
    // 启动自动恢复：云端拉到后，若有待恢复的老师且仍存在、口令门已过，则直接进入其工作台
    if (!loggedIn && pendingRestoreTeacher && gatePassed()) {
      const rt = data.teachers.find(t => t.id === pendingRestoreTeacher);
      if (rt) {
        currentTeacherId = rt.id;
        loggedIn = true;
        saveLogin();
        pendingRestoreTeacher = '';
        enterApp();
        return;
      }
      pendingRestoreTeacher = ''; // 老师已不存在，停在登录层
    }
    // 若当前登录老师在合并后数据里仍存在则保持，否则回到登录层
    const still = data.teachers.find(t => t.id === currentTeacherId);
    if (loggedIn && still) { render(); }
    else if (!silent && loggedIn) { loggedIn = false; currentTeacherId = ''; enterLogin(); }
    else if (!silent) { renderLogin(); }
  } catch (e) {
    console.error('[Supabase pull]', e);
    if (!silent) setSyncBadge('offline', '云端读取失败，请联网后打开');
  }
}

// 导出 CSV（Excel 可直接打开，带 BOM 防中文乱码）
function downloadCsv(filename, headers, rows) {
  const esc = v => { const s = String(v ?? ''); return /[",\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s; };
  const lines = [headers, ...rows].map(r => r.map(esc).join(',')).join('\n');
  const blob = new Blob(['\ufeff' + lines], { type: 'text/csv;charset=utf-8' });
  const a = document.createElement('a');
  a.href = URL.createObjectURL(blob);
  a.download = filename;
  a.click();
  URL.revokeObjectURL(a.href);
}

// 台账导出：选定班级的逐次课考勤 + 学生累计汇总
// 签到页导出：当前老师全部课程考勤明细
window.exportAttendanceCsv = function() {
  const mine = data.lessons.filter(l => l.teacherId === currentTeacherId).sort((a, b) => a.date.localeCompare(b.date) || a.time.localeCompare(b.time));
  const rows = [];
  let seq = 0;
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
};

window.exportLedgerCsv = function(courseId) {
  const course = data.courses.find(c => c.id === courseId);
  if (!course) return toast('未找到班级');
  const courseLessons = data.lessons.filter(l => (l.courseId === course.id || (l.kind === 'extra' && l.courseId === course.id)) && inLedgerRange(l.date)).sort((a, b) => a.date.localeCompare(b.date) || a.time.localeCompare(b.time));
  const summary = {};
  course.students.forEach(sid => { summary[sid] = { present: 0, leave: 0 }; });
  const rows = [];
  let seq = 0;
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
  // 空一行后附学生累计汇总
  body.push(['学生累计汇总']);
  body.push(['学生', '上课次数', '请假次数']);
  course.students.forEach(sid => {
    const st = data.students.find(x => x.id === sid);
    const sm = summary[sid] || { present: 0, leave: 0 };
    body.push([st?.name || '未命名学生', sm.present, sm.leave]);
  });
  downloadCsv(`${course.name}_考勤台账_${rangeTag}.csv`, body[1], body.slice(2));
};

// 按学生视角导出：该学生在时间范围内每节课明细 + 末尾累计汇总
window.exportStudentLedgerCsv = function(studentId) {
  const student = data.students.find(s => s.id === studentId);
  if (!student) return toast('未找到学生');
  const myLessons = data.lessons.filter(l => l.teacherId === currentTeacherId && inLedgerRange(l.date) && lessonStudentIds(l).includes(studentId))
    .sort((a, b) => a.date.localeCompare(b.date) || a.time.localeCompare(b.time));
  let present = 0, leave = 0;
  const rows = [];
  let seq = 0;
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
};
let data = loadData();
let currentView = 'dashboard';
let currentTeacherId = data.teachers[0]?.id || '';
let weekOffset = 0;
let scheduleView = 'week'; // week | month | year（我的课表视图切换）
let monthCursor = new Date().toISOString().slice(0, 7); // YYYY-MM，月视图定位
let yearCursor = new Date().getFullYear(); // 年视图定位
// 通用视图状态：首页排课 / 签到点名 / 上课通知共用 week|month|year
let pageView = 'week';
let pageWeekOffset = 0;
let pageMonthCursor = new Date().toISOString().slice(0, 7);
let pageYearCursor = new Date().getFullYear();
// 签到点名页签：pending=待点名课程 | done=已点名课程
let attendanceTab = 'pending';
// 我的班级页签：unscheduled=未排课班级 | scheduled=已排课班级 | finished=已上完班级
let classesTab = 'scheduled';
// 上课通知页签：today=今天上课 | upcoming=未上课 | past=已上课
let noticeTab = 'today';
// 班级表单是否处于「编辑已排课班级」模式（仅编辑时，现场新建学生才登记首次上课日期）
let tcFormEditing = false;
// 我的课表汇总区选中的班级（空=全部班级）
let summaryCourseId = '';
let detailTarget = null;
let ledgerCourseId = null;
let ledgerStudentId = ''; // 上课数据按学生筛选（空=全部学生）
let ledgerMode = 'course'; // course=按班级看出勤 | student=按学生看出勤
let ledgerRange = 'all'; // all | month | year | custom
let ledgerStart = '';
let ledgerEnd = '';
// 登录状态：打开先选老师，未选前不进入工作台
let loggedIn = false;
const LOGIN_KEY = 'edu-demo-v3-current-teacher';

// 按台账时间范围过滤课程课次
function inLedgerRange(date) {
  if (ledgerRange === 'all') return true;
  const now = new Date();
  if (ledgerRange === 'week') {
    return isThisWeek(date);
  }
  if (ledgerRange === 'month') {
    const ym = now.toISOString().slice(0, 7);
    return date.startsWith(ym);
  }
  if (ledgerRange === 'year') {
    const y = String(now.getFullYear());
    return date.startsWith(y);
  }
  if (ledgerRange === 'custom') {
    if (ledgerStart && date < ledgerStart) return false;
    if (ledgerEnd && date > ledgerEnd) return false;
    return true;
  }
  return true;
}

const $ = (selector) => document.querySelector(selector);
const content = $('#content');
const modal = $('#modal');

function teacherName(id) { return data.teachers.find(t => t.id === id)?.name || '未分配'; }
function studentName(id) { return data.students.find(s => s.id === id)?.name || '未命名学生'; }
function courseName(id) { return data.courses.find(c => c.id === id)?.name || '未命名课程'; }
// 本人课次归属：本人授课 / 本人创建 / 本人班级下的课次（签到、通知、我的学生、删除统计共用）
function isMineLesson(l, teacherId) {
  const me = teacherId || currentTeacherId;
  if (l.teacherId === me || l.creatorId === me) return true;
  const course = data.courses.find(c => c.id === l.courseId);
  return !!(course && course.teacherId === me);
}
// 单节「停课」标记：该节退出课表与签到点名，但记录保留、可恢复；
// 不影响同规则的其他周次。调过课的节标 overridden=true，脱离原规则时间。
function isVisibleLesson(l) { return !l.skipped; }
// 新建学生对象（各录入入口共用，字段保持一致）
function createStudent(name, extra = {}) {
  return { id: 's' + Date.now() + Math.floor(Math.random() * 100000), name, parent: '', phone: '', remark: '', subject: '', attended: 0, archived: false, ...extra };
}
// 考勤状态徽标（签到页与上课数据台账共用）
function statusBadgeHtml(s) {
  return s === 'present' ? '<span class="badge green">上课</span>' : s === 'leave' ? '<span class="badge orange">请假</span>' : '<span class="badge gray">未点名</span>';
}
// 班级花名册记录：course.roster[sid] = { joinDate, leaveDate, leaveReason }
// course.students 仍是当前在册 sid 数组（退出即移除）；roster 保留加入/退出历史。
// 判断某学生在某节课当天是否在册：joinDate 为空视为开班即在册；leaveDate 为空视为未退出。
function studentActiveOn(course, sid, dateStr) {
  const rec = course?.roster?.[sid];
  if (rec?.joinDate && dateStr && rec.joinDate > dateStr) return false; // 加入前的旧节不计入
  if (rec?.leaveDate && dateStr && rec.leaveDate <= dateStr) return false; // 已退出（退出当天及以后不计入）
  return true;
}
// 取某节课实际参加的学生：额外课用 lesson.studentIds，其余用班级学生名单（按加入/退出日期过滤当天在册）
function lessonStudentIds(lesson) {
  if (lesson.kind === 'extra' && Array.isArray(lesson.studentIds)) return lesson.studentIds;
  const course = data.courses.find(c => c.id === lesson.courseId);
  const all = course?.students || [];
  return all.filter(sid => studentActiveOn(course, sid, lesson.date));
}
// 台账用花名册：当天在册学生 ∪ 该节已有考勤记录的学生（退出/退班学生的历史考勤仍保留显示）
function rosterForLesson(lesson) {
  const base = lessonStudentIds(lesson);
  const extra = Object.keys(lesson.attendance || {}).filter(sid => !base.includes(sid));
  return [...base, ...extra];
}
// 额外课无所属班级时的展示名
function lessonTitle(l) { return l.title || (l.kind === 'extra' ? '额外课' : courseName(l.courseId)); }
// 课次展示名：额外课优先用标题，否则用班级名
function lessonDisplayName(l) {
  if (l.kind === 'extra') return l.title || '额外课';
  return courseName(l.courseId);
}
function lessonStatusBadge(status) {
  const map = { scheduled: ['blue', '已排课'], completed: ['green', '已完成'], leave: ['orange', '请假'] };
  const [cls, text] = map[status] || ['blue', status];
  return `<span class="badge ${cls}">${text}</span>`;
}
function repeatText(repeat) { return repeat === 'weekly' ? '每周重复' : '单次'; }
// 日期工具：本地时区 YYYY-MM-DD 加减天
function addDays(dateStr, n) {
  const d = new Date(dateStr + 'T00:00:00');
  d.setDate(d.getDate() + n);
  const y = d.getFullYear();
  const m = String(d.getMonth() + 1).padStart(2, '0');
  const day = String(d.getDate()).padStart(2, '0');
  return `${y}-${m}-${day}`;
}
// 本地当天 YYYY-MM-DD（东八区凌晨不再被 toISOString 的 UTC 提早一天）
function todayLocal() {
  const d = new Date();
  const y = d.getFullYear();
  const m = String(d.getMonth() + 1).padStart(2, '0');
  const day = String(d.getDate()).padStart(2, '0');
  return `${y}-${m}-${day}`;
}
// Date -> 本地 YYYY-MM-DD
function fmtDate(d) {
  const y = d.getFullYear();
  const m = String(d.getMonth() + 1).padStart(2, '0');
  const day = String(d.getDate()).padStart(2, '0');
  return `${y}-${m}-${day}`;
}
// 解析日期字符串为本地 Date（避免时区偏移）
function parseDate(str) { return new Date(str + 'T00:00:00'); }
function sameDay(a, b) { return a === b; }
// 班级排课规则摘要（用于我的班级列表展示）
// 星期勾选显示：weekdays 为 JS getDay 数组（0=周日…6=周六）
const WEEKDAY_NAMES = ['周日', '周一', '周二', '周三', '周四', '周五', '周六'];
function weekdayPickText(weekdays) {
  if (!Array.isArray(weekdays) || !weekdays.length) return '';
  const order = [1, 2, 3, 4, 5, 6, 0];
  return order.filter(d => weekdays.includes(d)).map(d => WEEKDAY_NAMES[d]).join('、');
}
// 短星期名：去掉「周」字，用于「每周六 / 每周一、三、五」这类文案，避免「每周周六」重复
const WEEKDAY_SHORT = ['日', '一', '二', '三', '四', '五', '六'];
function weekdayShortPickText(weekdays) {
  if (!Array.isArray(weekdays) || !weekdays.length) return '';
  const order = [1, 2, 3, 4, 5, 6, 0];
  return order.filter(d => weekdays.includes(d)).map(d => WEEKDAY_SHORT[d]).join('、');
}
function shortDayName(full) { return full ? full.replace(/^周/, '') : ''; }

// 班级排序键：学段（小学→初中→高中）→ 年级 → 册次（上册先于下册）→ 首节课时间。
// 用于「我的班级」分区、排课汇总条、按班级看出勤等列表统一排序。
function courseSortKey(course) {
  const name = course.name || '';
  // 学段：小学 0 / 初中 1 / 高中 2 / 其他 9
  let stage = 9;
  if (/小学|一年级|二年级|三年级|四年级|五年级|六年级/.test(name)) stage = 0;
  else if (/初中|初一|初二|初三|七年级|八年级|九年级/.test(name)) stage = 1;
  else if (/高中|高一|高二|高三|十年级|十一年级|十二年级/.test(name)) stage = 2;
  // 年级数字：初一/初二/初三 = 1/2/3；高一/高二/高三 = 1/2/3；小学一~六年级
  let grade = 99;
  const g = name.match(/([一二三四五六七八九十\d])\s*年级|(初一|初二|初三|高一|高二|高三)/);
  if (g) {
    const map = { '一': 1, '二': 2, '三': 3, '四': 4, '五': 5, '六': 6, '七': 7, '八': 8, '九': 9, '十': 10, '初一': 1, '初二': 2, '初三': 3, '高一': 1, '高二': 2, '高三': 3 };
    grade = map[g[1] || g[2]] ?? 99;
  }
  // 册次：上册 0 / 下册 1 / 无册次 5
  let book = 5;
  if (/上册|上卷|第一册|上/.test(name) && !/下册/.test(name)) book = 0;
  else if (/下册|下卷|第二册|下/.test(name)) book = 1;
  // 首节课时间（无时间排最后）
  const first = data.lessons
    .filter(l => l.courseId === course.id && l.scheduled && !l.skipped)
    .sort((a, b) => a.date.localeCompare(b.date) || a.time.localeCompare(b.time))[0];
  const time = first ? `${first.date} ${first.time}` : '9999-12-31 23:59';
  return [stage, grade, book, time, name].map(x => String(x).padStart(6, '0')).join('|');
}
function byCourseOrder(a, b) { return courseSortKey(a).localeCompare(courseSortKey(b)); }

function courseRuleText(course) {
  const range = `${course.startDate} 至 ${course.endDate || '—'}`;
  const skip = (course.excludeDates && course.excludeDates.length) ? `｜已跳过 ${course.excludeDates.length} 天` : '';
  // 新规则：每周勾选星期（weekdays 数组）
  if (course.repeatMode === 'weekly') {
    const wd = weekdayShortPickText(course.weekdays);
    return `每周${wd}重复｜${range}${skip}`;
  }
  // 旧规则兼容显示（历史数据保留展示，编辑时转新规则）
  if (course.repeatMode === 'count') return `按次｜共 ${course.totalSessions || '—'} 次｜自 ${course.startDate}${skip}`;
  if (course.repeatMode === 'weekdays') return `周一至周五｜${range}${skip}`;
  if (course.repeatMode === 'weekdaysSat') return `周一至周六｜${range}${skip}`;
  if (course.repeatMode === 'daily') return `每天同一时间｜${range}${skip}`;
  return `单次｜${course.startDate}${skip}`;
}
// 旧 repeatMode 数据在编辑时转成新的 weekly + weekdays 勾选
function legacyWeekdays(course) {
  if (course.repeatMode === 'weekdays') return [1, 2, 3, 4, 5];
  if (course.repeatMode === 'weekdaysSat') return [1, 2, 3, 4, 5, 6];
  if (course.repeatMode === 'daily') return [0, 1, 2, 3, 4, 5, 6];
  // count/weekly：按模板首节当天星期
  if (course.repeatMode === 'count' || course.repeatMode === 'weekly') {
    const tpl = data.lessons.find(l => l.courseId === course.id && (l.kind === 'template' || !l.kind));
    if (tpl && tpl.date) return [new Date(tpl.date + 'T00:00:00').getDay()];
  }
  return [];
}
// 按班级规则铺开周期课次，返回新建课次数组（不写入，由调用方落库）。模板首节自身保留。
// repeatMode：once / weekly（每周勾选星期 course.weekdays 数组）/ count / weekdays / weekdaysSat / daily（旧数据兼容）
// course.excludeDates：需要排除不上的具体日期（项3：可逐天点选跳过）
function generateRecurringLessons(course, template) {
  const out = [];
  const exclude = new Set(course.excludeDates || []);
  const pushIf = (d) => {
    const key = (d instanceof Date) ? fmtDate(d) : d;
    if (exclude.has(key)) return;
    out.push(makeRecurringLesson(course, template, key));
  };
  if (course.repeatMode === 'weekly') {
    // 新规则：按勾选的星期（weekdays 数组，0=周日…6=周六）从首节次日起每周铺开至 endDate
    const pick = new Set(course.weekdays || []);
    if (!pick.size) return out; // 未勾星期不铺开
    let d = parseDate(template.date);
    const end = course.endDate ? parseDate(course.endDate) : null;
    d.setDate(d.getDate() + 1);
    while (!end || d <= end) {
      if (pick.has(d.getDay())) pushIf(d);
      d.setDate(d.getDate() + 1);
    }
  } else if (course.repeatMode === 'count') {
    const n = course.totalSessions || 1;
    for (let i = 1; i < n; i++) pushIf(addDays(template.date, 7 * i));
  } else if (course.repeatMode === 'weekdays') {
    // 周一至周五：从首节次日起，到 endDate，仅工作日
    let d = parseDate(template.date);
    const end = course.endDate ? parseDate(course.endDate) : null;
    d.setDate(d.getDate() + 1);
    while (!end || d <= end) {
      const wd = d.getDay();
      if (wd >= 1 && wd <= 5) pushIf(fmtDate(d));
      d.setDate(d.getDate() + 1);
    }
  } else if (course.repeatMode === 'weekdaysSat') {
    // 周一至周六：排除周日
    let d = parseDate(template.date);
    const end = course.endDate ? parseDate(course.endDate) : null;
    d.setDate(d.getDate() + 1);
    while (!end || d <= end) {
      const wd = d.getDay();
      if (wd !== 0) pushIf(fmtDate(d));
      d.setDate(d.getDate() + 1);
    }
  } else if (course.repeatMode === 'daily') {
    // 每天同一时间：从首节次日起，到 endDate，每天
    let d = parseDate(template.date);
    const end = course.endDate ? parseDate(course.endDate) : null;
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
// ===== 防重复设置（存本机，默认开启）=====
// 开启后：排课/单次课/同步前按「老师+班级名+日期+时段」业务键拦截重复，重复时弹窗提示而不是静默叠加。
const DEDUP_SETTING_KEY = 'edu-demo-v3-dedup-guard';
function getDedupGuard() {
  try { return localStorage.getItem(DEDUP_SETTING_KEY) !== 'off'; } catch (e) { return true; }
}
function setDedupGuard(on) {
  try { localStorage.setItem(DEDUP_SETTING_KEY, on ? 'on' : 'off'); } catch (e) {}
}

// 班级名规范化：去空白、全角数字转半角，避免「初三 」「初三１」这类写法差异影响判重。
function normClassName(s) {
  return (s || '').replace(/\s+/g, '').replace(/[０-９]/g, ch => String.fromCharCode(ch.charCodeAt(0) - 0xfee0));
}
// 常规节的业务去重键：老师 + 规范化班级名 + 日期 + 时段。
// 用班级名(title)而非 courseId，可兜住「同名班级被重复建档成多个 courseId」导致的同格叠块。
function lessonDedupKey(l) {
  const name = normClassName(l.title || (l.courseId ? courseName(l.courseId) : ''));
  return `${l.teacherId || ''}||${name}||${l.date || ''}||${l.time || ''}`;
}
// 判断两条常规节是否同键：老师 + 规范化班级名 + 日期 + 时段 全部相同。
function lessonsBizMatch(a, b) {
  if (!a || !b) return false;
  return lessonDedupKey(a) === lessonDedupKey(b);
}
// 按业务键查已有常规节（extra/overridden/completed 不视为重复占位），用于排课前拦截。
function findLessonByBizKey(teacherId, title, date, time, ignoreId, courseId) {
  const k = `${teacherId || ''}||${normClassName(title)}||${date || ''}||${time || ''}`;
  return (data.lessons || []).find(l => {
    if (!l || l.id === ignoreId) return false;
    if (isProtectedLesson(l)) return false;
    return lessonDedupKey(l) === k;
  });
}
// 这些类型不参与常规节去重，必须原样保留
function isProtectedLesson(l) {
  return l.kind === 'extra' || l.overridden || l.status === 'completed';
}
// 全局去重：同业务键的常规节只保留一条。保留优先级：已点名完成 > 已发布 > 先出现；
// 同优先级保留数组里靠前的一条，其余丢弃。
// - extra 插班/加课：属于追加课，与常规节并存，不替换、不占键挡常规节；
// - overridden 单节调课 / completed 已完成：顶替同键普通节，替换并占键，后面普通节不得叠上。
function dedupeLessons(lessons) {
  const out = [];
  const seen = []; // 已占位普通节（业务键匹配用 lessonsBizMatch 线性比对）
  const protectedList = []; // overridden/completed 占用的业务节，普通节不得叠上
  const score = x => (x.status === 'completed' ? 4 : x.published ? 2 : x.scheduled ? 1 : 0);
  (lessons || []).forEach(l => {
    if (!l || !l.id) { if (l) out.push(l); return; }
    // extra 插班：无条件原样追加，不占键、不替换任何已占位节
    if (l.kind === 'extra') { out.push(l); return; }
    // overridden 调课 / completed 已完成：顶替同键普通节并占键
    if (isProtectedLesson(l)) {
      const idx = seen.findIndex(x => lessonsBizMatch(x, l));
      if (idx !== -1) { out[idx] = l; seen[idx] = l; return; }
      protectedList.push(l);
      out.push(l);
      return;
    }
    if (protectedList.some(p => lessonsBizMatch(p, l))) return; // 已有调课/已完成节占位，普通节丢弃
    const idx = seen.findIndex(x => lessonsBizMatch(x, l));
    if (idx === -1) {
      seen.push(l);
      out.push(l);
      return;
    }
    // 两条都是普通节：按优先级（completed>published>scheduled）择优保留；
    // 同分时优先保留教室名更规范（含「教室」字样、非裸数字）的版本，避免旧脏套裸房间号顶替规范套。
    const roomScore = x => (x.room && /教室/.test(x.room) ? 1 : 0);
    if (score(l) > score(out[idx]) || (score(l) === score(out[idx]) && roomScore(l) > roomScore(out[idx]))) { out[idx] = l; seen[idx] = l; }
  });
  return out;
}
// 去重兜底：同 班级(courseId)/同名 + 日期+时段 已存在常规节时，跳过待推入的重复节，避免重复排课/重复保存整批叠加。
// 只对常规铺开节去重；extra 插班、overridden 调课、completed 已完成不参与。
function dedupPushableLessons(existing, toPush) {
  const placed = (existing || []).filter(l => !isProtectedLesson(l));
  return toPush.filter(l => {
    // extra 插班、overridden 调课、completed 已完成不参与去重，原样放行
    if (isProtectedLesson(l)) return true;
    if (placed.some(x => lessonsBizMatch(x, l))) return false;
    placed.push(l);
    return true;
  });
}
function toast(msg) {
  releaseSaveBtn(); // 校验失败/未保存：恢复保存按钮，不清空已填表单
  const el = $('#toast');
  el.textContent = msg;
  el.classList.add('show');
  clearTimeout(el._timer);
  el._timer = setTimeout(() => el.classList.remove('show'), 2200);
}
// 保存按钮防重复提交：点击立即禁用并显示「校验中…」；
// 校验失败（toast 报错 / 冲突返回）后调用 releaseSaveBtn 恢复，且不清空已填表单。
let _saveBtnEl = null;
function setSaveBusy(btn, busy, busyText = '校验中…', idleText = '') {
  if (!btn) return;
  if (busy) {
    _saveBtnEl = btn;
    btn.disabled = true;
    btn.dataset.idleText = idleText || btn.textContent;
    btn.textContent = busyText;
    btn.classList.add('busy');
  } else {
    btn.disabled = false;
    btn.textContent = btn.dataset.idleText || idleText || btn.textContent;
    btn.classList.remove('busy');
    _saveBtnEl = null;
  }
}
function releaseSaveBtn() {
  if (_saveBtnEl) setSaveBusy(_saveBtnEl, false);
}
// 从事件里取被点的保存按钮
function eventSaveBtn(ev) { return ev && ev.currentTarget ? ev.currentTarget : null; }
function openModal(title, body) {
  $('#modalTitle').textContent = title;
  $('#modalBody').innerHTML = body;
  modal.classList.add('show');
  modal.setAttribute('aria-hidden', 'false');
  // 保存按钮防重复：点击即禁用并显示「校验中…」；校验失败由 toast()/冲突拦截自动恢复，成功由 closeModal 清理。
  modal.querySelectorAll('button.primary').forEach(btn => {
    if (btn.dataset.saveBound) return;
    btn.dataset.saveBound = '1';
    btn.addEventListener('click', () => setSaveBusy(btn, true));
  });
}
function closeModal() { modal.classList.remove('show'); modal.setAttribute('aria-hidden', 'true'); releaseSaveBtn(); }
$('#modal').addEventListener('click', (e) => { if (e.target.dataset.close !== undefined) closeModal(); });

// 新建学生小弹窗：独立于主 modal，确认后才把学生加入对应表单的勾选列表并自动勾选
const miniModal = document.getElementById('miniModal');
function openMiniModal(title, body) {
  $('#miniModalTitle').textContent = title;
  $('#miniModalBody').innerHTML = body;
  miniModal.classList.add('show');
  miniModal.setAttribute('aria-hidden', 'false');
  const inp = $('#miniModalBody input[type=text], #miniModalBody input[type=date]');
  setTimeout(() => inp?.focus(), 30);
}
function closeMiniModal() { miniModal.classList.remove('show'); miniModal.setAttribute('aria-hidden', 'true'); }
miniModal.addEventListener('click', (e) => { if (e.target.dataset.miniClose !== undefined) closeMiniModal(); });

// 在指定表单的学生勾选列表里追加一名新学生并自动勾选
function appendPickStudent(prefix, sid, name, extraAttr = '') {
  const list = document.getElementById(`${prefix}-students`);
  if (!list) return;
  const row = document.createElement('label');
  row.className = 'pick-row';
  row.innerHTML = `<input type="checkbox" value="${sid}" data-${prefix}-student ${extraAttr} checked><span class="pick-name">${name}</span>`;
  list.appendChild(row);
}
// 新建学生弹窗确认：prefix=tc（班级表单）/ ex（加课弹窗）
window.confirmNewStudent = function(prefix) {
  const name = document.getElementById('mini-new-student-name')?.value.trim();
  if (!name) return toast('请填写学生姓名');
  const sid = 's' + Date.now() + Math.floor(Math.random() * 100000);
  const firstDate = document.getElementById('mini-new-student-date')?.value || '';
  data.students.push(createStudent(name, { id: sid, firstDate }));
  // 班级表单：编辑已排课班级时登记首次上课日期；加课弹窗无此日期字段
  if (prefix === 'tc') {
    appendPickStudent('tc', sid, name, 'data-student');
  } else {
    appendPickStudent('ex', sid, name, 'data-ex-student');
  }
  closeMiniModal();
  toast(`已添加学生「${name}」，已自动勾选`);
};
// 打开新建学生弹窗：prefix=tc / ex；仅班级表单编辑已排课班级时显示首次上课日期
window.openNewStudentModal = function(prefix) {
  const showDate = (prefix === 'tc' && typeof tcFormEditing !== 'undefined' && tcFormEditing);
  const dateField = showDate
    ? `<div class="field"><label>本班级首次上课日期（半路加入的学生填其第一次来上课的日期）</label><input id="mini-new-student-date" type="date" /></div>`
    : '';
  openMiniModal('新建学生', `
    <div class="field"><label>学生姓名</label><input id="mini-new-student-name" type="text" placeholder="例如：王小明" /></div>
    ${dateField}
    <div class="mini-actions" style="margin-top:14px;justify-content:flex-end">
      <button class="small-btn" data-mini-close>取消</button>
      <button class="primary" onclick="confirmNewStudent('${prefix}')">确认添加</button>
    </div>`);
};

function renderNav() {
  $('#roleEyebrow').textContent = '老师工作台';
  renderTeacherSelect();
  const labels = { dashboard: '首页排课', myClasses: '我的班级', mySchedule: '我的课表', myStudents: '我的学生', attendance: '签到点名', notifications: '上课通知', data: '上课数据' };
  $('#nav').innerHTML = VIEWS.map(view => {
    return `<button class="${view === currentView ? 'active' : ''}" data-view="${view}">${labels[view]}</button>`;
  }).join('');
  document.querySelectorAll('[data-view]').forEach(btn => btn.addEventListener('click', () => { currentView = btn.dataset.view; detailTarget = null; render(); }));
}

function render() {
  if (!loggedIn) return;
  renderNav();
  const titles = { dashboard: '首页排课', myClasses: '我的班级', mySchedule: '我的课表', myStudents: '我的学生', attendance: '签到点名', notifications: '上课通知', data: '上课数据' };
  $('#pageTitle').textContent = titles[currentView];
  // 我的班级已在卡片内提供「＋新建班级」，顶部不再重复显示新建按钮
  const primaryLabels = { dashboard: '', myClasses: '', mySchedule: '', myStudents: '', attendance: '签到点名', notifications: '', data: '' };
  $('#primaryAction').textContent = primaryLabels[currentView] || '';
  $('#primaryAction').style.display = primaryLabels[currentView] ? 'inline-flex' : 'none';
  const views = { dashboard, myClasses, mySchedule, myStudents, attendance, notifications, data: lessonData };
  views[currentView]();
}

function weekDates(offset) {
  const now = new Date();
  const monday = new Date(now);
  monday.setDate(now.getDate() - ((now.getDay() + 6) % 7) + offset * 7);
  return Array.from({ length: 7 }, (_, i) => {
    const d = new Date(monday);
    d.setDate(monday.getDate() + i);
    const y = d.getFullYear();
    const m = String(d.getMonth() + 1).padStart(2, '0');
    const day = String(d.getDate()).padStart(2, '0');
    return `${y}-${m}-${day}`;
  });
}
// 本地时区本周（周一至周日）日期集合，供"只显示本周"过滤使用
function thisWeekSet() {
  return new Set(weekDates(0));
}
function isThisWeek(dateStr) {
  return thisWeekSet().has(dateStr);
}
function weekLabel(offset) {
  const dates = weekDates(offset);
  if (offset === 0) return `本周（${dates[0]} 至 ${dates[6]}）`;
  if (offset === 1) return `下周（${dates[0]} 至 ${dates[6]}）`;
  if (offset === -1) return `上一周（${dates[0]} 至 ${dates[6]}）`;
  return offset > 0 ? `第 ${offset + 1} 周（${dates[0]} 至 ${dates[6]}）` : `往前第 ${-offset} 周（${dates[0]} 至 ${dates[6]}）`;
}

// 固定 5 个上课节次（节次 × 星期网格左侧列）
const PERIOD_SLOTS = [
  { no: '第1节', start: '08:00', end: '10:00' },
  { no: '第2节', start: '10:10', end: '12:10' },
  { no: '第3节', start: '14:30', end: '16:30' },
  { no: '第4节', start: '16:40', end: '18:40' },
  { no: '第5节', start: '19:30', end: '21:30' },
];
// 周视图：不同班级的班级名用不同颜色字区分（淡底深字，不刺眼）
const NAME_COLORS = ['#2563eb', '#16a34a', '#9333ea', '#ea580c', '#0891b2', '#db2777', '#65a30d', '#4f46e5'];
function courseNameColor(courseId) {
  let h = 0;
  const s = String(courseId || 'x');
  for (let i = 0; i < s.length; i++) h = (h * 31 + s.charCodeAt(i)) >>> 0;
  return NAME_COLORS[h % NAME_COLORS.length];
}
// 我的课表：按班级自动分配一组协调的浅底 + 对应深色字，同班级同色，不同班底色/字色都不同
const BLOCK_THEMES = [
  { bg: '#e6f4ea', name: '#166b3a', sub: '#2f7d52' }, // 浅绿底 深绿字
  { bg: '#e6e7fb', name: '#3b3f9e', sub: '#565bb5' }, // 浅靛底 深靛字
  { bg: '#f3e8ff', name: '#7a28b5', sub: '#8f4fc4' }, // 浅紫底 深紫字
  { bg: '#fdeee2', name: '#b45309', sub: '#c27731' }, // 浅橙底 深橙字
  { bg: '#e0f2f7', name: '#0f6b8a', sub: '#2b82a0' }, // 浅青底 深青字
  { bg: '#fce7ef', name: '#b0305f', sub: '#c2557e' }, // 浅粉底 深红字
  { bg: '#eef4d9', name: '#557a1a', sub: '#6f9436' }, // 浅黄绿底 深绿字
  { bg: '#fef3c7', name: '#92610a', sub: '#a87827' }, // 浅黄底 深金字
];
// blockColor 返回班级名纯色（稳定、有界、# 开头，供测试与旧调用）
const BLOCK_COLORS = ['#2563eb', '#16a34a', '#9333ea', '#ea580c', '#0891b2', '#db2777', '#65a30d', '#4f46e5'];
function blockColor(courseId) {
  let h = 0;
  const s = String(courseId || 'x');
  for (let i = 0; i < s.length; i++) h = (h * 31 + s.charCodeAt(i)) >>> 0;
  return BLOCK_COLORS[h % BLOCK_COLORS.length];
}
// 本次渲染中 courseId → 配色槽位（每个班独占一色，避免哈希撞色）
let _themeSlot = {};
// 在渲染课表前调用：按稳定排序给本次出现的每个班级分配独立槽位
function buildThemeSlot(lessons) {
  _themeSlot = {};
  const ids = [];
  (lessons || []).forEach(l => {
    const cid = (l.kind === 'extra' || !l.courseId) ? ('extra_' + (l.creatorId || '')) : l.courseId;
    if (cid && !ids.includes(cid)) ids.push(cid);
  });
  // 常规班按课程稳定排序，保证同一套班级每次配色稳定；extra 课排在末尾
  const regular = ids.filter(x => !String(x).startsWith('extra_')).map(id => data.courses.find(c => c.id === id)).filter(Boolean).sort(byCourseOrder);
  const extras = ids.filter(x => String(x).startsWith('extra_'));
  const ordered = regular.map(c => c.id).concat(extras);
  ordered.forEach((cid, i) => { _themeSlot[cid] = i % BLOCK_THEMES.length; });
}
// blockTheme 返回该班整组浅底+深字配色，供我的课表课块分色
function blockTheme(courseId) {
  const key = String(courseId || 'x');
  if (Object.prototype.hasOwnProperty.call(_themeSlot, key)) return BLOCK_THEMES[_themeSlot[key] % BLOCK_THEMES.length];
  let h = 0;
  for (let i = 0; i < key.length; i++) h = (h * 31 + key.charCodeAt(i)) >>> 0;
  return BLOCK_THEMES[h % BLOCK_THEMES.length];
}
// 课次开始时间落在哪个固定节次（按开始时刻归属；跨节次取开始节）
function periodIndexOf(timeStr) {
  if (!timeStr) return -1;
  const start = timeStr.split('-')[0] || '';
  for (let i = 0; i < PERIOD_SLOTS.length; i++) {
    if (start >= PERIOD_SLOTS[i].start && start < PERIOD_SLOTS[i].end) return i;
  }
  // 不在固定节次内：按开始时间就近归入最近节次，找不到则放最后一节
  let best = -1, bestGap = Infinity;
  PERIOD_SLOTS.forEach((p, i) => {
    const gap = Math.abs(start.replace(':', '') - p.start.replace(':', ''));
    if (gap < bestGap) { bestGap = gap; best = i; }
  });
  return best;
}

// 节次 × 星期 网格（参考教室课程表）：左侧固定节次时间轴列，课程块按开始时间落进对应节次行。
// 块内不再重复显示时间段，只显「班级｜老师｜教室」。
function renderPeriodGrid(dates, lessons, showSync) {
  const today = todayLocal();
  // 我的课表：先给本次出现的每个班级分配独占配色槽位，避免不同班撞色
  if (showSync) buildThemeSlot(lessons);
  const dayNames = ['周一', '周二', '周三', '周四', '周五', '周六', '周日'];
  // 表头：第一格为节次列，后接七天
  const head = `<div class="pg-corner">节次</div>` + dates.map((date, i) => {
    const isToday = date === today;
    return `<div class="pg-head ${isToday ? 'today' : ''}"><div class="pg-dow">${dayNames[i]}</div><div class="pg-date">${date}</div></div>`;
  }).join('');
  // 按 (节次, 星期) 分桶
  const buckets = PERIOD_SLOTS.map(() => dates.map(() => []));
  lessons.forEach(l => {
    const pi = periodIndexOf(l.time);
    const di = dates.indexOf(l.date);
    if (pi < 0 || di < 0) return;
    buckets[pi][di].push(l);
  });
  // 每行：节次时间轴格 + 7 个星期格
  const rows = PERIOD_SLOTS.map((slot, pi) => {
    const cells = dates.map((date, di) => {
    const list = dedupeLessons(buckets[pi][di]).sort((a, b) => (a.time || '').localeCompare(b.time || ''));
      if (!list.length) return `<div class="pg-cell empty"></div>`;
      return `<div class="pg-cell">${list.map(l => periodBlock(l, showSync)).join('')}</div>`;
    }).join('');
    return `<div class="pg-row"><div class="pg-axis"><div class="po-no">${slot.no}</div><div class="po-time">${slot.start}–${slot.end}</div></div>${cells}</div>`;
  }).join('');
  return `<div class="grid-wrap"><div class="period-grid">${head}${rows}</div></div>`;
}
function periodBlock(l, showSync) {
  // 已取消（skipped）：灰色占位框，显示原因/去向，可恢复；不参与同步与点名
  if (l.skipped) {
    const reason = l.skipReason ? `<div class="pb-cancel-reason">原因：${l.skipReason}</div>` : '';
    const dest = l.skipDest ? `<div class="pb-cancel-dest">去向：${l.skipDest}</div>` : '';
    return `<div class="pg-block cancelled" style="background:#e9ecef;color:#868e96">
      <div class="pb-name">已取消 · ${lessonDisplayName(l)}</div>
      ${reason}${dest}
      <div class="pb-actions"><button class="small-btn" onclick="event.stopPropagation();restoreSkippedLesson('${l.id}')">恢复本节</button></div>
    </div>`;
  }
  // 本人课：暖靛蓝实底白字凸显；其他老师课：统一浅灰底 + 统一灰色班级名（不再按班彩色）
  // 我的课表（showSync=true）：按班级给不同浅色底区分；首页排课（showSync=false）维持蓝/灰
  const mine = isMineLesson(l);
  let bg, nameColor, subColor;
  if (showSync && mine) {
    // 我的课表：白底 + 班级对应彩色标题字，副行用同色系深色；不同班靠标题字色区分
    const cid = (l.kind === 'extra' || !l.courseId) ? ('extra_' + (l.creatorId || '')) : l.courseId;
    const c = blockTheme(cid);
    bg = '#ffffff';
    nameColor = c.name;
    subColor = c.sub;
  } else {
    bg = mine ? '#1d3f9e' : '#eceef3';
    nameColor = mine ? '#ffffff' : '#5b6472';
    subColor = mine ? '#d6e0f7' : '#5b6472';
  }
  const name = lessonDisplayName(l);
  const syncBtn = showSync
    ? (l.published
      ? `<button title="已同步，点击取消同步" onclick="event.stopPropagation();unsyncLesson('${l.id}')">已同步</button>`
      : `<button title="点同步到排课首页" onclick="event.stopPropagation();publishLesson('${l.id}')">未同步</button>`)
    : '';
  // 副行：已同步/未同步徽标单独占一行；老师｜教室另起一行，二者同行完整显示不截断
  const teacherPart = teacherName(l.teacherId);
  const subBits = [];
  if (teacherPart) subBits.push(`<span class="pb-teacher">${teacherPart}</span>`);
  if (l.room) subBits.push(`<span class="pb-room">${l.room}</span>`);
  const syncRow = showSync ? `<div class="pb-sync-row"><span class="pb-sync">${syncBtn}</span></div>` : '';
  const subLine = `${syncRow}<div class="pb-sub" style="color:${subColor}">${subBits.join('<span class="pb-sep">｜</span>')}</div>`;
  const tinted = showSync && mine;
  // 已点名完成（completed）：保留在原排课位置，灰色 + 斜划线表达"已上"，不从排课去掉
  const done = l.status === 'completed';
  if (done) { bg = '#eef0f3'; nameColor = '#9aa3af'; subColor = '#9aa3af'; }
  return `<div class="pg-block tinted ${done ? 'done' : (tinted ? 'tint' : (mine ? 'mine' : 'other'))}" style="background:${bg}">
    <div class="pb-name ${done ? 'done-line' : ''}" style="color:${nameColor}">${name}${done ? ' · 已上' : ''}</div>
    ${subLine}
  </div>`;
}

// 通用视图：周/月/年切换与翻页，供首页排课、签到点名、上课通知复用
function pageViewTabs() {
  return `<div class="view-tabs">
    <button class="small-btn ${pageView === 'week' ? 'active' : ''}" onclick="setPageView('week')">周视图</button>
    <button class="small-btn ${pageView === 'month' ? 'active' : ''}" onclick="setPageView('month')">月视图</button>
    <button class="small-btn ${pageView === 'year' ? 'active' : ''}" onclick="setPageView('year')">年视图</button>
  </div>`;
}
function pageNav() {
  if (pageView === 'week') {
    return `<button class="small-btn" onclick="pageShiftWeek(-1)">上一周</button>${pageWeekOffset !== 0 ? '<button class="small-btn" onclick="pageBackThisWeek()">回到本周</button>' : ''}<button class="small-btn" onclick="pageShiftWeek(1)">下周课表</button>`;
  }
  if (pageView === 'month') {
    return `<button class="small-btn" onclick="pageShiftMonth(-1)">上月</button><button class="small-btn" onclick="pageShiftMonth(1)">下月</button>`;
  }
  return `<button class="small-btn" onclick="pageShiftYear(-1)">上一年</button><button class="small-btn" onclick="pageShiftYear(1)">下一年</button>`;
}
function pageTitle() {
  if (pageView === 'week') return weekLabel(pageWeekOffset);
  if (pageView === 'month') { const [y, m] = pageMonthCursor.split('-').map(Number); return `${y}年${m}月`; }
  return `${pageYearCursor} 年`;
}
// 当前视图覆盖的日期集合：周=7天，月=当月，年=全年
function pageDateSet() {
  const set = new Set();
  if (pageView === 'week') {
    weekDates(pageWeekOffset).forEach(d => set.add(d));
  } else if (pageView === 'month') {
    const [y, m] = pageMonthCursor.split('-').map(Number);
    const days = new Date(y, m, 0).getDate();
    for (let d = 1; d <= days; d++) set.add(`${y}-${String(m).padStart(2, '0')}-${String(d).padStart(2, '0')}`);
  } else {
    for (let m = 1; m <= 12; m++) {
      const days = new Date(pageYearCursor, m, 0).getDate();
      for (let d = 1; d <= days; d++) set.add(`${pageYearCursor}-${String(m).padStart(2, '0')}-${String(d).padStart(2, '0')}`);
    }
  }
  return set;
}
window.setPageView = function(v) { pageView = v; render(); };
window.pageShiftWeek = function(delta) { pageWeekOffset += delta; render(); };
window.pageBackThisWeek = function() { pageWeekOffset = 0; render(); };
window.pageShiftMonth = function(delta) {
  let [y, m] = pageMonthCursor.split('-').map(Number);
  const d = new Date(y, m - 1 + delta, 1);
  pageMonthCursor = `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}`;
  render();
};
window.pageShiftYear = function(delta) { pageYearCursor += delta; render(); };
// 通用月视图网格（传入课次数组，按日期落格）
// 月格单节课次块：三行排版（时间 / 班名 / 老师｜教室）。showTeacher=false 时第三行只显教室、不显示老师
function monthLessonBlock(l, showTeacher) {
  if (l.skipped) {
    const dest = l.skipDest ? `<div class="ml-sub">去向：${l.skipDest}</div>` : '';
    return `<div class="m-lesson cancelled">
      <div class="ml-time">${l.time}</div>
      <div class="ml-name">已取消 · ${lessonDisplayName(l)}</div>
      ${l.skipReason ? `<div class="ml-sub">原因：${l.skipReason}</div>` : ''}${dest}
    </div>`;
  }
  const sub = showTeacher
    ? `${teacherName(l.teacherId)}${l.room ? '｜' + l.room : ''}`
    : (l.room || '');
  // 已点名完成（completed）：保留在原日期格，灰色 + 划线表达"已上"，不删除
  if (l.status === 'completed') {
    return `<div class="m-lesson done">
      <div class="ml-time">${l.time}</div>
      <div class="ml-name done-line">${lessonDisplayName(l)} · 已上</div>
      ${sub ? `<div class="ml-sub">${sub}</div>` : ''}
    </div>`;
  }
  return `<div class="m-lesson">
    <div class="ml-time">${l.time}</div>
    <div class="ml-name">${lessonDisplayName(l)}</div>
    ${sub ? `<div class="ml-sub">${sub}</div>` : ''}
  </div>`;
}
function renderPageMonthView(lessons) {
  const [y, m] = pageMonthCursor.split('-').map(Number);
  const first = new Date(y, m - 1, 1);
  const startDow = (first.getDay() + 6) % 7;
  const daysInMonth = new Date(y, m, 0).getDate();
  const cells = [];
  for (let i = 0; i < startDow; i++) cells.push(null);
  for (let d = 1; d <= daysInMonth; d++) cells.push(`${y}-${String(m).padStart(2, '0')}-${String(d).padStart(2, '0')}`);
  while (cells.length % 7 !== 0) cells.push(null);
  const today = todayLocal();
  const head = ['周一', '周二', '周三', '周四', '周五', '周六', '周日'].map(n => `<div class="m-head">${n}</div>`).join('');
  const grid = cells.map(date => {
    if (!date) return '<div class="m-cell empty"></div>';
    const dayLessons = dedupeLessons(lessons.filter(l => l.date === date)).sort((a, b) => a.time.localeCompare(b.time));
    const isToday = date === today;
    return `<div class="m-cell ${isToday ? 'today' : ''}"><div class="m-date">${Number(date.slice(8))}</div>${dayLessons.map(l => monthLessonBlock(l, true)).join('') || ''}</div>`;
  }).join('');
  const total = lessons.filter(l => l.date.startsWith(pageMonthCursor)).length;
  return `<div class="badge blue" style="margin-bottom:10px">本月共 ${total} 节课</div><div class="month-grid">${head}${grid}</div>`;
}
// 通用年视图（传入课次数组，12 个月卡片汇总）
// 年视图单节紧凑条目：MM-DD 周几 · 时间 班名（showTeacher 时末尾补老师）
function yearRow(l, showTeacher) {
  const mmdd = l.date.slice(5);
  const dow = weekdayLabel(l.date);
  const teacher = showTeacher ? ` <span class="stat-note">${teacherName(l.teacherId)}</span>` : '';
  if (l.skipped) return `<div class="year-row cancelled"><span class="yr-when">${mmdd} ${dow}</span><span class="yr-time">${l.time}</span><span class="yr-name">已取消 · ${lessonDisplayName(l)}</span>${teacher}</div>`;
  if (l.status === 'completed') return `<div class="year-row done"><span class="yr-when">${mmdd} ${dow}</span><span class="yr-time">${l.time}</span><span class="yr-name done-line">${lessonDisplayName(l)} · 已上</span>${teacher}</div>`;
  return `<div class="year-row"><span class="yr-when">${mmdd} ${dow}</span><span class="yr-time">${l.time}</span><span class="yr-name">${lessonDisplayName(l)}</span>${teacher}</div>`;
}
function renderPageYearView(lessons) {
  const yearLessons = lessons.filter(l => l.date.startsWith(String(pageYearCursor)));
  const months = [];
  for (let m = 1; m <= 12; m++) {
    const prefix = `${pageYearCursor}-${String(m).padStart(2, '0')}`;
    const list = dedupeLessons(yearLessons.filter(l => l.date.startsWith(prefix))).sort((a, b) => a.date.localeCompare(b.date) || a.time.localeCompare(b.time));
    months.push({ m, list });
  }
  const total = yearLessons.length;
  const cards = months.map(({ m, list }) => {
    const rows = list.slice(0, 6).map(l => yearRow(l, true)).join('');
    const more = list.length > 6 ? `<div class="stat-note">…共 ${list.length} 节，其余略</div>` : '';
    return `<div class="year-card"><div class="year-card-head"><strong>${m} 月</strong><span class="badge blue">${list.length} 节</span></div>${rows || '<div class="empty small">本月无课</div>'}${more}</div>`;
  }).join('');
  return `<div class="badge blue" style="margin-bottom:10px">${pageYearCursor} 年共 ${total} 节课</div><div class="year-grid">${cards}</div>`;
}
function dashboard() {
  if (detailTarget === 'teachers') return teacherDirectory();
  if (detailTarget === 'students') return studentDirectory();
  const dayNames = ['周一', '周二', '周三', '周四', '周五', '周六', '周日'];
  // 排课首页只展示已同步（发布）到首页的课次，草稿在我的课表/我的班级里编辑
  const published = data.lessons.filter(l => l.published && isVisibleLesson(l));
  const inRange = pageDateSet();
  const rangeLessons = published.filter(l => inRange.has(l.date)).sort((a, b) => a.date.localeCompare(b.date) || a.time.localeCompare(b.time));
  // 项4：首页只显示已发布课次；统计本人已排课但未上首页的节数，有待同步时给出「全部同步」入口
  const pendingCount = data.lessons.filter(l => l.scheduled && !l.published && isMineLesson(l)).length;
  const pendingSyncBtn = pendingCount
    ? `<button class="small-btn sync" title="把本人已排课但未上首页的课次一次性推到首页" onclick="publishAllScheduled()">⇪ 全部同步到首页（${pendingCount}）</button>`
    : '';
  let body = '';
  if (pageView === 'week') {
    const dates = weekDates(pageWeekOffset);
    body = renderPeriodGrid(dates, rangeLessons, false);
  } else if (pageView === 'month') {
    body = renderPageMonthView(rangeLessons);
  } else {
    body = renderPageYearView(rangeLessons);
  }
  const guardOn = getDedupGuard();
  content.innerHTML = `
    <div class="grid grid-2">
      <button class="card stat-card" onclick="openDetail('teachers')">
        <div class="stat-label">在册老师</div><div class="stat-value">${data.teachers.filter(t => !t.archived).length}</div><div class="stat-note">点击查看老师信息与联系方式</div>
      </button>
      <button class="card stat-card" onclick="openDetail('students')">
        <div class="stat-label">在读学生</div><div class="stat-value">${data.students.filter(s => !s.archived).length}</div><div class="stat-note">点击查看学生、家长与备注</div>
      </button>
    </div>
    <div class="card">
      <div class="section-head"><h2>${pageTitle()}</h2><div class="mini-actions"><label class="dedup-toggle" title="开启后，同老师同班同日期同时段重复排课、同名班级重复建档、不同老师同一学生同日期同时段重复排课都会拦截提示"><input type="checkbox" id="dedupGuardToggle" ${guardOn ? 'checked' : ''}><span>排课防重复 ${guardOn ? '已开启' : '已关闭'}</span></label>${pendingSyncBtn}${pageViewTabs()}${pageNav()}</div></div>
      ${body}
    </div>
    ${studentWeekPanel(pageView === 'week' ? weekDates(pageWeekOffset) : [...inRange], null)}`;
  $('#dedupGuardToggle')?.addEventListener('change', e => { setDedupGuard(e.target.checked); toast(e.target.checked ? '排课防重复已开启' : '排课防重复已关闭'); render(); });
  bindStudentWeekFilter('stuWeekSearchAll');
}

// 本周学生上课情况模块：列出本周已排课次里的每个学生，显示姓名/周几/几点/科目；可滚动、可按姓名筛选
// scopeTeacherId 为 null 表示首页看全部老师；传当前老师 id 表示我的课表只看本人学生
function studentWeekPanel(dates, scopeTeacherId) {
  const lessons = data.lessons
    .filter(l => dates.includes(l.date) && l.scheduled && (!scopeTeacherId || l.teacherId === scopeTeacherId))
    .sort((a, b) => a.date.localeCompare(b.date) || a.time.localeCompare(b.time));
  const rows = [];
  lessons.forEach(l => {
    const course = data.courses.find(c => c.id === l.courseId);
    const courseNameText = lessonDisplayName(l);
    lessonStudentIds(l).forEach(sid => {
      const st = data.students.find(x => x.id === sid);
      // 班级名取课程（班级）名称；学生本人填写的科目不再作为此列展示
      const subject = courseNameText;
      rows.push({ sid, name: st?.name || '未命名学生', date: l.date, time: l.time, weekday: weekdayLabel(l.date), subject, course: courseNameText, teacher: teacherName(l.teacherId) });
    });
  });
  // 按学生分组：同一学生本周多节课合并显示；同学同班同时段的重复节合并为「每周X」
  const byStudent = {};
  rows.forEach(r => { (byStudent[r.sid] = byStudent[r.sid] || []).push(r); });
  // 展开成表格行：每个学生的每个课次组合一行；同一组合出现多次（周期重复）→ 每周X，单次 → 周X
  const tableRows = [];
  Object.keys(byStudent).forEach(sid => {
    const items = byStudent[sid].sort((a, b) => a.date.localeCompare(b.date) || a.time.localeCompare(b.time));
    const name = items[0].name;
    const groups = {};
    items.forEach(r => {
      const key = `${r.subject}｜${r.course}｜${r.time}`;
      (groups[key] = groups[key] || []).push(r);
    });
    Object.values(groups).forEach(g => {
      const first = g[0];
      const repeat = g.length > 1 ? '每周' + shortDayName(first.weekday) : first.weekday;
      tableRows.push({ name, course: first.course, weekday: repeat, time: first.time });
    });
  });
  tableRows.sort((a, b) => a.name.localeCompare(b.name, 'zh') || a.weekday.localeCompare(b.weekday, 'zh') || a.time.localeCompare(b.time));
  const bodyRows = tableRows.map((r, idx) =>
    `<tr class="sw-row" data-name="${r.name}"><td class="seq">${idx + 1}</td><td><strong>${r.name}</strong></td><td>${r.course}</td><td>${r.weekday}</td><td>${r.time}</td></tr>`
  ).join('');
  const panelId = scopeTeacherId ? 'stuWeekSearchMine' : 'stuWeekSearchAll';
  return `<div class="card stu-week-panel">
    <div class="section-head"><h3>本周学生上课情况</h3><span class="badge blue">${Object.keys(byStudent).length} 名学生</span></div>
    <div class="stu-week-toolbar"><input type="search" id="${panelId}" placeholder="输入学生姓名筛选" /></div>
    <div class="table-wrap stu-week-table"><table><thead><tr><th style="width:48px">序号</th><th>学生</th><th>班级</th><th>星期</th><th>时间</th></tr></thead><tbody>${bodyRows || '<tr><td colspan="5" class="empty small">本周暂无已排课学生</td></tr>'}</tbody></table></div>
  </div>`;
}

window.bindStudentWeekFilter = function(inputId) {
  const input = document.getElementById(inputId);
  if (!input) return;
  input.addEventListener('input', () => {
    const kw = input.value.trim().toLowerCase();
    document.querySelectorAll('tr.sw-row[data-name]').forEach(row => {
      const name = (row.dataset.name || '').toLowerCase();
      row.style.display = (!kw || name.includes(kw)) ? '' : 'none';
    });
  });
};
window.openDetail = function(kind) { detailTarget = kind; render(); };
window.switchWeek = function(delta) { weekOffset = weekOffset + delta; render(); };
window.backThisWeek = function() { weekOffset = 0; render(); };
function teacherDirectory() {
  const active = data.teachers.filter(t => !t.archived);
  content.innerHTML = `<div class="card"><div class="section-head"><h2>在册老师</h2><div class="mini-actions"><button class="primary" onclick="openAddTeacher()">新增老师</button><button class="small-btn" onclick="openDetail(null)">返回概览</button></div></div><div class="table-wrap"><table><thead><tr><th style="width:48px">序号</th><th>老师</th><th>电话</th><th>任课班级</th><th>操作</th></tr></thead><tbody>${active.map((t, ti) => {
    const courses = data.courses.filter(c => c.teacherId === t.id);
    return `<tr><td class="seq">${ti + 1}</td><td><strong>${t.name}</strong></td><td>${t.phone}</td><td>${courses.map(c => c.name).join('、') || '暂无班级'}</td><td><div class="mini-actions"><button class="small-btn" onclick="editTeacher('${t.id}')">编辑</button><button class="small-btn danger" onclick="archiveTeacher('${t.id}')">删除</button></div></td></tr>`;
  }).join('') || '<tr><td colspan="5" class="empty small">暂无在册老师</td></tr>'}</tbody></table></div></div>`;
}
// 软删除老师：仅隐藏档案，不删除其班级、课次与历史考勤
window.archiveTeacher = function(id) {
  const t = data.teachers.find(x => x.id === id);
  if (!t) return;
  const courseCount = data.courses.filter(c => c.teacherId === id).length;
  if (!confirm(`将把「${t.name}」从在册老师列表移除（仅隐藏档案，其班级、课次与历史签到考勤全部保留，不会被删除）。\n\n确认移除？`)) return;
  t.archived = true;
  saveData(data); closeModal(); render(); toast('老师档案已移除（历史记录保留）');
};
function studentDirectory() {
  const all = data.students.filter(s => !s.archived);
  // 同名兜底去重：历史上若已重复建档出多条同名，目录只显示第一条，避免列表出现同名两行
  const seen = new Set();
  const active = all.filter(s => { const k = (s.name || '').trim(); if (seen.has(k)) return false; seen.add(k); return true; });
  content.innerHTML = `<div class="card"><div class="section-head"><h2>在读学生</h2><div class="mini-actions"><button class="primary" onclick="openAddStudent()">新增学生</button><button class="small-btn" onclick="openDetail(null)">返回概览</button></div></div><div class="table-wrap"><table><thead><tr><th style="width:48px">序号</th><th>学生</th><th>家长称呼</th><th>联系电话</th><th>备注（学生特点 / 学习情况）</th><th>操作</th></tr></thead><tbody>${active.map((s, si) => `<tr><td class="seq">${si + 1}</td><td><strong>${s.name}</strong></td><td>${s.parent || '—'}</td><td>${s.phone || '—'}</td><td><input class="remark-input" value="${s.remark || ''}" placeholder="如：基础薄弱、需多练计算" onchange="setStudentRemark('${s.id}',this.value)" /></td><td><div class="mini-actions"><button class="small-btn" onclick="editStudent('${s.id}')">编辑</button><button class="small-btn danger" onclick="archiveStudent('${s.id}')">删除</button></div></td></tr>`).join('') || '<tr><td colspan="6" class="empty small">暂无在读学生</td></tr>'}</tbody></table></div></div>`;
}
// 软删除学生：仅隐藏档案，不删除其历史签到/上课记录
window.archiveStudent = function(id) {
  const s = data.students.find(x => x.id === id);
  if (!s) return;
  if (!confirm(`将把「${s.name}」从在读学生列表移除（仅隐藏档案，其历史签到、上课与考勤记录全部保留，不会被删除）。\n\n确认移除？`)) return;
  s.archived = true;
  saveData(data); closeModal(); render(); toast('学生档案已移除（历史记录保留）');
};
window.setStudentRemark = function(id, val) {
  const s = data.students.find(x => x.id === id);
  if (!s) return;
  s.remark = val.trim();
  saveData(data); toast('备注已保存');
};

function notifications() {
  // 按每位老师的课表时间自动生成上课通知，不再手动新建；分今天上课 / 未上课 / 已上课三块
  // 顶部周/月/年视图切换，三块都只列当前视图范围内的课次
  const now = new Date();
  const today = todayLocal();
  const nowHM = now.toTimeString().slice(0, 5);
  const inRange = pageDateSet();
  // 只显示当前登录老师本人的课程：本人授课 / 本人创建 / 本人班级下的课次，不显示其它老师的通知
  const items = data.lessons.filter(l => inRange.has(l.date) && isVisibleLesson(l) && isMineLesson(l)).slice().sort((a, b) => (a.date + a.time).localeCompare(b.date + b.time));
  const rows = items.map(l => {
    const teacher = data.teachers.find(t => t.id === l.teacherId);
    const studentNames = lessonStudentIds(l).map(studentName).join('、') || '未分配';
    const endHM = l.time.split('-')[1];
    const isToday = l.date === today;
    const isPast = l.date < today || (isToday && endHM < nowHM);
    const state = isPast ? '已上课' : isToday ? '今天上课' : '未上课';
    return { lesson: l, teacher, studentNames, state };
  });
  const todayList = rows.filter(r => r.state === '今天上课');
  const upcomingList = rows.filter(r => r.state === '未上课');
  const pastList = rows.filter(r => r.state === '已上课');
  const renderItem = r => {
    const badge = r.state === '今天上课' ? '<span class="badge green">今天上课</span>' : r.state === '未上课' ? '<span class="badge blue">未上课</span>' : '<span class="badge gray">已上课</span>';
    return `<div class="timeline-item"><div class="section-head"><strong>${r.lesson.title}</strong>${badge}</div><div class="lesson-meta">${r.lesson.date} ${weekdayLabel(r.lesson.date)} ${r.lesson.time}｜${r.lesson.room || '未填教室'}<br>学生：${r.studentNames}</div></div>`;
  };
  // 分页切换：今天上课 / 未上课 / 已上课，点哪个看哪个（参照签到点名分页）
  const noticeTabs = `
    <div class="view-tabs" style="margin:10px 0 4px">
      <button class="small-btn ${noticeTab === 'today' ? 'active' : ''}" onclick="setNoticeTab('today')">今天上课（${todayList.length}）</button>
      <button class="small-btn ${noticeTab === 'upcoming' ? 'active' : ''}" onclick="setNoticeTab('upcoming')">未上课（${upcomingList.length}）</button>
      <button class="small-btn ${noticeTab === 'past' ? 'active' : ''}" onclick="setNoticeTab('past')">已上课（${pastList.length}）</button>
    </div>`;
  const activeList = noticeTab === 'upcoming' ? upcomingList : noticeTab === 'past' ? pastList : todayList;
  const activeTitle = noticeTab === 'upcoming' ? `未上课（${upcomingList.length}）` : noticeTab === 'past' ? `已上课（${pastList.length}）` : `今天上课（${todayList.length}）`;
  const activeEmpty = noticeTab === 'upcoming' ? '暂无待上课程' : noticeTab === 'past' ? '暂无已上课程' : '今天暂无课程';
  content.innerHTML = `<div class="card">
    <div class="section-head"><span class="badge purple">按每位老师的课表时间自动生成，无需手动新建</span><div class="mini-actions">${pageViewTabs()}${pageNav()}</div></div>
    <div class="section-head" style="margin-top:8px"><h3>${pageTitle()}</h3></div>
    ${noticeTabs}
    <div class="section-head" style="margin-top:8px"><h3>${activeTitle}</h3>${noticeTab === 'upcoming' ? '<span class="stat-note" style="color:#e0564a">只显示当前视图范围内的未上课</span>' : ''}</div>
    <div class="timeline">${activeList.map(renderItem).join('') || `<div class="empty">${activeEmpty}</div>`}</div>
  </div>`;
}
window.setNoticeTab = function (t) { noticeTab = t; render(); };

// 日期转周几（本地时区解析，避免 UTC 偏移导致星期错位）
function weekdayLabel(dateStr) {
  const d = new Date((dateStr || '') + 'T00:00:00');
  return ['周日', '周一', '周二', '周三', '周四', '周五', '周六'][d.getDay()] || '';
}
// 班级名册块：在册学生列加入日期，可登记/修改加入日期、可退出；已退出学生列历史保留
function rosterHtml(c) {
  const roster = c.roster || {};
  // 课程默认起始日期：新加入学生的加入时间默认继承课程首节/开班日期，可在弹窗单独改
  const defaultJoin = c.startDate || (data.lessons.find(l => l.courseId === c.id && l.scheduled)?.date) || '';
  // 在册学生：紧凑姓名胶囊，点击弹窗编辑加入时间/退出时间/理由（不再逐行铺日期框）
  const activeChips = (c.students || []).map(sid => {
    const s = data.students.find(x => x.id === sid);
    const name = s?.name || '未命名学生';
    const rec = roster[sid] || {};
    const join = rec.joinDate || defaultJoin;
    // 有自定义加入日期的小标记，默认继承课程的不额外标注
    const dot = rec.joinDate ? '<span class="chip-mark" title="已自定义加入日期">●</span>' : '';
    return `<button class="roster-chip" title="点击编辑加入/退出时间" onclick="openRosterStudent('${c.id}','${sid}')">
      <span class="roster-chip-name">${name}</span>${dot}
    </button>`;
  }).join('');
  // 已退出学生（roster 里有 leaveDate 且不在 students）：单独灰胶囊，可点查看/加回
  const leftChips = Object.keys(roster).filter(sid => !c.students.includes(sid)).map(sid => {
    const s = data.students.find(x => x.id === sid);
    const name = s?.name || '未命名学生';
    return `<button class="roster-chip left" title="已退出，点击查看/加回" onclick="openRosterStudent('${c.id}','${sid}')">
      <span class="roster-chip-name">${name}</span><span class="roster-chip-tag">已退出</span>
    </button>`;
  }).join('');
  return `<div class="roster-chips">${activeChips || '<div class="empty small">暂无在册学生，点上方「编辑」勾选学生。</div>'}${leftChips ? `<div class="roster-left-title">已退出（历史考勤保留）</div><div class="roster-chips">${leftChips}</div>` : ''}</div>`;
}
// 点学生姓名胶囊：弹窗集中编辑加入时间 / 退出时间 / 理由；在册与已退出共用一窗
window.openRosterStudent = function(courseId, sid) {
  const course = data.courses.find(c => c.id === courseId);
  if (!course) return;
  const s = data.students.find(x => x.id === sid);
  const name = s?.name || '未命名学生';
  const roster = (course.roster = course.roster || {});
  const rec = roster[sid] = roster[sid] || {};
  const defaultJoin = course.startDate || (data.lessons.find(l => l.courseId === courseId && l.scheduled)?.date) || '';
  const active = course.students.includes(sid);
  const joinVal = rec.joinDate || defaultJoin;
  const leaveVal = rec.leaveDate || '';
  const reasonVal = rec.leaveReason || '';
  const joinHint = defaultJoin
    ? `留空则默认继承课程开班时间（${defaultJoin}）`
    : '留空则默认随课程首节';
  openModal(`学生档案 · ${name}`, `
    <div class="field"><label>加入日期（一般默认继承课程起止时间，中途加入才单独改）</label>
      <input id="rs-join" type="date" value="${joinVal}" />
      <div class="stat-note" style="margin-top:4px">${joinHint}；仅在该生晚于开班才填写。</div>
    </div>
    ${active ? `
    <div class="field"><label>退出日期（在册留空即可）</label><input id="rs-leave" type="date" value="${leaveVal}" /></div>
    <div class="field"><label>退出理由（选填，如：转学、时间冲突、退费）</label><input id="rs-reason" placeholder="例如：转学去别的学校" value="${reasonVal}" /></div>
    <div class="stat-note" style="margin:8px 0">登记退出后该生从后续点名名单移除，退出前的历史考勤仍保留可查。</div>` : `
    <div class="field"><label>退出日期</label><div class="readonly-line">${leaveVal || '—'}</div></div>
    ${reasonVal ? `<div class="field"><label>退出理由</label><div class="readonly-line">${reasonVal}</div></div>` : ''}
    <div class="stat-note" style="margin:8px 0">该生已退出，历史考勤保留；可点「重新加回」回到在册名单。</div>`}
    <div class="mini-actions">
      ${active
        ? `<button class="danger" onclick="confirmRosterLeave('${courseId}','${sid}')">登记退出</button>`
        : `<button class="primary" onclick="readmitStudent('${courseId}','${sid}')">重新加回</button>`}
      <button class="primary" onclick="saveRosterJoin('${courseId}','${sid}')">保存加入时间</button>
      <button class="ghost" data-close>关闭</button>
    </div>`);
};
// 仅保存加入日期（在册/已退出都可用），不改退出状态
window.saveRosterJoin = function(courseId, sid) {
  const course = data.courses.find(c => c.id === courseId);
  if (!course) return;
  const val = $('#rs-join').value || '';
  course.roster = course.roster || {};
  course.roster[sid] = course.roster[sid] || {};
  course.roster[sid].joinDate = val;
  saveData(data); closeModal(); render(); toast('已保存加入时间');
};
// 在册学生：在弹窗内同时保存加入日期，并登记退出日期/理由，然后移出在册
window.confirmRosterLeave = function(courseId, sid) {
  const course = data.courses.find(c => c.id === courseId);
  if (!course) return;
  const joinVal = $('#rs-join').value || '';
  const leaveDate = $('#rs-leave').value;
  const leaveReason = $('#rs-reason').value.trim();
  if (!leaveDate) return toast('请填写退出日期');
  course.roster = course.roster || {};
  course.roster[sid] = course.roster[sid] || {};
  course.roster[sid].joinDate = joinVal;
  course.roster[sid].leaveDate = leaveDate;
  course.roster[sid].leaveReason = leaveReason;
  // 从当前在册移除（旧考勤已挂在各节 attendance 上，不受影响）
  course.students = (course.students || []).filter(x => x !== sid);
  saveData(data); closeModal(); render(); toast('已登记退出，历史考勤保留');
};
window.readmitStudent = function(courseId, sid) {
  const course = data.courses.find(c => c.id === courseId);
  if (!course) return;
  if (!course.students.includes(sid)) course.students.push(sid);
  // 清空退出记录，保留加入日期
  if (course.roster && course.roster[sid]) { delete course.roster[sid].leaveDate; delete course.roster[sid].leaveReason; }
  saveData(data); render(); toast('已重新加回班级');
};

// 班级课程时间：周期班只显示每周固定时段一行；额外课逐节列出
function classScheduleHtml(course, lessons) {
  const template = lessons.find(l => l.kind === 'template' || (!l.kind));
  const extras = lessons.filter(l => l.kind === 'extra');
  const lines = [];
  if (template) {
    if (course.repeatMode === 'weekly') {
      const wd = weekdayShortPickText(course.weekdays);
      lines.push(`每周${wd} ${template.time}`);
    }
    else if (course.repeatMode === 'count') lines.push(`${weekdayLabel(template.date)}起每周 ${template.time}`);
    else lines.push(`${weekdayLabel(template.date)} ${template.time}`);
  }
  extras.forEach(l => lines.push(`额外课 ${weekdayLabel(l.date)} ${l.time}`));
  if (!lines.length) return '<span class="stat-note">未排课</span>';
  return lines.join('<br>');
}
// 我的班级：班级信息管理（新建/编辑/删除班级，按已排课/未排课分组，可直接排课）
// 卡片默认折叠，点标题行展开课次安排 / 加时课；操作按钮：编辑、排课、删除、加一节课
const classCollapsed = {}; // 折叠状态：courseId -> true 折叠
window.toggleClassCard = function(cid) {
  // 默认折叠(undefined/true)；展开记为 false。点一下：折叠→展开(false)，展开→折叠(true)
  classCollapsed[cid] = (classCollapsed[cid] === false) ? true : false;
  render();
};
function myClasses() {
  const mine = data.courses.filter(c => c.teacherId === currentTeacherId);
  let html = `<div class="card"><div class="section-head"><div class="mini-actions"><button class="ghost" onclick="openImportModal()">⬆ 导入 Excel 建班</button><button class="primary" onclick="openClassForm()">＋ 新建班级</button></div></div>`;
  if (!mine.length) {
    html += '<div class="empty">当前老师还没有班级，点上方「＋ 新建班级」建立班级信息。</div>';
    html += `</div>`;
    content.innerHTML = html;
    return;
  }
  const lessonsOf = c => dedupeLessons(data.lessons.filter(l => l.courseId === c.id)).sort((a, b) => a.date.localeCompare(b.date) || a.time.localeCompare(b.time));
  const sortKey = c => {
    const first = lessonsOf(c)[0];
    return first ? `${first.date} ${first.time}` : '9999-12-31 23:59';
  };
  const byTime = (a, b) => sortKey(a).localeCompare(sortKey(b));
  // 应上节：已落定、未停课、非额外课（调课后的实际节仍是同一条 lesson，计入判定）
  const dueLessons = c => lessonsOf(c).filter(l => l.scheduled && !l.skipped && l.kind !== 'extra');
  // 已上完：存在应上节，且全部完成点名（含调课改期后的实际节）
  const isFinished = c => { const due = dueLessons(c); return due.length > 0 && due.every(l => l.status === 'completed'); };
  const unscheduled = mine.filter(c => dueLessons(c).length === 0).sort(byCourseOrder);
  const finished = mine.filter(c => isFinished(c)).sort(byCourseOrder);
  const scheduled = mine.filter(c => dueLessons(c).length > 0 && !isFinished(c)).sort(byCourseOrder);

  // 单张班级卡片：标题行（勾选方块 + 班名 + 老师科目 + 学生名单 + 展开箭头），展开后分「课次安排」「加时课」
  const renderCard = (c, idx) => {
    const lessons = lessonsOf(c);
    // 学生名单：橙黄姓名胶囊，点名字弹窗编辑加入/退出时间；有首次上课日期的附标注
    const stuNames = c.students.map(sid => {
      const s = data.students.find(x => x.id === sid);
      const base = s?.name || '未命名学生';
      const first = s?.firstDate ? `<span class="roster-chip-first">首次 ${s.firstDate}</span>` : '';
      return `<button class="roster-chip head" title="点击编辑加入/退出时间" onclick="event.stopPropagation();openRosterStudent('${c.id}','${sid}')"><span class="roster-chip-name">${base}</span>${first}</button>`;
    }).join('') || '<span class="stat-note">未分配</span>';
    const scheduledLesson = lessons.find(l => l.scheduled);
    // 默认折叠：只有用户点过展开（classCollapsed[c.id] === false）才展开
    const expanded = classCollapsed[c.id] === false;
    const chevron = expanded ? '▾' : '▸';

    // 课次安排：周期/常规课（template 或已排定的单次课；recurring 是周期铺开的后续节）
    const template = lessons.find(l => l.kind === 'template' || (!l.kind && l.scheduled));
    const recurring = lessons.filter(l => l.kind === 'recurring');
    const standalone = lessons.filter(l => l.scheduled && l.kind !== 'extra' && l.kind !== 'recurring' && l.kind !== 'template');
    const draft = lessons.find(l => l.kind === 'template' && !l.scheduled); // 未排课草稿
    // 加时课：额外课（extra）
    const extras = lessons.filter(l => l.kind === 'extra');

    // 班级上课规则摘要：起止日期 + 周几 + 具体时间（折叠标题与课次行共用）
    const ruleBase = template || recurring[0] || standalone[0] || draft;
    const ruleText = (() => {
      if (!ruleBase) return '';
      const dow = weekdayLabel(ruleBase.date);
      const t = ruleBase.time;
      const seg = s => `<span class="rule-seg">${s}</span>`;
      if (c.repeatMode === 'weekly') {
        const wd = weekdayShortPickText(c.weekdays);
        return `${seg((c.startDate || ruleBase.date) + ' 至 ' + (c.endDate || '—'))}${seg('每周' + (wd || shortDayName(dow)))}${seg(t)}`;
      }
      if (c.repeatMode === 'count') return `${seg((c.startDate || ruleBase.date) + ' 起 每周' + shortDayName(dow))}${seg(t)}${seg('共 ' + (c.totalSessions || '—') + ' 次')}`;
      return `${seg(ruleBase.date)}${seg(dow)}${seg(t)}`;
    })();

    // 班级级行内按钮：编辑 → 加课 → 排课/取消排课 → 同步到首页/撤回（顺序固定，尺寸与删除一致）
    const editBtn = `<button class="row-del edit" title="编辑班级信息" onclick="event.stopPropagation();openClassForm('${c.id}')">编辑</button>`;
    const extraBtn = `<button class="row-del success" title="为本班加一节额外课" onclick="event.stopPropagation();openExtraLesson(null, '${c.id}')">加课</button>`;
    const scheduleBtn = scheduledLesson
      ? `<button class="row-del danger" title="已排课，点击取消排课" onclick="event.stopPropagation();cancelSchedule('${scheduledLesson.id}')">取消排课</button>`
      : `<button class="row-del success" title="点击排课，同步到我的课表和签到点名" onclick="event.stopPropagation();openScheduleLesson('${c.id}')">排课</button>`;
    // 项4：已排课班级才显示同步按钮；按本班是否有已发布课次决定「同步到首页 / 撤回」
    const courseLessons = lessonsOf(c).filter(l => l.scheduled);
    const anyPublished = courseLessons.some(l => l.published);
    const syncBtn = scheduledLesson
      ? (anyPublished
          ? `<button class="row-del unsync" title="从首页撤回该班课次（仍保留在我的课表）" onclick="event.stopPropagation();unsyncCourseFromHome('${c.id}')">撤回首页</button>`
          : `<button class="row-del sync" title="把该班已排课次同步到首页排课网格" onclick="event.stopPropagation();syncCourseToHome('${c.id}')">同步首页</button>`)
      : '';

    // 常规课次行右侧「删除」= 删除整个班级（连带全部课次，保留学生档案）；加课行右侧「删除」= 只删这一节加课
    const delClassBtn = `<button class="row-del danger head-del" title="删除整个班级（含全部课次，保留学生档案）" onclick="event.stopPropagation();deleteClass('${c.id}')">删除</button>`;
    const delExtraBtn = (lid) => `<button class="row-del" title="删除这一节加课" onclick="event.stopPropagation();deleteLessonRow('${lid}')">删除</button>`;
    // 班级级按钮组（挂在头部操作区右侧）：编辑、加课、排课/取消排课、同步/撤回、删除
    // 已上完班级：课次已全部完成，不再允许编辑/加课/排课/同步，只保留删除整个班级
    const isFinishedCard = finished.some(f => f.id === c.id);
    const classBtnGroup = isFinishedCard ? `${delClassBtn}` : `${editBtn}${extraBtn}${scheduleBtn}${syncBtn}${delClassBtn}`;

    // 单节状态标签：已排 / 已调整 / 已取消 / 已完成（仅单次班逐节显示时用）
    const statusTag = (l) => {
      if (l.skipped) return '<span class="lesson-tag" style="background:#e9ecef;color:#868e96">已取消</span>';
      if (l.status === 'completed') return '<span class="lesson-tag" style="background:#e6f4ea;color:#1a7f37">已完成</span>';
      if (l.overridden) return '<span class="lesson-tag" style="background:#fff4e5;color:#b26a00">已调整</span>';
      return '<span class="lesson-tag" style="background:var(--soft);color:var(--primary)">已排</span>';
    };

    const extraRows = extras.map(l => {
      // 加时课行：编辑(改这节/整组)、加课(本班再加一节)、取消排课(整组退出课表与点名)、删除(整组删)
      const exEdit = `<button class="row-del edit" title="编辑这节加课" onclick="event.stopPropagation();editExtraLesson('${l.id}')">编辑</button>`;
      const exAdd = `<button class="row-del success" title="为本班再加一节额外课" onclick="event.stopPropagation();openExtraLesson(null, '${c.id}')">加课</button>`;
      const exCancel = `<button class="row-del danger" title="取消排课：整组加课退出课表与签到点名（保留记录）" onclick="event.stopPropagation();cancelExtraGroup('${l.id}')">取消排课</button>`;
      // 项6：补课说明 + 关联的被取消原课日期
      const src = l.sourceLessonId ? data.lessons.find(x => x.id === l.sourceLessonId) : null;
      const srcTag = src ? `<span class="lesson-tag" style="background:#f3e8ff;color:#7c3aed">补 ${weekdayLabel(src.date)} ${src.date}</span>` : '';
      const reasonLine = l.extraReason ? `<div class="extra-reason">📝 ${l.extraReason}</div>` : '';
      return `
      <div class="lesson-line extra">
        <span class="lesson-dot extra"></span>
        <span class="lesson-when">${weekdayLabel(l.date)} ${l.date} ${l.time}</span>
        <span class="lesson-tag">加课</span>
        ${srcTag}
        <span class="lesson-room">${l.room || '未填'}</span>
        <span class="lesson-actions">${exEdit}${exAdd}${exCancel}${delExtraBtn(l.id)}</span>
      </div>${reasonLine}`;
    }).join('');

    return `
    <div class="class-card ${expanded ? 'open' : ''}">
      <div class="class-head" onclick="toggleClassCard('${c.id}')">
        <span class="class-check" title="班级序号">${idx + 1}</span>
        <div class="class-head-main">
          <div class="class-title-row"><strong class="class-name">${c.name}</strong></div>
          <div class="class-students">${stuNames}</div>
          ${ruleText ? `<div class="class-rule">${ruleText}</div>` : ''}
        </div>
        <div class="class-head-actions" onclick="event.stopPropagation()">${classBtnGroup}</div>
        <span class="class-chev">${chevron}</span>
      </div>
      <div class="class-body" ${expanded && extras.length ? '' : 'hidden'}>
        ${extras.length ? `
        <div class="class-block">
          <div class="class-block-title">加时课</div>
          <div class="lesson-list">${extraRows}</div>
        </div>` : ''}
      </div>
    </div>`;
  };

  const renderGroup = (title, list, emptyText) => `
    <div class="section-head" style="margin-top:18px"><h3>${title}</h3><span class="badge ${list.length ? 'blue' : 'gray'}">${list.length} 个班级</span></div>
    ${list.length
      ? `<div class="class-list">${list.map((c, i) => renderCard(c, i)).join('')}</div>`
      : `<div class="empty small">${emptyText}</div>`}`;
  // 分页切换：未排课 / 已排课 / 已上完，点哪个看哪个（参考签到点名待/已分页）
  const classTabs = `
    <div class="view-tabs" style="margin:10px 0 4px">
      <button class="small-btn ${classesTab === 'unscheduled' ? 'active' : ''}" onclick="setClassesTab('unscheduled')">未排课班级（${unscheduled.length}）</button>
      <button class="small-btn ${classesTab === 'scheduled' ? 'active' : ''}" onclick="setClassesTab('scheduled')">已排课班级（${scheduled.length}）</button>
      <button class="small-btn ${classesTab === 'finished' ? 'active' : ''}" onclick="setClassesTab('finished')">已上完班级（${finished.length}）</button>
    </div>`;
  html += classTabs;
  if (classesTab === 'unscheduled') {
    html += renderGroup('未排课班级', unscheduled, '暂无未排课班级，可点上方「新建班级」或在已排课班级继续加课。');
  } else if (classesTab === 'finished') {
    html += renderGroup('已上完班级', finished, '暂无已上完班级：班级全部应上节完成点名后会自动归入这里。');
  } else {
    html += renderGroup('已排课班级', scheduled, '暂无已排课班级，点未排课班级操作里的「排课」安排课程。');
  }
  html += `</div>`;
  content.innerHTML = html;
}

window.setClassesTab = function (t) { classesTab = t; render(); };

// 我的课表：按当前周/月/年视图范围，统计各班级累计排课节数（已排除停课节）
// 选班级后只看该班；空=全部班级合计，并附各班级节数排行
function scheduleSummaryHtml(mine) {
  const valid = mine.filter(l => !l.skipped);
  const inRange = valid.filter(l => {
    if (scheduleView === 'week') return new Set(weekDates(weekOffset)).has(l.date);
    if (scheduleView === 'month') return l.date.startsWith(monthCursor);
    return l.date.startsWith(String(yearCursor));
  });
  const keyOf = l => (l.kind === 'extra' || !l.courseId) ? '__extra__' : l.courseId;
  const nameOf = key => key === '__extra__' ? '额外课' : courseName(key);
  const groups = {};
  inRange.forEach(l => {
    const k = keyOf(l);
    groups[k] = groups[k] || { total: 0, done: 0 };
    groups[k].total++;
    if (l.status === 'completed') groups[k].done++;
  });
  // 本人班级下拉（含额外课项）
  const myCourses = data.courses.filter(c => c.teacherId === currentTeacherId);
  const hasExtra = inRange.some(l => l.kind === 'extra' || !l.courseId);
  const opts = [`<option value="" ${summaryCourseId === '' ? 'selected' : ''}>全部班级</option>`];
  myCourses.forEach(c => opts.push(`<option value="${c.id}" ${summaryCourseId === c.id ? 'selected' : ''}>${c.name}</option>`));
  if (hasExtra) opts.push(`<option value="__extra__" ${summaryCourseId === '__extra__' ? 'selected' : ''}>额外课</option>`);

  const rangeLabel = scheduleView === 'week' ? weekLabel(weekOffset) : scheduleView === 'month' ? monthLabel() : `${yearCursor} 年`;
  // 合计 / 选中班级
  let shown = inRange;
  if (summaryCourseId) shown = inRange.filter(l => keyOf(l) === summaryCourseId);
  const total = shown.length;
  const done = shown.filter(l => l.status === 'completed').length;
  const pending = total - done;

  // 各班级排行（仅全部班级时展示）：按学段→年级→册次→时间排序，额外课排最后
  let bars = '';
  if (!summaryCourseId) {
    const entries = Object.entries(groups).sort((a, b) => {
      const ca = data.courses.find(c => c.id === a[0]);
      const cb = data.courses.find(c => c.id === b[0]);
      if (!ca && !cb) return a[0].localeCompare(b[0]);
      if (!ca) return 1;
      if (!cb) return -1;
      return byCourseOrder(ca, cb);
    });
    const max = Math.max(1, ...entries.map(e => e[1].total));
    bars = `<div class="summary-bars">${entries.map(([k, g]) => {
      const pct = Math.round(g.total / max * 100);
      return `<div class="summary-bar-row"><span class="sbr-name">${nameOf(k)}</span><span class="sbr-track"><span class="sbr-fill" style="width:${pct}%"></span></span><span class="sbr-num">${g.total} 节${g.done ? `（已完成 ${g.done}）` : ''}</span></div>`;
    }).join('') || '<div class="stat-note">本周期暂无排课节次</div>'}</div>`;
  }

  return `<div class="card summary-panel">
    <div class="section-head"><h3>排课汇总统计</h3>
      <select class="summary-select" onchange="setSummaryCourse(this.value)" aria-label="选择班级">${opts.join('')}</select>
    </div>
    <div class="summary-stats">
      <div class="summary-range">${rangeLabel}</div>
      <div class="summary-main"><span class="stat-value">${total}</span><span class="summary-unit">节</span></div>
      <div class="summary-split"><span class="badge green">已完成 ${done}</span><span class="badge blue">待点名 ${pending}</span></div>
    </div>
    ${bars}
  </div>`;
}
window.setSummaryCourse = function (v) { summaryCourseId = v; render(); };

function mySchedule() {
  const dayNames = ['周一', '周二', '周三', '周四', '周五', '周六', '周日'];
  // 我的课表：本人带的课（本人班级课次）＋ 以本人为授课老师的额外课 ＋ 本人创建的额外课（即使点名其他老师授课）
  // skipped 节不过滤掉，在网格原日期显示为灰色「已取消」占位（项2）
  const mine = data.lessons.filter(l => {
    // 未排课草稿（scheduled=false）只在「我的班级」未排课分组里操作，不进入我的课表网格
    if (!l.scheduled) return false;
    if (!isMineLesson(l)) return false;
    return true;
  });
  // 汇总区选中某班级时，下方课表网格只显示该班相关排课；空=全部班级（含额外课）
  const keyOf = l => (l.kind === 'extra' || !l.courseId) ? '__extra__' : l.courseId;
  const displayMine = summaryCourseId ? mine.filter(l => keyOf(l) === summaryCourseId) : mine;
  const draftCount = mine.filter(l => !l.published && l.scheduled).length;
  const summaryHtml = scheduleSummaryHtml(mine);
  const viewTabs = `
    <div class="view-tabs">
      <button class="small-btn ${scheduleView === 'week' ? 'active' : ''}" onclick="setScheduleView('week')">周视图</button>
      <button class="small-btn ${scheduleView === 'month' ? 'active' : ''}" onclick="setScheduleView('month')">月视图</button>
      <button class="small-btn ${scheduleView === 'year' ? 'active' : ''}" onclick="setScheduleView('year')">年视图</button>
    </div>`;
  const nav = scheduleView === 'week'
    ? `<button class="small-btn" onclick="switchWeek(-1)">上一周</button>${weekOffset !== 0 ? '<button class="small-btn" onclick="backThisWeek()">回到本周</button>' : ''}<button class="small-btn" onclick="switchWeek(1)">下周课表</button>`
    : scheduleView === 'month'
    ? `<button class="small-btn" onclick="shiftMonth(-1)">上月</button><button class="small-btn" onclick="shiftMonth(1)">下月</button>`
    : `<button class="small-btn" onclick="shiftYear(-1)">上一年</button><button class="small-btn" onclick="shiftYear(1)">下一年</button>`;
  const title = scheduleView === 'week' ? weekLabel(weekOffset) : scheduleView === 'month' ? monthLabel() : `${yearCursor} 年`;
  let body = '';
  if (scheduleView === 'week') {
    const dates = weekDates(weekOffset);
    body = renderPeriodGrid(dates, displayMine.filter(l => dates.includes(l.date)), true);
    body += studentWeekPanel(dates, currentTeacherId);
  } else if (scheduleView === 'month') {
    body = renderMonthView(displayMine);
  } else {
    body = renderYearView(displayMine);
  }
  // 已停课节（skipped）：单独列出，可恢复；不占用课表
  const skippedList = data.lessons.filter(l => l.skipped && l.scheduled && isMineLesson(l))
    .sort((a, b) => a.date.localeCompare(b.date) || a.time.localeCompare(b.time));
  let skippedPanel = '';
  if (skippedList.length) {
    skippedPanel = `<div class="section-head" style="margin-top:18px"><h3>已取消待恢复的节（${skippedList.length}）</h3><span class="stat-note">这些节在课表原日期显示为灰色「已取消」占位，已退出签到点名，可随时恢复；其他周次不受影响</span></div>
      <div class="table-wrap"><table><thead><tr><th style="width:48px">序号</th><th>课程</th><th>日期</th><th>星期</th><th>时间</th><th>取消原因 / 去向</th><th>操作</th></tr></thead><tbody>${skippedList.map((l, si) => `<tr><td class="seq">${si + 1}</td><td>${lessonDisplayName(l)}</td><td>${l.date}</td><td>${weekdayLabel(l.date)}</td><td>${l.time}</td><td class="stat-note">${l.skipReason || '—'}${l.skipDest ? '｜' + l.skipDest : ''}</td><td><div class="mini-actions"><button class="small-btn" onclick="restoreSkippedLesson('${l.id}')">恢复本节</button><button class="small-btn" onclick="openRescheduleLesson('${l.id}')">先调时间</button></div></td></tr>`).join('')}</tbody></table></div>`;
  }
  content.innerHTML = `<div class="card"><div class="section-head"><h2>${title}</h2><div class="mini-actions">${viewTabs}${nav}</div></div>
    <div class="section-head" style="margin-bottom:10px"><span class="badge purple">课程在「我的班级」点排课后自动进入此处；点「同步」后才会出现在排课首页</span>${draftCount ? `<span class="badge orange">${draftCount} 节待同步</span>` : ''}</div>
    ${summaryHtml}
    ${body}
    ${skippedPanel}
  </div>`;
  bindStudentWeekFilter('stuWeekSearchMine');
}

// 周/月/年视图共用的课程卡片
window.setScheduleView = function(v) { scheduleView = v; render(); };
window.shiftMonth = function(delta) {
  let [y, m] = monthCursor.split('-').map(Number);
  const d = new Date(y, m - 1 + delta, 1);
  monthCursor = `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}`;
  render();
};
window.shiftYear = function(delta) { yearCursor = yearCursor + delta; render(); };
// 月视图标题 / 汇总区间标签：只显示简洁中文「YYYY年M月」，避免 2026-12（2026年12月）重复
function monthLabel() {
  const [y, m] = monthCursor.split('-').map(Number);
  return `${y}年${m}月`;
}

// 月视图：当月日期网格，每格列出当天课次
function renderMonthView(mine) {
  const [y, m] = monthCursor.split('-').map(Number);
  const first = new Date(y, m - 1, 1);
  const startDow = (first.getDay() + 6) % 7; // 周一=0
  const daysInMonth = new Date(y, m, 0).getDate();
  const cells = [];
  for (let i = 0; i < startDow; i++) cells.push(null);
  for (let d = 1; d <= daysInMonth; d++) cells.push(`${y}-${String(m).padStart(2, '0')}-${String(d).padStart(2, '0')}`);
  while (cells.length % 7 !== 0) cells.push(null);
  const today = todayLocal();
  const head = ['周一', '周二', '周三', '周四', '周五', '周六', '周日'].map(n => `<div class="m-head">${n}</div>`).join('');
  const grid = cells.map(date => {
    if (!date) return '<div class="m-cell empty"></div>';
    const dayLessons = dedupeLessons(mine.filter(l => l.date === date)).sort((a, b) => a.time.localeCompare(b.time));
    const isToday = date === today;
    return `<div class="m-cell ${isToday ? 'today' : ''}"><div class="m-date">${Number(date.slice(8))}</div>${dayLessons.map(l => monthLessonBlock(l, false)).join('') || ''}</div>`;
  }).join('');
  const total = mine.filter(l => l.date.startsWith(monthCursor)).length;
  return `<div class="badge blue" style="margin-bottom:10px">本月共 ${total} 节课</div><div class="month-grid">${head}${grid}</div>`;
}

// 年视图：12 个月汇总卡片，每月列出节数与课次清单
function renderYearView(mine) {
  const yearLessons = mine.filter(l => l.date.startsWith(String(yearCursor)));
  const months = [];
  for (let m = 1; m <= 12; m++) {
    const prefix = `${yearCursor}-${String(m).padStart(2, '0')}`;
    const list = dedupeLessons(yearLessons.filter(l => l.date.startsWith(prefix))).sort((a, b) => a.date.localeCompare(b.date) || a.time.localeCompare(b.time));
    months.push({ m, list });
  }
  const total = yearLessons.length;
  const cards = months.map(({ m, list }) => {
    const rows = list.slice(0, 6).map(l => yearRow(l, false)).join('');
    const more = list.length > 6 ? `<div class="stat-note">…共 ${list.length} 节，其余略</div>` : '';
    return `<div class="year-card"><div class="year-card-head"><strong>${m} 月</strong><span class="badge blue">${list.length} 节</span></div>${rows || '<div class="empty small">本月无课</div>'}${more}</div>`;
  }).join('');
  return `<div class="badge blue" style="margin-bottom:10px">${yearCursor} 年共 ${total} 节课</div><div class="year-grid">${cards}</div>`;
}

// 手动发布制：把课次同步到排课首页 / 从首页移除
window.publishLesson = function(id) {
  const l = data.lessons.find(x => x.id === id);
  if (!l) return;
  l.published = true;
  saveData(data); render(); toast('已同步到排课首页');
};
window.unsyncLesson = function(id) {
  const l = data.lessons.find(x => x.id === id);
  if (!l) return;
  l.published = false;
  saveData(data); render(); toast('已从排课首页移除，仍保留在我的课表');
};

// 项4 班级级同步：把该班所有已排课次一次性发布到首页，或整体撤回
window.syncCourseToHome = function(courseId) {
  const mine = data.lessons.filter(l => l.courseId === courseId && l.scheduled);
  if (!mine.length) return toast('该班级还没有已排课的课次');
  mine.forEach(l => l.published = true);
  saveData(data); render(); toast('已把该班全部课次同步到排课首页');
};
window.unsyncCourseFromHome = function(courseId) {
  const mine = data.lessons.filter(l => l.courseId === courseId && l.scheduled);
  mine.forEach(l => l.published = false);
  saveData(data); render(); toast('已从排课首页撤回该班课次，仍保留在我的课表');
};
// 顶栏「全部同步到首页」：把所有老师本人已排课但未发布的课次一次性推上首页
window.publishAllScheduled = function() {
  const pending = data.lessons.filter(l => l.scheduled && !l.published && isMineLesson(l));
  if (!pending.length) return toast('没有待同步的课次，全部已在首页');
  pending.forEach(l => l.published = true);
  saveData(data); render(); toast(`已同步 ${pending.length} 节课到排课首页`);
};

// 取消排课：撤销落定，退出签到点名，并从首页移除（保留课程信息在我的课表）
// 周期班连带撤销同班所有已排课次（含 recurring 铺开节），使班级回流「未排课班级」
// 取消一组加课的排课：整组退出课表与签到点名（scheduled/published 置 false），记录保留，可再排回
window.cancelExtraGroup = function(id) {
  const l = data.lessons.find(x => x.id === id);
  if (!l) return;
  const groupSize = l.groupKey ? data.lessons.filter(x => x.groupKey === l.groupKey).length : 1;
  const msg = groupSize > 1
    ? `确定取消这组 ${groupSize} 节加课的排课吗？将退出我的课表与签到点名（记录保留，可重新排回）。`
    : '确定取消这节加课的排课吗？将退出我的课表与签到点名（记录保留，可重新排回）。';
  if (!confirm(msg)) return;
  data.lessons.forEach(x => {
    if (l.groupKey && x.groupKey === l.groupKey) { x.scheduled = false; x.published = false; }
    else if (!l.groupKey && x.id === id) { x.scheduled = false; x.published = false; }
  });
  saveData(data); render(); toast('已取消排课，加课记录保留');
};

window.cancelSchedule = function(id) {
  const l = data.lessons.find(x => x.id === id);
  if (!l) return;
  if (!confirm('确定取消排课吗？该班级课程将退出签到点名，并从排课首页移除（保留课程信息）。')) return;
  const courseId = l.courseId;
  data.lessons.forEach(x => {
    if (x.courseId === courseId && x.scheduled) {
      x.scheduled = false;
      x.published = false;
    }
  });
  saveData(data); render(); toast('已取消排课，班级回到未排课');
};

// 删除单条课次/加课：从课表中彻底移除该节（含考勤记录）。
// 加课若属于同一重复组（groupKey），删除时任一节连带整组全部铺开节，避免课表/点名残留。
window.deleteLessonRow = function(id) {
  const l = data.lessons.find(x => x.id === id);
  if (!l) return;
  const isGroupExtra = l.kind === 'extra' && l.groupKey;
  const groupSize = isGroupExtra ? data.lessons.filter(x => x.groupKey === l.groupKey).length : 1;
  const label = l.kind === 'extra' ? (l.title || '加课') : `${l.date} ${l.time}`;
  const confirmMsg = isGroupExtra && groupSize > 1
    ? `确定删除「${label}」整组 ${groupSize} 节加课吗？删除后课表、我的课表与签到点名都会一并移除，不可恢复。`
    : `确定删除这一节「${label}」吗？删除后不可恢复。`;
  if (!confirm(confirmMsg)) return;
  let removed = [];
  if (isGroupExtra) {
    removed = data.lessons.filter(x => x.groupKey === l.groupKey).map(x => x.id);
    data.lessons = data.lessons.filter(x => x.groupKey !== l.groupKey);
  } else {
    removed = [id];
    data.lessons = data.lessons.filter(x => x.id !== id);
  }
  markDeleted(removed);
  saveData(data); render(); toast(isGroupExtra && groupSize > 1 ? '整组加课已删除' : '已删除该节课程');
};

function attendance() {
  const inRange = pageDateSet();
  // 待点名：本人班级课次 ＋ 以本人为授课老师的额外课 ＋ 本人创建的额外课；按授课老师/创建人归属
  const mine = data.lessons.filter(l => isVisibleLesson(l)).filter(l => isMineLesson(l)).filter(l => inRange.has(l.date)).sort((a, b) => a.date.localeCompare(b.date) || a.time.localeCompare(b.time));
  // 只有点「排课」落定（scheduled）的课次才进入待点名；草稿未排课不显示
  // 待点名按当前周/月/年视图范围过滤
  const pending = mine.filter(l => l.status !== 'completed' && l.scheduled);
  const done = mine.filter(l => l.status === 'completed');
  let html = `<div class="card"><div class="section-head"><div class="mini-actions"><span class="badge orange">上课自动累计课时，不扣课时；点错可点编辑修改</span></div></div>
    <div class="section-head" style="margin-top:8px"><div class="mini-actions toolbar-row">${pageViewTabs()}${pageNav()}<button class="small-btn export-btn" onclick="exportAttendanceCsv()">导出 Excel</button></div></div>
    <div class="view-tabs" style="margin:10px 0 4px">
      <button class="small-btn ${attendanceTab === 'pending' ? 'active' : ''}" onclick="setAttendanceTab('pending')">待点名课程（${pending.length}）</button>
      <button class="small-btn ${attendanceTab === 'done' ? 'active' : ''}" onclick="setAttendanceTab('done')">已点名课程（${done.length}）</button>
    </div>`;
  if (attendanceTab === 'pending') {
    // pending list
    html += `<div class="section-head" style="margin-top:8px"><h3>待点名课程 ${pageTitle()}</h3><span class="stat-note" style="color:#e0564a">只显示当前视图范围内的签到课程</span></div><div class="table-wrap"><table class="att-table"><thead><tr><th style="width:48px">序号</th><th>课程</th><th>日期</th><th>星期</th><th>上课时间</th><th>学生</th><th>操作</th></tr></thead><tbody>${pending.map((l, pi) => {
      return `<tr><td class="seq">${pi + 1}</td><td><strong class="att-course">${l.title}</strong></td><td>${l.date}</td><td>${weekdayLabel(l.date)}</td><td class="schedule-time">${l.time}</td><td class="att-students">${lessonStudentIds(l).map(studentName).join('、') || '未分配'}</td><td><div class="mini-actions"><button class="small-btn success" onclick="openAttendance('${l.id}')">签到点名</button><button class="small-btn" onclick="openRescheduleLesson('${l.id}')">本节调课</button><button class="small-btn warn" onclick="skipLesson('${l.id}')">本节停课</button></div></td></tr>`;
    }).join('') || '<tr><td colspan="7">暂无待点名课程</td></tr>'}</tbody></table></div>`;
  } else {
    // completed list
    html += `<div class="section-head" style="margin-top:8px"><h3>已点名课程（${done.length}）</h3></div><div class="table-wrap"><table class="att-table"><thead><tr><th style="width:48px">序号</th><th>课程</th><th>日期</th><th>星期</th><th>上课时间</th><th>学生上课情况</th><th>操作</th></tr></thead><tbody>${done.map((l, di) => {
      const rows = rosterForLesson(l).map(sid => {
        const s = data.students.find(x => x.id === sid);
        const reason = l.attendance?.[sid] === 'leave' && l.leaveReason?.[sid] ? ` <span class="stat-note">（${l.leaveReason[sid]}）</span>` : '';
        return `<div class="ledger-row">${s?.name || '未命名学生'}：${statusBadgeHtml(l.attendance?.[sid])}${reason}</div>`;
      }).join('');
      return `<tr><td class="seq">${di + 1}</td><td><strong class="att-course">${l.title}</strong></td><td>${l.date}</td><td>${weekdayLabel(l.date)}</td><td class="schedule-time">${l.time}</td><td>${rows}</td><td><div class="mini-actions"><span class="badge green">完成</span><button class="small-btn" onclick="openAttendance('${l.id}')">编辑</button></div></td></tr>`;
    }).join('') || '<tr><td colspan="7">暂无已点名课程</td></tr>'}</tbody></table></div>`;
  }
  html += '</div>';
  content.innerHTML = html;
}

window.setAttendanceTab = function (t) { attendanceTab = t; render(); };
// 侧栏折叠/展开：每次进入工作台默认展开，不记忆折叠状态
window.toggleSidebar = function () {
  const shell = document.getElementById('appShell');
  if (shell) shell.classList.toggle('collapsed');
};

// 我的学生聚合：本人班级学生 + 已排课次出勤统计，供页面渲染与导出共用
// 每个学生产出多条「条目」：常规班级一条，每节加课（extra）单独一条；每条带周几/时间/上课/请假
function buildMyStudentsAgg() {
  const myCourses = data.courses.filter(c => c.teacherId === currentTeacherId);
  const myLessonIds = new Set(data.lessons.filter(l => l.scheduled && isVisibleLesson(l) && isMineLesson(l)).map(l => l.id));
  const agg = {};
  const ensure = sid => {
    if (!agg[sid]) agg[sid] = { sid, name: studentName(sid), entries: [], present: 0, leave: 0 };
    return agg[sid];
  };
  myCourses.forEach(course => {
    (course.students || []).forEach(sid => {
      const a = ensure(sid);
      if (!a.entries.some(e => e.kind === 'course' && e.name === course.name)) {
        a.entries.push({ kind: 'course', name: course.name, weekday: '', time: '', present: 0, leave: 0 });
      }
    });
  });
  data.lessons.forEach(l => {
    if (!myLessonIds.has(l.id)) return;
    const isExtra = l.kind === 'extra';
    lessonStudentIds(l).forEach(sid => {
      const a = ensure(sid);
      const att = l.attendance?.[sid];
      const p = att === 'present' ? 1 : 0;
      const lv = att === 'leave' ? 1 : 0;
      a.present += p; a.leave += lv;
      if (isExtra) {
        // 加课单独一条：名称用加课标题，周几/时间/上课/请假
        a.entries.push({ kind: 'extra', name: l.title || '加课', weekday: weekdayLabel(l.date), time: l.time, present: p, leave: lv });
      } else {
        // 常规班级：归并到班级条目，累计上课/请假
        const e = a.entries.find(x => x.kind === 'course' && x.name === courseName(l.courseId));
        if (e) { e.present += p; e.leave += lv; if (!e.weekday) e.weekday = weekdayLabel(l.date); if (!e.time) e.time = l.time; }
      }
    });
  });
  // 按上课时间先后排序：先上课的排上面；未排课（无时间）排最后，同时间按姓名
  const startMin = t => { const m = (t || '').match(/(\d{1,2}):(\d{2})/); return m ? +m[1] * 60 + +m[2] : 99999; };
  const rows = Object.values(agg);
  rows.forEach(r => r.entries.sort((a, b) => startMin(a.time) - startMin(b.time)));
  rows.sort((a, b) => {
    const ka = Math.min(...a.entries.map(e => startMin(e.time)));
    const kb = Math.min(...b.entries.map(e => startMin(e.time)));
    return ka - kb || a.name.localeCompare(b.name, 'zh');
  });
  return rows;
}

// 我的学生页导出：学生目录（姓名/课程/周几/时间/上课次数/请假次数），加课单独成行
window.exportMyStudentsCsv = function() {
  const rows = buildMyStudentsAgg();
  if (rows.length === 0) return toast('暂无学生可导出');
  const body = [['序号', '学生姓名', '课程（班级）', '星期', '上课时间', '累计上课次数', '请假次数']];
  let seq = 0;
  rows.forEach(r => {
    if (!r.entries.length) { seq += 1; body.push([seq, r.name, '未排课', '', '', r.present, r.leave]); }
    r.entries.forEach(e => { seq += 1; body.push([seq, r.name, e.name, e.weekday || '未排课', e.time || '—', e.present, e.leave]); });
  });
  downloadCsv(`我的学生_${teacherName(currentTeacherId)}.csv`, body[0], body.slice(1));
};

function myStudents() {
  // 本人带的学生：来自本人班级；上课/请假次数来自签到点名（全部本人已排课次的 attendance）
  // 常规班级一行，每节加课单独一行；周几上课只显周几不显时间
  const rows = buildMyStudentsAgg();
  const rowsHtml = rows.map((r, ri) => {
    const entries = r.entries.length ? r.entries : [{ kind: 'course', name: '未排课', weekday: '', time: '', present: r.present, leave: r.leave }];
    const first = entries[0];
    const head = `<td rowspan="${entries.length}" class="seq">${ri + 1}</td><td rowspan="${entries.length}"><strong>${r.name}</strong></td>`;
    return entries.map((e, i) => {
      const cls = e.kind === 'extra' ? 'extra-row' : '';
      return `<tr class="stu-entry-row ${cls}" data-name="${r.name}">${i === 0 ? head : ''}
        <td>${e.kind === 'extra' ? `<span class="badge orange">加课</span> ${e.name}` : e.name}</td>
        <td>${e.weekday || '<span class="stat-note">未排课</span>'}</td>
        <td>${e.time || '<span class="stat-note">—</span>'}</td>
        <td><span class="badge green">${e.present} 次</span></td>
        <td><span class="badge orange">${e.leave} 次</span></td>
      </tr>`;
    }).join('');
  }).join('');
  content.innerHTML = `<div class="card">
    <div class="section-head"><h3>我的学生</h3><div class="mini-actions"><input type="search" id="myStudentSearch" placeholder="输入学生姓名筛选" style="max-width:240px" /><button class="small-btn" onclick="exportMyStudentsCsv()">导出 Excel</button></div></div>
    <div class="table-wrap"><table><thead><tr><th style="width:48px">序号</th><th>学生姓名</th><th>课程（班级）</th><th>星期</th><th>上课时间</th><th>累计上课次数</th><th>请假次数</th></tr></thead><tbody>${rowsHtml || '<tr><td colspan="7" class="empty">暂无学生，可在我的班级录入学生</td></tr>'}</tbody></table></div>
    <p class="stat-note" style="margin-top:10px">上课次数、请假次数来自签到点名记录；加课单独成行。</p>
  </div>`;
  const search = document.getElementById('myStudentSearch');
  search?.addEventListener('input', e => {
    const kw = e.target.value.trim().toLowerCase();
    document.querySelectorAll('#content tr.stu-entry-row').forEach(tr => {
      tr.style.display = (!kw || (tr.dataset.name || '').toLowerCase().includes(kw)) ? '' : 'none';
    });
  });
}

function lessonData() {
  const myCourses = data.courses.filter(c => c.teacherId === currentTeacherId).sort(byCourseOrder);
  // 本老师名下全部学生（按学生视角用）：当前班学生 ∪ 历史考勤里出现过的学生（退出学生仍可查历史）
  const allMyStudentIds = new Set();
  myCourses.forEach(c => (c.students || []).forEach(sid => allMyStudentIds.add(sid)));
  data.lessons.forEach(l => {
    if (l.teacherId !== currentTeacherId) return;
    Object.keys(l.attendance || {}).forEach(sid => allMyStudentIds.add(sid));
  });
  // 班级下拉（按班级视角用）
  const courseOptions = ['<option value="">选择班级</option>']
    .concat(myCourses.map(c => `<option value="${c.id}" ${c.id === ledgerCourseId ? 'selected' : ''}>${c.name}</option>`))
    .join('');
  // 学生下拉：按班级视角列该班学生；按学生视角列本老师全部学生
  let studentPool = new Set();
  if (ledgerMode === 'course') {
    const c = myCourses.find(x => x.id === ledgerCourseId);
    (c?.students || []).forEach(sid => studentPool.add(sid));
  } else {
    allMyStudentIds.forEach(sid => studentPool.add(sid));
  }
  const studentOptions = ['<option value="">学生姓名</option>']
    .concat([...studentPool].map(sid => {
      const s = data.students.find(x => x.id === sid);
      return `<option value="${sid}" ${sid === ledgerStudentId ? 'selected' : ''}>${s?.name || '未命名学生'}</option>`;
    }))
    .join('');
  const rangeOpts = [['all', '全部时间'], ['week', '本周'], ['month', '本月'], ['year', '本年'], ['custom', '自定义区间']]
    .map(([v, t]) => `<option value="${v}" ${ledgerRange === v ? 'selected' : ''}>${t}</option>`).join('');
  const modeTabs = `
    <div class="mode-tabs" style="display:inline-flex;gap:6px;margin-right:8px">
      <button class="small-btn ${ledgerMode === 'course' ? 'primary' : ''}" onclick="setLedgerMode('course')">按班级看出勤</button>
      <button class="small-btn ${ledgerMode === 'student' ? 'primary' : ''}" onclick="setLedgerMode('student')">按学生看出勤</button>
    </div>`;
  let html = `<div class="card"><div class="section-head ledger-toolbar"><div class="mini-actions">
    ${modeTabs}
    ${ledgerMode === 'course' ? `<select id="coursePicker" style="max-width:220px">${courseOptions}</select>` : `<select id="studentPicker" style="max-width:180px">${studentOptions}</select>`}
    <select id="rangePicker">${rangeOpts}</select>
    <span class="range-custom" style="display:${ledgerRange === 'custom' ? 'inline-flex' : 'none'}"><input id="rangeStart" type="date" value="${ledgerStart}" /><span>至</span><input id="rangeEnd" type="date" value="${ledgerEnd}" /></span>
  </div></div>`;

  if (!myCourses.length && !allMyStudentIds.size) {
    html += '<div class="empty">当前老师还没有分配班级或学生</div></div>';
  } else if (ledgerMode === 'course') {
    html += renderLedgerByCourse(myCourses);
  } else {
    html += renderLedgerByStudent();
  }
  content.innerHTML = html;
  $('#coursePicker')?.addEventListener('change', e => { ledgerCourseId = e.target.value; ledgerStudentId = ''; render(); });
  $('#studentPicker')?.addEventListener('change', e => { ledgerStudentId = e.target.value; render(); });
  $('#rangePicker')?.addEventListener('change', e => { ledgerRange = e.target.value; render(); });
  $('#rangeStart')?.addEventListener('change', e => { ledgerStart = e.target.value; render(); });
  $('#rangeEnd')?.addEventListener('change', e => { ledgerEnd = e.target.value; render(); });
}

window.setLedgerMode = function(mode) {
  ledgerMode = mode;
  ledgerCourseId = ''; ledgerStudentId = '';
  render();
};

// 按班级看出勤：选定班级后逐次课显示日期/时间/每生考勤/累计
function renderLedgerByCourse(myCourses) {
  // 选定班级只看该班；未选则列出本老师全部班级（与按学生看出勤一致）
  const targets = (ledgerCourseId
    ? myCourses.filter(c => c.id === ledgerCourseId)
    : myCourses).sort(byCourseOrder);
  if (!targets.length) return '<div class="empty">暂无可查看的班级，先在「我的班级」新建并排课</div>';

  let totalPresent = 0, totalLeave = 0;
  const blocks = targets.map(course => {
    const courseLessons = data.lessons.filter(l => (l.courseId === course.id || (l.kind === 'extra' && l.courseId === course.id)) && inLedgerRange(l.date) && isVisibleLesson(l))
      .sort((a, b) => a.date.localeCompare(b.date) || a.time.localeCompare(b.time));
    const summary = {};
    (course.students || []).forEach(sid => { summary[sid] = { present: 0, leave: 0 }; });
    courseLessons.forEach(l => {
      rosterForLesson(l).forEach(sid => {
        summary[sid] = summary[sid] || { present: 0, leave: 0 };
        const st = l.attendance?.[sid];
        if (st === 'present') summary[sid].present++;
        else if (st === 'leave') summary[sid].leave++;
      });
    });
    let cPresent = 0, cLeave = 0;
    const rows = courseLessons.map((l, li) => {
      const lessonSids = rosterForLesson(l);
      const studentCells = lessonSids.map(sid => {
        const s = data.students.find(x => x.id === sid);
        const sm = summary[sid] || { present: 0, leave: 0 };
        const reason = l.attendance?.[sid] === 'leave' && l.leaveReason?.[sid] ? ` <span class="stat-note">请假：${l.leaveReason[sid]}</span>` : '';
        return `<div class="ledger-row"><strong>${s?.name || '未命名学生'}</strong>：${statusBadgeHtml(l.attendance?.[sid])}${reason} <span class="stat-note">累计 上课 ${sm.present}｜请假 ${sm.leave}</span></div>`;
      }).join('');
      const studentNames = lessonSids.map(sid => {
        const s = data.students.find(x => x.id === sid);
        return `<div class="ledger-row">${s?.name || '未命名学生'}</div>`;
      }).join('');
      const p = lessonSids.filter(sid => l.attendance?.[sid] === 'present').length;
      const lv = lessonSids.filter(sid => l.attendance?.[sid] === 'leave').length;
      cPresent += p; cLeave += lv;
      return `<tr><td class="seq">${li + 1}</td><td><strong>${course.name}</strong></td><td class="ledger-students">${studentNames || '—'}</td><td class="schedule-date">${l.date}</td><td class="schedule-time">${l.time}</td><td>${studentCells || '—'}</td><td><span class="badge green">${p} 次</span></td><td><span class="badge orange">${lv} 次</span></td><td><button class="small-btn" onclick="openAttendance('${l.id}')">编辑</button></td></tr>`;
    }).join('') || '<tr><td colspan="9">该班级在所选时间范围内暂无上课记录</td></tr>';
    totalPresent += cPresent; totalLeave += cLeave;
    return `<div class="section-head" style="margin-top:14px"><h3>${course.name}</h3><div class="mini-actions"><span class="badge blue">${courseLessons.length} 次课</span><span class="badge green">上课 ${cPresent} 次</span><span class="badge orange">请假 ${cLeave} 次</span><button class="small-btn" onclick="exportLedgerCsv('${course.id}')">导出 Excel</button></div></div>
      <div class="table-wrap"><table><thead><tr><th style="width:48px">序号</th><th>班级</th><th>学生</th><th>日期</th><th>时间</th><th>学生考勤（上课/请假/未点名）＋累计</th><th>上课次数</th><th>请假次数</th><th>操作</th></tr></thead><tbody>${rows}</tbody></table></div>`;
  }).join('');

  return `<div class="section-head" style="margin-top:8px"><h3>按班级看出勤</h3><div class="mini-actions"><span class="badge green">合计上课 ${totalPresent} 次</span><span class="badge orange">合计请假 ${totalLeave} 次</span></div></div>${blocks}`;
}

// 按学生看出勤：选定学生后列出其在时间范围内上过的每节课（日期/时间/班级/考勤）并累计
function renderLedgerByStudent() {
  // 确定要展示的学生集合：选了学生用该学生；否则按姓名输入框过滤本老师全部学生
  const myCourses = data.courses.filter(c => c.teacherId === currentTeacherId);
  const pool = new Set();
  myCourses.forEach(c => (c.students || []).forEach(sid => pool.add(sid)));
  // 历史考勤里出现过的学生（退出/退班学生仍可按名字查到历史）
  data.lessons.forEach(l => {
    if (l.teacherId !== currentTeacherId) return;
    Object.keys(l.attendance || {}).forEach(sid => pool.add(sid));
  });
  let targetSids = ledgerStudentId && pool.has(ledgerStudentId) ? [ledgerStudentId] : [...pool];
  if (!targetSids.length) return '<div class="empty">暂无可查看的学生，先在「我的班级」添加学生并排课</div>';

  let present = 0, leave = 0;
  const rowsHtml = targetSids.map(sid => {
    const student = data.students.find(s => s.id === sid);
    const myLessons = data.lessons.filter(l => l.teacherId === currentTeacherId && inLedgerRange(l.date) && isVisibleLesson(l) && rosterForLesson(l).includes(sid))
      .sort((a, b) => a.date.localeCompare(b.date) || a.time.localeCompare(b.time));
    let p = 0, lv = 0;
    myLessons.forEach(l => {
      const att = l.attendance?.[sid];
      if (att === 'present') p++;
      else if (att === 'leave') lv++;
    });
    present += p; leave += lv;
    const detail = myLessons.map((l, li) => {
      const att = l.attendance?.[sid];
      const reason = att === 'leave' ? (l.leaveReason?.[sid] || '') : '';
      const cname = l.kind === 'extra' ? (l.title || '额外课') : courseName(l.courseId);
      return `<tr><td class="seq">${li + 1}</td><td><strong>${student?.name || '未命名学生'}</strong></td><td>${cname}</td><td class="schedule-date">${l.date}</td><td class="schedule-time">${l.time}</td><td>${statusBadgeHtml(att)}</td><td>${reason || '—'}</td><td><button class="small-btn" onclick="openAttendance('${l.id}')">编辑</button></td></tr>`;
    }).join('') || '<tr><td colspan="8">该学生在所选时间范围内暂无上课记录</td></tr>';
    return `<div class="section-head" style="margin-top:14px"><h3>${student?.name || '未命名学生'} 的出勤记录</h3><div class="mini-actions"><span class="badge green">上课 ${p} 次</span><span class="badge orange">请假 ${lv} 次</span><button class="small-btn" onclick="exportStudentLedgerCsv('${sid}')">导出 Excel</button></div></div>
      <div class="table-wrap"><table><thead><tr><th style="width:48px">序号</th><th>学生</th><th>班级</th><th>日期</th><th>时间</th><th>考勤</th><th>请假理由</th><th>操作</th></tr></thead><tbody>${detail}</tbody></table></div>`;
  }).join('');
  return `<div class="section-head" style="margin-top:8px"><h3>按学生看出勤</h3><div class="mini-actions"><span class="badge green">合计上课 ${present} 次</span><span class="badge orange">合计请假 ${leave} 次</span></div></div>${rowsHtml}`;
}

function overlaps(a, b) {
  const [aStart, aEnd] = a.split('-').map(v => v.trim());
  const [bStart, bEnd] = b.split('-').map(v => v.trim());
  return aStart < bEnd && bStart < aEnd;
}

window.openAttendance = function(lessonId) {
  const lesson = data.lessons.find(l => l.id === lessonId);
  const course = data.courses.find(c => c.id === lesson.courseId);
  const rows = rosterForLesson(lesson).map(sid => {
    const student = data.students.find(s => s.id === sid);
    const current = lesson.attendance[sid] || 'present';
    const reason = (lesson.leaveReason && lesson.leaveReason[sid]) || '';
    const reasonBox = `<input class="att-leave-reason" data-leave-reason="${sid}" placeholder="请假理由（选填，如：生病、家里有事）" value="${reason}" style="display:${current === 'leave' ? 'block' : 'none'};margin-top:6px" />`;
    return `<div class="field"><label>${student.name}（已累计 ${student.attended || 0} 课时）</label><select data-student="${sid}" onchange="toggleLeaveReason(this)"><option value="" ${current === '' ? 'selected' : ''}>未点名（清空选择）</option><option value="present" ${current === 'present' ? 'selected' : ''}>上课</option><option value="leave" ${current === 'leave' ? 'selected' : ''}>请假</option></select>${reasonBox}</div>`;
  }).join('');
  const btnText = lesson.status === 'completed' ? '保存修改' : '确认并累计课时';
  openModal('签到点名', `${rows}
    <div class="field"><label>补录新学生（把新来的学生加进本次课程）</label>
      <div id="attNewStudents"></div>
      <button class="small-btn" type="button" onclick="addAttNewStudentRow()">＋ 补录新学生</button>
    </div>
    <button class="primary" onclick="submitAttendance('${lessonId}')">${btnText}</button>`);
};

window.toggleLeaveReason = function(sel) {
  const box = sel.parentElement.querySelector('.att-leave-reason');
  if (box) box.style.display = sel.value === 'leave' ? 'block' : 'none';
};

window.addAttNewStudentRow = function() {
  const box = $('#attNewStudents');
  const row = document.createElement('div');
  row.className = 'field';
  row.innerHTML = `<label>新学生姓名</label><input class="att-new-student-name" placeholder="例如：张子涵" /><select class="att-new-status" onchange="toggleLeaveReason(this)"><option value="present">上课</option><option value="leave">请假</option><option value="">未点名（清空选择）</option></select><input class="att-leave-reason" placeholder="请假理由（选填）" style="display:none;margin-top:6px" />`;
  box.appendChild(row);
};

window.submitAttendance = function(lessonId) {
  const lesson = data.lessons.find(l => l.id === lessonId);
  const course = data.courses.find(c => c.id === lesson.courseId);
  lesson.leaveReason = lesson.leaveReason || {};
  // 先把补录的新学生加入学生表与班级
  document.querySelectorAll('#attNewStudents .att-new-student-name').forEach(inp => {
    const name = inp.value.trim();
    if (!name) return;
    const sid = 's' + Date.now() + Math.floor(Math.random() * 1000);
    data.students.push(createStudent(name, { id: sid, subject: '' }));
    const targetCourse = course || data.courses.find(c => c.id === lesson.courseId);
    if (targetCourse && !targetCourse.students.includes(sid)) targetCourse.students.push(sid);
    if (lesson.kind === 'extra') {
      lesson.studentIds = lesson.studentIds || [];
      if (!lesson.studentIds.includes(sid)) lesson.studentIds.push(sid);
    }
    const statusSel = inp.parentElement.querySelector('.att-new-status');
    const newStatus = statusSel ? statusSel.value : 'present';
    if (newStatus) {
      lesson.attendance[sid] = newStatus;
      const reasonInput = inp.parentElement.querySelector('.att-leave-reason');
      if (reasonInput) lesson.leaveReason[sid] = reasonInput.value.trim();
    }
  });
  // 先回滚本节旧考勤对学生累计课时的影响，再按本次新值累加，避免重复编辑重复计数
  const rollback = sid => {
    const stu = data.students.find(x => x.id === sid);
    if (!stu) return;
    const old = lesson.attendance[sid];
    if (old === 'present') stu.attended = Math.max(0, (stu.attended || 0) - 1);
  };
  const apply = sid => {
    const stu = data.students.find(x => x.id === sid);
    if (!stu) return;
    const status = document.querySelector(`[data-student="${sid}"]`)?.value;
    // 空值 = 未点名（清空选择）：删除本节考勤记录，不累计课时
    if (status === '' || status === undefined || status === null) {
      delete lesson.attendance[sid];
      delete lesson.leaveReason[sid];
      return;
    }
    lesson.attendance[sid] = status;
    if (status === 'present') stu.attended = (stu.attended || 0) + 1;
    const reasonInput = document.querySelector(`[data-leave-reason="${sid}"]`);
    if (reasonInput) lesson.leaveReason[sid] = reasonInput.value.trim();
  };
  lessonStudentIds(lesson).forEach(sid => { rollback(sid); apply(sid); });
  // 判定本节是否仍有点名结果：只要还有任意学生被记为上课/请假，就算已点名完成；
  // 若全部清空（未点名），则回退为待点名，不锁死「完成」，方便重新点名
  const anyMarked = lessonStudentIds(lesson).some(sid => {
    const st = lesson.attendance[sid];
    return st === 'present' || st === 'leave';
  });
  lesson.status = anyMarked ? 'completed' : 'scheduled';
  saveData(data); closeModal(); render();
  toast(anyMarked ? '点名完成，考勤已记入台账' : '已清空点名，本节回到待点名状态');
};

window.editStudent = function(id) {
  const s = data.students.find(x => x.id === id);
  openModal('编辑学生', `<div class="field"><label>学生姓名</label><input id="f-name" value="${s.name}" /></div><div class="field"><label>家长称呼</label><input id="f-parent" value="${s.parent}" /></div><div class="field"><label>联系电话</label><input id="f-phone" value="${s.phone}" /></div><div class="field"><label>备注（学生特点 / 学习情况）</label><input id="f-remark" value="${s.remark || ''}" placeholder="例如：基础薄弱、需多练计算" /></div><button class="primary" onclick="confirmStudent('${id}')">保存</button>`);
};
window.confirmStudent = function(id) {
  const s = data.students.find(x => x.id === id);
  s.name = $('#f-name').value; s.parent = $('#f-parent').value; s.phone = $('#f-phone').value; s.remark = $('#f-remark').value.trim();
  saveData(data); closeModal(); render(); toast('学生信息已保存');
};
window.editTeacher = function(id) {
  const t = data.teachers.find(x => x.id === id);
  openModal('编辑老师', `<div class="field"><label>老师姓名</label><input id="f-name" value="${t.name}" /></div><div class="field"><label>任教科目</label><input id="f-subject" value="${t.subject || ''}" /></div><div class="field"><label>联系电话</label><input id="f-phone" value="${t.phone || ''}" /></div><button class="primary" onclick="confirmTeacher('${id}')">保存</button>`);
};
window.confirmTeacher = function(id) {
  const t = data.teachers.find(x => x.id === id);
  t.name = $('#f-name').value; t.subject = $('#f-subject').value; t.phone = $('#f-phone').value;
  saveData(data); closeModal(); render(); toast('老师信息已保存');
};
window.openAddTeacher = function() {
  openModal('新增老师', `<div class="field"><label>老师姓名</label><input id="f-name" placeholder="例如：林老师" /></div><div class="field"><label>任教科目</label><input id="f-subject" placeholder="例如：化学、数学、英语" /></div><div class="field"><label>联系电话</label><input id="f-phone" placeholder="选填" /></div><button class="primary" onclick="addTeacher()">保存</button>`);
};
window.addTeacher = function() {
  const name = $('#f-name').value.trim();
  if (!name) return toast('请填写老师姓名');
  data.teachers.push({ id: 't' + Date.now(), name, subject: $('#f-subject').value.trim(), phone: $('#f-phone').value.trim() });
  saveData(data); closeModal(); render(); toast('老师已新增');
};
window.openAddStudent = function() {
  openModal('新增学生', `<div class="field"><label>学生姓名</label><input id="f-name" placeholder="例如：张子涵" /></div><div class="field"><label>家长称呼</label><input id="f-parent" placeholder="例如：张妈妈" /></div><div class="field"><label>联系电话</label><input id="f-phone" placeholder="选填" /></div><div class="field"><label>备注（学生特点 / 学习情况）</label><input id="f-remark" placeholder="例如：基础薄弱、需多练计算" /></div><button class="primary" onclick="addStudent()">保存</button>`);
};
window.addStudent = function() {
  const name = $('#f-name').value.trim();
  if (!name) return toast('请填写学生姓名');
  // 同名拦截：已存在未归档同名学生则直接复用，避免重复建档导致学生列表出现同名两条
  const dup = data.students.find(s => !s.archived && s.name === name);
  if (dup) return toast(`已存在同名学生「${name}」，请直接在该学生上编辑，不要重复新建`);
  data.students.push(createStudent(name, { parent: $('#f-parent').value.trim(), phone: $('#f-phone').value.trim(), remark: $('#f-remark').value.trim() }));
  saveData(data); closeModal(); render(); toast('学生已新增');
};

// 顶部老师选择器：切换当前老师（我的课表/签到/台账按此过滤）
function renderTeacherSelect() {
  const sel = $('#teacherSelect');
  if (!sel) return;
  const t = data.teachers.find(x => x.id === currentTeacherId);
  sel.textContent = t ? `${t.name}` : '未选择老师';
}

// ===== 打开先选老师：登录层 =====
function saveLogin() {
  try { localStorage.setItem(LOGIN_KEY, currentTeacherId || ''); } catch (e) {}
}
// ===== 全局共享口令门 =====
function gatePassed() {
  if (!SHARE_PASSCODE) return true; // 未配置口令则不拦截
  try { return localStorage.getItem(GATE_KEY) === '1'; } catch (e) { return false; }
}
function applyGate() {
  const panel = $('#gatePanel');
  const body = $('#loginGateBody');
  const title = $('#gateTitle');
  const sub = $('#gateSub');
  if (!panel || !body) return;
  const ok = gatePassed();
  panel.style.display = ok ? 'none' : 'block';
  body.style.display = ok ? 'block' : 'none';
  if (title) title.textContent = ok ? '请选择你的老师身份' : '进入共享工作台';
  if (sub) sub.textContent = ok ? '选择后进入本人工作台；排课首页全员共享，我的班级/我的课表/签到/台账只显示你自己的内容。' : '本台账为多人共享，请输入共享口令后进入。';
}
function submitGate() {
  const val = ($('#gatePasscode')?.value || '').trim();
  if (val !== SHARE_PASSCODE) { toast('共享口令不正确，请重试'); return; }
  try { localStorage.setItem(GATE_KEY, '1'); } catch (e) {}
  applyGate();
  renderLogin();
}
window.submitGate = submitGate;

function renderLogin() {
  applyGate();
  const list = $('#loginTeacherList');
  const empty = $('#loginEmpty');
  const activeTeachers = data.teachers.filter(t => !t.archived);
  if (!activeTeachers.length) {
    list.innerHTML = '';
    empty.style.display = 'block';
    return;
  }
  empty.style.display = 'none';
  list.innerHTML = activeTeachers.map(t => `
    <div class="login-item" role="button" tabindex="0" data-login-teacher="${t.id}" onclick="askPasscode('${t.id}')">
      <div class="login-avatar">${(t.name || '?').slice(0, 1)}</div>
      <div class="login-info">
        <div class="login-name">${t.name}</div>
        <div class="login-subject">${[t.phone ? t.phone : '', t.passcode ? '已设口令' : ''].filter(Boolean).join('｜') || '暂无补充信息'}</div>
      </div>
      <button class="login-del" title="删除该老师及其名下数据" onclick="event.stopPropagation(); askDeleteTeacher('${t.id}')">删除</button>
      <div class="login-go">进入 ›</div>
    </div>`).join('');
  list.querySelectorAll('[data-login-teacher]').forEach(el => {
    const act = () => askPasscode(el.dataset.loginTeacher);
    el.addEventListener('keydown', e => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); act(); } });
  });
}
// 点老师卡片：设了口令则先校验，未设口令直接进入
function askPasscode(teacherId) {
  const t = data.teachers.find(x => x.id === teacherId);
  if (!t) return toast('老师不存在');
  if (!t.passcode) { loginAs(teacherId); return; }
  openModal(`输入 ${t.name} 的登录口令`, `
    <div class="field"><label>登录口令</label><input id="passcodeInput" type="password" placeholder="请输入口令" autocomplete="off" /></div>
    <button class="primary" onclick="verifyPasscode('${teacherId}')">进入工作台</button>`);
  const inp = $('#passcodeInput');
  setTimeout(() => { inp?.focus(); inp?.scrollIntoView({ block: 'center', behavior: 'smooth' }); }, 60);
  inp?.addEventListener('keydown', e => { if (e.key === 'Enter') verifyPasscode(teacherId); });
}
window.askPasscode = askPasscode;
window.verifyPasscode = function(teacherId) {
  const t = data.teachers.find(x => x.id === teacherId);
  const val = ($('#passcodeInput')?.value || '').trim();
  if (!t) return toast('老师不存在');
  if (val !== t.passcode) { toast('口令不正确，请重试'); return; }
  closeModal();
  loginAs(teacherId);
}

// 删除老师：连人带名下数据全清（班级/课次/只属于他的学生），其他老师保留
let deleteSmsCode = '';
let deleteTargetId = '';
window.askDeleteTeacher = function(teacherId) {
  const t = data.teachers.find(x => x.id === teacherId);
  if (!t) return toast('老师不存在');
  const myCourseIds = new Set(data.courses.filter(c => c.teacherId === teacherId).map(c => c.id));
  const myCourses = myCourseIds.size;
  const myLessons = data.lessons.filter(l => isMineLesson(l, teacherId)).length;
  // 统计只被该老师引用、删后会一并消失的学生
  const otherRefs = new Set();
  data.courses.forEach(c => { if (c.teacherId !== teacherId) (c.students || []).forEach(sid => otherRefs.add(sid)); });
  data.lessons.forEach(l => { if (!isMineLesson(l, teacherId)) (l.studentIds || []).forEach(sid => otherRefs.add(sid)); });
  const mineStudentIds = new Set();
  data.courses.forEach(c => { if (c.teacherId === teacherId) (c.students || []).forEach(sid => mineStudentIds.add(sid)); });
  data.lessons.forEach(l => { if (isMineLesson(l, teacherId)) (l.studentIds || []).forEach(sid => mineStudentIds.add(sid)); });
  const orphanStudents = [...mineStudentIds].filter(sid => !otherRefs.has(sid)).length;
  deleteTargetId = teacherId;
  openModal(`删除老师：${t.name}`, `
    <div class="field" style="color:#c0392b;font-weight:600">⚠ 将删除 ${t.name} 的账号及其名下全部数据，且不可恢复：</div>
    <div class="field" style="line-height:1.9">
      · 班级：<strong>${myCourses}</strong> 个<br>
      · 课次：<strong>${myLessons}</strong> 节<br>
      · 仅属于该老师的学生：<strong>${orphanStudents}</strong> 名<br>
      <span style="color:var(--muted);font-size:12px">其他老师的班级、课次与学生不受影响。</span>
    </div>
    <div class="mini-actions"><button class="primary danger" onclick="confirmDeleteTeacherCode()">下一步：验证码确认</button><button class="ghost" data-close>取消</button></div>`);
};
// 第一步：弹模拟短信验证码，校验通过后进入第二步口令确认
window.confirmDeleteTeacherCode = function() {
  const t = data.teachers.find(x => x.id === deleteTargetId);
  if (!t) return toast('老师不存在');
  deleteSmsCode = String(Math.floor(100000 + Math.random() * 900000));
  const phoneLine = t.phone ? `（已发送至 ${t.phone}）` : '';
  openModal(`第一步：验证码确认 · 删除 ${t.name}`, `
    <div class="field" style="color:#c0392b;font-weight:600">⚠ 此操作不可恢复，需两步验证。请先输入短信验证码。${phoneLine}</div>
    <div class="field"><label>短信验证码（本地模拟下发）</label><div class="stat-note" style="margin-bottom:8px">本次验证码：<strong style="font-size:18px;letter-spacing:2px">${deleteSmsCode}</strong></div><input id="deleteSmsInput" type="text" inputmode="numeric" maxlength="6" placeholder="请输入 6 位验证码" autocomplete="off" /></div>
    <div class="mini-actions"><button class="primary danger" onclick="verifyDeleteSms()">下一步：口令确认</button><button class="ghost" data-close>取消</button></div>`);
  const inp = $('#deleteSmsInput');
  setTimeout(() => { inp?.focus(); }, 60);
  inp?.addEventListener('keydown', e => { if (e.key === 'Enter') verifyDeleteSms(); });
};
// 第一步验证码校验通过 → 打开第二步口令弹窗
window.verifyDeleteSms = function() {
  const val = ($('#deleteSmsInput')?.value || '').trim();
  if (val !== deleteSmsCode) { toast('验证码不正确，请重试'); return; }
  openDeletePasscodeStep();
};
// 第二步：输入该老师口令码，两步都对才删除
function openDeletePasscodeStep() {
  const t = data.teachers.find(x => x.id === deleteTargetId);
  if (!t) return toast('老师不存在');
  const hasPass = !!(t.passcode && t.passcode.trim());
  const passLine = hasPass
    ? `<div class="field"><label>口令码</label><input id="deletePassInput" type="password" placeholder="请输入该老师设置的口令码" autocomplete="off" /></div>`
    : `<div class="field" style="color:var(--muted)">该老师未设置口令码，第二步可直接确认删除。</div>`;
  openModal(`第二步：口令确认 · 删除 ${t.name}`, `
    <div class="field" style="color:#c0392b;font-weight:600">⚠ 验证码已通过。请再输入该老师的口令码完成删除。</div>
    ${passLine}
    <div class="mini-actions"><button class="primary danger" onclick="doDeleteTeacher()">确认删除</button><button class="ghost" data-close>取消</button></div>`);
  const inp = $('#deletePassInput');
  setTimeout(() => { inp?.focus(); }, 60);
  inp?.addEventListener('keydown', e => { if (e.key === 'Enter') doDeleteTeacher(); });
}
window.doDeleteTeacher = function() {
  const teacherId = deleteTargetId;
  const t = data.teachers.find(x => x.id === teacherId);
  if (!t) return toast('老师不存在');
  // 第二步口令校验：设了口令必须正确；未设口令跳过
  if (t.passcode && t.passcode.trim()) {
    const pass = ($('#deletePassInput')?.value || '').trim();
    if (pass !== t.passcode) { toast('口令码不正确，请重试'); return; }
  }
  const myCourseIds = new Set(data.courses.filter(c => c.teacherId === teacherId).map(c => c.id));
  // 删除前收集将被移除的全部 id，记入删除黑名单，防止云端合并把它们并回
  const removedIds = [teacherId, ...[...myCourseIds]];
  // 删除该老师的班级
  data.courses = data.courses.filter(c => c.teacherId !== teacherId);
  // 删除该老师授课/创建的课次，以及其班级下的课次
  data.lessons = data.lessons.filter(l => {
    if (l.teacherId === teacherId || l.creatorId === teacherId) { removedIds.push(l.id); return false; }
    if (l.courseId && myCourseIds.has(l.courseId)) { removedIds.push(l.id); return false; }
    return true;
  });
  // 只被该老师引用的学生一并删除；仍被其他老师引用的保留
  const usedByOthers = new Set();
  data.courses.forEach(c => (c.students || []).forEach(sid => usedByOthers.add(sid)));
  data.lessons.forEach(l => (l.studentIds || []).forEach(sid => usedByOthers.add(sid)));
  data.students = data.students.filter(s => {
    if (usedByOthers.has(s.id)) return true;
    removedIds.push(s.id);
    return false;
  });
  // 删除老师账号本身
  data.teachers = data.teachers.filter(x => x.id !== teacherId);
  markDeleted(removedIds);
  // 若删的是当前登录老师，退出登录
  if (currentTeacherId === teacherId) { loggedIn = false; currentTeacherId = ''; saveLogin(); }
  saveData(data);
  closeModal();
  renderLogin();
  toast(`已删除 ${t.name} 及其名下数据`);
};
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
  $('#loginScreen').style.display = 'none';
  $('#appShell').style.display = 'grid';
  render();
}
function enterLogin() {
  $('#appShell').style.display = 'none';
  $('#loginScreen').style.display = 'flex';
  renderLogin();
}
// 退出登录：弹窗提示先保存到云端，确认保存成功才退出。
// 纯云端模式下本机不存数据，不保存就退出会丢失本次会话改动。
let logoutBusy = false;
async function logout() {
  if (logoutBusy) return;
  const t = data.teachers.find(x => x.id === currentTeacherId);
  const name = t ? t.name : '';
  openModal('退出登录 · 保存到云端', `
    <div class="field" style="line-height:1.9">
      <strong>${name ? name + '，' : ''}退出前请先把本次改动保存到云端。</strong><br>
      <span style="color:var(--muted);font-size:13px">本机不保存数据，未保存的改动退出后将丢失。点「保存并退出」会先同步到云端，成功后回到登录页。</span>
    </div>
    <div class="mini-actions">
      <button class="primary" id="logoutConfirmBtn" onclick="confirmLogoutSave()">保存并退出</button>
      <button class="ghost" data-close>取消</button>
    </div>`);
}
window.logout = logout;

// 点「保存并退出」：先推云，成功后退出；失败则提示，可选择强制退出（改动丢失）。
window.confirmLogoutSave = async function() {
  if (logoutBusy) return;
  logoutBusy = true;
  const btn = $('#logoutConfirmBtn');
  if (btn) { btn.disabled = true; btn.textContent = '正在保存…'; }
  try {
    clearTimeout(cloudTimer);
    if (!sbReady) {
      // 断网：保存失败，给选择
      if (btn) { btn.disabled = false; btn.textContent = '保存并退出'; }
      const force = confirm('当前未联网，云端保存失败。\n\n本次会话的改动尚未保存，强行退出将会丢失。是否仍要退出？');
      logoutBusy = false;
      if (!force) return;
      doLogout();
      return;
    }
    setSyncBadge('syncing', '正在保存…');
    const ok = await pushCloud(JSON.stringify(data));
    // pushCloud 无异常即保存成功（本次无改动时云端本就一致，也算已保存）；返回 false 才是真失败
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
};

function doLogout() {
  closeModal();
  loggedIn = false;
  currentTeacherId = '';
  saveLogin();
  $('#appShell').style.display = 'none';
  $('#loginScreen').style.display = 'flex';
  renderLogin();
  toast('已退出');
}
$('#switchTeacher')?.addEventListener('click', logout);
$('#loginAddTeacher')?.addEventListener('click', () => {
  const name = $('#loginNewName').value.trim();
  const passcode = $('#loginNewPasscode').value.trim();
  const passcode2 = $('#loginNewPasscode2').value.trim();
  if (!name) return toast('请填写老师姓名');
  if (passcode && passcode !== passcode2) return toast('两次输入的口令不一致，请重新确认');
  const id = 't' + Date.now();
  data.teachers.push({ id, name, subject: '', phone: '', passcode });
  saveData(data);
  $('#loginNewName').value = '';
  $('#loginNewPasscode').value = '';
  $('#loginNewPasscode2').value = '';
  renderLogin();
  toast('老师已完成，点老师卡片输入口令进入');
});

// 分钟级时间选择：小时下拉 + 分钟下拉（5 分钟一档），纯下拉横排（项11）
function pad2(n) { return String(n).padStart(2, '0'); }
function minuteOptions(selected) {
  const mins = [];
  for (let m = 0; m < 60; m += 5) mins.push(m);
  return mins.map(m => `<option value="${m}" ${m === selected ? 'selected' : ''}>${pad2(m)}</option>`).join('');
}
function hourOptions(selected) {
  const hrs = [];
  for (let h = 6; h <= 22; h++) hrs.push(h);
  return hrs.map(h => `<option value="${h}" ${h === selected ? 'selected' : ''}>${pad2(h)}</option>`).join('');
}
// 教室下拉选项：固定只留教室1~教室5（项7，删掉 A201/A202/B101/B102）。
// 当前选中值若不在列表里（历史旧教室），额外保留该项避免显示为空。
const COMMON_ROOMS = ['教室1', '教室2', '教室3', '教室4', '教室5'];
function roomOptions(selected) {
  const all = [...COMMON_ROOMS];
  if (selected && !all.includes(selected)) all.push(selected);
  return all.map(r => `<option value="${r}" ${r === selected ? 'selected' : ''}>${r}</option>`).join('');
}
// 把 "14:30" 拆成 {h,m}
function parseHM(str) {
  const [h, m] = (str || '19:00').split(':').map(Number);
  return { h: h || 0, m: m || 0 };
}
// 时间选择组件（开始/结束各一组）：纯下拉横排，小时 6–22，分钟按 5 分钟一档
function wheelTimeHtml(prefix, def) {
  const v = parseHM(def);
  return `<div class="wheel-time">
    <select id="${prefix}-h" class="wheel-select">${hourOptions(v.h)}</select>
    <span class="wheel-colon">:</span>
    <select id="${prefix}-m" class="wheel-select">${minuteOptions(Math.round(v.m / 5) * 5 % 60)}</select>
  </div>`;
}
function readWheelTime(prefix) {
  const h = document.getElementById(prefix + '-h')?.value;
  const m = document.getElementById(prefix + '-m')?.value;
  if (h == null || m == null) return '';
  return `${pad2(Number(h))}:${pad2(Number(m))}`;
}

// ===== Excel 课程导入：下载模板 + 上传解析，自动新建班级 =====
// 新模板列：班级名称 | 上课日期 | 开始时间 | 结束时间 | 教室 | 重复方式(once/weekly) | 上课星期 | 结课截止日期 | 学生名单
// 旧列「总次数」保留兼容解析但不再使用；weekly 必须在「上课星期」填 一/二/三/四/五/六/日（逗号或顿号分隔）
const IMPORT_COLUMNS = ['班级名称', '上课日期', '开始时间', '结束时间', '教室', '重复方式', '上课星期', '结课截止日期', '学生名单'];
const IMPORT_SAMPLE = [
  ['高一冲刺班', '2026-12-01', '19:30', '21:30', '教室2', 'weekly', '一、三、五', '2026-12-31', '王小明、李小红'],
  ['高二提高班', '2026-12-05', '08:00', '10:00', '教室1', 'once', '', '', '张小华']
];

window.downloadImportTemplate = function() {
  if (typeof XLSX === 'undefined') return toast('表格组件尚未加载完成，请稍候再试');
  const ws = XLSX.utils.aoa_to_sheet([IMPORT_COLUMNS, ...IMPORT_SAMPLE]);
  ws['!cols'] = [{ wch: 14 }, { wch: 12 }, { wch: 10 }, { wch: 10 }, { wch: 10 }, { wch: 10 }, { wch: 12 }, { wch: 13 }, { wch: 22 }];
  const wb = XLSX.utils.book_new();
  XLSX.utils.book_append_sheet(wb, ws, '课程导入');
  XLSX.writeFile(wb, '海口易学-课程导入模板.xlsx');
};

window.openImportModal = function() {
  openModal('导入 Excel 新建班级', `
    <div class="field" style="line-height:1.7;color:#555">
      填写课程表后上传，系统会按每一行新建一个班级并录入上课时间（默认未排课，导入后可在「我的班级」点「排课」落定）。
    </div>
    <div class="field"><label>第一步：下载空白模板（含示例）</label>
      <button class="ghost" onclick="downloadImportTemplate()">⬇ 下载课程导入模板.xlsx</button>
    </div>
    <div class="field"><label>第二步：选择填好的 .xlsx / .csv 文件上传</label>
      <input id="importFile" type="file" accept=".xlsx,.xls,.csv" />
      <div class="stat-note" style="margin-top:6px">列顺序：班级名称｜上课日期(YYYY-MM-DD)｜开始时间｜结束时间｜教室(教室1~教室5)｜重复方式(once 单次 / weekly 每周)｜上课星期(每周填 一、三、五，单次留空)｜结课截止日期｜学生名单（顿号或逗号分隔）。导入后为草稿，需在「我的班级」点「排课」落定，再点「同步首页」上首页。</div>
    </div>
    <div id="importPreview" style="max-height:220px;overflow:auto;margin:8px 0"></div>
    <div class="mini-actions">
      <button class="primary" id="importConfirm" onclick="runImport()">确认导入并建班</button>
      <button class="ghost" data-close>取消</button>
    </div>`);
  $('#importFile').addEventListener('change', e => readImportFile(e.target.files[0]));
};

let importRows = [];
function readImportFile(file) {
  if (!file) return;
  if (typeof XLSX === 'undefined') return toast('表格组件尚未加载完成，请稍候再试');
  const reader = new FileReader();
  reader.onload = ev => {
    try {
      const wb = XLSX.read(ev.target.result, { type: 'array' });
      const ws = wb.Sheets[wb.SheetNames[0]];
      const aoa = XLSX.utils.sheet_to_json(ws, { header: 1, raw: false, defval: '' });
      importRows = parseImportAoa(aoa);
      const ok = importRows.length;
      $('#importPreview').innerHTML = `<div class="stat-note" style="${ok ? 'color:#16a34a' : 'color:#c0392b'}">${ok ? `已解析 ${ok} 行，可预览下方；点「确认导入并建班」。` : '未解析到有效行，请检查列名与格式。'}</div>` +
        (ok ? `<table class="ledger-table"><thead><tr><th style="width:48px">序号</th><th>班级</th><th>日期</th><th>时间</th><th>教室</th><th>重复</th><th>星期</th><th>学生</th></tr></thead><tbody>${importRows.map((r, ii) => `<tr><td class="seq">${ii + 1}</td><td>${r.name}</td><td>${r.date}</td><td>${r.start}-${r.end}</td><td>${r.room}</td><td>${r.repeatMode}</td><td>${(r.weekdays || []).map(d => WEEKDAY_NAMES[d]).join('、') || '—'}</td><td>${r.studentNames.join('、')}</td></tr>`).join('')}</tbody></table>` : '');
    } catch (err) {
      $('#importPreview').innerHTML = `<div style="color:#c0392b">文件读取失败：${err.message}</div>`;
    }
  };
  reader.readAsArrayBuffer(file);
}

function normRepeat(v) {
  const s = String(v || '').trim().toLowerCase();
  if (['weekly', '每周', '每周重复', 'week', 'weekdays', '工作日'].includes(s)) return 'weekly';
  if (['count', '按次', '按次上课', '次'].includes(s)) return 'count';
  return 'once';
}
// 把“一、三、五”/“周一 周三”/“1,3”解析成 JS getDay 星期数组（0=周日…6=周六）
function parseWeekdays(v) {
  const map = { '日': 0, '天': 0, '一': 1, '二': 2, '三': 3, '四': 4, '五': 5, '六': 6, '1': 1, '2': 2, '3': 3, '4': 4, '5': 5, '6': 6, '0': 0, '7': 0 };
  const out = [];
  String(v || '').split(/[、,，;；\s\/]+/).forEach(token => {
    const t = token.trim().replace(/^周|^星期/, '');
    const d = map[t];
    if (d != null && !out.includes(d)) out.push(d);
  });
  return out;
}
// 按表头名定位列，兼容新模板（上课星期）与旧模板（总次数）
function importColumnMap(headRow) {
  const names = (headRow || []).map(c => String(c).trim());
  const find = key => names.findIndex(n => n === key || n.includes(key));
  return {
    name: find('班级名称'), date: find('上课日期'), start: find('开始时间'), end: find('结束时间'),
    room: find('教室'), repeat: find('重复方式'), weekdays: find('上课星期'), endDate: find('结课截止日期'),
    students: find('学生名单')
  };
}
function col(r, idx) { return idx >= 0 ? String(r[idx] || '').trim() : ''; }
function parseImportAoa(aoa) {
  if (!Array.isArray(aoa)) return [];
  // 找到表头行（含“班级名称”），按表头名定位各列，其后为数据
  let headIdx = aoa.findIndex(r => r.some(c => String(c).trim() === '班级名称'));
  if (headIdx < 0) headIdx = 0;
  const colMap = importColumnMap(aoa[headIdx]);
  const rows = [];
  for (let i = headIdx + 1; i < aoa.length; i++) {
    const r = aoa[i] || [];
    const name = col(r, colMap.name);
    const date = col(r, colMap.date);
    const start = col(r, colMap.start);
    const end = col(r, colMap.end);
    if (!name || !date || !start || !end) continue;
    const room = col(r, colMap.room) || '教室1';
    const repeatMode = normRepeat(col(r, colMap.repeat));
    const weekdays = parseWeekdays(col(r, colMap.weekdays));
    const endDate = col(r, colMap.endDate);
    const studentNames = col(r, colMap.students).split(/[、,，;；\s]+/).map(s => s.trim()).filter(Boolean);
    rows.push({ name, date, start, end, room, repeatMode, weekdays, endDate, studentNames });
  }
  return rows;
}

window.runImport = function() {
  if (!importRows.length) return toast('没有可导入的有效数据，请先选择文件');
  let created = 0, skipped = 0;
  importRows.forEach(r => {
    if (r.start >= r.end) { skipped++; return; }
    // 学生：已存在同名则复用，否则新建
    const studentIds = r.studentNames.map(n => {
      const exist = data.students.find(s => s.name === n);
      if (exist) return exist.id;
      const sid = 's' + Date.now() + Math.floor(Math.random() * 100000);
      data.students.push(createStudent(n, { id: sid }));
      return sid;
    });
    const cid = 'c' + Date.now() + Math.floor(Math.random() * 100000);
    const repeat = r.repeatMode === 'weekly' ? 'weekly' : 'once';
    // weekly 但没填星期：回退到首节当天星期，避免铺开无星期
    let weekdays = r.weekdays || [];
    if (repeat === 'weekly' && !weekdays.length) {
      const first = new Date(r.date + 'T00:00:00');
      if (!isNaN(first)) weekdays = [first.getDay()];
    }
    data.courses.push({
      id: cid, name: r.name, teacherId: currentTeacherId, students: studentIds, room: r.room,
      repeatMode: repeat, startDate: r.date, endDate: repeat === 'weekly' ? r.endDate : '',
      weekdays: repeat === 'weekly' ? weekdays : [], totalSessions: null
    });
    data.lessons.push({
      id: 'l' + Date.now() + Math.floor(Math.random() * 100000), courseId: cid, teacherId: currentTeacherId,
      title: r.name, date: r.date, time: `${r.start}-${r.end}`, room: r.room, status: 'scheduled', repeat,
      attendance: {}, published: false, scheduled: false, kind: 'template'
    });
    created++;
  });
  importRows = [];
  saveData(data); closeModal(); render();
  toast(`导入完成：新建 ${created} 个班级${skipped ? `，跳过 ${skipped} 行（时间无效）` : ''}，可在「我的班级」点「排课」落定`);
};

// 老师端：新建班级（录入班级、学生、上课时间）
window.openClassForm = function(courseId) {
  const editing = courseId ? data.courses.find(c => c.id === courseId) : null;
  tcFormEditing = !!editing;
  const editingLesson = editing ? data.lessons.find(l => l.courseId === editing.id) : null;
  const defStart = editingLesson ? editingLesson.time.split('-')[0] : '19:00';
  const defEnd = editingLesson ? editingLesson.time.split('-')[1] : '20:30';
  const existing = data.students.filter(s => !s.archived).map(s => `<label class="pick-row"><input type="checkbox" data-student value="${s.id}" ${editing && editing.students.includes(s.id) ? 'checked' : ''}><span class="pick-name">${s.name}</span>${s.gender ? `<span class="pick-sub">${s.gender}</span>` : ''}</label>`).join('');
  const mode = editing?.repeatMode || 'once';
  // 旧规则编辑时转成 weekly + 勾选星期；新班级默认单次
  const defWeekdays = editing ? legacyWeekdays(editing) : [];
  const weekdayPick = [1, 2, 3, 4, 5, 6, 0].map(d => {
    const checked = defWeekdays.includes(d) ? 'checked' : '';
    return `<label class="wd-chip"><input type="checkbox" value="${d}" data-wd ${checked}><span>${WEEKDAY_NAMES[d]}</span></label>`;
  }).join('');
  const defStartDate = editing?.startDate || editingLesson?.date || todayLocal();
  const defEndDate = editing?.endDate || '';
  const defTotal = editing?.totalSessions || 20;
  openModal(editing ? '编辑班级' : '新建班级（老师）', `
    <div class="field"><label>授课老师</label><div class="readonly-line">${teacherName(currentTeacherId)}</div></div>
    <div class="field"><label>班级名称（课程科目，如：高一培优班）</label><input id="tc-name" placeholder="例如：高一培优班" value="${editing ? editing.name : ''}" /></div>
    <div class="field"><label>重复方式</label><select id="tc-repeatMode" onchange="toggleRepeatMode()">
      <option value="once" ${mode === 'once' ? 'selected' : ''}>单次（只上这一次）</option>
      <option value="weekly" ${mode === 'weekly' ? 'selected' : ''}>每周</option>
    </select></div>
    <div class="field" id="tc-weekdaysBox" style="display:${mode === 'weekly' ? 'block' : 'none'}"><label>上课星期（勾选本周固定上课的星期）</label><div class="wd-pick">${weekdayPick}</div></div>
    <div class="field"><label>首次上课日期</label><input id="tc-date" type="date" value="${defStartDate}" /></div>
    <div class="field"><label>上课时间（下拉选择，分钟每 5 分钟一档）</label>
      <div class="wheel-row"><span class="wheel-label">开始</span>${wheelTimeHtml('tc-start', defStart)}<span class="wheel-label">至</span>${wheelTimeHtml('tc-end', defEnd)}</div>
    </div>
    <div class="field" id="tc-endDateBox" style="display:${mode === 'weekly' ? 'block' : 'none'}"><label>结课截止日期（重复到此日为止）</label><input id="tc-endDate" type="date" value="${defEndDate}" /></div>
    <div class="field"><label>教室</label><select id="tc-room">${roomOptions(editing ? (editing.room || '') : '')}</select></div>
    <div class="field"><label>班级学生（勾选本班学生）</label>
      <div class="pick-toolbar"><input type="search" id="tc-student-search" placeholder="搜索学生姓名" oninput="filterPickList('tc')" /><button class="small-btn" type="button" onclick="openNewStudentModal('tc')">＋ 新建学生</button></div>
      <div id="tc-students" class="pick-list">${existing}</div>
    </div>
    <button class="primary" onclick="saveTeacherClass('${courseId || ''}')">保存班级信息（暂不排课）</button>`);
  toggleRepeatMode();
};
// 重复方式切换：weekly 显示星期勾选与结束日期，once 隐藏（班级表单与加课表单共用）
window.toggleRepeatMode = function(prefix) {
  const p = prefix || 'tc';
  const mode = $(`#${p}-repeatMode`)?.value;
  const endBox = $(`#${p}-endDateBox`);
  const wdBox = $(`#${p}-weekdaysBox`);
  const totalBox = $(`#${p}-totalBox`);
  const needsEnd = mode === 'weekly';
  if (endBox) endBox.style.display = needsEnd ? 'block' : 'none';
  if (wdBox) wdBox.style.display = needsEnd ? 'block' : 'none';
  if (totalBox) totalBox.style.display = 'none';
};
window.toggleExRepeatMode = function() { toggleRepeatMode('ex'); };
// 表单内追加新学生已改为「新建学生弹窗」确认后入列（见 openNewStudentModal / confirmNewStudent）
// 学生勾选列表的姓名搜索过滤（班级表单 tc / 加课表单 ex 共用）
window.filterPickList = function(prefix) {
  const kw = document.getElementById(`${prefix}-student-search`)?.value.trim().toLowerCase();
  document.querySelectorAll(`#${prefix}-students .pick-row`).forEach(row => {
    const txt = row.textContent.toLowerCase();
    row.style.display = (!kw || txt.includes(kw)) ? '' : 'none';
  });
};
window.saveTeacherClass = function(courseId) {
  const name = $('#tc-name').value.trim();
  const teacherId = currentTeacherId;
  const date = $('#tc-date').value;
  const start = readWheelTime('tc-start');
  const end = readWheelTime('tc-end');
  const repeatMode = $('#tc-repeatMode').value; // once | weekly
  const endDate = $('#tc-endDate')?.value || '';
  const weekdays = [...document.querySelectorAll('#tc-weekdaysBox input[data-wd]:checked')].map(i => Number(i.value));
  const room = $('#tc-room').value.trim() || '教室1';
  if (!name || !date || !start || !end) return toast('请填写班级名称、首次上课日期和上课时间');
  if (start >= end) return toast('结束时间需晚于开始时间');
  const needsEnd = repeatMode === 'weekly';
  if (needsEnd && !weekdays.length) return toast('每周上课请至少勾选一个星期');
  if (needsEnd && !endDate) return toast('每周上课请填写结课截止日期');
  if (needsEnd && endDate < date) return toast('结课截止日期不能早于首次上课日期');
  const time = `${start}-${end}`;
  const repeat = repeatMode === 'weekly' ? 'weekly' : 'once';
  const picked = [...document.querySelectorAll('#tc-students input[data-student]:checked')].map(i => i.value);
  const studentIds = picked;
  if (courseId) {
    const course = data.courses.find(c => c.id === courseId);
    if (!course) return toast('班级不存在');
    // 改名时也拦截同名（排除自身），避免改出第二个同名班级导致同格叠块；随排课防重复开关
    const dupName = getDedupGuard() && data.courses.find(c => c.id !== courseId && c.teacherId === teacherId && (c.name || '').trim() === name);
    if (dupName) return toast(`已存在同名班级「${name}」，请直接在该班级上编辑，不要重复新建或改名重名`);
    // 已排课班级：按新规则重铺前，对首节+全部铺开日期逐条校验老师/班级/学生/教室冲突，命中弹窗拦截
    const existingTemplate = data.lessons.find(l => l.courseId === courseId && l.kind === 'template' && l.scheduled)
      || data.lessons.find(l => l.courseId === courseId && l.kind === 'template');
    if (existingTemplate && existingTemplate.scheduled) {
      const probe = { ...course, name, teacherId, startDate: date, repeatMode, endDate, weekdays: repeatMode === 'weekly' ? weekdays : [] };
      const probeTemplate = { ...existingTemplate, date, time, room };
      const probeDates = [date, ...generateRecurringLessons(probe, probeTemplate).map(x => x.date)];
      const allConflicts = [];
      probeDates.forEach(d => {
        const hits = checkScheduleConflicts(teacherId, d, time, courseId, existingTemplate.id, studentIds, null, room, true);
        hits.forEach(c => allConflicts.push(c));
      });
      if (blockOnConflict(allConflicts)) return;
    }
    course.name = name; course.teacherId = teacherId; course.students = studentIds; course.room = room;
    course.repeatMode = repeatMode; course.startDate = date; course.endDate = endDate;
    course.weekdays = repeatMode === 'weekly' ? weekdays : [];
    course.totalSessions = null; // 旧按次次数不再使用
    // 名册：勾选上的学生确保 roster 有记录（保留已有加入/退出历史）；未勾选的历史记录保留在 roster
    course.roster = course.roster || {};
    studentIds.forEach(sid => { course.roster[sid] = course.roster[sid] || {}; });
    if (!Array.isArray(course.excludeDates)) course.excludeDates = []; // 保留排课时勾选的跳过日期
    // 找到该班的模板首节（已排课的 template）。未排课草稿则直接改字段。
    const template = data.lessons.find(l => l.courseId === courseId && l.kind === 'template' && l.scheduled)
      || data.lessons.find(l => l.courseId === courseId && l.kind === 'template');
    // 同步保留节：已单独调课（overridden）、已点名完成（completed）、加课（extra）不动。
    // 先更新模板首节自身的标题/老师/时间/教室/重复方式与日期。
    if (template) {
      template.teacherId = teacherId; template.title = name; template.time = time; template.room = room;
      template.repeat = repeat; template.date = date;
    }
    // 清掉旧的、非保留的 recurring 铺开节，按新规则重铺，避免改时间/规则后旧节残留。
    const keepIds = new Set(
      data.lessons.filter(l => l.courseId === courseId && (l.kind === 'extra' || l.overridden || l.status === 'completed'))
        .map(l => l.id)
    );
    data.lessons = data.lessons.filter(l => {
      if (l.courseId !== courseId) return true;
      if (l.kind === 'extra' || keepIds.has(l.id)) return true;
      if (l.kind === 'recurring') return false; // 旧铺开节删除，下面按新规则重建
      return true;
    });
    // 仅当班级已排课（有 scheduled 模板）才按新规则重铺后续节；未排课草稿保持待排课。
    if (template && template.scheduled) {
      const recurring = generateRecurringLessons(course, template);
      const toPush = dedupPushableLessons(data.lessons, recurring);
      if (toPush.length) data.lessons.push(...toPush);
    }
    currentTeacherId = teacherId;
    saveData(data); closeModal(); render(); toast('班级已更新，全组课次已按新规则重铺，可在我的课表同步到首页');
    return;
  }
  const cid = 'c' + Date.now();
  // 同名班级拦截：同一老师下不允许再建同名班级，避免重复建档导致周视图同格叠多个同名块；随排课防重复开关
  const dupCourse = getDedupGuard() && data.courses.find(c => c.teacherId === teacherId && (c.name || '').trim() === name);
  if (dupCourse) return toast(`已存在同名班级「${name}」，请直接在该班级上编辑/排课，不要重复新建`);
  // 名单未定（仅录入班级、尚未排课）：先只校验老师冲突与班级同名，不校验学生冲突；
  // 排课落定时再做完整逐条校验。老师在该日期时段已排其他班级则弹窗拦截。
  const newConflicts = checkScheduleConflicts(teacherId, date, time, cid, null, null, null, room, false)
    .filter(c => c.type === 'teacher' || c.type === 'course' || c.type === 'room');
  if (blockOnConflict(newConflicts)) return;
  data.courses.push({ id: cid, name, teacherId, students: studentIds, room, repeatMode, startDate: date, endDate, weekdays: repeatMode === 'weekly' ? weekdays : [], totalSessions: null, roster: {} });
  studentIds.forEach(sid => data.courses.find(c => c.id === cid).roster[sid] = {});
  // 新建班级只建班级信息，课程默认未排课（scheduled=false）；需在我的班级点「排课」才落定
  data.lessons.push({ id: 'l' + Date.now(), courseId: cid, teacherId, title: name, date, time, room, status: 'scheduled', repeat, attendance: {}, published: false, scheduled: false, kind: 'template' });
  currentTeacherId = teacherId;
  saveData(data); closeModal(); render(); toast('班级已录入，点「排课」安排上课时间');
};
window.deleteClass = function(courseId) {
  const course = data.courses.find(c => c.id === courseId);
  if (!course) return;
  if (!confirm(`确定删除班级「${course.name}」及其全部课次吗？\n\n班级信息与该班所有课次（含加课）将一并移除；学生档案保留在学生目录里，不会删除。`)) return;
  const removed = [courseId, ...data.lessons.filter(l => l.courseId === courseId).map(l => l.id)];
  data.courses = data.courses.filter(c => c.id !== courseId);
  data.lessons = data.lessons.filter(l => l.courseId !== courseId);
  markDeleted(removed);
  saveData(data); closeModal(); render(); toast('班级已删除，学生档案已保留');
};

// 逐条冲突校验：只比较「同一天 + 同一时段（时间区间重叠）」的已有排课，分别判断四类，
// 不按「老师+班级名+日期+时段」整串组合硬编码判重。命中任意一类即冲突。
// 返回结构化冲突列表，每项 {type:'teacher'|'student'|'course'|'room', lesson, sharedStudents[]}；
// checkStudents=false 时跳过学生冲突（名单未定/未勾选完阶段先只校验老师/班级/教室）。
function checkScheduleConflicts(teacherId, date, time, courseId, ignoreLessonId, pickedStudents, ignoreGroupKey, room, checkStudents) {
  const out = [];
  const picked = (pickedStudents && pickedStudents.length) ? pickedStudents : [];
  (data.lessons || []).forEach(l => {
    if (!l) return;
    if (l.id === ignoreLessonId) return;
    if (l.date !== date) return;
    if (!l.scheduled) return; // 未排课草稿不占用时间，不参与冲突判定
    if (ignoreGroupKey && l.groupKey === ignoreGroupKey) return; // 编辑整组时忽略本组旧节
    if (l.courseId && courseId && l.courseId === courseId) return; // 同班自身不算冲突
    if (!overlaps(l.time, time)) return;
    // 四类冲突各自独立收集、不互斥：同一节可能同时撞老师+教室、学生+教室等，
    // 每命中一类就追加一条，弹窗全部列出，避免教室等靠后的冲突被前面的短路吞掉。
    // ① 老师冲突：老师ID相同
    if (l.teacherId && l.teacherId === teacherId) {
      out.push({ type: 'teacher', lesson: l, sharedStudents: [] });
    }
    // ③ 班级冲突：班级ID相同，或班级名先统一成现名/规范化后相同（兜住同名重复建档）
    const lCourse = data.courses.find(c => c.id === l.courseId);
    const lCourseName = lCourse ? normClassName(lCourse.name) : normClassName(l.title);
    const newCourse = courseId ? data.courses.find(c => c.id === courseId) : null;
    const newCourseName = newCourse ? normClassName(newCourse.name) : '';
    const sameCourse = (courseId && l.courseId && l.courseId === courseId) ||
      (newCourseName && lCourseName && lCourseName === newCourseName);
    if (sameCourse) {
      out.push({ type: 'course', lesson: l, sharedStudents: [] });
    }
    // ② 学生冲突：学生ID有交集（名单确定后才校验）
    if (checkStudents && picked.length) {
      const lSids = lessonStudentIds(l);
      const shared = picked.filter(sid => lSids.includes(sid));
      if (shared.length) {
        out.push({ type: 'student', lesson: l, sharedStudents: shared });
      }
    }
    // ④ 教室冲突：双方都填了教室且是同一间才算；教室不同则允许
    if (room && l.room && l.room === room) {
      out.push({ type: 'room', lesson: l, sharedStudents: [] });
    }
  });
  return out;
}
// 兼容旧调用：返回第一条命中节（供既有 toast 调用与旧测试）。
function findLessonConflict(teacherId, date, time, courseId, ignoreLessonId, pickedStudents, ignoreGroupKey, room) {
  const list = checkScheduleConflicts(teacherId, date, time, courseId, ignoreLessonId, pickedStudents, ignoreGroupKey, room, true);
  return list.length ? list[0].lesson : undefined;
}
// 统一冲突提示文案：明确写出冲突日期、时间、老师、教室与已有班级（旧 toast 用）
function conflictToastMsg(hit, teacherId) {
  const hitCourse = data.courses.find(c => c.id === hit.courseId);
  const hitName = hitCourse?.name || lessonDisplayName(hit);
  const roomNote = hit.room ? `（教室 ${hit.room}）` : '';
  if (hit.teacherId === teacherId) {
    return `时间冲突：${hit.date} ${weekdayLabel(hit.date)} ${hit.time}${roomNote}，${teacherName(hit.teacherId)} 已排「${hitName}」；同一时段同一老师不能再排另一节课，请调整时间或换教室。`;
  }
  if (hit.room && arguments.length >= 4 && arguments[3] && hit.room === arguments[3]) {
    return `教室冲突：${hit.date} ${weekdayLabel(hit.date)} ${hit.time}，教室 ${hit.room} 已排「${hitName}」；同一时段同一教室不能重复占用，请换一间教室或调整时间。`;
  }
  return `学生冲突：${hit.date} ${weekdayLabel(hit.date)} ${hit.time}，有学生已选「${hitName}」，请调整时间。`;
}
// 冲突卡片结构化信息：类型、已有班级现名、老师、日期时段、冲突学生/教室
function conflictCardInfo(c) {
  const l = c.lesson;
  const cCourse = data.courses.find(x => x.id === l.courseId);
  const cName = cCourse?.name || lessonDisplayName(l);
  const weekday = weekdayLabel(l.date);
  const when = `${l.date} ${weekday} ${l.time}`;
  let type = '', detail = '', extra = '';
  if (c.type === 'teacher') {
    type = '老师冲突';
    detail = `${teacherName(l.teacherId)} 同一时段已有课`;
    extra = `教室：${l.room || '未填'}`;
  } else if (c.type === 'course') {
    type = '班级冲突';
    detail = `「${cName}」同一班级同一时段已排课`;
    extra = `教室：${l.room || '未填'}`;
  } else if (c.type === 'student') {
    const names = (c.sharedStudents || []).map(sid => data.students.find(s => s.id === sid)?.name || sid).join('、');
    type = '学生冲突';
    detail = `学生（${names}）已选「${cName}」`;
    extra = `教室：${l.room || '未填'}`;
  } else {
    type = '教室冲突';
    detail = `教室 ${l.room} 已排「${cName}」`;
    extra = `老师：${teacherName(l.teacherId)}`;
  }
  return { type, cName, teacher: teacherName(l.teacherId), when, detail, extra };
}
function conflictBadgeClass(type) {
  return type === 'teacher' ? 'blue' : type === 'student' ? 'orange' : type === 'course' ? 'green' : 'blue';
}
function conflictCardHtml(c) {
  const info = conflictCardInfo(c);
  return `<div class="conflict-row" data-searchable="${(info.type + ' ' + info.cName + ' ' + info.teacher + ' ' + info.when + ' ' + info.extra + ' ' + info.detail).toLowerCase()}">
    <span class="badge ${conflictBadgeClass(c.type)}">${info.type}</span>
    <div class="conflict-detail">
      <div class="cd-line"><strong>已有班级：</strong>${info.cName}</div>
      <div class="cd-line"><strong>老师：</strong>${info.teacher}</div>
      <div class="cd-line"><strong>时间：</strong>${info.when}</div>
      <div class="cd-line"><strong>冲突：</strong>${info.detail}</div>
      <div class="cd-line cd-extra">${info.extra}</div>
    </div>
  </div>`;
}
// 手机端判定（与 CSS 断点一致：≤767px 走抽屉）
function isMobileWidth() { return window.matchMedia && window.matchMedia('(max-width: 767px)').matches; }

// 保存前拦截：手机端底部抽屉/全屏冲突列表，桌面端主弹窗。
// onCancel：点「返回修改」回到表单（不清空已填内容）。
// onForce：点「确认强制保存」时回调（仅在调用方提供时显示该按钮）。
window.showScheduleConflictModal = function(conflicts, onCancel, onForce) {
  if (!conflicts || !conflicts.length) return;
  const rows = conflicts.map(conflictCardHtml).join('');
  // 桌面端：保留原主弹窗
  if (!isMobileWidth()) {
    const oldRows = conflicts.map(c => {
      const info = conflictCardInfo(c);
      return `<div class="conflict-row"><span class="badge ${conflictBadgeClass(c.type)}">${info.type}</span><div class="conflict-detail">${info.detail}｜${info.cName}｜${info.teacher}｜${info.when}${info.extra ? '｜' + info.extra : ''}</div></div>`;
    }).join('');
    openModal('排课冲突，未保存', `
      <div class="field" style="color:#c0392b;font-weight:600;margin-bottom:10px">检测到 ${conflicts.length} 条冲突，请调整时间、教室或学生名单后再保存：</div>
      <div class="conflict-list">${oldRows}</div>
      <div class="mini-actions" style="margin-top:16px;justify-content:flex-end">
        ${onForce ? `<button class="primary danger" id="cfForceBtn">确认强制保存</button>` : ''}
        <button class="primary" data-close>返回修改</button>
      </div>`);
    if (onForce) {
      const fb = document.getElementById('cfForceBtn');
      fb?.addEventListener('click', () => { closeModal(); onForce(); });
    }
    return;
  }
  // 手机端：底部抽屉
  const sheet = document.getElementById('conflictSheet');
  document.getElementById('conflictSheetTitle').textContent = `发现 ${conflicts.length} 条冲突`;
  document.getElementById('conflictSummary').innerHTML = `<span style="color:#c0392b;font-weight:600">检测到 ${conflicts.length} 条冲突，请调整时间、教室或学生名单后再保存。</span>`;
  document.getElementById('conflictList').innerHTML = rows;
  const foot = document.getElementById('conflictFoot');
  foot.innerHTML = `
    <button class="ghost" data-conflict-close style="flex:1;min-height:48px">返回修改</button>
    ${onForce ? `<button class="primary danger" id="cfForceBtn" style="flex:1;min-height:48px">确认强制保存</button>` : ''}`;
  const search = document.getElementById('conflictSearch');
  search.value = '';
  sheet.classList.add('show');
  sheet.setAttribute('aria-hidden', 'false');
  const filter = () => {
    const kw = search.value.trim().toLowerCase();
    document.querySelectorAll('#conflictList .conflict-row').forEach(r => {
      r.style.display = (!kw || r.dataset.searchable.includes(kw)) ? '' : 'none';
    });
  };
  search.oninput = filter;
  const close = () => { sheet.classList.remove('show'); sheet.setAttribute('aria-hidden', 'true'); if (onCancel) onCancel(); };
  foot.querySelector('[data-conflict-close]').onclick = close;
  const fb = document.getElementById('cfForceBtn');
  if (fb) fb.onclick = () => { sheet.classList.remove('show'); sheet.setAttribute('aria-hidden', 'true'); if (onForce) onForce(); };
};
// 便捷入口：有冲突则弹窗拦截并返回 true，无冲突返回 false。
// 返回 true 表示已拦截（调用方应 return，不保存）。
function blockOnConflict(conflicts, onCancel, onForce) {
  if (!conflicts || !conflicts.length) return false;
  releaseSaveBtn(); // 冲突拦截：恢复保存按钮，回到表单可修改后重存，已填内容保留
  showScheduleConflictModal(conflicts, onCancel, onForce);
  return true;
}

// 我的班级：点「排课」。若班级已有草稿课次（新建班级时录入的时间），弹窗预览将铺开的全部日期、可勾选跳过；否则弹出追加排课表单
window.openScheduleLesson = function(courseId) {
  const course = data.courses.find(c => c.id === courseId);
  if (!course) return toast('班级不存在');
  const draft = data.lessons.find(l => l.courseId === courseId && !l.scheduled);
  if (draft) {
    // 预览：首节 + 按规则铺开的后续节（排除已在 excludeDates 的日期）
    const recurring = generateRecurringLessons(course, draft);
    const allDates = [draft.date, ...recurring.map(x => x.date)];
    const excluded = new Set(course.excludeDates || []);
    const rows = allDates.map(d => {
      const off = excluded.has(d);
      return `<label class="pick-row sc-exclude-row"><input type="checkbox" class="sc-date-pick" value="${d}" ${off ? '' : 'checked'}><span class="pick-name">${d} ${weekdayLabel(d)}</span>${off ? '<span class="stat-note">（已跳过）</span>' : ''}</label>`;
    }).join('');
    openModal(`排课 · ${course.name}`, `
      <div class="field"><label>班级 / 规则</label><div class="readonly-line">${course.name}｜${courseRuleText(course)}</div></div>
      <div class="field"><label>首节：${draft.date} ${weekdayLabel(draft.date)} ${draft.time}${draft.room ? '｜' + draft.room : ''}</label></div>
      <div class="field"><label>将铺开的上课日期（取消勾选即跳过该天，不排这一节；首节不可取消）</label>
        <div id="sc-exclude-list" class="pick-list">${rows}</div>
      </div>
      <div class="stat-note" style="margin-bottom:10px">勾选的日期会进入我的课表与签到点名；跳过的日期保留记录、之后可恢复。</div>
      <div class="mini-actions"><button class="primary" onclick="saveScheduleLesson('${courseId}')">确认排课</button><button class="ghost" data-close>取消</button></div>`);
    return;
  }
  openModal(`排课 · ${course.name}`, `
    <div class="field"><label>班级</label><input value="${course.name}（${teacherName(course.teacherId)}）" disabled /></div>
    <div class="field"><label>上课日期</label><input id="sc-date" type="date" value="${todayLocal()}" /></div>
    <div class="field"><label>上课时间（下拉选择，分钟每 5 分钟一档）</label>
      <div class="wheel-row"><span class="wheel-label">开始</span>${wheelTimeHtml('sc-start', '19:00')}<span class="wheel-label">至</span>${wheelTimeHtml('sc-end', '20:30')}</div>
    </div>
    <div class="field"><label>教室</label><select id="sc-room">${roomOptions(course.room || '')}</select></div>
    <button class="primary" onclick="saveScheduleLesson('${courseId}')">保存排课</button>`);
};
window.saveScheduleLesson = function(courseId) {
  const course = data.courses.find(c => c.id === courseId);
  if (!course) return toast('班级不存在');
  const draft = data.lessons.find(l => l.courseId === courseId && !l.scheduled);
  // 分支一：草稿落定 + 日期勾选跳过（项3）
  if (draft) {
    const recurring = generateRecurringLessons(course, draft);
    const allDates = [draft.date, ...recurring.map(x => x.date)];
    const picked = [...document.querySelectorAll('.sc-date-pick:checked')].map(i => i.value);
    const excluded = allDates.filter(d => !picked.includes(d));
    // 首节不可跳过
    if (!picked.includes(draft.date)) return toast('首次上课日期不能取消勾选');
    course.excludeDates = excluded;
    // 逐节逐条冲突校验（含首节）：老师/班级/学生/教室任一命中即弹窗拦截，不直接保存
    const allConflicts = [];
    allDates.filter(d => picked.includes(d)).forEach(d => {
      const hits = checkScheduleConflicts(course.teacherId, d, draft.time, courseId, draft.id, course.students, null, draft.room, true);
      hits.forEach(c => allConflicts.push(c));
    });
    if (blockOnConflict(allConflicts)) return;
    // 项4 同步分层：排课落定先进「我的课表/签到点名」，默认不上首页；
    // 需在班级卡片点「同步到首页」才发布到首页排课网格。
    draft.scheduled = true;
    draft.published = false;
    draft.kind = 'template';
    const toPush = dedupPushableLessons(data.lessons, recurring.filter(x => picked.includes(x.date)));
    if (toPush.length) data.lessons.push(...toPush);
    saveData(data); closeModal(); render();
    toast(toPush.length ? `已排课，铺开 ${toPush.length} 节后续课次，已进入我的课表与签到点名；点「同步到首页」才上首页` : '已排课，首节已进入我的课表与签到点名；点「同步到首页」才上首页');
    return;
  }
  // 分支二：追加单次课
  const date = $('#sc-date').value;
  const start = readWheelTime('sc-start');
  const end = readWheelTime('sc-end');
  const room = $('#sc-room').value.trim() || course.room || '教室1';
  if (!date || !start || !end) return toast('请填写日期和上课时间');
  if (start >= end) return toast('结束时间需晚于开始时间');
  const time = `${start}-${end}`;
  // 逐条冲突校验：老师/班级/学生/教室任一命中即弹窗拦截
  const conflicts = checkScheduleConflicts(course.teacherId, date, time, courseId, null, course.students, null, room, true);
  if (blockOnConflict(conflicts)) return;
  data.lessons.push({ id: 'l' + Date.now(), courseId, teacherId: course.teacherId, title: course.name, date, time, room, status: 'scheduled', repeat: 'once', attendance: {}, published: false, scheduled: true });
  saveData(data); closeModal(); render(); toast('已排课，已进入我的课表与签到点名；点「同步到首页」才上首页');
};

// ===== 周期课单节操作：本节调课 / 本节停课（只影响这一节，不动其他周次）=====
// 场景：11/1 起每周一次，11/15 这周有事。
//  · 本节调课：只改这一节的日期/时间/教室，其余周次保持原规则；改完标记 overridden，不再随原规则回灌。
//  · 本节停课：这一节退出课表与签到点名，记录保留、可恢复；不影响后续周次。
window.openRescheduleLesson = function(lessonId) {
  const l = data.lessons.find(x => x.id === lessonId);
  if (!l) return toast('课次不存在');
  if (l.status === 'completed') return toast('已点名完成的课次不能再调课');
  const course = data.courses.find(c => c.id === l.courseId);
  const [es, ee] = (l.time || '19:00-20:30').split('-');
  openModal(`本节调课 · ${lessonDisplayName(l)}`, `
    <div class="field"><label>班级 / 课程</label><div class="readonly-line">${lessonDisplayName(l)}（${teacherName(l.teacherId)}）</div></div>
    <div class="field"><label>仅调整这一节（其他周次不变）</label><div class="readonly-line stat-note">当前：${l.date} ${l.time}${l.room ? '｜' + l.room : ''}</div></div>
    <div class="field"><label>新上课日期</label><input id="rs-date" type="date" value="${l.date}" /></div>
    <div class="field"><label>新上课时间（下拉选择，分钟每 5 分钟一档）</label>
      <div class="wheel-row"><span class="wheel-label">开始</span>${wheelTimeHtml('rs-start', es || '19:00')}<span class="wheel-label">至</span>${wheelTimeHtml('rs-end', ee || '20:30')}</div>
    </div>
    <div class="field"><label>教室</label><select id="rs-room">${roomOptions(l.room || '')}</select></div>
    <button class="primary" onclick="saveRescheduleLesson('${l.id}')">保存本节调课</button>`);
};
window.saveRescheduleLesson = function(lessonId) {
  const l = data.lessons.find(x => x.id === lessonId);
  if (!l) return toast('课次不存在');
  const date = $('#rs-date').value;
  const start = readWheelTime('rs-start');
  const end = readWheelTime('rs-end');
  const room = $('#rs-room').value.trim();
  if (!date || !start || !end) return toast('请填写日期和上课时间');
  if (start >= end) return toast('结束时间需晚于开始时间');
  const time = `${start}-${end}`;
  // 逐条冲突校验：忽略本节自身；同班其他节（同 courseId）不参与冲突；任一命中弹窗拦截
  const conflicts = checkScheduleConflicts(l.teacherId, date, time, l.courseId, l.id, lessonStudentIds(l), null, room || l.room, true);
  if (blockOnConflict(conflicts)) return;
  l.date = date;
  l.time = time;
  if (room) l.room = room;
  l.overridden = true; // 脱离原规则，后续重排不覆盖这一节
  saveData(data); closeModal(); render(); toast('已只调整这一节，其他周次保持不变');
};
// 本节停课：弹出窗口填取消原因/调整去向，标记 skipped，在课表原日期显示灰色「已取消」占位，可随时恢复
window.skipLesson = function(lessonId) {
  const l = data.lessons.find(x => x.id === lessonId);
  if (!l) return toast('课次不存在');
  if (l.status === 'completed') return toast('已点名完成的课次无需停课');
  openModal('本节停课 · ' + lessonDisplayName(l), `
    <div class="field"><label>课程 / 时间</label><div class="readonly-line">${lessonDisplayName(l)}｜${l.date} ${weekdayLabel(l.date)} ${l.time}${l.room ? '｜' + l.room : ''}</div></div>
    <div class="field"><label>取消原因（选填，会显示在灰色占位上）</label><input id="skip-reason" placeholder="例如：老师临时有事 / 学生请假" value="${l.skipReason || ''}" /></div>
    <div class="field"><label>调整去向（选填，例如：已改到 12-10 晚 / 用加课补上）</label><input id="skip-dest" placeholder="例如：改到 12-10 19:00，或用加课补上" value="${l.skipDest || ''}" /></div>
    <div class="stat-note" style="margin-bottom:10px">这一节会在原日期位置显示灰色「已取消」占位，其他周次不受影响；之后可随时恢复。</div>
    <div class="mini-actions"><button class="primary" onclick="confirmSkipLesson('${l.id}')">确认停课</button><button class="ghost" data-close>取消</button></div>`);
};
window.confirmSkipLesson = function(lessonId) {
  const l = data.lessons.find(x => x.id === lessonId);
  if (!l) return toast('课次不存在');
  l.skipped = true;
  l.skipReason = $('#skip-reason').value.trim();
  l.skipDest = $('#skip-dest').value.trim();
  saveData(data); closeModal(); render(); toast('本节已停课，原日期显示为已取消占位，其他周次不变');
};
// 恢复已停课的节：取消 skipped，重新回到课表与点名
window.restoreSkippedLesson = function(lessonId) {
  const l = data.lessons.find(x => x.id === lessonId);
  if (!l) return toast('课次不存在');
  // 逐条冲突校验：忽略本节自身；任一命中弹窗拦截（可先本节调课到空闲时间再恢复）
  const conflicts = checkScheduleConflicts(l.teacherId, l.date, l.time, l.courseId, l.id, lessonStudentIds(l), null, l.room, true);
  if (blockOnConflict(conflicts)) return;
  l.skipped = false;
  l.skipReason = ''; l.skipDest = '';
  saveData(data); render(); toast('本节已恢复，回到课表与签到点名');
};

// 项6：列出当前老师名下「已取消(skipped)、可被补课关联」的原课，供加课下拉选择
function sourceLessonOptions(selectedId, courseId) {
  const candidates = data.lessons.filter(l => l.skipped && l.teacherId === currentTeacherId)
    .sort((a, b) => a.date.localeCompare(b.date));
  let html = '<option value="">不关联（普通额外课）</option>';
  candidates.forEach(l => {
    const course = data.courses.find(c => c.id === l.courseId);
    const label = `${weekdayLabel(l.date)} ${l.date} ${l.time}${course ? '｜' + course.name : ''}${l.skipReason ? '｜取消原因：' + l.skipReason : ''}`;
    html += `<option value="${l.id}" ${l.id === selectedId ? 'selected' : ''}>${label}</option>`;
  });
  return html;
}

// 加一节额外课：可为本班加一节不在每周重复课表内的课（场景A，自动带出本班学生），
// 也可现场新建中途插班生并归入本班名单（场景B）。授课老师固定为当前老师本人；保存后自动进课表并可签到点名。
// 编辑某一节加课：复用加课弹窗，预填该节信息，保存时更新（整组铺开节同步改时间/教室）
// 加课表单：editLesson 传入已存在课次用于回填，否则为空表单；presetCourseId 为预选班级
window.openExtraLesson = function(editLesson, presetCourseId) {
  const l = editLesson || null;
  const myCourses = data.courses.filter(c => c.teacherId === currentTeacherId).sort(byCourseOrder);
  const courseOptions = ['<option value="">不关联班级（单独点名这一节）</option>']
    .concat(myCourses.map(c => `<option value="${c.id}" ${l && l.courseId === c.id ? 'selected' : ''}>${c.name}（${(c.students || []).length} 名学生）</option>`))
    .join('');
  const existing = data.students.filter(s => !s.archived).map(s => `<label class="pick-row"><input type="checkbox" value="${s.id}" data-ex-student ${l && (l.studentIds || []).includes(s.id) ? 'checked' : ''}><span class="pick-name">${s.name}</span></label>`).join('');
  const [es, ee] = (l?.time || '19:00-20:30').split('-');
  const defStartDate = l?.date || todayLocal();
  const placeholderTitle = l?.title || `例如：${data.courses.find(c=>c.id===presetCourseId)?.name || '本班'} 额外加一节复习`;
  const repeatMode = l?.repeatMode || 'once';
  const exWeekdays = Array.isArray(l?.weekdays) ? l.weekdays : [];
  const exWeekdayPick = [1, 2, 3, 4, 5, 6, 0].map(d => {
    const checked = exWeekdays.includes(d) ? 'checked' : '';
    return `<label class="wd-chip"><input type="checkbox" value="${d}" data-ex-wd ${checked}><span>${WEEKDAY_NAMES[d]}</span></label>`;
  }).join('');
  const saveBtn = l ? `saveExtraLesson('${l.id}')` : 'saveExtraLesson()';
  openModal(l ? '编辑加课' : '加一节额外课', `
    <div class="field"><label>授课老师</label><div class="readonly-line">${teacherName(currentTeacherId)}（当前老师本人授课）</div></div>
    <div class="field"><label>所属班级（选已有班自动带出该班学生；也可不关联单独点名）</label>
      <select id="ex-course" onchange="syncExCourseStudents()">${courseOptions}</select>
    </div>
    <div class="field"><label>课程标题</label><input id="ex-name" value="${l?.title || ''}" placeholder="${placeholderTitle}" /></div>
    <div class="field"><label>补课说明（可选，例如：补 12/10 因停课取消的那节）</label><input id="ex-reason" value="${l?.extraReason || ''}" placeholder="说明这节是补哪次取消的课 / 为何额外加课" /></div>
    <div class="field"><label>关联被取消的原课（可选，便于追溯）</label>
      <select id="ex-source">${sourceLessonOptions(l?.sourceLessonId, l?.courseId)}</select>
    </div>
    <div class="field"><label>重复方式</label><select id="ex-repeatMode" onchange="toggleExRepeatMode()">
      <option value="once" ${repeatMode === 'once' ? 'selected' : ''}>单次（只上这一次）</option>
      <option value="weekly" ${repeatMode === 'weekly' ? 'selected' : ''}>每周</option>
    </select></div>
    <div class="field" id="ex-weekdaysBox" style="display:${repeatMode === 'weekly' ? 'block' : 'none'}"><label>上课星期（勾选本周固定上课的星期）</label><div class="wd-pick">${exWeekdayPick}</div></div>
    <div class="field"><label>${l ? '上课日期' : '首次上课日期'}</label><input id="ex-date" type="date" value="${defStartDate}" /></div>
    <div class="field"><label>上课时间（下拉选择，分钟每 5 分钟一档）</label>
      <div class="wheel-row"><span class="wheel-label">开始</span>${wheelTimeHtml('ex-start', es || '19:00')}<span class="wheel-label">至</span>${wheelTimeHtml('ex-end', ee || '20:30')}</div>
    </div>
    <div class="field" id="ex-endDateBox" style="display:${repeatMode === 'weekly' ? 'block' : 'none'}"><label>结课截止日期（重复到此日为止）</label><input id="ex-endDate" type="date" value="${l?.endDate || ''}" /></div>
    <div class="field"><label>教室</label><select id="ex-room">${roomOptions(l?.room || '')}</select></div>
    <div class="field"><label>本节学生（勾选参加本节的学生）</label>
      <div class="pick-toolbar"><input type="search" id="ex-student-search" placeholder="搜索学生姓名" oninput="filterPickList('ex')" /><button class="small-btn" type="button" onclick="openNewStudentModal('ex')">＋ 新建学生（插班生）</button></div>
      <div id="ex-students" class="pick-list">${existing}</div>
    </div>
    <button class="primary" onclick="${saveBtn}">${l ? '保存修改' : '保存（自动进课表并可签到点名）'}</button>`);
  toggleExRepeatMode();
  if (!l && presetCourseId) {
    $('#ex-course').value = presetCourseId;
    syncExCourseStudents();
  }
};
window.editExtraLesson = function(lessonId) {
  const l = data.lessons.find(x => x.id === lessonId);
  if (!l) return toast('加课不存在');
  openExtraLesson(l);
};
// 选已有班级时自动勾选该班学生（场景 A：本班学生加一节额外课时）
window.syncExCourseStudents = function() {
  const cid = $('#ex-course')?.value;
  const course = data.courses.find(c => c.id === cid);
  const members = course ? (course.students || []) : [];
  document.querySelectorAll('#ex-students input[data-ex-student]').forEach(cb => {
    cb.checked = members.includes(cb.value);
  });
};
window.saveExtraLesson = function(editLessonId) {
  const name = $('#ex-name').value.trim();
  const extraReason = $('#ex-reason').value.trim();
  const sourceLessonId = $('#ex-source')?.value || '';
  const courseId = $('#ex-course')?.value || '';
  const date = $('#ex-date').value;
  const start = readWheelTime('ex-start');
  const end = readWheelTime('ex-end');
  const repeatMode = $('#ex-repeatMode').value; // once | weekly
  const endDate = $('#ex-endDate')?.value || '';
  const weekdays = [...document.querySelectorAll('#ex-weekdaysBox input[data-ex-wd]:checked')].map(i => Number(i.value));
  const room = $('#ex-room').value.trim() || '教室1';
  if (!name || !date || !start || !end) return toast('请填写课程标题、首次上课日期和上课时间');
  if (start >= end) return toast('结束时间需晚于开始时间');
  const exNeedsEnd = repeatMode === 'weekly';
  if (exNeedsEnd && !weekdays.length) return toast('每周上课请至少勾选一个星期');
  if (exNeedsEnd && !endDate) return toast('每周上课请填写结课截止日期');
  if (exNeedsEnd && endDate < date) return toast('结课截止日期不能早于首次上课日期');
  const time = `${start}-${end}`;
  const picked = [...document.querySelectorAll('#ex-students input[data-ex-student]:checked')].map(i => i.value);
  const freshIds = [];
  const studentIds = [...picked];
  if (!studentIds.length) return toast('请至少勾选或新建一名学生');
  // 场景 B：中途插班生——若关联了班级，现场新建的学生归入该班正式名单
  const course = data.courses.find(c => c.id === courseId);
  if (course) {
    freshIds.forEach(sid => { if (!course.students.includes(sid)) course.students.push(sid); });
  }
  const teacherId = currentTeacherId;
  const editing = editLessonId ? data.lessons.find(x => x.id === editLessonId) : null;
  const oldGroupKey = editing?.groupKey || '';
  const groupKey = editing ? oldGroupKey : ('g' + Date.now()); // 编辑保留原组键，新增才生成新组键
  // 逐条冲突校验：老师/班级/学生/教室任一命中弹窗拦截；学生名单已强制勾选，校验学生
  const conflicts = checkScheduleConflicts(teacherId, date, time, courseId, editLessonId || null, studentIds, oldGroupKey, room, true);
  if (blockOnConflict(conflicts)) return;
  const repeat = repeatMode === 'weekly' ? 'weekly' : 'once';
  const base = {
    id: editing ? editing.id : ('l' + Date.now()), courseId, teacherId, title: name,
    date, time, room, status: 'scheduled', repeat, attendance: editing?.attendance || {},
    published: true, scheduled: true, kind: 'extra', studentIds, creatorId: currentTeacherId,
    repeatMode, endDate: exNeedsEnd ? endDate : '', weekdays: exNeedsEnd ? weekdays : [],
    totalSessions: null, isBase: true, groupKey,
    extraReason, sourceLessonId
  };
  // 编辑：先移除旧组全部节，再按新规则重建；新增：直接 push
  if (editing) {
    data.lessons = data.lessons.filter(x => x.groupKey !== oldGroupKey);
  }
  data.lessons.push(base);
  // 按规则铺开后续课次（首节已保存，后续按规则生成）：weekly（勾选星期）
  const extraRecurring = (rule, baseLesson) => {
    const out = [];
    const push = (d) => out.push({ ...baseLesson, id: 'l' + Date.now() + Math.floor(Math.random() * 100000), date: fmtDate(d), repeat: 'weekly', kind: 'extra', isBase: false, groupKey });
    if (rule.repeatMode === 'weekly') {
      const pick = new Set(rule.weekdays || []);
      if (!pick.size) return out;
      let d = parseDate(baseLesson.date); d.setDate(d.getDate() + 1);
      const end = rule.endDate ? parseDate(rule.endDate) : null;
      while (!end || d <= end) { if (pick.has(d.getDay())) push(d); d.setDate(d.getDate() + 1); }
    }
    return out;
  };
  extraRecurring({ repeatMode, endDate, weekdays }, base).forEach(l => data.lessons.push(l));
  // 项6：反向追溯——在被取消的原课上记录「已被哪节补课替代」；编辑时先清掉旧关联再写新关联
  data.lessons.forEach(l => { if (l.supplementedBy === base.id) delete l.supplementedBy; });
  if (sourceLessonId) {
    const src = data.lessons.find(x => x.id === sourceLessonId);
    if (src) src.supplementedBy = base.id;
  }
  saveData(data); closeModal(); render(); toast(editing ? '加课已修改' : '额外课已添加，已进入我的课表并可签到点名');
};

// 重置数据：只清空当前登录老师本人的班级、课次、考勤与通知，其他老师的数据保留。
// 先弹确认提醒，再走验证码校验（无真实短信通道，验证码以弹窗本地模拟下发）
let resetSmsCode = '';
window.confirmResetDemo = function() {
  resetSmsCode = String(Math.floor(100000 + Math.random() * 900000));
  const t = data.teachers.find(x => x.id === currentTeacherId);
  const phoneLine = t?.phone ? `（已发送至 ${t.phone}）` : '';
  openModal('确认重置本人数据', `
    <div class="field" style="color:#c0392b;font-weight:600">⚠ 此操作将清空你本人的班级、课次、考勤与上课通知，其他老师的数据会保留，且不可恢复。${phoneLine}</div>
    <div class="field"><label>短信验证码（本地模拟下发）</label><div class="stat-note" style="margin-bottom:8px">本次验证码：<strong style="font-size:18px;letter-spacing:2px">${resetSmsCode}</strong></div><input id="resetSmsInput" type="text" inputmode="numeric" maxlength="6" placeholder="请输入 6 位验证码" autocomplete="off" /></div>
    <div class="mini-actions"><button class="primary" onclick="doResetDemo()">确认重置</button><button class="ghost" data-close>取消</button></div>`);
  const inp = $('#resetSmsInput');
  setTimeout(() => { inp?.focus(); }, 60);
  inp?.addEventListener('keydown', e => { if (e.key === 'Enter') doResetDemo(); });
};
window.doResetDemo = function() {
  const val = ($('#resetSmsInput')?.value || '').trim();
  if (val !== resetSmsCode) { toast('验证码不正确，请重试'); return; }
  const me = currentTeacherId;
  // 本人名下的班级
  const myCourseIds = new Set(data.courses.filter(c => c.teacherId === me).map(c => c.id));
  // 删除本人班级
  data.courses = data.courses.filter(c => c.teacherId !== me);
  // 删除本人授课/本人创建的课次，以及本人班级下的所有课次（上课通知按课表实时生成，删课次即消失）
  data.lessons = data.lessons.filter(l => !isMineLesson(l, me));
  // 只被本人班级/课次引用的学生一并删除；仍被其他老师引用的学生保留
  const usedByOthers = new Set();
  data.courses.forEach(c => (c.students || []).forEach(sid => usedByOthers.add(sid)));
  data.lessons.forEach(l => (l.studentIds || []).forEach(sid => usedByOthers.add(sid)));
  data.students = data.students.filter(s => usedByOthers.has(s.id));
  saveData(data);
  // 本人已被清空，退出到登录层
  loggedIn = false; currentTeacherId = ''; saveLogin();
  closeModal(); $('#appShell').style.display = 'none'; $('#loginScreen').style.display = 'flex'; renderLogin();
  toast('本人数据已重置，其他老师数据已保留');
};
$('#resetDemo').addEventListener('click', () => {
  if (!confirm('确定要重置本人数据吗？\n\n将清空你本人的班级、课次、考勤与上课通知，其他老师的数据会保留，且不可恢复。')) return;
  window.confirmResetDemo();
});

// 手动刷新同步：先把本机未上云的改动推上去，再拉云端最新合并进界面
$('#refreshCloud')?.addEventListener('click', async () => {
  if (!sbReady) return toast('云端未连接，无法刷新');
  setSyncBadge('syncing', '同步中…');
  // 先把当前本机数据推上云（内部会先拉云端合并，避免覆盖他人改动）
  await pushCloud(JSON.stringify(data));
  // 再拉云端最新，合并并刷新界面
  await pullCloud();
  toast('已刷新到云端最新');
});

// ===== 手机端「更多操作」弹出菜单：把刷新同步/重置数据/退出登录收进 ⋮ 菜单，省出每页占位 =====
const moreMenu = document.getElementById('moreMenu');
const moreMenuBtn = document.getElementById('moreMenuBtn');
function openMoreMenu() {
  if (!moreMenu) return;
  moreMenu.classList.add('show');
  moreMenu.setAttribute('aria-hidden', 'false');
  moreMenuBtn?.setAttribute('aria-expanded', 'true');
}
function closeMoreMenu() {
  if (!moreMenu) return;
  moreMenu.classList.remove('show');
  moreMenu.setAttribute('aria-hidden', 'true');
  moreMenuBtn?.setAttribute('aria-expanded', 'false');
}
if (moreMenuBtn && moreMenu) {
  moreMenuBtn.addEventListener('click', (e) => { e.stopPropagation(); moreMenu.classList.contains('show') ? closeMoreMenu() : openMoreMenu(); });
  moreMenu.addEventListener('click', (e) => {
    if (e.target.closest('[data-more-close]')) { closeMoreMenu(); return; }
    const act = e.target.closest('[data-more-action]')?.dataset.moreAction;
    if (!act) return;
    closeMoreMenu();
    // 转发到原有按钮的同一批点击事件，行为完全一致
    setTimeout(() => {
      if (act === 'refresh') $('#refreshCloud')?.click();
      else if (act === 'reset') $('#resetDemo')?.click();
      else if (act === 'logout') $('#switchTeacher')?.click();
    }, 120);
  });
}

// 共享口令门按钮与回车
$('#gateEnter')?.addEventListener('click', submitGate);
$('#gatePasscode')?.addEventListener('keydown', e => { if (e.key === 'Enter') submitGate(); });

// 启动：纯云端模式，先连云端拉取最新（云端为唯一权威），再尝试恢复上次选择的老师；未选则停在登录层
(function init() {
  // 纯云端：启动即清除旧版残留的本地业务缓存，本机不留任何业务数据，避免旧副本回灌覆盖。
  try { localStorage.removeItem(STORAGE_KEY); localStorage.removeItem(OFFLINE_QUEUE_KEY); } catch (e) {}
  initCloud();
  // 纯云端：不读本地业务快照，data 从空 seed 起步，等 pullCloud 用云端数据填充。
  // 此时不能用空 data 判断老师，先把 saved 老师 id 暂存，pullCloud 拿到云端后再核对并自动进入。
  let saved = '';
  try { saved = localStorage.getItem(LOGIN_KEY) || ''; } catch (e) {}
  pendingRestoreTeacher = saved || '';
  currentTeacherId = '';
  loggedIn = false;
  renderLogin();
  // 云端拉取完成后，若云端更新则自动刷新界面
  pullCloud();
  // 纯云端：不暂存断网改动，无需离线补传；联网后由用户重新保存或点「刷新同步」
  // 注册 Service Worker，支持添加到主屏幕后 standalone 打开外壳（仅外壳，业务数据仍需联网）
  if (typeof navigator !== 'undefined' && 'serviceWorker' in navigator && location.protocol.startsWith('http')) {
    navigator.serviceWorker.register('sw.js').catch(() => {});
  }
})();
