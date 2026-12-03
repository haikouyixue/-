/* ============================================================
   海口易学 · 手机端模块 mobile-mod-home.js
   范围：今日 dashboard、点名 attendance、我的学生、上课通知、
   上课数据台账、老师目录、学生目录、Excel 导入、导出页、防重复开关。
   判定/字段/操作逻辑逐行对照桌面端 app.js，禁止臆造字段。
   基础层（mobile.js）已提供云端/合并/去重/判定/登录/sheet/导出，本文件不重复定义。
   ============================================================ */

// ===== 本地小工具（基础层未提供，照搬 app.js 1385-1388）=====
function wdLabel(dateStr) {
  const d = new Date((dateStr || '') + 'T00:00:00');
  return ['周日', '周一', '周二', '周三', '周四', '周五', '周六'][d.getDay()] || '';
}
// 课次时间转分钟数，用于排序（照搬 app.js 2016）
function startMin(t) { const m = (t || '').match(/(\d{1,2}):(\d{2})/); return m ? +m[1] * 60 + +m[2] : 99999; }

// ===== 视图标题/日期集合/翻页（照搬 app.js 1092-1113）=====
function homePageTitle() {
  if (pageView === 'week') return weekLabel(pageWeekOffset);
  if (pageView === 'month') { const [y, m] = pageMonthCursor.split('-').map(Number); return `${y}年${m}月`; }
  return `${pageYearCursor} 年`;
}
function homePageDateSet() {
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

// ===== 周/月/年分段 + 翻页导航（照搬 app.js 1076-1123）=====
function homeViewTabsHtml() {
  return `<div class="seg">
    <button class="${pageView === 'week' ? 'active' : ''}" onclick="setPageView('week')">周</button>
    <button class="${pageView === 'month' ? 'active' : ''}" onclick="setPageView('month')">月</button>
    <button class="${pageView === 'year' ? 'active' : ''}" onclick="setPageView('year')">年</button>
  </div>`;
}
function homeNavHtml() {
  if (pageView === 'week') {
    return `<div class="nav-bar">
      <button onclick="pageShiftWeek(-1)">‹ 上一周</button>
      ${pageWeekOffset !== 0 ? '<button onclick="pageBackThisWeek()">回到本周</button>' : '<span></span>'}
      <button onclick="pageShiftWeek(1)">下周 ›</button>
    </div>`;
  }
  if (pageView === 'month') {
    return `<div class="nav-bar">
      <button onclick="pageShiftMonth(-1)">‹ 上月</button>
      <span class="nav-label">${homePageTitle()}</span>
      <button onclick="pageShiftMonth(1)">下月 ›</button>
    </div>`;
  }
  return `<div class="nav-bar">
    <button onclick="pageShiftYear(-1)">‹ 上一年</button>
    <span class="nav-label">${homePageTitle()}</span>
    <button onclick="pageShiftYear(1)">下一年 ›</button>
  </div>`;
}
function setPageView(v) { pageView = v; render(); }
function pageShiftWeek(delta) { pageWeekOffset += delta; render(); }
function pageBackThisWeek() { pageWeekOffset = 0; render(); }
function pageShiftMonth(delta) {
  let [y, m] = pageMonthCursor.split('-').map(Number);
  const d = new Date(y, m - 1 + delta, 1);
  pageMonthCursor = `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}`;
  render();
}
function pageShiftYear(delta) { pageYearCursor += delta; render(); }

// 从今日卡进入目录页：路由要求 currentTab='mine' 才走二级页
function goHomePage(name) { currentTab = 'mine'; openPage(name); }

/* ============================================================
   A. M.views.dashboard（今日 Tab，对照 app.js 1198-1300）
   ============================================================ */
M.views.dashboard = function () {
  const today = todayLocal();
  // 首页只展示已同步（发布）到首页、未取消的课次（app.js 1203）
  const published = data.lessons.filter(l => l.published && isVisibleLesson(l));
  const inRange = homePageDateSet();
  const rangeLessons = published.filter(l => inRange.has(l.date))
    .sort((a, b) => a.date.localeCompare(b.date) || a.time.localeCompare(b.time));
  // 本人已排课但未上首页的节数（app.js 1207）
  const pendingCount = data.lessons.filter(l => l.scheduled && !l.published && isMineLesson(l)).length;
  // 待点名提示：当前视图范围内本人待点名节数
  const pendingAttCount = data.lessons.filter(l => inRange.has(l.date) && isVisibleLesson(l) && isMineLesson(l) && l.scheduled && l.status !== 'completed').length;
  const guardOn = getDedupGuard();

  // 按日期分组
  const byDate = {};
  rangeLessons.forEach(l => { (byDate[l.date] = byDate[l.date] || []).push(l); });

  let lessonStream = '';
  if (pageView === 'year') {
    // 年视图：按月份出卡片（app.js 1182-1196 手机卡片版）
    const months = [];
    for (let m = 1; m <= 12; m++) {
      const prefix = `${pageYearCursor}-${String(m).padStart(2, '0')}`;
      const list = rangeLessons.filter(l => l.date.startsWith(prefix));
      months.push({ m, list });
    }
    lessonStream = months.map(({ m, list }) => {
      const rows = list.map(l => dashboardLessonRow(l)).join('');
      return `<div class="day-card">
        <div class="day-head"><span class="d-title">${m} 月</span><span class="badge blue">${list.length} 节</span></div>
        ${rows || '<div class="empty" style="padding:16px 0">本月无课</div>'}
      </div>`;
    }).join('');
  } else {
    // 周视图：7 天日卡；月视图：当月有课的日卡
    const dates = pageView === 'week' ? weekDates(pageWeekOffset) : [...inRange].sort();
    lessonStream = dates.map(date => {
      const list = (byDate[date] || []).slice().sort((a, b) => a.time.localeCompare(b.time));
      const isToday = date === today;
      if (!list.length && pageView === 'month') return '';
      return `<div class="day-card">
        <div class="day-head">
          <span class="d-title">${Number(date.slice(8))} 日 ${wdLabel(date)}</span>
          ${isToday ? '<span class="d-today">今天</span>' : ''}
        </div>
        ${list.map(l => dashboardLessonRow(l)).join('') || '<div class="empty" style="padding:12px 0">当天无课</div>'}
      </div>`;
    }).join('');
  }

  const content = document.getElementById('content');
  content.innerHTML = `
    <div class="btn-row" style="margin:10px 0">
      <button class="card" style="flex:1;text-align:left" onclick="goHomePage('teacherDirectory')">
        <div class="card-sub">在册老师</div>
        <div class="card-title">${data.teachers.filter(t => !t.archived).length}</div>
        <div class="card-sub">点击查看老师信息与联系方式</div>
      </button>
      <button class="card" style="flex:1;text-align:left" onclick="goHomePage('studentDirectory')">
        <div class="card-sub">在读学生</div>
        <div class="card-title">${data.students.filter(s => !s.archived).length}</div>
        <div class="card-sub">点击查看学生、家长与备注</div>
      </button>
    </div>

    <div class="card">
      <div class="card-head">
        <div class="card-title">${homePageTitle()}</div>
        ${pendingAttCount ? `<span class="badge orange">${pendingAttCount} 节待点名</span>` : '<span class="badge green">无待点名</span>'}
      </div>
      ${homeViewTabsHtml()}
      ${homeNavHtml()}
      <div class="btn-row" style="margin:10px 0">
        ${pendingCount ? `<button class="primary" onclick="if(window.publishAllScheduled)publishAllScheduled()">⇪ 全部同步到首页（${pendingCount}）</button>` : ''}
      </div>
      <label class="row-item" style="border-bottom:none;padding:6px 0">
        <span class="row-main">排课防重复</span>
        <input type="checkbox" id="dedupGuardToggle" ${guardOn ? 'checked' : ''} style="width:20px;height:20px" />
      </label>
      <div class="hint">开启后：同老师同班同日期同时段重复排课、同名班级重复建档、不同老师同一学生同时段重复排课都会拦截提示。</div>
      ${lessonStream}
    </div>

    ${studentWeekPanel(pageView === 'week' ? weekDates(pageWeekOffset) : [...inRange], null)}`;

  // 防重复开关：只存 localStorage，不上云（照搬 app.js 1235）
  document.getElementById('dedupGuardToggle')?.addEventListener('change', e => {
    setDedupGuard(e.target.checked);
    toast(e.target.checked ? '排课防重复已开启' : '排课防重复已关闭');
    render();
  });
  // 课块点击 → 详情 sheet
  content.querySelectorAll('[data-lesson-id]').forEach(el => {
    el.addEventListener('click', () => dashboardDetailSheet(el.dataset.lessonId));
  });
  // 学生姓名实时过滤
  document.getElementById('stuWeekSearch')?.addEventListener('input', e => {
    const kw = e.target.value.trim().toLowerCase();
    document.querySelectorAll('[data-stu-name]').forEach(row => {
      row.style.display = (!kw || (row.dataset.stuName || '').toLowerCase().includes(kw)) ? '' : 'none';
    });
  });
};

// 单节课块行（手机纵向卡片流）
function dashboardLessonRow(l) {
  const sub = `${l.room || '未填教室'}｜${teacherName(l.teacherId)}`;
  const done = l.status === 'completed';
  return `<div class="lesson-row" data-lesson-id="${l.id}" role="button">
    <div class="l-time">${l.time}</div>
    <div class="l-body">
      <div class="row-title">${lessonDisplayName(l)}${done ? ' · 已上' : ''}</div>
      <div class="row-sub">${sub}</div>
    </div>
  </div>`;
}

// 课块详情 sheet：单节同步到首页 / 撤回首页（对照 app.js 1025-1075、1848-1859）
function dashboardDetailSheet(lessonId) {
  const l = data.lessons.find(x => x.id === lessonId);
  if (!l) return;
  const reason = l.leaveReason || '';
  openSheet('课节详情', `
    <div class="field"><label>课程</label><div class="row-title">${lessonDisplayName(l)}</div></div>
    <div class="field"><label>时间 / 教室</label><div class="row-sub">${l.date} ${wdLabel(l.date)} ${l.time}${l.room ? '｜' + l.room : ''}</div></div>
    <div class="field"><label>授课老师</label><div class="row-sub">${teacherName(l.teacherId)}</div></div>
    <div class="field"><label>学生</label><div class="row-sub">${lessonStudentIds(l).map(studentName).join('、') || '未分配'}</div></div>
    <div class="field"><label>状态</label><div>${lessonStatusBadge(l.status)} ${l.published ? '<span class="badge blue">已上首页</span>' : '<span class="badge gray">未上首页</span>'}</div></div>
    <div class="btn-row">
      ${l.published
        ? `<button class="ghost" onclick="if(window.unsyncLesson)unsyncLesson('${l.id}')">撤回首页</button>`
        : `<button class="primary" onclick="if(window.publishLesson)publishLesson('${l.id}')">同步到首页</button>`}
      <button class="ghost" data-close>关闭</button>
    </div>`);
}

// 本周学生上课情况（照搬 app.js 1241-1285，手机纵向卡片版）
// scopeTeacherId 为 null 表示首页看全部老师；传当前老师 id 表示只看本人学生
function studentWeekPanel(dates, scopeTeacherId) {
  const lessons = data.lessons
    .filter(l => dates.includes(l.date) && l.scheduled && (!scopeTeacherId || l.teacherId === scopeTeacherId))
    .sort((a, b) => a.date.localeCompare(b.date) || a.time.localeCompare(b.time));
  const rows = [];
  lessons.forEach(l => {
    const courseNameText = lessonDisplayName(l);
    lessonStudentIds(l).forEach(sid => {
      const st = data.students.find(x => x.id === sid);
      rows.push({ sid, name: st?.name || '未命名学生', date: l.date, time: l.time, weekday: wdLabel(l.date), subject: courseNameText, course: courseNameText });
    });
  });
  // 按学生分组；同学同班同时段周期重复合并为「每周X」（app.js 1257-1274）
  const byStudent = {};
  rows.forEach(r => { (byStudent[r.sid] = byStudent[r.sid] || []).push(r); });
  const tableRows = [];
  Object.keys(byStudent).forEach(sid => {
    const items = byStudent[sid].sort((a, b) => a.date.localeCompare(b.date) || a.time.localeCompare(b.time));
    const name = items[0].name;
    const groups = {};
    items.forEach(r => { const key = `${r.subject}｜${r.course}｜${r.time}`; (groups[key] = groups[key] || []).push(r); });
    Object.values(groups).forEach(g => {
      const first = g[0];
      const repeat = g.length > 1 ? '每周' + shortDayName(first.weekday) : first.weekday;
      tableRows.push({ name, course: first.course, weekday: repeat, time: first.time });
    });
  });
  tableRows.sort((a, b) => a.name.localeCompare(b.name, 'zh') || a.weekday.localeCompare(b.weekday, 'zh') || a.time.localeCompare(b.time));

  const cards = tableRows.map(r => `
    <div class="row-item" data-stu-name="${r.name}">
      <div class="row-main">
        <div class="row-title">${r.name}</div>
        <div class="row-sub">${r.course}｜${r.weekday} ${r.time}</div>
      </div>
    </div>`).join('');

  return `<div class="card">
    <div class="card-head">
      <div class="card-title">本周学生上课情况</div>
      <span class="badge blue">${Object.keys(byStudent).length} 名学生</span>
    </div>
    <div class="field" style="margin-top:10px"><input class="search-box" id="stuWeekSearch" placeholder="输入学生姓名筛选" /></div>
    ${cards || '<div class="empty">本周暂无已排课学生</div>'}
  </div>`;
}

/* ============================================================
   B. M.views.attendance（点名 Tab，对照 app.js 1937-1971、2227-2315）
   ============================================================ */
M.views.attendance = function () {
  const inRange = homePageDateSet();
  // 本人可见课次，按当前周/月/年视图范围过滤（app.js 1940）
  const mine = data.lessons.filter(l => isVisibleLesson(l)).filter(l => isMineLesson(l))
    .filter(l => inRange.has(l.date)).sort((a, b) => a.date.localeCompare(b.date) || a.time.localeCompare(b.time));
  // 待点名：已排课落定且未完成；已点名：completed（app.js 1943-1944）
  const pending = mine.filter(l => l.status !== 'completed' && l.scheduled);
  const done = mine.filter(l => l.status === 'completed');

  let html = `<div class="card">
    <div class="card-sub" style="margin-bottom:10px">上课自动累计课时，不扣课时；点错可点编辑修改。</div>
    <div class="btn-row"><button class="ghost" onclick="if(window.exportAttendanceCsv)exportAttendanceCsv()">⬇ 导出 Excel</button></div>
    ${homeViewTabsHtml()}
    ${homeNavHtml()}
    <div class="seg">
      <button class="${attendanceTab === 'pending' ? 'active' : ''}" onclick="setAttendanceTab('pending')">待点名（${pending.length}）</button>
      <button class="${attendanceTab === 'done' ? 'active' : ''}" onclick="setAttendanceTab('done')">已点名（${done.length}）</button>
    </div>`;

  if (attendanceTab === 'pending') {
    html += pending.map(l => {
      const stuNames = lessonStudentIds(l).map(studentName).join('、') || '未分配';
      return `<div class="card" style="margin:10px 0 0">
        <div class="card-head">
          <div class="row-main">
            <div class="card-title">${lessonDisplayName(l)}</div>
            <div class="card-sub">${l.date} ${wdLabel(l.date)} ${l.time}${l.room ? '｜' + l.room : ''}</div>
          </div>
          ${lessonStatusBadge(l.status)}
        </div>
        <div class="row-sub" style="margin-top:8px">学生：${stuNames}</div>
        <div class="card-actions">
          <button class="primary" onclick="openAttendance('${l.id}')">签到点名</button>
          <button class="ghost" onclick="if(window.openRescheduleLesson)openRescheduleLesson('${l.id}')">本节调课</button>
          <button class="danger-ghost" onclick="if(window.skipLesson)skipLesson('${l.id}')">本节停课</button>
        </div>
      </div>`;
    }).join('') || '<div class="empty">暂无待点名课程</div>';
  } else {
    html += done.map(l => {
      const rows = rosterForLesson(l).map(sid => {
        const s = data.students.find(x => x.id === sid);
        const reason = l.attendance?.[sid] === 'leave' && l.leaveReason?.[sid] ? ` <span class="row-sub">（${l.leaveReason[sid]}）</span>` : '';
        return `<div class="row-item" style="padding:8px 0">
          <div class="row-main row-title">${s?.name || '未命名学生'}</div>
          ${statusBadgeHtml(l.attendance?.[sid])}${reason}
        </div>`;
      }).join('');
      return `<div class="card" style="margin:10px 0 0">
        <div class="card-head">
          <div class="row-main">
            <div class="card-title">${lessonDisplayName(l)}</div>
            <div class="card-sub">${l.date} ${wdLabel(l.date)} ${l.time}</div>
          </div>
          <span class="badge green">完成</span>
        </div>
        <div style="margin-top:8px">${rows || '<div class="row-sub">无考勤记录</div>'}</div>
        <div class="card-actions"><button class="primary" onclick="openAttendance('${l.id}')">编辑</button></div>
      </div>`;
    }).join('') || '<div class="empty">暂无已点名课程</div>';
  }
  html += '</div>';
  document.getElementById('content').innerHTML = html;
};

function setAttendanceTab(t) { attendanceTab = t; render(); }

// 点名 sheet（照搬 app.js 2227-2244，手机大按钮版）
function openAttendance(lessonId) {
  const lesson = data.lessons.find(l => l.id === lessonId);
  if (!lesson) return toast('课次不存在');
  const rows = rosterForLesson(lesson).map(sid => {
    const student = data.students.find(s => s.id === sid);
    const current = lesson.attendance[sid] || 'present';
    const reason = (lesson.leaveReason && lesson.leaveReason[sid]) || '';
    const active = v => current === v ? 'soft-btn' : 'ghost';
    return `<div class="field">
      <label>${student?.name || '未命名学生'}（已累计 ${student?.attended || 0} 课时）</label>
      <div class="btn-row">
        <button type="button" class="${active('present')}" data-mark="${sid}" data-val="present" onclick="markAtt(this)">✅ 上课</button>
        <button type="button" class="${active('leave')}" data-mark="${sid}" data-val="leave" onclick="markAtt(this)">➖ 请假</button>
      </div>
      <input class="att-leave-reason" data-leave-reason="${sid}" placeholder="请假理由（选填，如：生病、家里有事）" value="${reason}" style="display:${current === 'leave' ? 'block' : 'none'};margin-top:6px" />
      <select data-student="${sid}" style="display:none">
        <option value="" ${current === '' ? 'selected' : ''}>未点名</option>
        <option value="present" ${current === 'present' ? 'selected' : ''}>上课</option>
        <option value="leave" ${current === 'leave' ? 'selected' : ''}>请假</option>
      </select>
    </div>`;
  }).join('');
  const btnText = lesson.status === 'completed' ? '保存修改' : '确认并累计课时';
  openSheet('签到点名', `${rows}
    <div class="field">
      <label>补录新学生（把新来的学生加进本次课程）</label>
      <div id="attNewStudents"></div>
      <button class="ghost" type="button" onclick="addAttNewStudentRow()">＋ 补录新学生</button>
    </div>
    <button class="primary btn-block" onclick="submitAttendance('${lessonId}')">${btnText}</button>`);
}

// 大按钮勾选：同步到隐藏 select，控制请假理由显隐
function markAtt(btn) {
  const row = btn.closest('.field');
  const val = btn.dataset.val;
  const sel = row.querySelector('[data-student]');
  if (sel) sel.value = val;
  row.querySelectorAll('[data-mark]').forEach(b => { b.classList.remove('soft-btn', 'danger-ghost'); b.classList.add('ghost'); });
  btn.classList.remove('ghost');
  btn.classList.add(val === 'present' ? 'soft-btn' : 'danger-ghost');
  const reason = row.querySelector('.att-leave-reason');
  if (reason) reason.style.display = val === 'leave' ? 'block' : 'none';
}

function toggleLeaveReason(sel) {
  const box = sel.parentElement.querySelector('.att-leave-reason');
  if (box) box.style.display = sel.value === 'leave' ? 'block' : 'none';
}

// 补录新学生一行（照搬 app.js 2251-2257）
function addAttNewStudentRow() {
  const box = document.getElementById('attNewStudents');
  const row = document.createElement('div');
  row.className = 'field';
  row.innerHTML = `<label>新学生姓名</label>
    <input class="att-new-student-name" placeholder="例如：张子涵" />
    <select class="att-new-status" onchange="toggleLeaveReason(this)">
      <option value="present">上课</option>
      <option value="leave">请假</option>
      <option value="">未点名（清空选择）</option>
    </select>
    <input class="att-leave-reason" placeholder="请假理由（选填）" style="display:none;margin-top:6px" />`;
  box.appendChild(row);
}

// 提交点名（照搬 app.js 2259-2315：先回滚旧课时再累加；清空回退待点名；补录新学生）
function submitAttendance(lessonId) {
  const lesson = data.lessons.find(l => l.id === lessonId);
  if (!lesson) return toast('课次不存在');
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
  // 先回滚本节旧考勤对累计课时的影响，再按本次新值累加，避免重复编辑重复计数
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
  // 仍有点名结果 → completed；全部清空 → 回退待点名（app.js 2308-2312）
  const anyMarked = lessonStudentIds(lesson).some(sid => {
    const st = lesson.attendance[sid];
    return st === 'present' || st === 'leave';
  });
  lesson.status = anyMarked ? 'completed' : 'scheduled';
  saveData(data);
  closeSheet();
  render();
  toast(anyMarked ? '点名完成，考勤已记入台账' : '已清空点名，本节回到待点名状态');
}

/* ============================================================
   C. M.pages.myStudents（对照 app.js 1980-2071）
   ============================================================ */
// 我的学生聚合（逐字移植 app.js 1980-2025）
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
        a.entries.push({ kind: 'extra', name: l.title || '加课', weekday: wdLabel(l.date), time: l.time, present: p, leave: lv });
      } else {
        const e = a.entries.find(x => x.kind === 'course' && x.name === courseName(l.courseId));
        if (e) { e.present += p; e.leave += lv; if (!e.weekday) e.weekday = wdLabel(l.date); if (!e.time) e.time = l.time; }
      }
    });
  });
  const rows = Object.values(agg);
  rows.forEach(r => r.entries.sort((a, b) => startMin(a.time) - startMin(b.time)));
  rows.sort((a, b) => {
    const ka = Math.min(...a.entries.map(e => startMin(e.time)));
    const kb = Math.min(...b.entries.map(e => startMin(e.time)));
    return ka - kb || a.name.localeCompare(b.name, 'zh');
  });
  return rows;
}

