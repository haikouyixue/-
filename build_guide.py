# -*- coding: utf-8 -*-
"""生成《海口易学 新老师操作指南.docx》：真实截图 + 文字，可打印。"""
import os
from docx import Document
from docx.shared import Cm, Pt, RGBColor
from docx.enum.text import WD_ALIGN_PARAGRAPH
from docx.enum.section import WD_SECTION
from docx.oxml.ns import qn
from docx.oxml import OxmlElement

ROOT = "/home/user/Doubao/chats/38457239928102914"
IMG = os.path.join(ROOT, "images")
OUT = os.path.join(ROOT, "海口易学_新老师操作指南.docx")

PRIMARY = RGBColor(0x1D, 0x3F, 0x9E)   # 暖靛蓝
GOLD = RGBColor(0xD9, 0x77, 0x06)
GRAY = RGBColor(0x66, 0x66, 0x66)

doc = Document()

# 页面：A4，边距 2cm
sec = doc.sections[0]
sec.page_width, sec.page_height = Cm(21.0), Cm(29.7)
sec.top_margin = sec.bottom_margin = Cm(2.0)
sec.left_margin = sec.right_margin = Cm(2.0)

# 默认正文字体
normal = doc.styles["Normal"]
normal.font.name = "微软雅黑"
normal.font.size = Pt(10.5)
normal._element.rPr.rFonts.set(qn("w:eastAsia"), "微软雅黑")


def set_cn(run, font="微软雅黑"):
    run.font.name = font
    r = run._element
    r.rPr.rFonts.set(qn("w:eastAsia"), font)


def para(text="", size=10.5, bold=False, color=None, align=None, before=4, after=4, font="微软雅黑"):
    p = doc.add_paragraph()
    if align:
        p.alignment = align
    p.paragraph_format.space_before = Pt(before)
    p.paragraph_format.space_after = Pt(after)
    p.paragraph_format.line_spacing = 1.35
    if text:
        r = p.add_run(text)
        r.font.size = Pt(size)
        r.bold = bold
        if color:
            r.font.color.rgb = color
        set_cn(r, font)
    return p


def bullet(text, size=10.5):
    p = doc.add_paragraph(style="List Bullet")
    p.paragraph_format.space_before = Pt(2)
    p.paragraph_format.space_after = Pt(2)
    p.paragraph_format.line_spacing = 1.3
    r = p.add_run(text)
    r.font.size = Pt(size)
    set_cn(r)
    return p


def h1(num, text):
    p = doc.add_paragraph()
    p.paragraph_format.space_before = Pt(16)
    p.paragraph_format.space_after = Pt(6)
    r = p.add_run(f"{num}　{text}")
    r.font.size = Pt(15)
    r.bold = True
    r.font.color.rgb = PRIMARY
    set_cn(r)
    # 下边框
    pPr = p._p.get_or_add_pPr()
    pbdr = OxmlElement("w:pBdr")
    bottom = OxmlElement("w:bottom")
    bottom.set(qn("w:val"), "single")
    bottom.set(qn("w:sz"), "6")
    bottom.set(qn("w:space"), "4")
    bottom.set(qn("w:color"), "1D3F9E")
    pbdr.append(bottom)
    pPr.append(pbdr)
    return p


def h2(text):
    p = doc.add_paragraph()
    p.paragraph_format.space_before = Pt(10)
    p.paragraph_format.space_after = Pt(3)
    r = p.add_run(text)
    r.font.size = Pt(12)
    r.bold = True
    r.font.color.rgb = GOLD
    set_cn(r)
    return p


def shot(fname, caption, width=16.0):
    path = os.path.join(IMG, fname)
    p = doc.add_paragraph()
    p.alignment = WD_ALIGN_PARAGRAPH.CENTER
    p.paragraph_format.space_before = Pt(6)
    p.paragraph_format.space_after = Pt(2)
    p.add_run().add_picture(path, width=Cm(width))
    c = doc.add_paragraph()
    c.alignment = WD_ALIGN_PARAGRAPH.CENTER
    c.paragraph_format.space_after = Pt(10)
    r = c.add_run(caption)
    r.font.size = Pt(9)
    r.font.color.rgb = GRAY
    set_cn(r)


# ============ 封面 ============
for _ in range(3):
    doc.add_paragraph()
