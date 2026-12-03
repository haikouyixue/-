/* ============================================================
   海口易学 · 手机端「班级 + 课表」模块（mobile-mod-classes.js）
   职责：
   A. M.views.myClasses 班级页（未排课 / 已排课 / 已上完 三段）
   B. 建班 / 编辑 / 删班（openClassForm / saveTeacherClass / deleteClass）
   C. 排课落定（openScheduleLesson / saveScheduleLesson）：草稿日期勾选跳过、首节不可取消、逐条冲突拦截、weekly 铺开、追加单次课
   D. 四类冲突拦截（checkScheduleConflicts / findLessonConflict / blockOnConflict）：teacher / course / student / room
   E. 加课（openExtraLesson / saveExtraLesson / editExtraLesson / cancelExtraGroup / deleteLessonRow）
   F. 名册管理（openRosterStudent / saveRosterJoin / confirmRosterLeave / readmitStudent）
   G. 同步首页 / 撤回 / 全部同步（syncCourseToHome / unsyncCourseFromHome / publishAllScheduled / publishLesson / unsyncLesson）
   H. M.views.mySchedule 课表页：周/月/年三视图 + 翻页 + 调课 / 停课 / 恢复
   判定、字段、操作逻辑逐行对照 app.js，禁止臆造字段；基础层工具/状态直接复用 mobile.js。
   ============================================================ */

// 班级表单编辑态标记（对照 app.js 424 tcFormEditing）
let tcFormEditing = false;
// 表单 sheet 内容暂存：冲突拦截 / 新建学生弹窗返回时恢复原表单，已填内容不丢
let _formSheetRestore = null;

// 日期转周几（本地时区解析，照搬 app.js 1385-1388）
function weekdayLabel(dateStr) {
  const d = new Date((dateStr || '') + 'T00:00:00');
  return WEEKDAY_NAMES[d.getDay()] || '';
}

// 时段是否重叠（照搬 app.js 2221-2225）：同一日期下时间区间相交即冲突
function lessonOverlaps(a, b) {
  const [aStart, aEnd] = (a || '').split('-').map(v => (v || '').trim());
  const [bStart, bEnd] = (b || '').split('-').map(v => (v || '').trim());
  return aStart < bEnd && bStart < aEnd;
}

// 月视图标题（照搬 app.js 1802-1805 monthLabel）
function mobileMonthLabel() {
  const [y, m] = monthCursor.split('-').map(Number);
  return `${y}年${m}月`;
}

// 恢复被冲突/新建学生弹窗顶替的原表单 sheet（保留已填内容）
function restoreFormSheet() {
  if (!_formSheetRestore) return;
  sheetTitleEl.textContent = _formSheetRestore.title;
  sheetBodyEl.innerHTML = _formSheetRestore.body;
  _formSheetRestore = null;
  // 重新给保存主按钮绑定防重复置忙（照搬基础层 openSheet 的绑定逻辑）
  sheetBodyEl.querySelectorAll('button.primary').forEach(btn => {
    if (btn.dataset.saveBound) return;
    btn.dataset.saveBound = '1';
    btn.addEventListener('click', () => setSaveBusy(btn, true));
  });
}

// ============================================================
// D. 四类冲突校验（照搬 app.js 3010-3056）
// ============================================================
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
    if (!lessonOverlaps(l.time, time)) return;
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
window.checkScheduleConflicts = checkScheduleConflicts;

// 兼容旧调用：返回第一条命中节（供既有 toast 调用与旧测试，照搬 app.js 3053-3056）
function findLessonConflict(teacherId, date, time, courseId, ignoreLessonId, pickedStudents, ignoreGroupKey, room) {
  const list = checkScheduleConflicts(teacherId, date, time, courseId, ignoreLessonId, pickedStudents, ignoreGroupKey, room, true);
  return list.length ? list[0].lesson : undefined;
}
window.findLessonConflict = findLessonConflict;

// 冲突卡片结构化信息（照搬 app.js 3071-3097）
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
// 手机端冲突卡片（纵向卡片流，照搬 app.js 3101-3113 信息结构）
function conflictCardHtml(c) {
  const info = conflictCardInfo(c);
  return `<div class="card" style="padding:12px;margin-bottom:10px">
    <div class="row-item" style="padding:0 0 8px">
      <span class="badge ${conflictBadgeClass(c.type)}">${info.type}</span>
    </div>
    <div class="row-sub"><strong>已有班级：</strong>${info.cName}</div>
    <div class="row-sub"><strong>老师：</strong>${info.teacher}</div>
    <div class="row-sub"><strong>时间：</strong>${info.when}</div>
    <div class="row-sub"><strong>冲突：</strong>${info.detail}</div>
    <div class="row-sub">${info.extra}</div>
  </div>`;
}

// 保存前拦截：有冲突则在 sheet 内列出并返回 true，调用方应 return，不保存、不关闭表单。
// 照搬 app.js 3169-3174；onCancel 点「返回修改」恢复原表单；onForce 强制保存回调（调用方提供才显示）。
function blockOnConflict(conflicts, onCancel, onForce) {
  if (!conflicts || !conflicts.length) return false;
  releaseSaveBtn(); // 冲突拦截：恢复保存按钮，回到表单可修改后重存，已填内容保留
  // 暂存当前表单 sheet，冲突处理完可返回原表单
  _formSheetRestore = { title: sheetTitleEl.textContent, body: sheetBodyEl.innerHTML };
  openSheet(`发现 ${conflicts.length} 条冲突`, `
    <div class="hint" style="color:var(--red);font-weight:600;margin-bottom:10px">检测到 ${conflicts.length} 条冲突，请调整时间、教室或学生名单后再保存：</div>
    ${conflicts.map(conflictCardHtml).join('')}
    <div class="btn-row" style="margin-top:12px">
      ${onForce ? `<button class="danger" id="cfForceBtn">确认强制保存</button>` : ''}
      <button class="ghost" id="cfBackBtn">返回修改</button>
    </div>`);
  document.getElementById('cfBackBtn').addEventListener('click', () => {
    restoreFormSheet();
    if (onCancel) onCancel();
  });
  const fb = document.getElementById('cfForceBtn');
  if (fb) fb.addEventListener('click', () => { restoreFormSheet(); if (onForce) onForce(); });
  return true;
}
window.blockOnConflict = blockOnConflict;

// ============================================================
// 表单通用：重复方式切换 / 学生搜索过滤 / 新建学生（照搬 app.js 2880-2900 / 829-866）
// ============================================================
// 重复方式切换：weekly 显示星期勾选与结束日期，once 隐藏（班级表单 tc / 加课表单 ex 共用）
window.toggleRepeatMode = function(prefix) {
  const p = prefix || 'tc';
  const mode = document.getElementById(`${p}-repeatMode`)?.value;
  const endBox = document.getElementById(`${p}-endDateBox`);
  const wdBox = document.getElementById(`${p}-weekdaysBox`);
  const totalBox = document.getElementById(`${p}-totalBox`);
  const needsEnd = mode === 'weekly';
  if (endBox) endBox.style.display = needsEnd ? 'block' : 'none';
  if (wdBox) wdBox.style.display = needsEnd ? 'block' : 'none';
  if (totalBox) totalBox.style.display = 'none';
};
window.toggleExRepeatMode = function() { window.toggleRepeatMode('ex'); };

