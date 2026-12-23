// 氯碱安环合规中枢台 V4.1 扩展模块（100% 纯浏览器 localStorage，零数据上传）
const HUB_STORAGE_KEY = 'zy58_safety_hub_v4';
const MAX_LOGS = 1500;

const DEFAULT_FEE_ITEMS = [
  { name: '安全设施设备更新（报警/联锁/防腐）', spent: '', nextBudget: '' },
  { name: '个体防护用品（呼吸器/防化服/检测仪）', spent: '', nextBudget: '' },
  { name: '安全教育培训与取证复审', spent: '', nextBudget: '' },
  { name: '应急物资储备与实战演练', spent: '', nextBudget: '' },
  { name: '安全生产责任保险（安责险）', spent: '', nextBudget: '' },
  { name: '标准化（GB 45673）与双控平台建设', spent: '', nextBudget: '' },
  { name: '安全评价、检测检验及其他合规支出', spent: '', nextBudget: '' }
];

const DEFAULT_ARCHIVE_CATS = [
  { code: '01', name: '责任制与考核类', items: [
    { label: '全员安全生产责任制及年度责任书', done: false },
    { label: '年度安全责任目标考核报告及奖惩兑现单', done: false },
    { label: '安委会及安全例会会议纪要', done: false }
  ]},
  { code: '02', name: '风险与隐患类', items: [
    { label: '风险分级管控清单与四色分布图', done: false },
    { label: '隐患排查治理台账（含复查签字与整改前后影像）', done: false },
    { label: '涉氯风险排查记录（T/CCASC 1005—2023）', done: false },
    { label: '重大隐患方案、资金凭证与验收销号闭环资料', done: false }
  ]},
  { code: '03', name: '特殊作业类', items: [
    { label: '全年八大特殊作业票证台账（统一编号）', done: false },
    { label: '票证抽查与现场验证双层留痕记录', done: false },
    { label: '作业违章考核与停工复训记录', done: false }
  ]},
  { code: '04', name: '培训教育类', items: [
    { label: '年度培训计划、签到表、课件与考核试卷', done: false },
    { label: '新员工三级教育档案', done: false },
    { label: '特种作业持证与复审台账（账人一致）', done: false },
    { label: '年度安全培训效果评估报告', done: false }
  ]},
  { code: '05', name: '应急管理类', items: [
    { label: '综合/专项/现场处置预案及年度修订评估记录', done: false },
    { label: '应急演练方案、签到、评估与改进记录', done: false },
    { label: '应急器材与呼吸器定期检查维护记录', done: false }
  ]},
  { code: '06', name: '重大危险源包保类', items: [
    { label: '三类包保责任人公示牌与履职承诺书', done: false },
    { label: '主要负责人每半年履职排查记录', done: false },
    { label: '技术负责人每季度履职排查记录', done: false },
    { label: '操作负责人每周真实排查记录（禁补签）', done: false },
    { label: '年度包保履职评估报告', done: false }
  ]},
  { code: '07', name: '安全费用类', items: [
    { label: '年度安全费用提取与使用明细台账（财务盖章对账）', done: false },
    { label: '年度安全费用核算报告及下年度预算建议', done: false }
  ]},
  { code: '08', name: '承包商与职业健康环保类', items: [
    { label: '承包商准入资质、安全协议与入厂培训档案', done: false },
    { label: '承包商违章处罚、清退及年度绩效评价表', done: false },
    { label: '职业危害检测、体检档案与排污许可执行报告', done: false }
  ]}
];

function createDefaultHub() {
  return {
    recon: [
      { key: 'hazardFound', label: '隐患排查总数（项）', internal: '', doubleCtrl: '', finance: '—', reported: '' },
      { key: 'hazardFixed', label: '隐患整改闭环数（项）', internal: '', doubleCtrl: '', finance: '—', reported: '' },
      { key: 'investWan', label: '安全费用实际支出（万元）', internal: '', doubleCtrl: '—', finance: '', reported: '' },
      { key: 'trainPeople', label: '年度培训覆盖（人次）', internal: '', doubleCtrl: '', finance: '—', reported: '' },
      { key: 'accidents', label: '生产安全事故起数（起）', internal: '', doubleCtrl: '—', finance: '—', reported: '' }
    ],
    baobao: [
      { name: '液氯储库/气化系统', level: '一级', headCount: '', techCount: '', opCount: '' },
      { name: '甲醇储罐区', level: '二级', headCount: '', techCount: '', opCount: '' },
      { name: '电石库', level: '三级', headCount: '', techCount: '', opCount: '' }
    ],
    evidence: [
      { name: '（示例）液氯充装金属软管减薄更换', plan: true, sign: true, fund: false, review: true, photo: true }
    ],
    fees: JSON.parse(JSON.stringify(DEFAULT_FEE_ITEMS)),
    logs: [],
    archive: JSON.parse(JSON.stringify(DEFAULT_ARCHIVE_CATS))
  };
}