// 我的学生页导出（逐字移植 app.js 2028-2038）
function exportMyStudentsCsv() {
  const rows = buildMyStudentsAgg();
  if (rows.length === 0) return toast('暂无学生可导出');
  const body = [['序号', '学生姓名', '课程（班级）', '星期', '上课时间', '累计上课次数', '请假次数']];
  let seq = 0;
  rows.forEach(r => {
    if (!r.entries.length) { seq += 1; body.push([seq, r.name, '未排课', '', '', r.present, r.leave]); }
    r.entries.forEach(e => { seq += 1; body.push([seq, r.name, e.name, e.weekday || '未排课', e.time || '—', e.present, e.leave]); });
  });
  downloadCsv(`我的学生_${teacherName(currentTeacherId)}.csv`, body[0], body.slice(1));
}

M.pages.myStudents = function () {
  const rows = buildMyStudentsAgg();
  const cards = rows.map(r => {
    const entries = r.entries.length ? r.entries : [{ kind: 'course', name: '未排课', weekday: '', time: '', present: r.present, leave: r.leave }];
    const entryHtml = entries.map(e => `
      <div class="row-item" style="padding:10px 0">
        <div class="row-main">
          <div class="row-title">${e.kind === 'extra' ? `<span class="badge orange">加课</span> ${e.name}` : e.name}</div>
          <div class="row-sub">${e.weekday || '未排课'}${e.time ? '｜' + e.time : ''}</div>
        </div>
        <span class="badge green">${e.present} 次</span>
        <span class="badge orange">${e.leave} 次</span>
      </div>`).join('');
    return `<div class="card" data-name="${r.name}">
      <div class="card-head">
        <div class="card-title">${r.name}</div>
        <div class="chip-row"><span class="badge green">上课 ${r.present}</span><span class="badge orange">请假 ${r.leave}</span></div>
      </div>
      ${entryHtml}
    </div>`;
  }).join('');

  document.getElementById('content').innerHTML = `
    <div class="card">
      <div class="card-head"><div class="card-title">我的学生</div>
        <button class="ghost" onclick="exportMyStudentsCsv()">⬇ 导出 Excel</button></div>
      <div class="field" style="margin-top:10px"><input class="search-box" id="myStudentSearch" placeholder="输入学生姓名筛选" /></div>
    </div>
    ${cards || '<div class="empty">暂无学生，可在我的班级录入学生</div>'}
    <p class="hint">上课次数、请假次数来自签到点名记录；加课单独成行。</p>`;

  document.getElementById('myStudentSearch')?.addEventListener('input', e => {
    const kw = e.target.value.trim().toLowerCase();
    document.querySelectorAll('[data-name]').forEach(card => {
      card.style.display = (!kw || (card.dataset.name || '').toLowerCase().includes(kw)) ? '' : 'none';
    });
  });
};