p = para("海口易学 · 课时管理系统", size=26, bold=True, color=PRIMARY,
         align=WD_ALIGN_PARAGRAPH.CENTER, before=0, after=6)
para("新老师小白操作指南", size=22, bold=True, align=WD_ALIGN_PARAGRAPH.CENTER, after=18)
para("排课 · 签到点名 · 中途加入退出 · 课时台账 · 云端实时同步",
     size=12, color=GRAY, align=WD_ALIGN_PARAGRAPH.CENTER, after=40)

# 网址与口令信息框
tbl = doc.add_table(rows=4, cols=2)
tbl.style = "Table Grid"
rows = [
    ("访问网址（发给小伙伴即可打开）", "https://haikouyixue.github.io/"),
    ("共享口令门（进入工作台第一道）", "123456"),
    ("李老师本人口令", "123"),
    ("林耀勋本人口令", "123456"),
]
for i, (k, v) in enumerate(rows):
    c0, c1 = tbl.rows[i].cells
    c0.width, c1.width = Cm(7.5), Cm(9.5)
    r0 = c0.paragraphs[0].add_run(k)
    r0.bold = True
    r0.font.size = Pt(10.5)
    set_cn(r0)
    r1 = c1.paragraphs[0].add_run(v)
    r1.font.size = Pt(10.5)
    set_cn(r1)

para("提示：网址打开后无需安装任何软件，手机、平板、电脑浏览器均可使用；"
     "所有数据自动保存在云端，换设备、刷新页面都不会丢。",
     size=10, color=GRAY, align=WD_ALIGN_PARAGRAPH.CENTER, before=20)
doc.add_page_break()

# ============ 一、快速开始 ============
h1("一", "快速开始：打开网址与登录")
para("1. 在浏览器地址栏输入网址 https://haikouyixue.github.io/ 打开本系统（建议收藏或添加到主屏幕）。")
para("2. 先输入「共享口令门」123456，点「进入」。")
para("3. 在老师列表里点自己的老师卡片「进入」；已设口令的老师会弹出口令框，输入本人口令即可进入工作台。")
shot("00_gate.png", "图 1-1　共享口令门：输入 123456 后点「进入」；页面下方有手机添加主屏幕说明。")

h2("把网页添加到手机主屏幕（一键打开，不用再记网址）")
bullet("Android（Chrome）：点浏览器右上角「⋮」→「添加到主屏幕 / 安装应用」。")
bullet("iPhone（Safari）：点底部「分享」→「添加到主屏幕」。")
bullet("添加后桌面出现「易学」图标，点它直接进入登录页，无需再输网址。")

# ============ 二、登录三步 ============
h1("二", "登录三步走")
h2("第 1 步：过口令门")
para("打开网址先看到「进入共享工作台」卡片，输入共享口令 123456，点「进入」（见图 1-1）。")
h2("第 2 步：选择你的老师身份")
para("进入后是老师选择页：点自己卡片上的「进入」。页面下方的「新增老师」表单用于新老师建档："
     "填姓名、登录口令（选填，留空则不设口令、点卡片直接进入）、再输一次口令，点「完成」。")
shot("00b_gate_teachers.png", "图 2-1　老师选择页：点「进入」登录；下方「新增老师」表单可为本机新老师建档。")
h2("第 3 步：输入本人口令")
para("已设口令的老师会弹出「输入本人登录口令」框，输入正确口令后点「进入工作台」；"
     "未设口令的老师点卡片直接进入，不再弹框。")
shot("00d_login_passcode.png", "图 2-2　本人口令校验弹窗：输入本人口令后点「进入工作台」。")

# ============ 三、首页排课 ============
h1("三", "首页排课（全员共享课表）")
para("登录后默认进入「首页排课」。这里是全体老师课表的共享视图：")
bullet("自己的课块为蓝底白字；其他老师的课块为灰底，仅供查看，不能改动。")
bullet("顶部两张卡片显示在册老师数、在读学生数，点卡片可查看老师/学生信息。")
bullet("右上角可切换「周视图 / 月视图 / 年视图」，并用「上一周 / 下周课表」翻页。")
bullet("「排课防重复 已开启」：同一时间同一教室不会被重复排课。")
shot("01_home_dashboard.png", "图 3-1　首页排课：蓝色为本人课块，灰色为其他老师共享课块；顶部为老师/学生统计。")