let hubData = createDefaultHub();
let logFilterCat = '全部';
let logSearchKw = '';
let logDisplayLimit = 30;

function loadHubData() {
  try {
    const raw = localStorage.getItem(HUB_STORAGE_KEY);
    if (!raw) return;
    const parsed = JSON.parse(raw);
    hubData = { ...createDefaultHub(), ...parsed };
  } catch {}
}

function saveHubData() {
  try {
    localStorage.setItem(HUB_STORAGE_KEY, JSON.stringify(hubData));
    return true;
  } catch (err) {
    alert('⚠️ 浏览器本地存储空间已满（通常限 5MB），本次修改未保存！\n请立即点击顶部「导出备份」与「导出快记 CSV」，并清理部分大型图片或旧记录。');
    return false;
  }
}

function estimateLogsKb() {
  const bytes = new Blob([JSON.stringify(hubData.logs || [])]).size;
  return (bytes / 1024).toFixed(1);
}

function switchSafetyView(viewId) {
  ['report', 'audit', 'log', 'archive'].forEach((id) => {
    const el = document.getElementById(`view-${id}`);
    if (el) el.style.display = id === viewId ? (id === 'report' ? 'grid' : 'block') : 'none';
    const tab = document.getElementById(`tab-${id}`);
    if (tab) tab.classList.toggle('active', id === viewId);
  });
  if (viewId === 'audit') renderAuditView();
  if (viewId === 'log') renderLogView();
  if (viewId === 'archive') renderArchiveView();
  if (viewId === 'report' && typeof renderPreview === 'function') renderPreview();
}

// ==========================================================
// 视图 2：四账一致核对 + 三类包保频次 + 证据链 + 7科目费用
// ==========================================================
function syncReconFromForm() {
  const map = {
    hazardFound: document.getElementById('hazardFound')?.value || '',
    hazardFixed: document.getElementById('hazardFixed')?.value || '',
    investWan: document.getElementById('investWan')?.value || '',
    trainPeople: document.getElementById('trainPeople')?.value || '',
    accidents: document.getElementById('accidents')?.value || ''
  };
  for (const r of hubData.recon) {
    if (r.key && map[r.key] !== undefined && map[r.key] !== '') r.internal = map[r.key];
  }
  saveHubData();
  renderAuditView();
  showToast('已从文书表单同步基准数至「内部台账」列');
}

function checkReconRow(r) {
  const vals = [r.internal, r.doubleCtrl, r.finance, r.reported]
    .filter((v) => v !== '—' && String(v ?? '').trim() !== '')
    .map((v) => Number(v));
  if (vals.length < 2) return { cls: 'status-idle', text: '待填入对比' };
  if (vals.some((n) => isNaN(n))) return { cls: 'status-bad', text: '⚠️ 含非数字' };
  const min = Math.min(...vals), max = Math.max(...vals);
  const diff = Math.round((max - min) * 100) / 100;
  if (diff === 0) return { cls: 'status-ok', text: '✅ 账账一致' };
  return { cls: 'status-bad', text: `❌ 差异 ${diff}，须核查` };
}