/* ============================================================
   D. M.pages.notifications（上课通知，对照 app.js 1339-1382）
   ============================================================ */
M.pages.notifications = function () {
  const now = new Date();
  const today = todayLocal();
  const nowHM = now.toTimeString().slice(0, 5);
  const inRange = homePageDateSet();
  // 只显示本人课次（本人授课 / 本人创建 / 本人班级），不显示其它老师（app.js 1347）
  const items = data.lessons.filter(l => inRange.has(l.date) && isVisibleLesson(l) && isMineLesson(l))
    .slice().sort((a, b) => (a.date + a.time).localeCompare(b.date + b.time));
  const rows = items.map(l => {
    const studentNames = lessonStudentIds(l).map(studentName).join('、') || '未分配';
    const endHM = l.time.split('-')[1];
    const isToday = l.date === today;
    const isPast = l.date < today || (isToday && endHM < nowHM);
    const state = isPast ? 'past' : isToday ? 'today' : 'upcoming';
    return { lesson: l, studentNames, state };
  });
  const todayList = rows.filter(r => r.state === 'today');
  const upcomingList = rows.filter(r => r.state === 'upcoming');
  const pastList = rows.filter(r => r.state === 'past');
  const activeList = noticeTab === 'upcoming' ? upcomingList : noticeTab === 'past' ? pastList : todayList;
  const activeEmpty = noticeTab === 'upcoming' ? '暂无待上课程' : noticeTab === 'past' ? '暂无已上课程' : '今天暂无课程';

  const renderItem = r => {
    const badge = r.state === 'today' ? '<span class="badge green">今天上课</span>'
      : r.state === 'upcoming' ? '<span class="badge blue">未上课</span>' : '<span class="badge gray">已上课</span>';
    return `<div class="card">
      <div class="card-head"><div class="card-title">${r.lesson.title}</div>${badge}</div>
      <div class="card-sub" style="margin-top:6px">${r.lesson.date} ${wdLabel(r.lesson.date)} ${r.lesson.time}｜${r.lesson.room || '未填教室'}</div>
      <div class="card-sub">学生：${r.studentNames}</div>
    </div>`;
  };

  document.getElementById('content').innerHTML = `<div class="card">
    <div class="card-sub" style="margin-bottom:10px">按每位老师的课表时间自动生成，无需手动新建。</div>
    ${homeViewTabsHtml()}
    ${homeNavHtml()}
    <div class="seg">
      <button class="${noticeTab === 'today' ? 'active' : ''}" onclick="setNoticeTab('today')">今天（${todayList.length}）</button>
      <button class="${noticeTab === 'upcoming' ? 'active' : ''}" onclick="setNoticeTab('upcoming')">未上（${upcomingList.length}）</button>
      <button class="${noticeTab === 'past' ? 'active' : ''}" onclick="setNoticeTab('past')">已上（${pastList.length}）</button>
    </div>
    <div style="margin-top:8px">${activeList.map(renderItem).join('') || `<div class="empty">${activeEmpty}</div>`}</div>
  </div>`;
};