# ============ 四、我的班级 ============
h1("四", "我的班级：建档、编辑、加课、删除")
para("左侧菜单点「我的班级」，可看到自己名下的班级列表，分「未排课班级 / 已排课班级 / 已上完班级」三个页签。"
     "每张班级卡片右侧有一排操作按钮：")
bullet("编辑：修改班级名称、时间、教室、学生名单。")
bullet("加课：为本班单独加一节额外课（补课、临时加课）。")
bullet("取消排课：取消该班全部课次（历史记录保留）。")
bullet("撤回首页：把本班从共享首页隐藏（不删数据）。")
bullet("删除：删除该班及其课次（需谨慎，删除前会有确认）。")
shot("02_my_classes.png", "图 4-1　我的班级列表：三张已排课班级卡片，右侧为编辑/加课/取消排课/撤回首页/删除按钮。")

h2("新建班级（点「＋ 新建班级」）")
para("弹窗内逐项填写：")
bullet("授课老师：自动带入当前登录老师，只读。")
bullet("班级名称（课程科目）：如「高一培优班」。")
bullet("重复方式：单次（只上这一次）或每周（按星期循环排课）。")
bullet("首次上课日期、上课时间（开始～结束，按 5 分钟一档下拉选择）、结课截止日期、教室。")
bullet("班级学生：在勾选池里搜索并勾选本班学生；没有的学生可点「＋ 新建学生」当场建档。")
bullet("最后点底部「保存班级信息（暂不排课）」。")
shot("09_new_class_modal.png", "图 4-2　新建班级弹窗（上半）：授课老师、班级名称、重复方式、首次上课日期、上课时间、教室。")
shot("09b_new_class_bottom.png", "图 4-3　新建班级弹窗（下半）：学生勾选池，可搜索姓名、点「＋ 新建学生」；选好后拉到底部点保存。")

h2("加一节额外课（补课 / 临时加课）")
para("在班级卡片点「加课」打开弹窗：选择所属班级（自动带出该班学生，也可不关联班级单独点名）、"
     "填写课程标题、补课说明（可选，注明补哪节取消的课）、关联被取消的原课（可选，便于追溯）、"
     "重复方式、日期时间、教室，保存后该节额外课进入课表与点名列表。")
shot("10_extra_lesson_modal.png", "图 4-4　加一节额外课弹窗：所属班级、课程标题、补课说明、关联原课、日期时间教室。")

# ============ 五、我的课表 ============
h1("五", "我的课表（本人课表视图）")
para("左侧菜单点「我的课表」，只显示自己的课程，顶部有排课汇总统计（本周节数、已完成、待点名）。"
     "课块内排版为：第一行是「已同步 / 未同步」徽标，第二行是「老师 ｜ 教室」，同一行完整显示，不截断。")
shot("03_my_schedule_v71.png", "图 5-1　我的课表周视图：徽标单独一行，老师与教室同一行；绿/蓝/紫为不同班级配色。")
bullet("切换周 / 月 / 年视图，或用「上一周 / 下周课表」翻页查看其他时间段。")
bullet("课程需先在「我的班级」点排课后，才会自动出现在这里；点「同步」后才出现在共享首页。")

# ============ 六、我的学生 ============
h1("六", "我的学生")
para("左侧菜单点「我的学生」，列表展示在册学生姓名、所在班级、星期与上课时间、累计上课次数、请假次数。"
     "右上角可按姓名筛选，可「导出 Excel」。上课/请假次数全部来自签到点名记录，加课单独成行。")
shot("04_my_students.png", "图 6-1　我的学生列表：含累计上课次数、请假次数，支持筛选与导出 Excel。")

# ============ 七、签到点名 ============
h1("七", "签到点名（上课自动累计课时）")
para("左侧菜单点「签到点名」，按当前视图范围列出「待点名课程」和「已点名课程」。"
     "每节课右侧有「签到点名 / 本节调课 / 本节停课」三个操作。")
shot("05_attendance_list.png", "图 7-1　待点名课程列表：显示课程、日期、星期、时间、学生与操作按钮。")
h2("点名弹窗怎么用")
para("点「签到点名」打开弹窗，逐人选择：上课 / 请假 / 未点名；可「＋ 补录新学生」把临时来听课的学生加入本次课程。"
     "选好后点「确认并累计课时」：选「上课」自动累计该生课时，选「请假」计入请假次数，点错可再次点名修改。")