// 学生勾选列表的姓名搜索过滤（班级表单 tc / 加课表单 ex 共用）
window.filterPickList = function(prefix) {
  const kw = document.getElementById(`${prefix}-student-search`)?.value.trim().toLowerCase();
  document.querySelectorAll(`#${prefix}-students .pick-row`).forEach(row => {
    const txt = row.textContent.toLowerCase();
    row.style.display = (!kw || txt.includes(kw)) ? '' : 'none';
  });
};

// 在指定表单的学生勾选列表里追加一名新学生并自动勾选（照搬 app.js 829-836）
function appendPickStudent(prefix, sid, name, extraAttr = '') {
  const list = document.getElementById(`${prefix}-students`);
  if (!list) return;
  const row = document.createElement('label');
  row.className = 'pick-row';
  row.style.cssText = 'display:flex;align-items:center;gap:10px;padding:10px 0;border-bottom:1px solid var(--line)';
  row.innerHTML = `<input type="checkbox" value="${sid}" data-${prefix}-student ${extraAttr} checked><span class="pick-name" style="flex:1">${name}</span>`;
  list.appendChild(row);
}

// 新建学生弹窗确认：prefix=tc（班级表单）/ ex（加课弹窗），照搬 app.js 838-852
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
  restoreFormSheet();
  toast(`已添加学生「${name}」，已自动勾选`);
};
// 打开新建学生弹窗：prefix=tc / ex；仅班级表单编辑已排课班级时显示首次上课日期（照搬 854-866）
window.openNewStudentModal = function(prefix) {
  const showDate = (prefix === 'tc' && tcFormEditing);
  const dateField = showDate
    ? `<div class="field"><label>本班级首次上课日期（半路加入的学生填其第一次来上课的日期）</label><input id="mini-new-student-date" type="date" /></div>`
    : '';
  _formSheetRestore = { title: sheetTitleEl.textContent, body: sheetBodyEl.innerHTML };
  openSheet('新建学生', `
    <div class="field"><label>学生姓名</label><input id="mini-new-student-name" type="text" placeholder="例如：王小明" /></div>
    ${dateField}
    <div class="btn-row" style="margin-top:14px">
      <button class="ghost" data-close>取消</button>
      <button class="primary" id="miniNewStudentBtn">确认添加</button>
    </div>`);
  const inp = document.getElementById('mini-new-student-name');
  setTimeout(() => inp?.focus(), 60);
  document.getElementById('miniNewStudentBtn').addEventListener('click', () => window.confirmNewStudent(prefix));
};

// ============================================================
// B. 新建 / 编辑 / 删除班级（照搬 app.js 2841-3004）
// ============================================================
window.openClassForm = function(courseId) {
  const editing = courseId ? data.courses.find(c => c.id === courseId) : null;
  tcFormEditing = !!editing;
  const editingLesson = editing ? data.lessons.find(l => l.courseId === editing.id) : null;
  const defStart = editingLesson ? editingLesson.time.split('-')[0] : '19:00';
  const defEnd = editingLesson ? editingLesson.time.split('-')[1] : '20:30';
  const existing = data.students.filter(s => !s.archived).map(s =>
    `<label class="pick-row" style="display:flex;align-items:center;gap:10px;padding:10px 0;border-bottom:1px solid var(--line)">
      <input type="checkbox" data-student value="${s.id}" ${editing && editing.students.includes(s.id) ? 'checked' : ''}><span style="flex:1">${s.name}</span></label>`).join('');
  const mode = editing?.repeatMode || 'once';
  // 旧规则编辑时转成 weekly + 勾选星期；新班级默认单次
  const defWeekdays = editing ? legacyWeekdays(editing) : [];
  const weekdayPick = [1, 2, 3, 4, 5, 6, 0].map(d => {
    const checked = defWeekdays.includes(d) ? 'checked' : '';
    return `<label style="display:inline-flex;align-items:center;gap:4px;padding:6px 10px;background:var(--primary-soft);border-radius:999px"><input type="checkbox" value="${d}" data-wd ${checked}><span>${WEEKDAY_NAMES[d]}</span></label>`;
  }).join('');
  const defStartDate = editing?.startDate || editingLesson?.date || todayLocal();
  const defEndDate = editing?.endDate || '';
  openSheet(editing ? '编辑班级' : '新建班级（老师）', `
    <div class="field"><label>授课老师</label><div class="row-sub" style="padding:12px;background:#f6f8fc;border-radius:12px">${teacherName(currentTeacherId)}</div></div>
    <div class="field"><label>班级名称（课程科目，如：高一培优班）</label><input id="tc-name" placeholder="例如：高一培优班" value="${editing ? editing.name : ''}" /></div>
    <div class="field"><label>重复方式</label><select id="tc-repeatMode" onchange="toggleRepeatMode()">
      <option value="once" ${mode === 'once' ? 'selected' : ''}>单次（只上这一次）</option>
      <option value="weekly" ${mode === 'weekly' ? 'selected' : ''}>每周</option>
    </select></div>
    <div class="field" id="tc-weekdaysBox" style="display:${mode === 'weekly' ? 'block' : 'none'}"><label>上课星期（勾选本周固定上课的星期）</label><div class="chip-row">${weekdayPick}</div></div>
    <div class="field"><label>首次上课日期</label><input id="tc-date" type="date" value="${defStartDate}" /></div>
    <div class="field"><label>上课时间（下拉选择，分钟每 5 分钟一档）</label>
      <div class="field-row"><span style="align-self:center;color:var(--muted);font-size:13px">开始</span>${wheelTimeHtml('tc-start', defStart)}</div>
      <div class="field-row" style="margin-top:8px"><span style="align-self:center;color:var(--muted);font-size:13px">至</span>${wheelTimeHtml('tc-end', defEnd)}</div>
    </div>
    <div class="field" id="tc-endDateBox" style="display:${mode === 'weekly' ? 'block' : 'none'}"><label>结课截止日期（重复到此日为止）</label><input id="tc-endDate" type="date" value="${defEndDate}" /></div>
    <div class="field"><label>教室</label><select id="tc-room">${roomOptions(editing ? (editing.room || '') : '')}</select></div>
    <div class="field"><label>班级学生（勾选本班学生）</label>
      <div class="field-row" style="margin-bottom:8px">
        <input type="search" id="tc-student-search" class="search-box" placeholder="搜索学生姓名" oninput="filterPickList('tc')" style="flex:1" />
        <button class="ghost" type="button" onclick="openNewStudentModal('tc')" style="min-height:44px">＋ 新建学生</button>
      </div>
      <div id="tc-students">${existing}</div>
    </div>
    <button class="primary btn-block" onclick="saveTeacherClass('${courseId || ''}')">保存班级信息（暂不排课）</button>`);
  window.toggleRepeatMode();
};

window.saveTeacherClass = function(courseId) {
  const name = document.getElementById('tc-name').value.trim();
  const teacherId = currentTeacherId;
  const date = document.getElementById('tc-date').value;
  const start = readWheelTime('tc-start');
  const end = readWheelTime('tc-end');
  const repeatMode = document.getElementById('tc-repeatMode').value; // once | weekly
  const endDate = document.getElementById('tc-endDate')?.value || '';
  const weekdays = [...document.querySelectorAll('#tc-weekdaysBox input[data-wd]:checked')].map(i => Number(i.value));
  const room = document.getElementById('tc-room').value.trim() || '教室1';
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
    saveData(data); closeSheet(); render(); toast('班级已更新，全组课次已按新规则重铺，可在我的课表同步到首页');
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
  saveData(data); closeSheet(); render(); toast('班级已录入，点「排课」安排上课时间');
};