function setNoticeTab(t) { noticeTab = t; render(); }

/* ============================================================
   E. M.pages.data（上课数据台账，对照 app.js 2073-2219）
   ============================================================ */
M.pages.data = function () {
  const myCourses = data.courses.filter(c => c.teacherId === currentTeacherId).sort(byCourseOrder);
  // 本老师名下全部学生：当前班学生 ∪ 历史考勤出现过的学生（退出学生仍可查历史）（app.js 2076-2081）
  const allMyStudentIds = new Set();
  myCourses.forEach(c => (c.students || []).forEach(sid => allMyStudentIds.add(sid)));
  data.lessons.forEach(l => {
    if (l.teacherId !== currentTeacherId) return;
    Object.keys(l.attendance || {}).forEach(sid => allMyStudentIds.add(sid));
  });

  const courseOptions = ['<option value="">选择班级</option>']
    .concat(myCourses.map(c => `<option value="${c.id}" ${c.id === ledgerCourseId ? 'selected' : ''}>${c.name}</option>`)).join('');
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
    })).join('');
  const rangeOpts = [['all', '全部时间'], ['week', '本周'], ['month', '本月'], ['year', '本年'], ['custom', '自定义区间']]
    .map(([v, t]) => `<option value="${v}" ${ledgerRange === v ? 'selected' : ''}>${t}</option>`).join('');

  let body = '';
  if (!myCourses.length && !allMyStudentIds.size) {
    body = '<div class="empty">当前老师还没有分配班级或学生</div>';
  } else if (ledgerMode === 'course') {
    body = renderLedgerByCourseLocal(myCourses);
  } else {
    body = renderLedgerByStudentLocal();
  }

  document.getElementById('content').innerHTML = `<div class="card">
    <div class="seg">
      <button class="${ledgerMode === 'course' ? 'active' : ''}" onclick="setLedgerMode('course')">按班级</button>
      <button class="${ledgerMode === 'student' ? 'active' : ''}" onclick="setLedgerMode('student')">按学生</button>
    </div>
    <div class="field">
      ${ledgerMode === 'course'
        ? `<select id="coursePicker">${courseOptions}</select>`
        : `<select id="studentPicker">${studentOptions}</select>`}
    </div>
    <div class="field-row">
      <div class="field" style="flex:1"><select id="rangePicker">${rangeOpts}</select></div>
    </div>
    <div class="field-row" style="display:${ledgerRange === 'custom' ? 'flex' : 'none'}">
      <div class="field"><label>起</label><input id="rangeStart" type="date" value="${ledgerStart}" /></div>
      <div class="field"><label>止</label><input id="rangeEnd" type="date" value="${ledgerEnd}" /></div>
    </div>
  </div>${body}`;

  document.getElementById('coursePicker')?.addEventListener('change', e => { ledgerCourseId = e.target.value; ledgerStudentId = ''; render(); });
  document.getElementById('studentPicker')?.addEventListener('change', e => { ledgerStudentId = e.target.value; render(); });
  document.getElementById('rangePicker')?.addEventListener('change', e => { ledgerRange = e.target.value; render(); });
  document.getElementById('rangeStart')?.addEventListener('change', e => { ledgerStart = e.target.value; render(); });
  document.getElementById('rangeEnd')?.addEventListener('change', e => { ledgerEnd = e.target.value; render(); });
};