function renderAuditView() {
  const box = document.getElementById('view-audit');
  if (!box) return;

  const reconRows = hubData.recon.map((r, i) => {
    const st = checkReconRow(r);
    const cell = (field) => r[field] === '—'
      ? '<span class="muted">不适用</span>'
      : `<input type="number" step="any" value="${esc(r[field])}" oninput="hubData.recon[${i}].${field}=this.value;saveHubData();updateReconBadge(${i});" />`;
    return `
      <tr>
        <td style="text-align:left;font-weight:600;">${esc(r.label)}</td>
        <td>${cell('internal')}</td><td>${cell('doubleCtrl')}</td><td>${cell('finance')}</td><td>${cell('reported')}</td>
        <td id="recon-st-${i}" class="${st.cls}">${st.text}</td>
      </tr>`;
  }).join('');

  const baobaoRows = hubData.baobao.map((b, i) => {
    const h = b.headCount === '' ? null : Number(b.headCount);
    const t = b.techCount === '' ? null : Number(b.techCount);
    const o = b.opCount === '' ? null : Number(b.opCount);
    const gaps = [];
    if (h !== null && h < 2) gaps.push(`主要缺${2 - h}次`);
    if (t !== null && t < 4) gaps.push(`技术缺${4 - t}次`);
    if (o !== null && o < 52) gaps.push(`操作缺${52 - o}次`);
    const filledAny = h !== null || t !== null || o !== null;
    const st = !filledAny ? '<span class="status-idle">待录实有次数</span>'
      : gaps.length ? `<span class="status-bad">⚠️ ${gaps.join('、')}</span>`
      : '<span class="status-ok">✅ 频次达标</span>';
    return `
      <tr>
        <td><input value="${esc(b.name)}" oninput="hubData.baobao[${i}].name=this.value;saveHubData();" /></td>
        <td>
          <select onchange="hubData.baobao[${i}].level=this.value;saveHubData();">
            ${['一级', '二级', '三级', '四级'].map(lv => `<option ${b.level === lv ? 'selected' : ''}>${lv}</option>`).join('')}
          </select>
        </td>
        <td><input type="number" min="0" placeholder="应≥2" value="${esc(b.headCount)}" oninput="hubData.baobao[${i}].headCount=this.value;saveHubData();renderAuditView();" /></td>
        <td><input type="number" min="0" placeholder="应≥4" value="${esc(b.techCount)}" oninput="hubData.baobao[${i}].techCount=this.value;saveHubData();renderAuditView();" /></td>
        <td><input type="number" min="0" placeholder="应≥52" value="${esc(b.opCount)}" oninput="hubData.baobao[${i}].opCount=this.value;saveHubData();renderAuditView();" /></td>
        <td>${st}</td>
        <td><button class="btn btn-ghost btn-sm" onclick="hubData.baobao.splice(${i},1);saveHubData();renderAuditView();">✕</button></td>
      </tr>`;
  }).join('');

  const evRows = hubData.evidence.map((e, i) => {
    const keys = ['plan', 'sign', 'fund', 'review', 'photo'];
    const doneCnt = keys.filter(k => e[k]).length;
    return `
      <tr>
        <td><input value="${esc(e.name)}" oninput="hubData.evidence[${i}].name=this.value;saveHubData();" /></td>
        ${keys.map(k => `<td><input type="checkbox" style="width:16px;height:16px;" ${e[k] ? 'checked' : ''} onchange="hubData.evidence[${i}].${k}=this.checked;saveHubData();renderAuditView();" /></td>`).join('')}
        <td class="${doneCnt === 5 ? 'status-ok' : 'status-bad'}">${doneCnt === 5 ? '✅ 闭环' : `缺${5 - doneCnt}项`}</td>
        <td><button class="btn btn-ghost btn-sm" onclick="hubData.evidence.splice(${i},1);saveHubData();renderAuditView();">✕</button></td>
      </tr>`;
  }).join('');

  let totalSpent = 0, totalNext = 0;
  const feeRows = hubData.fees.map((f, i) => {
    totalSpent += Number(f.spent) || 0;
    totalNext += Number(f.nextBudget) || 0;
    return `
      <tr>
        <td style="text-align:left;">${esc(f.name)}</td>
        <td><input type="number" step="0.01" placeholder="0" value="${esc(f.spent)}" oninput="hubData.fees[${i}].spent=this.value;saveHubData();updateFeeTotals();" /></td>
        <td><input type="number" step="0.01" placeholder="0" value="${esc(f.nextBudget)}" oninput="hubData.fees[${i}].nextBudget=this.value;saveHubData();updateFeeTotals();" /></td>
      </tr>`;
  }).join('');

  box.innerHTML = `
    <div class="redline-banner">
      ⚠️ <b>反倒查红线声明：</b>本模块仅用于「账账核对」与「缺项催办提醒」，<b>绝不提供任何补签或伪造模板化履职记录的功能</b>。所有数据仅保存在本机浏览器。
    </div>
    <div class="hub-card">
      <div class="hub-title">
        <span>⚖️ 一、“四账一致”交叉核对表</span>
        <button class="btn btn-sm" onclick="syncReconFromForm()">⤵️ 从文书表单同步基准数</button>
      </div>
      <div class="table-scroll">
        <table class="hub-table">
          <thead><tr><th style="width:22%;">核心核对项</th><th>内部纸质台账</th><th>双控平台数</th><th>财务/人事账</th><th>上报应急部门</th><th>一致性结论</th></tr></thead>
          <tbody>${reconRows}</tbody>
        </table>
      </div>
    </div>
    <div class="hub-card">
      <div class="hub-title">
        <span>🏭 二、重大危险源三类包保履职频次核算（联动《包保评估报告》）</span>
        <button class="btn btn-dark btn-sm" onclick="hubData.baobao.push({name:'新危险源',level:'二级',headCount:'',techCount:'',opCount:''});saveHubData();renderAuditView();">➕ 新增危险源</button>
      </div>
      <div class="muted" style="margin-bottom:8px;">法定最低频次：主要负责人每半年≥1次（≥2/年）｜技术负责人每季度≥1次（≥4/年）｜操作负责人每周≥1次（≥52/年）</div>
      <div class="table-scroll">
        <table class="hub-table">
          <thead><tr><th>重大危险源名称</th><th>等级</th><th>主要负责人(≥2)</th><th>技术负责人(≥4)</th><th>操作负责人(≥52)</th><th>缺口预警</th><th></th></tr></thead>
          <tbody>${baobaoRows}</tbody>
        </table>
      </div>
    </div>
    <div class="hub-card">
      <div class="hub-title">
        <span>🔗 三、重大隐患闭环“五要素证据链”自检</span>
        <button class="btn btn-dark btn-sm" onclick="hubData.evidence.push({name:'',plan:false,sign:false,fund:false,review:false,photo:false});saveHubData();renderAuditView();">➕ 新增重大隐患</button>
      </div>
      <div class="table-scroll">
        <table class="hub-table">
          <thead><tr><th style="width:32%;">重大隐患名称</th><th>①方案</th><th>②签字</th><th>③资金凭证</th><th>④复查验收</th><th>⑤前后影像</th><th>状态</th><th></th></tr></thead>
          <tbody>${evRows}</tbody>
        </table>
      </div>
    </div>
    <div class="hub-card">
      <div class="hub-title">
        <span>💰 四、安全费用 7 大科目核算与明年预算（联动《费用与预算报告》）</span>
        <span class="calc-badge" id="feeSumBadge">本年合计 ¥${totalSpent.toFixed(2)}万 ｜ 明年预算 ¥${totalNext.toFixed(2)}万</span>
      </div>
      <div class="table-scroll">
        <table class="hub-table">
          <thead><tr><th>费用科目（财资〔2022〕136号）</th><th style="width:24%;">本年实际使用（万元）</th><th style="width:24%;">明年预算建议（万元）</th></tr></thead>
          <tbody>${feeRows}</tbody>
        </table>
      </div>
    </div>
  `;
}