shot("06_attendance_modal.png", "图 7-2　点名弹窗：每名学生一行下拉（上课/请假/未点名），底部「确认并累计课时」。")

# ============ 八、中途加入 / 退出 ============
h1("八", "中途加入 / 中途退出（重点）")
para("学生晚于开班才来、或学到一半退出，都不用改开班信息，在该生的名册弹窗里登记日期即可。"
     "入口：「我的班级」→ 对应班级卡片 → 点「点击编辑加入/退出时间」打开学生档案弹窗。")
shot("11_roster_join_leave.png", "图 8-1　学生档案（名册）弹窗：加入日期、退出日期、退出理由与操作按钮。")
h2("中途加入")
bullet("在「加入日期」填该生实际进入本班的日期（一般留空默认继承课程起止；晚于开班才需要改）。")
bullet("效果：加入日之前的旧课次不再计入该生，他只从加入日起出现在后续点名列表，不会被翻旧账。")
bullet("填好点「保存加入时间」。")
h2("中途退出")
bullet("在「退出日期」填最后一次上课的日期，「退出理由」选填（转学 / 时间冲突 / 退费）。")
bullet("点「登记退出」：退出日起该生从后续点名名单移除，但退出前的历史考勤与累计课时仍保留可查。")
h2("重新加回")
bullet("已退出的学生，弹窗会出现「重新加回」按钮，点一下即可恢复为在册，继续正常点名。")
para("规则小结：加入前旧节不计、退出日起移除、历史考勤与累计课时永久保留、可随时重新加回。",
     bold=True, color=PRIMARY)

# ============ 九、上课通知 ============
h1("九", "上课通知")
para("左侧菜单点「上课通知」，系统按每位老师的课表时间自动生成，无需手动新建。"
     "分「今天上课 / 未上课 / 已上课」三个页签，卡片显示班级、日期、时间段、教室、学生名单。")
shot("07_notifications.png", "图 9-1　上课通知（未上课页签）：本周待上课的班级、时间、教室与学生。")

# ============ 十、上课数据台账 ============
h1("十", "上课数据台账")
para("左侧菜单点「上课数据」，可「按班级看出勤」或「按学生看出勤」，用「选择班级」「全部时间」筛选。"
     "逐节显示学生考勤（上课/请假/未点名）与累计，支持「导出 Excel」，每节可点「编辑」修正记录。")
shot("08_ledger.png", "图 10-1　上课数据台账：按班级列出每节课考勤与累计，支持筛选与导出 Excel。")

# ============ 十一、云端同步 ============
h1("十一", "云端同步与数据可靠性")
para("本系统所有数据实时保存在云端（Supabase 云数据库），不是只存在本机浏览器：")
bullet("每次填写或修改（点名、加入/退出、建档、排课、加课、删除）后，顶部徽标会自动变为「已同步云端」。")
bullet("自动上云：修改后约 0.6 秒自动保存到云端，无需手动点保存。")
bullet("以云端为准：打开页面或点「刷新同步」时自动从云端拉取最新数据，换手机/换电脑、刷新页面都能看到最新内容。")
bullet("断网兜底：没网时操作先暂存在本机，联网后自动补传上云，不会丢。")
bullet("本机缓存仅作兜底，不要依赖本机保存；出现数据疑问先点右上角「刷新同步」。")
bullet("「重置数据」会清空本机缓存并以云端重建，非必要不要点。")

# ============ 十二、退出登录 ============
h1("十二", "退出登录")
para("点右上角「退出登录」，系统先保存当前数据再落回老师选择页。下次打开网址，重复「二、登录三步走」即可。")
shot("12_logout.png", "图 12-1　退出后回到老师选择页，可切换老师或重新登录。")

# ============ 附：常见问题 ============
h1("附", "常见问题")
bullet("为什么首页有灰色课块？那是其他老师的共享课表，正常现象，只能看不能改。")
bullet("我改的数据别人能看到吗？排课首页全员共享；我的班级/课表/签到/台账只显示本人内容，互不干扰。")
bullet("页面显示的数据好像旧了？点右上角「刷新同步」从云端拉取最新。")
bullet("手机上字太小？双指放大，或把网页添加到主屏幕后用图标打开。")
bullet("忘记本人口令？联系系统管理员在云端重置，不要自行清理浏览器数据。")

doc.save(OUT)
print("saved:", OUT)