// 切换台账模式（照搬 app.js 2129-2133）
function setLedgerMode(mode) {
  ledgerMode = mode;
  ledgerCourseId = ''; ledgerStudentId = '';
  render();
}

// 按班级看出勤（对照 app.js 2136-2181，卡片版）
function renderLedgerByCourseLocal(myCourses) {
  const targets = (ledgerCourseId ? myCourses.filter(c => c.id === ledgerCourseId) : myCourses).sort(byCourseOrder);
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
    const lessonCards = courseLessons.map(l => {
      const lessonSids = rosterForLesson(l);
      const studentRows = lessonSids.map(sid => {
        const s = data.students.find(x => x.id === sid);
        const sm = summary[sid] || { present: 0, leave: 0 };
        const reason = l.attendance?.[sid] === 'leave' && l.leaveReason?.[sid] ? ` <span class="row-sub">请假：${l.leaveReason[sid]}</span>` : '';
        return `<div class="row-item" style="padding:8px 0">
          <div class="row-main">
            <div class="row-title">${s?.name || '未命名学生'}</div>
            <div class="row-sub">累计 上课 ${sm.present}｜请假 ${sm.leave}</div>
          </div>
          ${statusBadgeHtml(l.attendance?.[sid])}${reason}
        </div>`;
      }).join('');
      const p = lessonSids.filter(sid => l.attendance?.[sid] === 'present').length;
      const lv = lessonSids.filter(sid => l.attendance?.[sid] === 'leave').length;
      cPresent += p; cLeave += lv;
      return `<div class="card" style="margin:10px 0 0">
        <div class="card-sub">${l.date} ${wdLabel(l.date)} ${l.time}</div>
        <div style="margin-top:6px">${studentRows || '<div class="row-sub">无考勤记录</div>'}</div>
        <div class="card-actions"><button class="ghost" onclick="openAttendance('${l.id}')">编辑</button></div>
      </div>`;
    }).join('') || '<div class="empty">该班级在所选时间范围内暂无上课记录</div>';
    totalPresent += cPresent; totalLeave += cLeave;
    return `<div class="card" style="margin-top:12px">
      <div class="card-head">
        <div class="card-title">${course.name}</div>
        <button class="ghost" onclick="exportLedgerCsv('${course.id}')">⬇ 导出 Excel</button>
      </div>
      <div class="chip-row">
        <span class="badge blue">${courseLessons.length} 次课</span>
        <span class="badge green">上课 ${cPresent}</span>
        <span class="badge orange">请假 ${cLeave}</span>
      </div>
      ${lessonCards}
    </div>`;
  }).join('');

  return `<div class="card">
    <div class="card-head"><div class="card-title">按班级看出勤</div>
      <div class="chip-row"><span class="badge green">合计上课 ${totalPresent}</span><span class="badge orange">合计请假 ${totalLeave}</span></div>
    </div>
  </div>${blocks}`;
}