function updateReconBadge(i) {
  const st = checkReconRow(hubData.recon[i]);
  const el = document.getElementById(`recon-st-${i}`);
  if (el) { el.className = st.cls; el.textContent = st.text; }
}

function updateFeeTotals() {
  const totalSpent = hubData.fees.reduce((s, f) => s + (Number(f.spent) || 0), 0);
  const totalNext = hubData.fees.reduce((s, f) => s + (Number(f.nextBudget) || 0), 0);
  const el = document.getElementById('feeSumBadge');
  if (el) el.textContent = `本年合计 ¥${totalSpent.toFixed(2)}万 ｜ 明年预算 ¥${totalNext.toFixed(2)}万`;
}

// ==========================================================
// 视图 3：日常快记（1500 条容量 + 筛选搜索 + 导出 CSV + 防丢预警）
// ==========================================================
function getFilteredLogsWithIndex() {
  const kw = logSearchKw.trim().toLowerCase();
  const res = [];
  for (let i = 0; i < hubData.logs.length; i++) {
    const l = hubData.logs[i];
    if (logFilterCat !== '全部' && l.cat !== logFilterCat) continue;
    if (kw && !`${l.date} ${l.area} ${l.desc} ${l.action}`.toLowerCase().includes(kw)) continue;
    res.push({ l, idx: i });
  }
  return res;
}