window.deleteClass = function(courseId) {
  const course = data.courses.find(c => c.id === courseId);
  if (!course) return;
  confirmSheet(`删除班级 · ${course.name}`,
    `确定删除班级「<strong>${course.name}</strong>」及其全部课次吗？<br><br>班级信息与该班所有课次（含加课）将一并移除；学生档案保留在学生目录里，不会删除。`,
    '确认删除', () => {
      const removed = [courseId, ...data.lessons.filter(l => l.courseId === courseId).map(l => l.id)];
      data.courses = data.courses.filter(c => c.id !== courseId);
      data.lessons = data.lessons.filter(l => l.courseId !== courseId);
      markDeleted(removed);
      saveData(data); render(); toast('班级已删除，学生档案已保留');
    }, true);
};

// ============================================================
// F. 名册管理（照搬 app.js 1417-1486）
// ============================================================
// 点学生姓名胶囊：sheet 集中编辑加入时间 / 退出时间 / 理由；在册与已退出共用一窗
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
  openSheet(`学生档案 · ${name}`, `
    <div class="field"><label>加入日期（一般默认继承课程起止时间，中途加入才单独改）</label>
      <input id="rs-join" type="date" value="${joinVal}" />
      <div class="hint" style="margin-top:4px">${joinHint}；仅在该生晚于开班才填写。</div>
    </div>
    ${active ? `
    <div class="field"><label>退出日期（在册留空即可）</label><input id="rs-leave" type="date" value="${leaveVal}" /></div>
    <div class="field"><label>退出理由（选填，如：转学、时间冲突、退费）</label><input id="rs-reason" placeholder="例如：转学去别的学校" value="${reasonVal}" /></div>
    <div class="hint" style="margin:8px 0">登记退出后该生从后续点名名单移除，退出前的历史考勤仍保留可查。</div>` : `
    <div class="field"><label>退出日期</label><div class="row-sub" style="padding:12px;background:#f6f8fc;border-radius:12px">${leaveVal || '—'}</div></div>
    ${reasonVal ? `<div class="field"><label>退出理由</label><div class="row-sub" style="padding:12px;background:#f6f8fc;border-radius:12px">${reasonVal}</div></div>` : ''}
    <div class="hint" style="margin:8px 0">该生已退出，历史考勤保留；可点「重新加回」回到在册名单。</div>`}
    <div class="btn-row">
      ${active
        ? `<button class="danger-ghost" onclick="confirmRosterLeave('${courseId}','${sid}')">登记退出</button>`
        : `<button class="primary" onclick="readmitStudent('${courseId}','${sid}')">重新加回</button>`}
      <button class="soft-btn" onclick="saveRosterJoin('${courseId}','${sid}')">保存加入时间</button>
    </div>
    <div class="btn-row" style="margin-top:10px"><button class="ghost" data-close>关闭</button></div>`);
};
// 仅保存加入日期（在册/已退出都可用），不改退出状态
window.saveRosterJoin = function(courseId, sid) {
  const course = data.courses.find(c => c.id === courseId);
  if (!course) return;
  const val = document.getElementById('rs-join').value || '';
  course.roster = course.roster || {};
  course.roster[sid] = course.roster[sid] || {};
  course.roster[sid].joinDate = val;
  saveData(data); closeSheet(); render(); toast('已保存加入时间');
};
// 在册学生：在 sheet 内同时保存加入日期，并登记退出日期/理由，然后移出在册
window.confirmRosterLeave = function(courseId, sid) {
  const course = data.courses.find(c => c.id === courseId);
  if (!course) return;
  const joinVal = document.getElementById('rs-join').value || '';
  const leaveDate = document.getElementById('rs-leave').value;
  const leaveReason = document.getElementById('rs-reason').value.trim();
  if (!leaveDate) return toast('请填写退出日期');
  course.roster = course.roster || {};
  course.roster[sid] = course.roster[sid] || {};
  course.roster[sid].joinDate = joinVal;
  course.roster[sid].leaveDate = leaveDate;
  course.roster[sid].leaveReason = leaveReason;
  // 从当前在册移除（旧考勤已挂在各节 attendance 上，不受影响）
  course.students = (course.students || []).filter(x => x !== sid);
  saveData(data); closeSheet(); render(); toast('已登记退出，历史考勤保留');
};
window.readmitStudent = function(courseId, sid) {
  const course = data.courses.find(c => c.id === courseId);
  if (!course) return;
  if (!course.students.includes(sid)) course.students.push(sid);
  // 清空退出记录，保留加入日期
  if (course.roster && course.roster[sid]) { delete course.roster[sid].leaveDate; delete course.roster[sid].leaveReason; }
  saveData(data); render(); toast('已重新加回班级');
  openRosterStudent(courseId, sid); // 刷新名册 sheet 为在册态
};

// ============================================================
// C. 排课落定（照搬 app.js 3177-3253）
// ============================================================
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
      return `<label class="pick-row" style="display:flex;align-items:center;gap:10px;padding:12px 0;border-bottom:1px solid var(--line)">
        <input type="checkbox" class="sc-date-pick" value="${d}" ${off ? '' : 'checked'}><span style="flex:1">${d} ${weekdayLabel(d)}</span>${off ? '<span class="row-sub">（已跳过）</span>' : ''}</label>`;
    }).join('');
    openSheet(`排课 · ${course.name}`, `
      <div class="field"><label>班级 / 规则</label><div class="row-sub" style="padding:12px;background:#f6f8fc;border-radius:12px">${course.name}｜${courseRuleText(course)}</div></div>
      <div class="field"><label>首节：${draft.date} ${weekdayLabel(draft.date)} ${draft.time}${draft.room ? '｜' + draft.room : ''}</label></div>
      <div class="field"><label>将铺开的上课日期（取消勾选即跳过该天，不排这一节；首节不可取消）</label>
        <div id="sc-exclude-list">${rows}</div>
      </div>
      <div class="hint" style="margin-bottom:10px">勾选的日期会进入我的课表与签到点名；跳过的日期保留记录、之后可恢复。</div>
      <div class="btn-row"><button class="primary" onclick="saveScheduleLesson('${courseId}')">确认排课</button><button class="ghost" data-close>取消</button></div>`);
    return;
  }
  openSheet(`排课 · ${course.name}`, `
    <div class="field"><label>班级</label><input value="${course.name}（${teacherName(course.teacherId)}）" disabled /></div>
    <div class="field"><label>上课日期</label><input id="sc-date" type="date" value="${todayLocal()}" /></div>
    <div class="field"><label>上课时间（下拉选择，分钟每 5 分钟一档）</label>
      <div class="field-row"><span style="align-self:center;color:var(--muted);font-size:13px">开始</span>${wheelTimeHtml('sc-start', '19:00')}</div>
      <div class="field-row" style="margin-top:8px"><span style="align-self:center;color:var(--muted);font-size:13px">至</span>${wheelTimeHtml('sc-end', '20:30')}</div>
    </div>
    <div class="field"><label>教室</label><select id="sc-room">${roomOptions(course.room || '')}</select></div>
    <button class="primary btn-block" onclick="saveScheduleLesson('${courseId}')">保存排课</button>`);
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
    saveData(data); closeSheet(); render();
    toast(toPush.length ? `已排课，铺开 ${toPush.length} 节后续课次，已进入我的课表与签到点名；点「同步到首页」才上首页` : '已排课，首节已进入我的课表与签到点名；点「同步到首页」才上首页');
    return;
  }
  // 分支二：追加单次课
  const date = document.getElementById('sc-date').value;
  const start = readWheelTime('sc-start');
  const end = readWheelTime('sc-end');
  const room = document.getElementById('sc-room').value.trim() || course.room || '教室1';
  if (!date || !start || !end) return toast('请填写日期和上课时间');
  if (start >= end) return toast('结束时间需晚于开始时间');
  const time = `${start}-${end}`;
  // 逐条冲突校验：老师/班级/学生/教室任一命中即弹窗拦截
  const conflicts = checkScheduleConflicts(course.teacherId, date, time, courseId, null, course.students, null, room, true);
  if (blockOnConflict(conflicts)) return;
  data.lessons.push({ id: 'l' + Date.now(), courseId, teacherId: course.teacherId, title: course.name, date, time, room, status: 'scheduled', repeat: 'once', attendance: {}, published: false, scheduled: true });
  saveData(data); closeSheet(); render(); toast('已排课，已进入我的课表与签到点名；点「同步到首页」才上首页');
};