// 按学生看出勤（对照 app.js 2184-2218，卡片版）
function renderLedgerByStudentLocal() {
  const myCourses = data.courses.filter(c => c.teacherId === currentTeacherId);
  const pool = new Set();
  myCourses.forEach(c => (c.students || []).forEach(sid => pool.add(sid)));
  data.lessons.forEach(l => {
    if (l.teacherId !== currentTeacherId) return;
    Object.keys(l.attendance || {}).forEach(sid => pool.add(sid));
  });
  const targetSids = ledgerStudentId && pool.has(ledgerStudentId) ? [ledgerStudentId] : [...pool];
  if (!targetSids.length) return '<div class="empty">暂无可查看的学生，先在「我的班级」添加学生并排课</div>';

  let present = 0, leave = 0;
  const blocks = targetSids.map(sid => {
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
    const detail = myLessons.map(l => {
      const att = l.attendance?.[sid];
      const reason = att === 'leave' ? (l.leaveReason?.[sid] || '') : '';
      const cname = l.kind === 'extra' ? (l.title || '额外课') : courseName(l.courseId);
      return `<div class="row-item" style="padding:8px 0">
        <div class="row-main">
          <div class="row-title">${cname}</div>
          <div class="row-sub">${l.date} ${wdLabel(l.date)} ${l.time}${reason ? `｜请假：${reason}` : ''}</div>
        </div>
        ${statusBadgeHtml(att)}
        <button class="ghost" style="min-height:38px" onclick="openAttendance('${l.id}')">编辑</button>
      </div>`;
    }).join('') || '<div class="empty">该学生在所选时间范围内暂无上课记录</div>';
    return `<div class="card" style="margin-top:12px">
      <div class="card-head">
        <div class="card-title">${student?.name || '未命名学生'} 的出勤记录</div>
        <button class="ghost" onclick="exportStudentLedgerCsv('${sid}')">⬇ 导出 Excel</button>
      </div>
      <div class="chip-row"><span class="badge green">上课 ${p} 次</span><span class="badge orange">请假 ${lv} 次</span></div>
      <div style="margin-top:6px">${detail}</div>
    </div>`;
  }).join('');

  return `<div class="card">
    <div class="card-head"><div class="card-title">按学生看出勤</div>
      <div class="chip-row"><span class="badge green">合计上课 ${present}</span><span class="badge orange">合计请假 ${leave}</span></div>
    </div>
  </div>${blocks}`;
}

/* ============================================================
   F. M.pages.teacherDirectory（对照 app.js 1301-1316、2326-2343）
   ============================================================ */
M.pages.teacherDirectory = function () {
  const active = data.teachers.filter(t => !t.archived);
  const list = active.map((t, ti) => {
    const courses = data.courses.filter(c => c.teacherId === t.id).map(c => c.name).join('、') || '暂无班级';
    return `<div class="card">
      <div class="card-head">
        <div class="row-main">
          <div class="card-title">${ti + 1}. ${t.name}</div>
          <div class="card-sub">${[t.subject || '', t.phone || ''].filter(Boolean).join('｜') || '暂无补充信息'}</div>
          <div class="card-sub">任课班级：${courses}</div>
        </div>
      </div>
      <div class="card-actions">
        <button class="ghost" onclick="editTeacher('${t.id}')">编辑</button>
        <button class="danger-ghost" onclick="archiveTeacher('${t.id}')">删除</button>
      </div>
    </div>`;
  }).join('') || '<div class="empty">暂无在册老师</div>';

  document.getElementById('content').innerHTML = `
    <div class="card">
      <div class="card-head"><div class="card-title">在册老师</div></div>
      <button class="primary btn-block" style="margin-top:10px" onclick="openAddTeacher()">＋ 新增老师</button>
    </div>${list}`;
};

function openAddTeacher() {
  openSheet('新增老师', `
    <div class="field"><label>老师姓名</label><input id="f-name" placeholder="例如：林老师" /></div>
    <div class="field"><label>任教科目</label><input id="f-subject" placeholder="例如：化学、数学、英语" /></div>
    <div class="field"><label>联系电话</label><input id="f-phone" placeholder="选填" /></div>
    <button class="primary btn-block" onclick="addTeacher()">保存</button>`);
}
function addTeacher() {
  const name = document.getElementById('f-name').value.trim();
  if (!name) return toast('请填写老师姓名');
  data.teachers.push({ id: 't' + Date.now(), name, subject: document.getElementById('f-subject').value.trim(), phone: document.getElementById('f-phone').value.trim() });
  saveData(data); closeSheet(); render(); toast('老师已新增');
}
function editTeacher(id) {
  const t = data.teachers.find(x => x.id === id);
  if (!t) return toast('老师不存在');
  openSheet('编辑老师', `
    <div class="field"><label>老师姓名</label><input id="f-name" value="${t.name}" /></div>
    <div class="field"><label>任教科目</label><input id="f-subject" value="${t.subject || ''}" /></div>
    <div class="field"><label>联系电话</label><input id="f-phone" value="${t.phone || ''}" /></div>
    <button class="primary btn-block" onclick="confirmTeacher('${id}')">保存</button>`);
}
function confirmTeacher(id) {
  const t = data.teachers.find(x => x.id === id);
  if (!t) return toast('老师不存在');
  t.name = document.getElementById('f-name').value;
  t.subject = document.getElementById('f-subject').value;
  t.phone = document.getElementById('f-phone').value;
  saveData(data); closeSheet(); render(); toast('老师信息已保存');
}
// 软删除老师：仅隐藏档案，不删除班级、课次与历史考勤（app.js 1309-1316）
function archiveTeacher(id) {
  const t = data.teachers.find(x => x.id === id);
  if (!t) return;
  const courseCount = data.courses.filter(c => c.teacherId === id).length;
  confirmSheet('移除老师：' + t.name,
    `将把「${t.name}」从在册老师列表移除（仅隐藏档案，其班级 ${courseCount} 个、课次与历史签到考勤全部保留，不会被删除）。<br><br>确认移除？`,
    '确认移除', () => {
      t.archived = true;
      saveData(data); render(); toast('老师档案已移除（历史记录保留）');
    });
}

/* ============================================================
   G. M.pages.studentDirectory（对照 app.js 1317-1337、2317-2355）
   ============================================================ */
M.pages.studentDirectory = function () {
  const all = data.students.filter(s => !s.archived);
  // 同名兜底去重：目录只显示第一条（app.js 1319-1321）
  const seen = new Set();
  const active = all.filter(s => { const k = (s.name || '').trim(); if (seen.has(k)) return false; seen.add(k); return true; });
  const list = active.map((s, si) => `
    <div class="card">
      <div class="card-head">
        <div class="row-main">
          <div class="card-title">${si + 1}. ${s.name}</div>
          <div class="card-sub">${s.parent || '—'}｜${s.phone || '—'}</div>
          <div class="card-sub">备注：${s.remark || '—'}</div>
        </div>
      </div>
      <div class="card-actions">
        <button class="ghost" onclick="editStudent('${s.id}')">编辑</button>
        <button class="danger-ghost" onclick="archiveStudent('${s.id}')">删除</button>
      </div>
    </div>`).join('') || '<div class="empty">暂无在读学生</div>';

  document.getElementById('content').innerHTML = `
    <div class="card">
      <div class="card-head"><div class="card-title">在读学生</div></div>
      <button class="primary btn-block" style="margin-top:10px" onclick="openAddStudent()">＋ 新增学生</button>
    </div>${list}`;
};