function buildLogListHtml() {
  const matched = getFilteredLogsWithIndex();
  if (!matched.length) {
    return '<div class="muted" style="text-align:center;padding:24px 0;">暂无符合条件的记录。平时记下一笔报警误报、气化器压力波动或票证抽查，年底就不用凭记忆瞎编了！</div>';
  }
  const slice = matched.slice(0, logDisplayLimit);
  const itemsHtml = slice.map(({ l, idx }) => {
    const cls = l.cat === '异常未遂' ? 'abnormal' : l.cat === '票证抽查' ? 'permit' : '';
    return `
      <div class="log-item ${cls}">
        <div class="row" style="justify-content:space-between;">
          <span><b>[${esc(l.cat)}]</b> ${esc(l.date)} · ${esc(l.area || '未填部位')}</span>
          <span class="row">
            <button class="btn btn-ghost btn-sm" onclick="pushLogToRealCase(${idx})">⤵️ 送入年终实事</button>
            <button class="btn btn-ghost btn-sm" onclick="deleteHubLog(${idx})">✕</button>
          </span>
        </div>
        <div style="margin-top:4px;"><b>经过/问题：</b>${esc(l.desc)}</div>
        ${l.action ? `<div class="muted" style="margin-top:2px;"><b>处置与验证：</b>${esc(l.action)}</div>` : ''}
      </div>`;
  }).join('');

  const moreBtn = matched.length > logDisplayLimit
    ? `<button class="btn btn-ghost" style="width:100%;margin-top:6px;" onclick="logDisplayLimit+=50;updateLogListOnly();">展开更多（剩余 ${matched.length - logDisplayLimit} 条）</button>`
    : '';
  return itemsHtml + moreBtn;
}

function updateLogListOnly() {
  const el = document.getElementById('hubLogListBox');
  if (el) el.innerHTML = buildLogListHtml();
}

function renderLogView() {
  const box = document.getElementById('view-log');
  if (!box) return;
  const today = new Date().toISOString().slice(0, 10);
  const cats = ['全部', '异常未遂', '票证抽查', '承包商违章', '日常巡查'];
  const count = hubData.logs.length;
  const warnTag = count >= MAX_LOGS - 100
    ? `<span class="calc-error">⚠️ 容量接近上限 (${count}/${MAX_LOGS})，建议导出备份</span>`
    : `<span class="calc-badge">已记 ${count} / ${MAX_LOGS} 条 · 约 ${estimateLogsKb()} KB</span>`;

  box.innerHTML = `
    <div class="hub-card">
      <div class="hub-title">
        <span>⏱️ 新增日常快记（纯本地保存）</span>
        <span class="row">
          <button class="btn btn-sm" onclick="exportLogsCsv()">📊 导出快记 CSV/Excel</button>
          <button class="btn btn-dark btn-sm" onclick="copyWeeklyBrief()">📋 复制周报通报</button>
        </span>
      </div>
      <div class="grid-3">
        <div><label>日期</label><input type="date" id="logDate" value="${today}" /></div>
        <div>
          <label>类别</label>
          <select id="logCat">
            <option value="异常未遂">涉氯/涉氢异常未遂</option>
            <option value="票证抽查">特殊作业票证双层抽查</option>
            <option value="承包商违章">承包商现场违章</option>
            <option value="日常巡查">日常巡查/亮点</option>
          </select>
        </div>
        <div><label>分厂/关键点位</label><input id="logArea" placeholder="如：液氯气化器/2#发生器" /></div>
      </div>
      <label>异常现象 / 抽查发现问题（涉氯涉氢的“异常”最值得留痕！）</label>
      <textarea id="logDesc" rows="2" placeholder="例：氯气吸收塔进口报警器14:20短时误报1.2ppm，立即查证工艺并校验探头。或：今日抽查动火票5张，发现1张气检超时15分钟。"></textarea>
      <label>现场处置与验证结果</label>
      <input id="logAction" placeholder="例：已当场叫停作业、重新检测合格后复工，对监护人通报考核。" />
      <button class="btn" style="margin-top:10px;" onclick="addHubLog()">💾 记录留痕</button>
    </div>

    <div class="hub-card">
      <div class="hub-title">
        <span>📚 历史留痕记录</span>
        ${warnTag}
      </div>
      <div class="row" style="margin-bottom:8px;">
        <div class="chips" style="margin:0;">
          ${cats.map(c => `<span class="chip ${logFilterCat === c ? 'on' : ''}" onclick="logFilterCat='${c}';logDisplayLimit=30;renderLogView();">${c}</span>`).join('')}
        </div>
      </div>
      <input id="logSearchInput" placeholder="🔎 按日期、车间、介质或关键词检索（如：氯气、6月、动火）..." value="${esc(logSearchKw)}" style="margin-bottom:10px;" oninput="logSearchKw=this.value;logDisplayLimit=30;updateLogListOnly();" />
      <div id="hubLogListBox">${buildLogListHtml()}</div>
    </div>
  `;
}