// ============================================================
// G. 班级级 / 单节同步首页、撤回、全部同步（照搬 app.js 1848-1879）
// ============================================================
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
// 班级级同步：把该班所有已排课次一次性发布到首页，或整体撤回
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

// ============================================================
// G/E. 取消排课 / 取消整组加课 / 删除单节（照搬 app.js 1884-1935，confirm 换 confirmSheet）
// ============================================================
// 取消一组加课的排课：整组退出课表与签到点名（scheduled/published 置 false），记录保留，可再排回
window.cancelExtraGroup = function(id) {
  const l = data.lessons.find(x => x.id === id);
  if (!l) return;
  const groupSize = l.groupKey ? data.lessons.filter(x => x.groupKey === l.groupKey).length : 1;
  const msg = groupSize > 1
    ? `确定取消这组 ${groupSize} 节加课的排课吗？将退出我的课表与签到点名（记录保留，可重新排回）。`
    : '确定取消这节加课的排课吗？将退出我的课表与签到点名（记录保留，可重新排回）。';
  confirmSheet('取消整组加课排课', msg, '确认取消排课', () => {
    data.lessons.forEach(x => {
      if (l.groupKey && x.groupKey === l.groupKey) { x.scheduled = false; x.published = false; }
      else if (!l.groupKey && x.id === id) { x.scheduled = false; x.published = false; }
    });
    saveData(data); render(); toast('已取消排课，加课记录保留');
  }, true);
};

// 取消排课：撤销落定，退出签到点名，并从首页移除（保留课程信息在我的课表）
// 周期班连带撤销同班所有已排课次（含 recurring 铺开节），使班级回流「未排课班级」
window.cancelSchedule = function(id) {
  const l = data.lessons.find(x => x.id === id);
  if (!l) return;
  confirmSheet('取消排课', '确定取消排课吗？该班级课程将退出签到点名，并从排课首页移除（保留课程信息）。', '确认取消排课', () => {
    const courseId = l.courseId;
    data.lessons.forEach(x => {
      if (x.courseId === courseId && x.scheduled) {
        x.scheduled = false;
        x.published = false;
      }
    });
    saveData(data); render(); toast('已取消排课，班级回到未排课');
  }, true);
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
  confirmSheet('删除课次', confirmMsg, '确认删除', () => {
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
  }, true);
};