function openAddStudent() {
  openSheet('新增学生', `
    <div class="field"><label>学生姓名</label><input id="f-name" placeholder="例如：张子涵" /></div>
    <div class="field"><label>家长称呼</label><input id="f-parent" placeholder="例如：张妈妈" /></div>
    <div class="field"><label>联系电话</label><input id="f-phone" placeholder="选填" /></div>
    <div class="field"><label>备注（学生特点 / 学习情况）</label><input id="f-remark" placeholder="例如：基础薄弱、需多练计算" /></div>
    <button class="primary btn-block" onclick="addStudent()">保存</button>`);
}
function addStudent() {
  const name = document.getElementById('f-name').value.trim();
  if (!name) return toast('请填写学生姓名');
  // 同名拦截：已存在未归档同名学生则复用，避免重复建档（app.js 2351-2352）
  const dup = data.students.find(s => !s.archived && s.name === name);
  if (dup) return toast(`已存在同名学生「${name}」，请直接在该学生上编辑，不要重复新建`);
  data.students.push(createStudent(name, {
    parent: document.getElementById('f-parent').value.trim(),
    phone: document.getElementById('f-phone').value.trim(),
    remark: document.getElementById('f-remark').value.trim()
  }));
  saveData(data); closeSheet(); render(); toast('学生已新增');
}
function editStudent(id) {
  const s = data.students.find(x => x.id === id);
  if (!s) return toast('学生不存在');
  openSheet('编辑学生', `
    <div class="field"><label>学生姓名</label><input id="f-name" value="${s.name}" /></div>
    <div class="field"><label>家长称呼</label><input id="f-parent" value="${s.parent || ''}" /></div>
    <div class="field"><label>联系电话</label><input id="f-phone" value="${s.phone || ''}" /></div>
    <div class="field"><label>备注（学生特点 / 学习情况）</label><input id="f-remark" value="${s.remark || ''}" placeholder="例如：基础薄弱、需多练计算" /></div>
    <button class="primary btn-block" onclick="confirmStudent('${id}')">保存</button>`);
}
function confirmStudent(id) {
  const s = data.students.find(x => x.id === id);
  if (!s) return toast('学生不存在');
  s.name = document.getElementById('f-name').value;
  s.parent = document.getElementById('f-parent').value;
  s.phone = document.getElementById('f-phone').value;
  s.remark = document.getElementById('f-remark').value.trim();
  saveData(data); closeSheet(); render(); toast('学生信息已保存');
}
// 软删除学生：仅隐藏档案，不删除历史签到/上课记录（app.js 1325-1331）
function archiveStudent(id) {
  const s = data.students.find(x => x.id === id);
  if (!s) return;
  confirmSheet('移除学生：' + s.name,
    `将把「${s.name}」从在读学生列表移除（仅隐藏档案，其历史签到、上课与考勤记录全部保留，不会被删除）。<br><br>确认移除？`,
    '确认移除', () => {
      s.archived = true;
      saveData(data); render(); toast('学生档案已移除（历史记录保留）');
    });
}
function setStudentRemark(id, val) {
  const s = data.students.find(x => x.id === id);
  if (!s) return;
  s.remark = (val || '').trim();
  saveData(data); toast('备注已保存');
}

/* ============================================================
   H. M.pages.importPage（Excel 导入，对照 app.js 2694-2838）
   ============================================================ */
const IMPORT_COLUMNS = ['班级名称', '上课日期', '开始时间', '结束时间', '教室', '重复方式', '上课星期', '结课截止日期', '学生名单'];
const IMPORT_SAMPLE = [
  ['高一冲刺班', '2026-12-01', '19:30', '21:30', '教室2', 'weekly', '一、三、五', '2026-12-31', '王小明、李小红'],
  ['高二提高班', '2026-12-05', '08:00', '10:00', '教室1', 'once', '', '', '张小华']
];
let importRows = [];

M.pages.importPage = function () {
  document.getElementById('content').innerHTML = `
    <div class="card">
      <div class="card-title">导入 Excel 新建班级</div>
      <div class="card-sub" style="margin-top:6px;line-height:1.7">填写课程表后上传，系统会按每一行新建一个班级并录入上课时间（默认未排课，导入后可在「我的班级」点「排课」落定，再点「同步首页」上首页）。</div>
      <div class="field" style="margin-top:12px"><button class="ghost btn-block" onclick="downloadImportTemplate()">⬇ 下载课程导入模板.xlsx</button></div>
      <div class="field">
        <label>选择填好的 .xlsx / .xls / .csv 文件</label>
        <input id="importFile" type="file" accept=".xlsx,.xls,.csv" />
        <div class="hint" style="margin-top:6px">列顺序：班级名称｜上课日期(YYYY-MM-DD)｜开始时间｜结束时间｜教室(教室1~教室5)｜重复方式(once 单次 / weekly 每周)｜上课星期(每周填 一、三、五，单次留空)｜结课截止日期｜学生名单（顿号或逗号分隔）。</div>
      </div>
      <div id="importPreview" style="margin:8px 0"></div>
      <button class="primary btn-block" onclick="runImport()">确认导入并建班</button>
    </div>`;
  document.getElementById('importFile').addEventListener('change', e => readImportFile(e.target.files[0]));
};

function downloadImportTemplate() {
  if (typeof XLSX === 'undefined') return toast('表格组件尚未加载完成，请稍候再试');
  const ws = XLSX.utils.aoa_to_sheet([IMPORT_COLUMNS, ...IMPORT_SAMPLE]);
  ws['!cols'] = [{ wch: 14 }, { wch: 12 }, { wch: 10 }, { wch: 10 }, { wch: 10 }, { wch: 10 }, { wch: 12 }, { wch: 13 }, { wch: 22 }];
  const wb = XLSX.utils.book_new();
  XLSX.utils.book_append_sheet(wb, ws, '课程导入');
  XLSX.writeFile(wb, '海口易学-课程导入模板.xlsx');
}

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
      const preview = document.getElementById('importPreview');
      preview.innerHTML = `<div class="hint" style="${ok ? 'color:#15803d' : 'color:#c81e3f'}">${ok ? `已解析 ${ok} 行，可预览下方；点「确认导入并建班」。` : '未解析到有效行，请检查列名与格式。'}</div>` +
        (ok ? importRows.map((r, ii) => `
          <div class="row-item">
            <div class="row-main">
              <div class="row-title">${ii + 1}. ${r.name}</div>
              <div class="row-sub">${r.date} ${r.start}-${r.end}｜${r.room}｜${r.repeatMode}${(r.weekdays || []).length ? '｜' + r.weekdays.map(d => WEEKDAY_NAMES[d]).join('、') : ''}</div>
              <div class="row-sub">学生：${r.studentNames.join('、') || '未分配'}</div>
            </div>
          </div>`).join('') : '');
    } catch (err) {
      document.getElementById('importPreview').innerHTML = `<div style="color:#c81e3f">文件读取失败：${err.message}</div>`;
    }
  };
  reader.readAsArrayBuffer(file);
}