function addHubLog() {
  if (hubData.logs.length >= MAX_LOGS) {
    alert(`已存满 ${MAX_LOGS} 条日常快记！为防数据丢失，系统不会自动覆盖。\n请先点击「导出快记 CSV/Excel」或顶部「导出备份」留存后，再删除部分旧记录。`);
    return;
  }
  const date = document.getElementById('logDate').value;
  const cat = document.getElementById('logCat').value;
  const area = document.getElementById('logArea').value.trim();
  const desc = document.getElementById('logDesc').value.trim();
  const action = document.getElementById('logAction').value.trim();
  if (!desc) return showToast('请填写异常现象或检查问题');

  hubData.logs.unshift({ date, cat, area, desc, action });
  if (saveHubData()) {
    renderLogView();
    showToast(`已记入留痕（共 ${hubData.logs.length} / ${MAX_LOGS} 条）`);
  } else {
    hubData.logs.shift();
  }
}

function deleteHubLog(idx) {
  if (!confirm('确认删除这条日常快记？')) return;
  hubData.logs.splice(idx, 1);
  saveHubData();
  renderLogView();
}

function exportLogsCsv() {
  if (!hubData.logs.length) return showToast('暂无快记可导出');
  const cell = (v) => `"${String(v ?? '').replace(/"/g, '""')}"`;
  const rows = [['日期', '类别', '分厂/关键点位', '异常现象/发现问题', '现场处置与验证结果']];
  for (const l of hubData.logs) {
    rows.push([l.date, l.cat, l.area || '', l.desc, l.action || '']);
  }
  const csv = '\uFEFF' + rows.map(r => r.map(cell).join(',')).join('\r\n');
  const blob = new Blob([csv], { type: 'text/csv;charset=utf-8;' });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = `${val('company', '安环')}-日常安全快记(${hubData.logs.length}条).csv`;
  a.click();
  setTimeout(() => URL.revokeObjectURL(url), 2000);
  showToast(`✅ 已导出 ${hubData.logs.length} 条快记为 Excel/CSV`);
}

function pushLogToRealCase(idx) {
  const l = hubData.logs[idx];
  const el = document.getElementById('realCase');
  if (!el || !l) return;
  el.value = `${l.date} ${l.area}：${l.desc}${l.action ? `（${l.action}）` : ''}`;
  if (typeof saveDraft === 'function') saveDraft();
  showToast('已填入「文书生成 -> 真实毛边细节」！');
}

async function copyWeeklyBrief() {
  const list = getFilteredLogsWithIndex().slice(0, 20).map(x => x.l);
  if (!list.length) return showToast('当前筛选下暂无记录可生成通报');
  const text = `【安环工作周报/检查通报】\n统计记录：共 ${list.length} 条\n` +
    list.map((l, i) => `${i + 1}. [${l.cat}] ${l.date} ${l.area}：${l.desc}${l.action ? `｜处置：${l.action}` : ''}`).join('\n');
  await navigator.clipboard.writeText(text);
  showToast('✅ 已复制周报通报，可直接发进工作群！');
}