// ============================================================
// E. 加课（照搬 app.js 3327-3476）
// ============================================================
// 列出当前老师名下「已取消(skipped)、可被补课关联」的原课，供加课下拉选择
function sourceLessonOptions(selectedId) {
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

// 加课表单：editLesson 传入已存在课次用于回填，否则为空表单；presetCourseId 为预选班级
window.openExtraLesson = function(editLesson, presetCourseId) {
  const l = editLesson || null;
  const myCourses = data.courses.filter(c => c.teacherId === currentTeacherId).sort(byCourseOrder);
  const courseOptions = ['<option value="">不关联班级（单独点名这一节）</option>']
    .concat(myCourses.map(c => `<option value="${c.id}" ${l && l.courseId === c.id ? 'selected' : ''}>${c.name}（${(c.students || []).length} 名学生）</option>`))
    .join('');
  const existing = data.students.filter(s => !s.archived).map(s =>
    `<label class="pick-row" style="display:flex;align-items:center;gap:10px;padding:10px 0;border-bottom:1px solid var(--line)">
      <input type="checkbox" value="${s.id}" data-ex-student ${l && (l.studentIds || []).includes(s.id) ? 'checked' : ''}><span style="flex:1">${s.name}</span></label>`).join('');
  const [es, ee] = (l?.time || '19:00-20:30').split('-');
  const defStartDate = l?.date || todayLocal();
  const placeholderTitle = l?.title || `例如：${data.courses.find(c => c.id === presetCourseId)?.name || '本班'} 额外加一节复习`;
  const repeatMode = l?.repeatMode || 'once';
  const exWeekdays = Array.isArray(l?.weekdays) ? l.weekdays : [];
  const exWeekdayPick = [1, 2, 3, 4, 5, 6, 0].map(d => {
    const checked = exWeekdays.includes(d) ? 'checked' : '';
    return `<label style="display:inline-flex;align-items:center;gap:4px;padding:6px 10px;background:var(--primary-soft);border-radius:999px"><input type="checkbox" value="${d}" data-ex-wd ${checked}><span>${WEEKDAY_NAMES[d]}</span></label>`;
  }).join('');
  const saveBtn = l ? `saveExtraLesson('${l.id}')` : 'saveExtraLesson()';
  openSheet(l ? '编辑加课' : '加一节额外课', `
    <div class="field"><label>授课老师</label><div class="row-sub" style="padding:12px;background:#f6f8fc;border-radius:12px">${teacherName(currentTeacherId)}（当前老师本人授课）</div></div>
    <div class="field"><label>所属班级（选已有班自动带出该班学生；也可不关联单独点名）</label>
      <select id="ex-course" onchange="syncExCourseStudents()">${courseOptions}</select>
    </div>
    <div class="field"><label>课程标题</label><input id="ex-name" value="${l?.title || ''}" placeholder="${placeholderTitle}" /></div>
    <div class="field"><label>补课说明（可选，例如：补 12/10 因停课取消的那节）</label><input id="ex-reason" value="${l?.extraReason || ''}" placeholder="说明这节是补哪次取消的课 / 为何额外加课" /></div>
    <div class="field"><label>关联被取消的原课（可选，便于追溯）</label>
      <select id="ex-source">${sourceLessonOptions(l?.sourceLessonId)}</select>
    </div>
    <div class="field"><label>重复方式</label><select id="ex-repeatMode" onchange="toggleExRepeatMode()">
      <option value="once" ${repeatMode === 'once' ? 'selected' : ''}>单次（只上这一次）</option>
      <option value="weekly" ${repeatMode === 'weekly' ? 'selected' : ''}>每周</option>
    </select></div>
    <div class="field" id="ex-weekdaysBox" style="display:${repeatMode === 'weekly' ? 'block' : 'none'}"><label>上课星期（勾选本周固定上课的星期）</label><div class="chip-row">${exWeekdayPick}</div></div>
    <div class="field"><label>${l ? '上课日期' : '首次上课日期'}</label><input id="ex-date" type="date" value="${defStartDate}" /></div>
    <div class="field"><label>上课时间（下拉选择，分钟每 5 分钟一档）</label>
      <div class="field-row"><span style="align-self:center;color:var(--muted);font-size:13px">开始</span>${wheelTimeHtml('ex-start', es || '19:00')}</div>
      <div class="field-row" style="margin-top:8px"><span style="align-self:center;color:var(--muted);font-size:13px">至</span>${wheelTimeHtml('ex-end', ee || '20:30')}</div>
    </div>
    <div class="field" id="ex-endDateBox" style="display:${repeatMode === 'weekly' ? 'block' : 'none'}"><label>结课截止日期（重复到此日为止）</label><input id="ex-endDate" type="date" value="${l?.endDate || ''}" /></div>
    <div class="field"><label>教室</label><select id="ex-room">${roomOptions(l?.room || '')}</select></div>
    <div class="field"><label>本节学生（勾选参加本节的学生）</label>
      <div class="field-row" style="margin-bottom:8px">
        <input type="search" id="ex-student-search" class="search-box" placeholder="搜索学生姓名" oninput="filterPickList('ex')" style="flex:1" />
        <button class="ghost" type="button" onclick="openNewStudentModal('ex')" style="min-height:44px">＋ 新建学生（插班生）</button>
      </div>
      <div id="ex-students">${existing}</div>
    </div>
    <button class="primary btn-block" onclick="${saveBtn}">${l ? '保存修改' : '保存（自动进课表并可签到点名）'}</button>`);
  window.toggleExRepeatMode();
  if (!l && presetCourseId) {
    document.getElementById('ex-course').value = presetCourseId;
    window.syncExCourseStudents();
  }
};
window.editExtraLesson = function(lessonId) {
  const l = data.lessons.find(x => x.id === lessonId);
  if (!l) return toast('加课不存在');
  window.openExtraLesson(l);
};
// 选已有班级时自动勾选该班学生（场景 A：本班学生加一节额外课时）
window.syncExCourseStudents = function() {
  const cid = document.getElementById('ex-course')?.value;
  const course = data.courses.find(c => c.id === cid);
  const members = course ? (course.students || []) : [];
  document.querySelectorAll('#ex-students input[data-ex-student]').forEach(cb => {
    cb.checked = members.includes(cb.value);
  });
};

window.saveExtraLesson = function(editLessonId) {
  const name = document.getElementById('ex-name').value.trim();
  const extraReason = document.getElementById('ex-reason').value.trim();
  const sourceLessonId = document.getElementById('ex-source')?.value || '';
  const courseId = document.getElementById('ex-course')?.value || '';
  const date = document.getElementById('ex-date').value;
  const start = readWheelTime('ex-start');
  const end = readWheelTime('ex-end');
  const repeatMode = document.getElementById('ex-repeatMode').value; // once | weekly
  const endDate = document.getElementById('ex-endDate')?.value || '';
  const weekdays = [...document.querySelectorAll('#ex-weekdaysBox input[data-ex-wd]:checked')].map(i => Number(i.value));
  const room = document.getElementById('ex-room').value.trim() || '教室1';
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
  saveData(data); closeSheet(); render(); toast(editing ? '加课已修改' : '额外课已添加，已进入我的课表并可签到点名');
};

// ============================================================
// H. 周期课单节操作：本节调课 / 本节停课 / 恢复（照搬 app.js 3259-3324）
// ============================================================
window.openRescheduleLesson = function(lessonId) {
  const l = data.lessons.find(x => x.id === lessonId);
  if (!l) return toast('课次不存在');
  if (l.status === 'completed') return toast('已点名完成的课次不能再调课');
  const [es, ee] = (l.time || '19:00-20:30').split('-');
  openSheet(`本节调课 · ${lessonDisplayName(l)}`, `
    <div class="field"><label>班级 / 课程</label><div class="row-sub" style="padding:12px;background:#f6f8fc;border-radius:12px">${lessonDisplayName(l)}（${teacherName(l.teacherId)}）</div></div>
    <div class="field"><label>仅调整这一节（其他周次不变）</label><div class="row-sub" style="padding:12px;background:#f6f8fc;border-radius:12px">当前：${l.date} ${l.time}${l.room ? '｜' + l.room : ''}</div></div>
    <div class="field"><label>新上课日期</label><input id="rs-date" type="date" value="${l.date}" /></div>
    <div class="field"><label>新上课时间（下拉选择，分钟每 5 分钟一档）</label>
      <div class="field-row"><span style="align-self:center;color:var(--muted);font-size:13px">开始</span>${wheelTimeHtml('rs-start', es || '19:00')}</div>
      <div class="field-row" style="margin-top:8px"><span style="align-self:center;color:var(--muted);font-size:13px">至</span>${wheelTimeHtml('rs-end', ee || '20:30')}</div>
    </div>
    <div class="field"><label>教室</label><select id="rs-room">${roomOptions(l.room || '')}</select></div>
    <button class="primary btn-block" onclick="saveRescheduleLesson('${l.id}')">保存本节调课</button>`);
};
window.saveRescheduleLesson = function(lessonId) {
  const l = data.lessons.find(x => x.id === lessonId);
  if (!l) return toast('课次不存在');
  const date = document.getElementById('rs-date').value;
  const start = readWheelTime('rs-start');
  const end = readWheelTime('rs-end');
  const room = document.getElementById('rs-room').value.trim();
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
  saveData(data); closeSheet(); render(); toast('已只调整这一节，其他周次保持不变');
};
// 本节停课：填写取消原因/调整去向，标记 skipped，在课表原日期显示灰色「已取消」占位，可随时恢复
window.skipLesson = function(lessonId) {
  const l = data.lessons.find(x => x.id === lessonId);
  if (!l) return toast('课次不存在');
  if (l.status === 'completed') return toast('已点名完成的课次无需停课');
  openSheet('本节停课 · ' + lessonDisplayName(l), `
    <div class="field"><label>课程 / 时间</label><div class="row-sub" style="padding:12px;background:#f6f8fc;border-radius:12px">${lessonDisplayName(l)}｜${l.date} ${weekdayLabel(l.date)} ${l.time}${l.room ? '｜' + l.room : ''}</div></div>
    <div class="field"><label>取消原因（选填，会显示在灰色占位上）</label><input id="skip-reason" placeholder="例如：老师临时有事 / 学生请假" value="${l.skipReason || ''}" /></div>
    <div class="field"><label>调整去向（选填，例如：已改到 12-10 晚 / 用加课补上）</label><input id="skip-dest" placeholder="例如：改到 12-10 19:00，或用加课补上" value="${l.skipDest || ''}" /></div>
    <div class="hint" style="margin-bottom:10px">这一节会在原日期位置显示灰色「已取消」占位，其他周次不受影响；之后可随时恢复。</div>
    <div class="btn-row"><button class="primary" onclick="confirmSkipLesson('${l.id}')">确认停课</button><button class="ghost" data-close>取消</button></div>`);
};
window.confirmSkipLesson = function(lessonId) {
  const l = data.lessons.find(x => x.id === lessonId);
  if (!l) return toast('课次不存在');
  l.skipped = true;
  l.skipReason = document.getElementById('skip-reason').value.trim();
  l.skipDest = document.getElementById('skip-dest').value.trim();
  saveData(data); closeSheet(); render(); toast('本节已停课，原日期显示为已取消占位，其他周次不变');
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

// ============================================================
// A. M.views.myClasses 班级页（照搬 app.js 1513-1671）
// ============================================================
window.setClassesTab = function(t) { classesTab = t; render(); };

// 单节状态标签（照搬 app.js 1598-1603）
function classLessonStatusTag(l) {
  if (l.skipped) return '<span class="badge gray">已取消</span>';
  if (l.status === 'completed') return '<span class="badge green">已完成</span>';
  if (l.overridden) return '<span class="badge orange">已调整</span>';
  return '<span class="badge blue">已排</span>';
}

M.views.myClasses = function() {
  const content = document.getElementById('content');
  const mine = data.courses.filter(c => c.teacherId === currentTeacherId);
  let html = `
    <div class="sticky-bar">
      <div class="btn-row">
        <button class="primary" onclick="openClassForm()">＋ 新建班级</button>
        <button class="ghost" onclick="if(window.openImportModal){openImportModal();}else{openPage('importPage');}">⬆ 导入 Excel 建班</button>
      </div>
    </div>`;
  if (!mine.length) {
    html += '<div class="empty">当前老师还没有班级，点上方「＋ 新建班级」建立班级信息。</div>';
    content.innerHTML = html;
    return;
  }
  const lessonsOf = c => dedupeLessons(data.lessons.filter(l => l.courseId === c.id)).sort((a, b) => a.date.localeCompare(b.date) || a.time.localeCompare(b.time));
  // 应上节：已落定、未停课、非额外课（调课后的实际节仍是同一条 lesson，计入判定）
  const dueLessons = c => lessonsOf(c).filter(l => l.scheduled && !l.skipped && l.kind !== 'extra');
  // 已上完：存在应上节，且全部完成点名（含调课改期后的实际节）
  const isFinished = c => { const due = dueLessons(c); return due.length > 0 && due.every(l => l.status === 'completed'); };
  const unscheduled = mine.filter(c => dueLessons(c).length === 0).sort(byCourseOrder);
  const finished = mine.filter(c => isFinished(c)).sort(byCourseOrder);
  const scheduled = mine.filter(c => dueLessons(c).length > 0 && !isFinished(c)).sort(byCourseOrder);

  const renderCard = (c, idx) => {
    const lessons = lessonsOf(c);
    // 学生名册胶囊：在册 + 已退出（历史保留）
    const roster = c.roster || {};
    const activeChips = (c.students || []).map(sid => {
      const s = data.students.find(x => x.id === sid);
      const name = s?.name || '未命名学生';
      return `<button class="chip" onclick="openRosterStudent('${c.id}','${sid}')">${name}</button>`;
    }).join('') || '<span class="card-sub">未分配</span>';
    const leftChips = Object.keys(roster).filter(sid => !c.students.includes(sid)).map(sid => {
      const s = data.students.find(x => x.id === sid);
      const name = s?.name || '未命名学生';
      return `<button class="chip leave" onclick="openRosterStudent('${c.id}','${sid}')">${name}·已退出</button>`;
    }).join('');
    const leftBlock = leftChips ? `<div class="card-sub" style="margin-top:8px">已退出（历史考勤保留）</div><div class="chip-row">${leftChips}</div>` : '';

    const scheduledLesson = lessons.find(l => l.scheduled);
    const courseLessons = lessonsOf(c).filter(l => l.scheduled);
    const anyPublished = courseLessons.some(l => l.published);
    const isFinishedCard = finished.some(f => f.id === c.id);

    // 班级级按钮：编辑 → 加课 → 排课/取消排课 → 同步首页/撤回 → 删除班级
    const editBtn = `<button class="ghost" onclick="event.stopPropagation();openClassForm('${c.id}')">编辑</button>`;
    const extraBtn = `<button class="soft-btn" onclick="event.stopPropagation();openExtraLesson(null, '${c.id}')">加课</button>`;
    const scheduleBtn = scheduledLesson
      ? `<button class="danger-ghost" onclick="event.stopPropagation();cancelSchedule('${scheduledLesson.id}')">取消排课</button>`
      : `<button class="soft-btn" onclick="event.stopPropagation();openScheduleLesson('${c.id}')">排课</button>`;
    const syncBtn = scheduledLesson
      ? (anyPublished
          ? `<button class="ghost" onclick="event.stopPropagation();unsyncCourseFromHome('${c.id}')">撤回首页</button>`
          : `<button class="soft-btn" onclick="event.stopPropagation();syncCourseToHome('${c.id}')">同步首页</button>`)
      : '';
    const delClassBtn = `<button class="danger-ghost" onclick="event.stopPropagation();deleteClass('${c.id}')">删除班级</button>`;
    // 已上完班级：课次已全部完成，不再允许编辑/加课/排课/同步，只保留删除整个班级
    const classBtnGroup = isFinishedCard ? delClassBtn : `${editBtn}${extraBtn}${scheduleBtn}${syncBtn}${delClassBtn}`;

    // 加时课行：编辑(改这节/整组)、再加一节、取消排课(整组退出)、删除这节
    const extras = lessons.filter(l => l.kind === 'extra');
    const extraRows = extras.map(l => {
      const src = l.sourceLessonId ? data.lessons.find(x => x.id === l.sourceLessonId) : null;
      const srcTag = src ? `<span class="badge purple">补 ${weekdayLabel(src.date)} ${src.date}</span>` : '';
      const reasonLine = l.extraReason ? `<div class="row-sub" style="margin-top:4px">📝 ${l.extraReason}</div>` : '';
      return `<div class="lesson-row" style="flex-wrap:wrap">
        <div class="l-body">
          <div class="row-title">${weekdayLabel(l.date)} ${l.date} ${l.time} ${srcTag}</div>
          <div class="row-sub">${l.room || '未填'}｜加课 ${classLessonStatusTag(l)}</div>
          ${reasonLine}
          <div class="card-actions" style="margin-top:8px">
            <button class="ghost" onclick="event.stopPropagation();editExtraLesson('${l.id}')">编辑</button>
            <button class="soft-btn" onclick="event.stopPropagation();openExtraLesson(null, '${c.id}')">再加一节</button>
            <button class="danger-ghost" onclick="event.stopPropagation();cancelExtraGroup('${l.id}')">取消整组</button>
            <button class="danger-ghost" onclick="event.stopPropagation();deleteLessonRow('${l.id}')">删除这节</button>
          </div>
        </div>
      </div>`;
    }).join('');

    const statusBadge = isFinishedCard
      ? '<span class="badge green">已上完</span>'
      : scheduledLesson ? '<span class="badge blue">已排课</span>' : '<span class="badge gray">未排课</span>';

    return `<div class="card">
      <div class="card-head">
        <div class="row-main">
          <div class="card-title">${c.name}</div>
          <div class="card-sub">${teacherName(c.teacherId)}｜${(c.students || []).length} 名学生</div>
        </div>
        ${statusBadge}
      </div>
      <div class="chip-row">${activeChips}</div>
      ${leftBlock}
      <div class="row-sub" style="margin-top:8px">${courseRuleText(c)}</div>
      <div class="card-actions">${classBtnGroup}</div>
      ${extras.length ? `<div style="margin-top:10px"><div class="card-sub" style="margin-bottom:4px">加时课</div>${extraRows}</div>` : ''}
    </div>`;
  };

  const renderGroup = (title, list, emptyText) => `
    ${list.length
      ? list.map((c, i) => renderCard(c, i)).join('')
      : `<div class="empty">${emptyText}</div>`}`;

  const tabs = `
    <div class="seg">
      <button class="${classesTab === 'unscheduled' ? 'active' : ''}" onclick="setClassesTab('unscheduled')">未排课（${unscheduled.length}）</button>
      <button class="${classesTab === 'scheduled' ? 'active' : ''}" onclick="setClassesTab('scheduled')">已排课（${scheduled.length}）</button>
      <button class="${classesTab === 'finished' ? 'active' : ''}" onclick="setClassesTab('finished')">已上完（${finished.length}）</button>
    </div>`;
  html += tabs;
  if (classesTab === 'unscheduled') {
    html += renderGroup('未排课班级', unscheduled, '暂无未排课班级，可点上方「新建班级」或在已排课班级继续加课。');
  } else if (classesTab === 'finished') {
    html += renderGroup('已上完班级', finished, '暂无已上完班级：班级全部应上节完成点名后会自动归入这里。');
  } else {
    html += renderGroup('已排课班级', scheduled, '暂无已排课班级，点未排课班级操作里的「排课」安排课程。');
  }
  content.innerHTML = html;
};

// ============================================================
// H. M.views.mySchedule 课表页（照搬 app.js 1738-1845 / 1793-1800）
// ============================================================
window.setScheduleView = function(v) { scheduleView = v; render(); };
window.shiftMonth = function(delta) {
  let [y, m] = monthCursor.split('-').map(Number);
  const d = new Date(y, m - 1 + delta, 1);
  monthCursor = `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}`;
  render();
};
window.shiftYear = function(delta) { yearCursor = yearCursor + delta; render(); };
window.switchWeek = function(delta) { weekOffset = weekOffset + delta; render(); };
window.backThisWeek = function() { weekOffset = 0; render(); };
window.setSummaryCourse = function(v) { summaryCourseId = v; render(); };

// 课表单节行：普通节给出调课/停课/同步撤回；skipped 节灰显占位给恢复/先调时间
function scheduleLessonRow(l) {
  const done = l.status === 'completed';
  if (l.skipped) {
    const reason = l.skipReason ? `<div class="row-sub">原因：${l.skipReason}</div>` : '';
    const dest = l.skipDest ? `<div class="row-sub">去向：${l.skipDest}</div>` : '';
    return `<div class="lesson-row" style="opacity:.6">
      <div class="l-time">${l.time}</div>
      <div class="l-body">
        <div class="row-title">已取消 · ${lessonDisplayName(l)}</div>
        ${reason}${dest}
        <div class="card-actions" style="margin-top:8px">
          <button class="soft-btn" onclick="restoreSkippedLesson('${l.id}')">恢复本节</button>
          <button class="ghost" onclick="openRescheduleLesson('${l.id}')">先调时间</button>
        </div>
      </div>
    </div>`;
  }
  const subBits = [teacherName(l.teacherId)];
  if (l.room) subBits.push(l.room);
  const syncBtn = l.published
    ? `<button class="ghost" onclick="unsyncLesson('${l.id}')">撤回首页</button>`
    : `<button class="soft-btn" onclick="publishLesson('${l.id}')">同步首页</button>`;
  const opBtns = done
    ? syncBtn
    : `<button class="ghost" onclick="openRescheduleLesson('${l.id}')">本节调课</button>
       <button class="danger-ghost" onclick="skipLesson('${l.id}')">本节停课</button>
       ${syncBtn}`;
  return `<div class="lesson-row">
    <div class="l-time">${l.time}</div>
    <div class="l-body">
      <div class="row-title">${lessonDisplayName(l)}${done ? ' · 已上' : ''} ${classLessonStatusTag(l)}</div>
      <div class="row-sub">${subBits.join('｜')}</div>
      <div class="card-actions" style="margin-top:8px">${opBtns}</div>
    </div>
  </div>`;
}

M.views.mySchedule = function() {
  const content = document.getElementById('content');
  // 我的课表：本人班级课次 ＋ 以本人为授课老师的额外课 ＋ 本人创建的额外课；
  // skipped 节不过滤掉，在原日期显示为灰色「已取消」占位。
  const mine = data.lessons.filter(l => {
    if (!l.scheduled) return false; // 未排课草稿不进入课表网格
    if (!isMineLesson(l)) return false;
    return true;
  });
  const keyOf = l => (l.kind === 'extra' || !l.courseId) ? '__extra__' : l.courseId;
  const displayMine = summaryCourseId ? mine.filter(l => keyOf(l) === summaryCourseId) : mine;
  // 汇总统计按当前视图范围过滤（照搬 app.js scheduleSummaryHtml 的 inRange 判定）
  const inRangeMine = displayMine.filter(l => {
    if (scheduleView === 'week') return new Set(weekDates(weekOffset)).has(l.date);
    if (scheduleView === 'month') return l.date.startsWith(monthCursor);
    return l.date.startsWith(String(yearCursor));
  });
  const draftCount = mine.filter(l => !l.published && l.scheduled).length;

  // 汇总选班下拉（含额外课项）
  const myCourses = data.courses.filter(c => c.teacherId === currentTeacherId);
  const hasExtra = mine.some(l => l.kind === 'extra' || !l.courseId);
  const opts = [`<option value="" ${summaryCourseId === '' ? 'selected' : ''}>全部班级</option>`];
  myCourses.forEach(c => opts.push(`<option value="${c.id}" ${summaryCourseId === c.id ? 'selected' : ''}>${c.name}</option>`));
  if (hasExtra) opts.push(`<option value="__extra__" ${summaryCourseId === '__extra__' ? 'selected' : ''}>额外课</option>`);

  const rangeLabel = scheduleView === 'week' ? weekLabel(weekOffset) : scheduleView === 'month' ? mobileMonthLabel() : `${yearCursor} 年`;
  const total = inRangeMine.length;
  const done = inRangeMine.filter(l => l.status === 'completed').length;
  const pending = total - done;

  // 各班级节数排行（仅全部班级时展示，照搬 app.js 1706-1722）：
  // 分组基于未被选班过滤的全集 mine，不用已过滤的 displayMine；skipped 节不计入。
  const nameOfKey = k => k === '__extra__' ? '额外课' : courseName(k);
  let bars = '';
  if (!summaryCourseId) {
    const validMine = mine.filter(l => !l.skipped);
    const rangeMine = validMine.filter(l => {
      if (scheduleView === 'week') return new Set(weekDates(weekOffset)).has(l.date);
      if (scheduleView === 'month') return l.date.startsWith(monthCursor);
      return l.date.startsWith(String(yearCursor));
    });
    const groups = {};
    rangeMine.forEach(l => {
      const k = keyOf(l);
      groups[k] = groups[k] || { total: 0, done: 0 };
      groups[k].total++;
      if (l.status === 'completed') groups[k].done++;
    });
    // 按学段→年级→册次→时间排序，额外课（无 course 记录）排最后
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
      return `<div class="summary-bar-row"><span class="sbr-name">${nameOfKey(k)}</span><span class="sbr-track"><span class="sbr-fill" style="width:${pct}%"></span></span><span class="sbr-num">${g.total} 节${g.done ? `（已完成 ${g.done}）` : ''}</span></div>`;
    }).join('') || '<div class="row-sub">本周期暂无排课节次</div>'}</div>`;
  }

  const viewTabs = `
    <div class="seg">
      <button class="${scheduleView === 'week' ? 'active' : ''}" onclick="setScheduleView('week')">周视图</button>
      <button class="${scheduleView === 'month' ? 'active' : ''}" onclick="setScheduleView('month')">月视图</button>
      <button class="${scheduleView === 'year' ? 'active' : ''}" onclick="setScheduleView('year')">年视图</button>
    </div>`;
  const nav = scheduleView === 'week'
    ? `<button onclick="switchWeek(-1)">上一周</button>${weekOffset !== 0 ? '<button onclick="backThisWeek()">回到本周</button>' : ''}<button onclick="switchWeek(1)">下周</button>`
    : scheduleView === 'month'
    ? `<button onclick="shiftMonth(-1)">上月</button><button onclick="shiftMonth(1)">下月</button>`
    : `<button onclick="shiftYear(-1)">上一年</button><button onclick="shiftYear(1)">下一年</button>`;

  // 视图主体：周=七天日卡；月=当月有课日期日卡；年=12 个月卡片
  let body = '';
  const today = todayLocal();
  if (scheduleView === 'week') {
    const dates = weekDates(weekOffset);
    body = dates.map(date => {
      const dayLessons = dedupeLessons(displayMine.filter(l => l.date === date)).sort((a, b) => a.time.localeCompare(b.time));
      const isToday = date === today;
      return `<div class="day-card">
        <div class="day-head"><span class="d-title">${weekdayLabel(date)} ${date.slice(5)}</span>${isToday ? '<span class="d-today">今天</span>' : ''}</div>
        ${dayLessons.length ? dayLessons.map(scheduleLessonRow).join('') : '<div class="empty" style="padding:16px 0">当天无课</div>'}
      </div>`;
    }).join('');
  } else if (scheduleView === 'month') {
    const [y, m] = monthCursor.split('-').map(Number);
    const daysInMonth = new Date(y, m, 0).getDate();
    const dayList = [];
    for (let d = 1; d <= daysInMonth; d++) dayList.push(`${y}-${pad2(m)}-${pad2(d)}`);
    const dated = dayList.filter(date => displayMine.some(l => l.date === date));
    body = `<div class="badge blue" style="margin-bottom:10px">本月共 ${displayMine.filter(l => l.date.startsWith(monthCursor)).length} 节课</div>`;
    body += dated.map(date => {
      const dayLessons = dedupeLessons(displayMine.filter(l => l.date === date)).sort((a, b) => a.time.localeCompare(b.time));
      const isToday = date === today;
      return `<div class="day-card">
        <div class="day-head"><span class="d-title">${weekdayLabel(date)} ${date.slice(5)}</span>${isToday ? '<span class="d-today">今天</span>' : ''}</div>
        ${dayLessons.map(scheduleLessonRow).join('')}
      </div>`;
    }).join('') || '<div class="empty">本月无课</div>';
  } else {
    const yearLessons = displayMine.filter(l => l.date.startsWith(String(yearCursor)));
    const cards = [];
    for (let m = 1; m <= 12; m++) {
      const prefix = `${yearCursor}-${pad2(m)}`;
      const list = dedupeLessons(yearLessons.filter(l => l.date.startsWith(prefix))).sort((a, b) => a.date.localeCompare(b.date) || a.time.localeCompare(b.time));
      cards.push({ m, list });
    }
    body = `<div class="badge blue" style="margin-bottom:10px">${yearCursor} 年共 ${yearLessons.length} 节课</div>`;
    body += cards.map(({ m, list }) => {
      const rows = list.slice(0, 6).map(l => scheduleLessonRow(l)).join('');
      const more = list.length > 6 ? `<div class="row-sub">…共 ${list.length} 节，其余略</div>` : '';
      return `<div class="day-card">
        <div class="day-head"><span class="d-title">${m} 月</span><span class="badge blue">${list.length} 节</span></div>
        ${rows || '<div class="empty" style="padding:16px 0">本月无课</div>'}${more}
      </div>`;
    }).join('');
  }

  // 已停课节（skipped）：单独列出，可恢复；不占用课表
  const skippedList = data.lessons.filter(l => l.skipped && l.scheduled && isMineLesson(l))
    .sort((a, b) => a.date.localeCompare(b.date) || a.time.localeCompare(b.time));
  let skippedPanel = '';
  if (skippedList.length) {
    skippedPanel = `<div class="card">
      <div class="card-head"><div class="row-main"><div class="card-title">已取消待恢复的节（${skippedList.length}）</div>
      <div class="card-sub">这些节在课表原日期显示为灰色「已取消」占位，已退出签到点名，可随时恢复；其他周次不受影响</div></div></div>
      ${skippedList.map(l => `<div class="lesson-row">
        <div class="l-time">${l.time}</div>
        <div class="l-body">
          <div class="row-title">${lessonDisplayName(l)}</div>
          <div class="row-sub">${l.date} ${weekdayLabel(l.date)}${l.skipReason ? '｜原因：' + l.skipReason : ''}${l.skipDest ? '｜去向：' + l.skipDest : ''}</div>
          <div class="card-actions" style="margin-top:8px">
            <button class="soft-btn" onclick="restoreSkippedLesson('${l.id}')">恢复本节</button>
            <button class="ghost" onclick="openRescheduleLesson('${l.id}')">先调时间</button>
          </div>
        </div>
      </div>`).join('')}
    </div>`;
  }

  content.innerHTML = `
    <div class="card">
      <div class="nav-bar">
        <span class="nav-label">${rangeLabel}</span>
        ${nav}
      </div>
      ${viewTabs}
      <div class="field" style="margin-bottom:10px">
        <label>汇总选班（空=全部班级，含额外课）</label>
        <select onchange="setSummaryCourse(this.value)" aria-label="选择班级">${opts.join('')}</select>
      </div>
      <div class="row-sub" style="margin-bottom:10px">
        <span class="badge purple">课程在「我的班级」点排课后自动进入此处；点「同步」后才会出现在排课首页</span>
        ${draftCount ? `<span class="badge orange">${draftCount} 节待同步</span>` : ''}
      </div>
      <div class="card-sub" style="margin-bottom:10px">
        共 <strong>${total}</strong> 节 <span class="badge green">已完成 ${done}</span> <span class="badge blue">待点名 ${pending}</span>
      </div>
      ${bars}
    </div>
    ${body}
    ${skippedPanel}`;
};