function impNormRepeat(v) {
  const s = String(v || '').trim().toLowerCase();
  if (['weekly', '每周', '每周重复', 'week', 'weekdays', '工作日'].includes(s)) return 'weekly';
  if (['count', '按次', '按次上课', '次'].includes(s)) return 'count';
  return 'once';
}
function impParseWeekdays(v) {
  const map = { '日': 0, '天': 0, '一': 1, '二': 2, '三': 3, '四': 4, '五': 5, '六': 6, '1': 1, '2': 2, '3': 3, '4': 4, '5': 5, '6': 6, '0': 0, '7': 0 };
  const out = [];
  String(v || '').split(/[、,，;；\s\/]+/).forEach(token => {
    const t = token.trim().replace(/^周|^星期/, '');
    const d = map[t];
    if (d != null && !out.includes(d)) out.push(d);
  });
  return out;
}
function impColumnMap(headRow) {
  const names = (headRow || []).map(c => String(c).trim());
  const find = key => names.findIndex(n => n === key || n.includes(key));
  return {
    name: find('班级名称'), date: find('上课日期'), start: find('开始时间'), end: find('结束时间'),
    room: find('教室'), repeat: find('重复方式'), weekdays: find('上课星期'), endDate: find('结课截止日期'),
    students: find('学生名单')
  };
}
function impCol(r, idx) { return idx >= 0 ? String(r[idx] || '').trim() : ''; }

function parseImportAoa(aoa) {
  if (!Array.isArray(aoa)) return [];
  let headIdx = aoa.findIndex(r => r.some(c => String(c).trim() === '班级名称'));
  if (headIdx < 0) headIdx = 0;
  const colMap = impColumnMap(aoa[headIdx]);
  const rows = [];
  for (let i = headIdx + 1; i < aoa.length; i++) {
    const r = aoa[i] || [];
    const name = impCol(r, colMap.name);
    const date = impCol(r, colMap.date);
    const start = impCol(r, colMap.start);
    const end = impCol(r, colMap.end);
    if (!name || !date || !start || !end) continue;
    const room = impCol(r, colMap.room) || '教室1';
    const repeatMode = impNormRepeat(impCol(r, colMap.repeat));
    const weekdays = impParseWeekdays(impCol(r, colMap.weekdays));
    const endDate = impCol(r, colMap.endDate);
    const studentNames = impCol(r, colMap.students).split(/[、,，;；\s]+/).map(s => s.trim()).filter(Boolean);
    rows.push({ name, date, start, end, room, repeatMode, weekdays, endDate, studentNames });
  }
  return rows;
}

function runImport() {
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
  saveData(data); render();
  toast(`导入完成：新建 ${created} 个班级${skipped ? `，跳过 ${skipped} 行（时间无效）` : ''}，可在「我的班级」点「排课」落定`);
}

/* ============================================================
   I. M.pages.exportsPage（导出入口，对照已实现的三个导出函数）
   ============================================================ */
M.pages.exportsPage = function () {
  const myCourses = data.courses.filter(c => c.teacherId === currentTeacherId).sort(byCourseOrder);
  const myStudentIds = new Set();
  myCourses.forEach(c => (c.students || []).forEach(sid => myStudentIds.add(sid)));
  data.lessons.forEach(l => { if (l.teacherId === currentTeacherId) Object.keys(l.attendance || {}).forEach(sid => myStudentIds.add(sid)); });

  const courseOptions = ['<option value="">选择班级</option>']
    .concat(myCourses.map(c => `<option value="${c.id}">${c.name}</option>`)).join('');
  const studentOptions = ['<option value="">选择学生</option>']
    .concat([...myStudentIds].map(sid => { const s = data.students.find(x => x.id === sid); return `<option value="${sid}">${s?.name || '未命名学生'}</option>`; })).join('');

  document.getElementById('content').innerHTML = `
    <div class="card">
      <div class="card-title">签到考勤明细</div>
      <div class="card-sub" style="margin-top:6px">本人全部课次逐生考勤（上课 / 请假 / 未点名）与请假理由。</div>
      <div class="card-actions"><button class="primary" onclick="if(window.exportAttendanceCsv)exportAttendanceCsv()">⬇ 导出签到明细</button></div>
    </div>
    <div class="card">
      <div class="card-title">按班级台账</div>
      <div class="card-sub" style="margin-top:6px">选定班级，导出该班各节考勤与学生累计汇总。</div>
      <div class="field" style="margin-top:10px"><select id="expCourse">${courseOptions}</select></div>
      <div class="card-actions"><button class="primary" onclick="exportLedgerCsv(document.getElementById('expCourse').value)">⬇ 导出班级台账</button></div>
    </div>
    <div class="card">
      <div class="card-title">按学生台账</div>
      <div class="card-sub" style="margin-top:6px">选定学生，导出其本人出勤记录与累计汇总。</div>
      <div class="field" style="margin-top:10px"><select id="expStudent">${studentOptions}</select></div>
      <div class="card-actions"><button class="primary" onclick="exportStudentLedgerCsv(document.getElementById('expStudent').value)">⬇ 导出学生台账</button></div>
    </div>`;
};

/* ============================================================
   J. M.pages.dedupPage（排课防重复开关，对照 app.js 687-692、1231-1235）
   ============================================================ */
M.pages.dedupPage = function () {
  const guardOn = getDedupGuard();
  document.getElementById('content').innerHTML = `
    <div class="card">
      <div class="card-title">排课防重复</div>
      <div class="card-sub" style="margin-top:6px;line-height:1.7">开启后，以下重复排课会被拦截提示：<br>· 同老师 + 同班 + 同日期 + 同时段；<br>· 同名班级重复建档；<br>· 不同老师带同一学生在同日期同时段重复排课。</div>
      <label class="row-item" style="border-bottom:none;padding:16px 0 0">
        <span class="row-main row-title">${guardOn ? '已开启' : '已关闭'}</span>
        <input type="checkbox" id="dedupToggle" ${guardOn ? 'checked' : ''} style="width:22px;height:22px" />
      </label>
    </div>`;
  document.getElementById('dedupToggle')?.addEventListener('change', e => {
    setDedupGuard(e.target.checked);
    toast(e.target.checked ? '排课防重复已开启' : '排课防重复已关闭');
    render();
  });
};

/* ============================================================
   路由注册（M.views / M.pages / M.pageTitles）
   ============================================================ */
M.pageTitles = {
  myStudents: '我的学生',
  notifications: '上课通知',
  data: '上课数据',
  teacherDirectory: '老师目录',
  studentDirectory: '学生目录',
  importPage: '导入Excel',
  exportsPage: '导出',
  dedupPage: '防重复开关'
};