// ==========================================================
// 视图 4：8 大类年度安全档案总目录（可勾选 + 导出贴盒目录 Word）
// ==========================================================
function renderArchiveView() {
  const box = document.getElementById('view-archive');
  if (!box) return;
  let total = 0, done = 0;
  for (const cat of hubData.archive) {
    for (const it of cat.items) { total++; if (it.done) done++; }
  }
  const pct = total ? Math.round((done / total) * 100) : 0;

  const catsHtml = hubData.archive.map((cat, ci) => `
    <div class="hub-card" style="padding:12px 16px;">
      <div style="font-weight:700;margin-bottom:6px;color:var(--accent);">第 ${cat.code} 卷 · ${esc(cat.name)}</div>
      ${cat.items.map((it, ii) => `
        <label style="display:flex;align-items:center;gap:8px;margin:5px 0;color:${it.done ? '#15803D' : '#1F2937'};cursor:pointer;font-size:13px;">
          <input type="checkbox" style="width:16px;height:16px;" ${it.done ? 'checked' : ''} onchange="hubData.archive[${ci}].items[${ii}].done=this.checked;saveHubData();renderArchiveView();" />
          <span style="${it.done ? 'text-decoration:line-through;opacity:.75;' : ''}">${esc(it.label)}</span>
        </label>
      `).join('')}
    </div>
  `).join('');

  box.innerHTML = `
    <div class="hub-card">
      <div class="hub-title">
        <span>📁 年度安全环保档案总目录与闭环清点</span>
        <button class="btn" onclick="exportArchiveDoc()">📄 导出贴盒总目录 (.doc)</button>
      </div>
      <div class="row" style="justify-content:space-between;font-size:12.5px;margin-bottom:6px;">
        <span>归档完整度</span><b class="${pct === 100 ? 'status-ok' : ''}">${done} / ${total} 项（${pct}%）</b>
      </div>
      <div class="prog-track"><div class="prog-fill" style="width:${pct}%;"></div></div>
    </div>
    <div class="grid-2">${catsHtml}</div>
  `;
}

function exportArchiveDoc() {
  const company = val('company', 'XX化工公司');
  const year = val('year', '2026');
  const rows = [];
  for (const cat of hubData.archive) {
    for (const it of cat.items) {
      rows.push(`<tr>
        <td style="border:1pt solid #000;padding:5pt;text-align:center;">AH-${year}-${cat.code}</td>
        <td style="border:1pt solid #000;padding:5pt;text-align:center;">${esc(cat.name)}</td>
        <td style="border:1pt solid #000;padding:5pt;text-align:left;">${esc(it.label)}</td>
        <td style="border:1pt solid #000;padding:5pt;text-align:center;">${it.done ? '✅ 齐备' : '待补'}</td>
      </tr>`);
    }
  }
  const docHtml = `<html xmlns:o="urn:schemas-microsoft-com:office:office" xmlns:w="urn:schemas-microsoft-com:office:word" xmlns="http://www.w3.org/TR/REC-html40"><head><meta charset="utf-8"><style>@page{size:A4;margin:2cm;}</style></head><body style="font-family:FangSong,serif;font-size:12pt;"><p style="margin:0;font-size:2pt;">&nbsp;</p><p style="text-align:center;margin:6pt 0 12pt;"><b style="font-size:18pt;">${esc(company)}${esc(year)}年度安全环保档案总目录</b></p><p style="margin:0;">&nbsp;</p><table border="1" cellspacing="0" cellpadding="5" style="border-collapse:collapse;width:100%;border:1pt solid #000;font-size:10.5pt;"><tr><td bgcolor="#F1F5F9" style="border:1pt solid #000;text-align:center;background:#F1F5F9;"><b>卷号</b></td><td bgcolor="#F1F5F9" style="border:1pt solid #000;text-align:center;background:#F1F5F9;"><b>档案类别</b></td><td bgcolor="#F1F5F9" style="border:1pt solid #000;text-align:center;background:#F1F5F9;"><b>归档材料名称</b></td><td bgcolor="#F1F5F9" style="border:1pt solid #000;text-align:center;background:#F1F5F9;"><b>核查状态</b></td></tr>${rows.join('')}</table><p style="text-align:right;margin-top:20pt;">归档责任人：____________　复核人：____________　日期：${esc(val('signDate', year + '年12月'))}</p></body></html>`;
  const blob = new Blob(['\uFEFF', docHtml], { type: 'application/msword;charset=utf-8' });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url; a.download = `${company}${year}年度安全档案总目录.doc`; a.click();
  setTimeout(() => URL.revokeObjectURL(url), 2000);
  showToast('已导出可打印贴盒档案总目录 (.doc)！');
}

loadHubData();
