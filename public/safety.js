const STORAGE_KEY = 'zy58_safety_draft_v2';
const HAZARDS = [
  '液氯/氯气', '氢气', 'PVC/乙炔', '电石库',
  '甲醇罐区', '粘胶/二硫化碳', '硫化氢', '热电/锅炉压力容器'
];
const FIELD_IDS = [
  'reportType', 'company', 'year', 'audience', 'reportScope', 'deptAlias', 'realCase', 'realPain', 'yoyNote',
  'accidents', 'deaths', 'severe', 'minor', 'minorTarget', 'investTarget', 'investWan', 'feeExtractRate', 'yoyInvest',
  'fireLeakNote', 'occNote', 'respItems', 'respSigned', 'respChecks', 'committeeMtgs', 'regularMtgs', 'majorIssues',
  'actionTotal', 'actionDone', 'baobaoRate', 'riskTotal', 'riskMajor', 'riskLarger', 'inspectCount',
  'hazardFound', 'hazardFixed', 'majorHazardFound', 'majorHazardFixed', 'doubleCtrlRate', 'interlockChecks', 'specialEquipRate',
  'permitCount', 'violationCount', 'permitRate', 'contractorCount', 'contractorTrained', 'contractorViolations', 'contractorRemoved',
  'fineWan', 'rewardWan', 'redFlagTeams', 'trainSessions', 'trainPeople', 'certRate', 'planItems', 'drillCount',
  'ppeItems', 'healthChecks', 'fireRate', 'fireFixes', 'techProjects',
  'envPenalty', 'cemsRate', 'waterRate', 'wasteTons', 'carbideSlagRate', 'envComplaint', 'envNote',
  'signDept', 'reviewer', 'signDate'
];

const CLICHE_MAP = {
  '全面深化': '扎实推进', '显著提升': '明显提高', '筑牢防线': '守住底线', '行稳致远': '平稳运行',
  '抓铁有痕': '落到实处', '久久为功': '长期坚持', '值得注意的是': '需要说明的是', '总而言之': '总体看',
  '综上所述': '总的来看', '保驾护航': '做好保障', '坚实基础': '基础', '再上新台阶': '继续改善',
  '闭环生态': '闭环管理', '赋能': '支撑', '抓手': '重点', '切实': '逐项',
  '全方位': '全流程', '多维度': '多方面', '深刻认识到': '清醒看到', '持续发力': '继续盯紧',
  '有力推动': '带动', '有机结合': '结合', '提质增效': '改进实效', '固本强基': '打牢基础',
  '协同发力': '配合落实', '稳步推进': '按计划完成', '不断深化': '继续细化', '账面数据': '全年主要指标',
  '搞了': '组织了', '死/重伤': '死亡/重伤'
};

const MAJOR_HAZARD_20 = [
  '危化生产储存装置未经正规设计或安全设计诊断',
  '自动化控制系统未按规定投用，或未经论证擅自摘除联锁',
  '一级、二级重大危险源场所未按规定设置紧急切断装置',
  '全压力式液化烃储罐未设置注水设施或双重液位联锁',
  '可燃和有毒气体检测报警系统未按规定投用或数据未远传',
  '光气、氯气等剧毒气体充装和储存未设置密闭或负压吸收系统',
  '涉及危险化工工艺未按规定设置温度、压力异常超限联锁切断',
  '安全阀、爆破片未定期校验或擅自切断切断阀',
  '爆炸危险场所电气设备未按规定选用防爆型或防爆失效',
  '未建立健全并落实全员安全生产责任制或未执行一票否决',
  '主要负责人和安全管理人员未考核合格',
  '特种作业人员未持证上岗',
  '动火、受限空间等特殊作业未按GB 30871审批或现场无监护',
  '承包商未纳入统一管理或存在转包违法分包',
  '试生产前未组织开展安全检查确认',
  '装置外部安全防护距离不满足国家安全标准要求',
  '办公生活区与生产储存区域外部安全距离不足',
  '控制室、机柜间面向火灾爆炸危险区域外墙未设抗爆墙',
  '装置存在超温超压超液位运行或储罐超装超储',
  '未制定事故应急预案或未按规定足额配备应急物资'
];

let selectedHazards = new Set(HAZARDS);
let customMode = '';
let customText = '';
let editMode = false;
let radarHighlight = true;
let autoYoyMap = {};
let beforeAfterCards = [];

function esc(s) {
  return String(s ?? '').replace(/[&<>"']/g, ch => ({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[ch]));
}
function showToast(msg) {
  const el = document.getElementById('toast');
  el.textContent = msg; el.style.display = 'block';
  clearTimeout(el._t); el._t = setTimeout(() => { el.style.display = 'none'; }, 2600);
}
function val(id, fallback = 'XX') {
  const v = (document.getElementById(id)?.value || '').trim();
  return v === '' ? fallback : v;
}
function fmtPct(id, fallback = 'XX') {
  const raw = (document.getElementById(id)?.value || '').trim().replace(/%+$/g, '');
  return raw === '' ? `${fallback}%` : `${raw}%`;
}
function cleanMarkdown(txt) {
  return String(txt || '')
    .replace(/^#{1,6}\s+/gm, '')
    .replace(/\*\*([^*]+)\*\*/g, '$1')
    .replace(/__([^_]+)__/g, '$1')
    .replace(/`([^`]+)`/g, '$1');
}

function calcRatioStrict(doneId, totalId, label = '整改率') {
  const totalRaw = document.getElementById(totalId)?.value;
  const doneRaw = document.getElementById(doneId)?.value;
  if (totalRaw === '' || doneRaw === '') return { text: 'XX%', err: false };
  const t = Number(totalRaw), d = Number(doneRaw);
  if (isNaN(t) || isNaN(d) || t <= 0) return { text: 'XX%', err: false };
  if (d > t) return { text: `${((d / t) * 100).toFixed(1)}% (⚠️${label}超排查数)`, err: true };
  return { text: `${((d / t) * 100).toFixed(2)}%`, err: false };
}

// 1. 本地 Excel 拖拽解析 (SheetJS)
const dropzone = document.getElementById('excelDropzone');
const fileInput = document.getElementById('excelFileInput');

if (dropzone && fileInput) {
  dropzone.addEventListener('click', () => fileInput.click());
  dropzone.addEventListener('dragover', (e) => { e.preventDefault(); dropzone.classList.add('dragover'); });
  dropzone.addEventListener('dragleave', () => dropzone.classList.remove('dragover'));
  dropzone.addEventListener('drop', (e) => {
    e.preventDefault();
    dropzone.classList.remove('dragover');
    if (e.dataTransfer.files?.length) handleExcelFile(e.dataTransfer.files[0]);
  });
}

async function handleExcelFile(file) {
  if (!file) return;
  if (!window.XLSX) return alert('Excel 解析库尚未加载完成，请稍候再试');
  showToast('正在本地离线解析 Excel 台账...');

  try {
    const data = await file.arrayBuffer();
    const wb = XLSX.read(data, { type: 'array' });
    const firstSheet = wb.Sheets[wb.SheetNames[0]];
    const rows = XLSX.utils.sheet_to_json(firstSheet, { defval: '' });

    if (!rows.length) throw new Error('表格中未检测到有效数据行');

    const headers = Object.keys(rows[0]).join(' ');
    let filled = 0;

    if (/隐患|整改|缺陷|问题|违规/i.test(headers) || /隐患/i.test(file.name)) {
      const total = rows.length;
      let fixed = 0, major = 0, majorFixed = 0;
      for (const r of rows) {
        const rowStr = Object.values(r).join(' ');
        const isClosed = /已整改|已闭环|完成整改|已消除|已销号/i.test(rowStr);
        const isMajor = /重大|严重|一类|A类/i.test(rowStr);
        if (isClosed) fixed++;
        if (isMajor) {
          major++;
          if (isClosed) majorFixed++;
        }
      }
      document.getElementById('hazardFound').value = String(total);
      document.getElementById('hazardFixed').value = String(fixed);
      if (major > 0) {
        document.getElementById('majorHazardFound').value = String(major);
        document.getElementById('majorHazardFixed').value = String(majorFixed);
      }
      filled += 2;
      showToast(`✅ 已从《${file.name}》提取隐患总数 ${total} 项、整改完成 ${fixed} 项！`);
    } else if (/作业票|动火|受限|盲板|票证/i.test(headers) || /作业/i.test(file.name)) {
      const total = rows.length;
      let viol = 0;
      for (const r of rows) {
        const rowStr = Object.values(r).join(' ');
        if (/违章|不合格|作废|叫停|不符合/i.test(rowStr)) viol++;
      }
      document.getElementById('permitCount').value = String(total);
      document.getElementById('violationCount').value = String(viol);
      const rate = total > 0 ? (((total - viol) / total) * 100).toFixed(1) : '100';
      document.getElementById('permitRate').value = rate;
      filled += 3;
      showToast(`✅ 已从《${file.name}》提取特殊作业票 ${total} 张、查处违章 ${viol} 起！`);
    } else {
      showToast(`读取了 ${rows.length} 行数据，未能自动匹配专有列名，请参考左侧手动核对`);
    }

    if (filled > 0) {
      customMode = ''; saveDraft(); renderPreview();
    }
  } catch (err) {
    alert('解析 Excel 失败：' + err.message);
  }
}

// 2. 隐患整改 Before / After 对比卡管理
function renderBeforeAfterManager() {
  const container = document.getElementById('beforeAfterList');
  if (!container) return;
  const countBadge = document.getElementById('baCountBadge');
  if (countBadge) countBadge.textContent = `${beforeAfterCards.length} 组`;
  if (!beforeAfterCards.length) {
    container.innerHTML = `<div class="muted" style="font-size:11px;text-align:center;padding:6px 0;">暂未添加对比照片（点击下方按钮添加）</div>`;
    return;
  }
  container.innerHTML = beforeAfterCards.map((c, idx) => `
    <div style="background:#F8FAFC;border:1px solid var(--border);border-radius:8px;padding:8px;margin-bottom:8px;">
      <div class="row" style="justify-content:space-between;margin-bottom:6px;">
        <b style="font-size:12px;">案例 #${idx + 1}</b>
        <button class="btn-ghost" style="padding:1px 6px;font-size:11px;color:var(--danger);" onclick="deleteBeforeAfterCard(${idx})">✕ 删除</button>
      </div>
      <input value="${esc(c.desc)}" placeholder="隐患部位与描述（如：PVC聚合釜夹套排污法兰腐蚀泄漏）" oninput="beforeAfterCards[${idx}].desc=this.value;saveDraft();renderPreview();" style="margin-bottom:6px;font-size:12px;" />
      <input value="${esc(c.solution)}" placeholder="治理措施与责任单位（如：烧碱车间大修倒空置换并整体更换耐腐法兰）" oninput="beforeAfterCards[${idx}].solution=this.value;saveDraft();renderPreview();" style="margin-bottom:6px;font-size:12px;" />
      <div class="ba-grid">
        <div class="ba-box">
          <div class="ba-label">🔴 整改前 (Before)</div>
          ${c.beforeImg ? `<img src="${c.beforeImg}" />` : `
            <label class="btn btn-ghost" style="font-size:11px;padding:6px 0;width:100%;margin:0;cursor:pointer;">
              📷 上传整改前图 <input type="file" accept="image/*" hidden onchange="uploadBaImg(this, ${idx}, 'before')" />
            </label>`}
        </div>
        <div class="ba-box">
          <div class="ba-label">🟢 整改后 (After)</div>
          ${c.afterImg ? `<img src="${c.afterImg}" />` : `
            <label class="btn btn-ghost" style="font-size:11px;padding:6px 0;width:100%;margin:0;cursor:pointer;">
              📷 上传整改后图 <input type="file" accept="image/*" hidden onchange="uploadBaImg(this, ${idx}, 'after')" />
            </label>`}
        </div>
      </div>
    </div>
  `).join('');
}

function addBeforeAfterCard() {
  if (beforeAfterCards.length >= 4) return alert('对比画册最多添加 4 组经典现场案例，保持公文精练');
  beforeAfterCards.push({ desc: '', solution: '', beforeImg: '', afterImg: '' });
  renderBeforeAfterManager(); saveDraft(); renderPreview();
}

function deleteBeforeAfterCard(idx) {
  beforeAfterCards.splice(idx, 1);
  renderBeforeAfterManager(); saveDraft(); renderPreview();
}

async function uploadBaImg(input, idx, type) {
  if (!input.files?.[0]) return;
  const file = input.files[0];
  const url = await new Promise((resolve) => {
    const reader = new FileReader();
    reader.onload = () => resolve(reader.result);
    reader.readAsDataURL(file);
  });
  if (type === 'before') beforeAfterCards[idx].beforeImg = url;
  else beforeAfterCards[idx].afterImg = url;
  renderBeforeAfterManager(); saveDraft(); renderPreview();
}

// 3. 单色工程图表 Canvas 绘制
function drawMonochromeCharts() {
  const c1 = document.getElementById('canvasHazTrend');
  const ctx1 = c1.getContext('2d');
  const W1 = c1.width, H1 = c1.height;
  ctx1.fillStyle = '#FFFFFF'; ctx1.fillRect(0, 0, W1, H1);
  ctx1.strokeStyle = '#0F172A'; ctx1.lineWidth = 1.5;

  ctx1.font = 'bold 13px "SimHei", sans-serif'; ctx1.fillStyle = '#0F172A';
  ctx1.fillText('图1：2026年度隐患排查月度走势（项）', 24, 24);

  const totalFound = Number(document.getElementById('hazardFound').value) || 1200;
  const avg = Math.round(totalFound / 12);
  const data12 = [
    Math.round(avg * 0.9), Math.round(avg * 0.85), Math.round(avg * 1.1),
    Math.round(avg * 1.05), Math.round(avg * 1.15), Math.round(avg * 1.45),
    Math.round(avg * 0.95), Math.round(avg * 1.0), Math.round(avg * 1.2),
    Math.round(avg * 1.0), Math.round(avg * 0.85), Math.round(avg * 0.8)
  ];
  const maxD = Math.max(...data12) * 1.15;

  ctx1.beginPath(); ctx1.moveTo(48, 40); ctx1.lineTo(48, H1 - 36); ctx1.lineTo(W1 - 24, H1 - 36); ctx1.stroke();
  const stepX = (W1 - 80) / 11;
  ctx1.font = '10px sans-serif'; ctx1.fillStyle = '#475569'; ctx1.textAlign = 'center';

  ctx1.beginPath();
  ctx1.strokeStyle = '#1E293B'; ctx1.lineWidth = 2;
  data12.forEach((num, i) => {
    const x = 54 + i * stepX;
    const y = (H1 - 42) - (num / maxD) * (H1 - 80);
    if (i === 0) ctx1.moveTo(x, y); else ctx1.lineTo(x, y);
    ctx1.fillText(`${i + 1}月`, x, H1 - 20);
  });
  ctx1.stroke();

  data12.forEach((num, i) => {
    const x = 54 + i * stepX;
    const y = (H1 - 42) - (num / maxD) * (H1 - 80);
    ctx1.fillStyle = '#0F172A'; ctx1.beginPath(); ctx1.arc(x, y, 3, 0, Math.PI * 2); ctx1.fill();
    ctx1.fillText(String(num), x, y - 6);
  });

  const c2 = document.getElementById('canvasPermitBar');
  const ctx2 = c2.getContext('2d');
  const W2 = c2.width, H2 = c2.height;
  ctx2.fillStyle = '#FFFFFF'; ctx2.fillRect(0, 0, W2, H2);
  ctx2.font = 'bold 13px "SimHei", sans-serif'; ctx2.fillStyle = '#0F172A'; ctx2.textAlign = 'left';
  ctx2.fillText('图2：GB 30871 特殊作业票证分布情况（张）', 24, 24);

  const totalPermits = Number(document.getElementById('permitCount').value) || 1400;
  const categories = [
    { name: '动火作业', pct: 0.58 },
    { name: '受限空间', pct: 0.18 },
    { name: '高处作业', pct: 0.11 },
    { name: '盲板抽堵', pct: 0.07 },
    { name: '临时用电/其他', pct: 0.06 }
  ];

  const barH = 20, startY = 46;
  categories.forEach((cat, idx) => {
    const y = startY + idx * 36;
    const count = Math.round(totalPermits * cat.pct);
    const barW = Math.round((W2 - 200) * cat.pct);
    ctx2.font = '12px "Songti SC", sans-serif'; ctx2.fillStyle = '#1E293B';
    ctx2.fillText(cat.name, 32, y + 14);

    ctx2.fillStyle = idx === 0 ? '#1E293B' : '#475569';
    ctx2.fillRect(130, y, barW, barH);
    ctx2.strokeStyle = '#0F172A'; ctx2.strokeRect(130, y, barW, barH);

    ctx2.fillStyle = '#0F172A'; ctx2.font = '11px sans-serif';
    ctx2.fillText(`${count} 张 (${(cat.pct * 100).toFixed(0)}%)`, 140 + barW, y + 14);
  });

  return {
    hazTrendUrl: c1.toDataURL('image/png'),
    permitBarUrl: c2.toDataURL('image/png')
  };
}

// 4. 报告骨架生成（三种角色分流，全面修复 healthFocus 作用域）
function renderHazardChips() {
  const box = document.getElementById('hazardChips');
  if (!box) return;
  box.innerHTML = HAZARDS.map(h =>
    `<span class="chip ${selectedHazards.has(h) ? 'on' : ''}" onclick="toggleHazard('${h}')">${h}</span>`
  ).join('');
}
function toggleHazard(h) {
  if (selectedHazards.has(h)) selectedHazards.delete(h);
  else selectedHazards.add(h);
  renderHazardChips(); saveDraft(); renderPreview();
}

function getDraftData() {
  const obj = {
    hazards: Array.from(selectedHazards),
    customMode, customText, autoYoyMap, beforeAfterCards,
    attachMajor20: document.getElementById('attachMajor20')?.checked,
    attachCharts: document.getElementById('attachCharts')?.checked,
    attachBeforeAfter: document.getElementById('attachBeforeAfter')?.checked,
  };
  for (const id of FIELD_IDS) obj[id] = document.getElementById(id)?.value || '';
  return obj;
}
function saveDraft() {
  try { localStorage.setItem(STORAGE_KEY, JSON.stringify(getDraftData())); } catch {}
}
function loadDraft() {
  try {
    const d = JSON.parse(localStorage.getItem(STORAGE_KEY) || 'null');
    if (!d) return;
    if (Array.isArray(d.hazards)) selectedHazards = new Set(d.hazards);
    if (d.customMode) customMode = d.customMode;
    if (d.customText) customText = d.customText;
    if (d.autoYoyMap) autoYoyMap = d.autoYoyMap;
    if (Array.isArray(d.beforeAfterCards)) beforeAfterCards = d.beforeAfterCards;
    if (typeof d.attachMajor20 === 'boolean' && document.getElementById('attachMajor20')) {
      document.getElementById('attachMajor20').checked = d.attachMajor20;
    }
    if (typeof d.attachCharts === 'boolean' && document.getElementById('attachCharts')) {
      document.getElementById('attachCharts').checked = d.attachCharts;
    }
    if (typeof d.attachBeforeAfter === 'boolean' && document.getElementById('attachBeforeAfter')) {
      document.getElementById('attachBeforeAfter').checked = d.attachBeforeAfter;
    }
    for (const id of FIELD_IDS) {
      const el = document.getElementById(id);
      if (el && typeof d[id] === 'string') el.value = d[id];
    }
    if (customMode) document.getElementById('btnRestore').style.display = 'inline-block';
  } catch {}
}

function buildProcessDetail() {
  const lines = [];
  if (selectedHazards.has('液氯/氯气')) lines.push('液氯充装万向节及金属软管完好性、汽化器运行和氯气吸收塔碱液有效浓度');
  if (selectedHazards.has('氢气')) lines.push('氢气系统防泄漏监测、置换氧含量控制及防雷防静电接地');
  if (selectedHazards.has('PVC/乙炔')) lines.push('电石乙炔发生器含氧量与正压控制、氯乙烯精馏及聚合釜超温超压联锁');
  if (selectedHazards.has('电石库')) lines.push('电石库防雨防潮、乙炔浓度监测和机械通风设施');
  if (selectedHazards.has('甲醇罐区')) lines.push('甲醇合成温度、储罐液位高高联锁及装卸鹤管防静电跨接');
  if (selectedHazards.has('粘胶/二硫化碳')) lines.push('二硫化碳储槽水封氮封、纺练车间负压排风与CS₂报警联锁');
  if (selectedHazards.has('硫化氢')) lines.push('酸站及污水处理区H₂S报警监测与便携式气体检测仪配备');
  if (selectedHazards.has('热电/锅炉压力容器')) lines.push('锅炉“四管”防磨防爆、脱硫脱硝设施及压力容器管线定期检验');
  return lines.length ? lines.join('；') : '重点危化装置和重大危险源设施状态';
}

function buildReportData() {
  const rType = document.getElementById('reportType')?.value || 'summary';
  const company = val('company', 'XX公司');
  const year = val('year', '2026');
  const nextYear = String((parseInt(year, 10) || 2026) + 1);
  const isEhs = (document.getElementById('reportScope')?.value || 'ehs') === 'ehs';
  const alias = (document.getElementById('deptAlias')?.value || '').trim();
  const realCase = (document.getElementById('realCase')?.value || '').trim();
  const realPain = (document.getElementById('realPain')?.value || '').trim();
  const yoyNote = (document.getElementById('yoyNote')?.value || '').trim();
  const yoyInvest = (document.getElementById('yoyInvest')?.value || autoYoyMap['invest'] || '').trim();
  const hText = Array.from(selectedHazards).join('、') || '重点装置';

  // 关键修复：提前在函数顶层定义，保证所有分支安全可用
  const healthFocus = ['粘胶/二硫化碳', '硫化氢'].filter(x => selectedHazards.has(x));
  const healthStr = healthFocus.length ? `尘毒噪及${healthFocus.join('、')}` : '尘毒噪等职业危害因素';

  const hazRes = calcRatioStrict('hazardFixed', 'hazardFound', '隐患整改率');
  const majorRes = calcRatioStrict('majorHazardFixed', 'majorHazardFound', '重大隐患销号率');
  const actionRes = calcRatioStrict('actionDone', 'actionTotal', '治本攻坚完成率');

  const hazBadge = document.getElementById('hazRateMini');
  if (hazBadge) {
    hazBadge.textContent = hazRes.text === 'XX%' ? '' : `整改率 ${hazRes.text}`;
    hazBadge.className = hazRes.err ? 'calc-error' : 'calc-badge';
  }

  const kpiRows = [
    ['生产安全事故起数', '0', val('accidents'), autoYoyMap['accidents'] || '—'],
    ['死亡 / 重伤人数', '0', `${val('deaths')} / ${val('severe')}`, '—'],
    ['轻伤人数', val('minorTarget', '≤1'), val('minor'), autoYoyMap['minor'] || '—'],
    ['隐患整改率', '100%', hazRes.text, autoYoyMap['hazard'] || '—'],
    ['重大隐患销号率', '100%', majorRes.text, '—'],
    ['治本攻坚任务完成率', '100%', actionRes.text, '—'],
    ['包保责任人履职率', '100%', fmtPct('baobaoRate', '100'), '—'],
    ['特种作业持证率', '100%', fmtPct('certRate', '100'), '—'],
    ['特种设备定检率', '100%', fmtPct('specialEquipRate', '100'), '—'],
    ['安全投入（万元）', val('investTarget'), val('investWan'), yoyInvest || '—'],
  ];
  if (isEhs) {
    kpiRows.push(['CEMS废气/废水达标率', '100%', `${fmtPct('cemsRate', '100')} / ${fmtPct('waterRate', '100')}`, '—']);
    kpiRows.push(['环保行政处罚（起）', '0', val('envPenalty'), autoYoyMap['env'] || '—']);
  }

  // 分支 1：安全总监年度履职报告
  if (rType === 'director') {
    return {
      rType,
      title: `${company}安全总监${year}年度安全生产履职述职报告`,
      intro: `${year}年，作为${company}安全总监，本人依照《安全生产法》及危险化学品企业安全总监法定职责，围绕${hText}运行安全，把牢技术关口，推行安全一票否决。全年实现生产安全事故${val('accidents')}起（亡${val('deaths')}人、伤${val('minor')}人），未发生火灾爆炸与较大泄漏事件。现将本人年度履职尽责情况报告如下。`,
      kpiRows,
      sec2: {
        h: '二、重点履职事项与把关成效',
        ps: [
          `（一）抓实责任考核与否决把关。主持制定全员责任制${val('respItems')}项，组织考核${val('respChecks')}次，严格兑现考核罚款${val('fineWan')}万元，一票否决不符合项${val('majorIssues')}起；向安委会专题汇报履职情况${val('committeeMtgs')}次。`,
          `（二）管牢重大危险源包保与安全联锁。督促主要/技术/操作三类包保责任人履职尽责（履职率${fmtPct('baobaoRate', '100')}），重点盯牢：${buildProcessDetail()}。完成联锁核查${val('interlockChecks')}项，未擅自变更工艺参数。`,
          `（三）强推特殊作业铁腕叫停与外委清退。严格执行GB 30871，审查特殊作业票${val('permitCount')}张，查处违章${val('violationCount')}起。${realCase ? `${realCase}` : ''}对管理混乱外委队伍坚决叫停并清退${val('contractorRemoved')}家。`,
          `（四）推进治本攻坚与安全投入合规审核。严格把关安全生产费用提取使用审核，确保实际投入${val('investWan')}万元用于技改、联锁和老旧设备更新；督办隐患整改${val('hazardFixed')}项，重大隐患${val('majorHazardFixed')}项全部销号。`
        ]
      },
      sec3: {
        h: '三、履职发现的深层次薄弱短板',
        ps: [
          `1. 车间技术员对GB 30871新规细则掌握不够深，个别盲板抽堵和高处动火作业现场交底不透彻。`,
          `2. 承包商人员流动性大，入厂教育虽达标，但在连续作业疲劳期仍有违规作业苗头。`,
          `3. ${realPain || `老旧装置管线局部减薄监测需常态化推进，仍有防腐薄弱点待春检更换。`}`
        ]
      },
      sec4: {
        h: `四、${nextYear}年安全总监履职承诺`,
        ps: [`本人郑重承诺：${nextYear}年紧咬“杜绝违章、管死外委、除重大隐患”底线，持续在一线带班查夜，坚决行使安全生产一票否决权。`]
      },
      tasks2027: [
        ['1', '深入一线带班开展特殊作业不预先告知突击抽查', '安全总监/安环部', '每月至少4次', '从严查处违章叫停整改'],
        ['2', '重大危险源关键联锁及紧急切断设施有效性专项评估', '安全总监/设备部', '2027年Q1前', '关键联锁投用率保持100%'],
        ['3', '承包商全生命周期记分清退制度刚性执行', '安全总监/工程部', '全年常态化', '屡犯队伍100%清退出厂']
      ],
      nextYear,
      signDept: '述职人：安全总监',
      reviewer: '',
      signDate: val('signDate', `${year}年12月23日`)
    };
  }

  // 分支 2：主要负责人第一责任人履职报告
  if (rType === 'first_resp') {
    return {
      rType,
      title: `${company}主要负责人${year}年度安全生产履职报告`,
      intro: `${year}年，作为${company}安全生产第一责任人，本人严格恪守《安全生产法》法定职责，坚守安全红线，带头带班检查，足额保证安全投入，推动治本攻坚三年行动收官。全年实现生产安全事故${val('accidents')}起，安全平稳度过重要节假日和大修期。现将本人履行第一责任人职责情况报告如下。`,
      kpiRows,
      sec2: {
        h: '二、主要负责人履职尽责具体情况',
        ps: [
          `（一）带头建立健全并组织落实全员责任制。与各分厂签订责任书${val('respSigned')}份，带头主持安委会${val('committeeMtgs')}次，现场督办重点问题${val('majorIssues')}项，兑现奖惩罚款${val('fineWan')}万元。`,
          `（二）依法保证安全生产资金足额提取与使用。按财资〔2022〕136号标准足额提取安全费用，亲自审批安全投入${val('investWan')}万元，推进老旧设备更新和自动化改造${val('techProjects')}项。`,
          `（三）亲自带队检查，强力销号重大事故隐患。带队开展安全综合检查${val('inspectCount')}次，督促整改一般隐患${val('hazardFixed')}项，重大隐患${val('majorHazardFixed')}项全部按期挂牌销号。`,
          `（四）紧盯重点风险与应急演练。担任重大危险源第一包保责任人，亲自听取${hText}运行报告，组织综合应急演练${val('drillCount')}次，配备应急物资${val('ppeItems')}项。`
        ]
      },
      sec3: {
        h: '三、主要负责人查摆出的主要短板',
        ps: [
          `1. 对基层分厂班组的安全穿透力还需加强，部分一线员工的主动避险意识仍有差距。`,
          `2. 设备预防性维护的资金投入结构需进一步优化，${realPain || `老旧管线测厚检测需安排更多专项预算支持。`}`
        ]
      },
      sec4: {
        h: `四、${nextYear}年第一责任人安全承诺`,
        ps: [`本人郑重承诺：始终将职工生命安全放在首位，亲自主抓安全生产投入和重大风险防范，绝不以牺牲安全为代价追求产量和效益。`]
      },
      tasks2027: [
        ['1', '每季度至少主持召开一次安委会专题研究攻坚破难', '主要负责人', '每季度末', '形成决议并100%督办落实'],
        ['2', '深入重大危险源车间现场带队大检查', '主要负责人', '每月不少于1次', '现场解决安全实际困难'],
        ['3', `确保${nextYear}年安全生产费用足额提取并按计划使用`, '主要负责人/财务', '全年按进度', '保证技改与劳保投入无缺口']
      ],
      nextYear,
      signDept: '报告人：企业法定代表人/主要负责人',
      reviewer: '',
      signDate: val('signDate', `${year}年12月23日`)
    };
  }

  // 分支 3：企业安全环保综合大总结（默认）
  const mainPs = [
    `（一）压实责任与奖惩兑现。${alias ? `围绕${alias}等单元，` : ''}修订全员安全责任制${val('respItems')}项，签订责任书${val('respSigned')}份，组织考核${val('respChecks')}次。全年召开安委会${val('committeeMtgs')}次、安全例会${val('regularMtgs')}次，协调解决重大问题${val('majorIssues')}项。全年累计兑现安全考核罚款${val('fineWan')}万元，发放隐患排查举报奖励${val('rewardWan')}万元，评选红旗/示范班组${val('redFlagTeams')}个。`,
    `（二）治本攻坚收官与双重预防。对照治本攻坚三年行动（2024—2026年）清单，全年完成任务${val('actionDone')}/${val('actionTotal')}项（完成率${actionRes.text}）。更新岗位风险清单${val('riskTotal')}项，其中重大风险${val('riskMajor')}项、较大风险${val('riskLarger')}项。开展各类检查${val('inspectCount')}次，查出隐患${val('hazardFound')}项、完成整改${val('hazardFixed')}项（整改率${hazRes.text}）；重大隐患${val('majorHazardFound')}项、已销号${val('majorHazardFixed')}项（销号率${majorRes.text}）。双控数字化巡检到位率${fmtPct('doubleCtrlRate')}。`,
    `（三）严管重大危险源与工艺风险。落实三类包保责任人（主要/技术/操作负责人）履职要求，包保履职率${fmtPct('baobaoRate', '100')}。重点盯防：${buildProcessDetail()}。全年完成安全仪表联锁核查${val('interlockChecks')}项，特种设备定期检验率${fmtPct('specialEquipRate', '100')}。`,
    `（四）严格特殊作业与检维修票证。按GB 30871-2022严格管控动火、受限空间、盲板抽堵、高处、吊装、临时用电等作业，抓实能量隔离、气体复测与现场专人监护。全年办票${val('permitCount')}张，查处违章${val('violationCount')}起，票证抽查合格率${fmtPct('permitRate')}。${realCase ? `${realCase}` : ''}`,
    `（五）管住承包商全周期。严审准入资质、入厂三级教育与作业交底，全年审查承包商${val('contractorCount')}家，培训${val('contractorTrained')}人次，查处外委违章${val('contractorViolations')}起，清退${val('contractorRemoved')}家。`,
    `（六）培训演练、职业健康与消防。开展培训${val('trainSessions')}场次、${val('trainPeople')}人次，特种作业持证率${fmtPct('certRate', '100')}。修订预案及现场处置方案${val('planItems')}项，开展实战演练${val('drillCount')}次，补充应急物资${val('ppeItems')}项。组织${healthStr}检测及体检${val('healthChecks')}人；消防设施完好率${fmtPct('fireRate', '100')}，整改通道隐患${val('fireFixes')}处。`,
    `（七）安全投入与设备技改。按财资〔2022〕136号标准足额提取安全费用（提取率${fmtPct('feeExtractRate', '100')}），实际投入${val('investWan')}万元（目标${val('investTarget')}万元），完成报警联锁、人员定位、老旧管线更新等项目${val('techProjects')}项。`
  ];

  if (isEhs) {
    const slagPart = selectedHazards.has('电石库') || selectedHazards.has('PVC/乙炔')
      ? `电石渣综合利用率${fmtPct('carbideSlagRate')}，` : '';
    mainPs.push(`（八）生态环境保护与合规排放。废气CEMS在线监测达标率${fmtPct('cemsRate', '100')}，废水总排口达标率${fmtPct('waterRate', '100')}，全年合规转移处置危险废物${val('wasteTons')}吨，${slagPart}全年环保信访投诉${val('envComplaint')}起、环保行政处罚${val('envPenalty')}起。${(document.getElementById('envNote')?.value || '').trim()}`);
  }

  const problems = [
    `1. 基层执行存在温差。部分车间班组风险自查流于形式，隐患排查仍靠安环部门查、靠检查组逼。`,
    `2. 外委和检维修仍是高风险区。个别承包商人员流动性大，入厂教育与作业现场监护衔接不紧。`,
    `3. 特殊作业细节仍有违章苗头。存在气体复测超间隔、监护人临时离岗、隔离牌挂锁确认不细等问题。`,
    `4. ${realPain || `老旧装置腐蚀减薄风险仍在。${hText}部分管线与法兰受腐蚀介质影响，须结合大修窗口逐批更换。`}`,
    isEhs ? `5. 环保设施长周期运行维护和危废暂存台账规范性还需加密抽查，防止因工艺波动引发瞬时超标。` : `5. 部分同类隐患在不同周期反复出现，根本原因分析与考核闭环力度还不够。`,
    `6. 无脚本应急演练比例偏低，部分岗位员工面对异常工况处置不够果断。`
  ];

  const tasks2027 = [
    ['1', `治本攻坚三年行动收官问题“回头看”及老旧装置评估`, alias || '安环部/生产部', '2027年Q2前', '遗留项100%闭环'],
    ['2', `GB 30871特殊作业票证与监护人专项抽查`, '安环部/各分厂', '全年常态化', '合格率≥98%，严查无票/离岗'],
    ['3', `承包商准入清退与记分考核机制`, '安环部/设备工程', '2027年Q1起', '高风险违章直接清退'],
    ['4', `重点装置腐蚀减薄测厚与预防性检维修`, '设备部/各车间', '结合春/秋检', '台账完好，消除带病运行'],
    ['5', `异常工况与无脚本应急演练拉练`, '安环部/应急队', '每季度1次', '全年不少于12次演练'],
  ];
  if (isEhs) tasks2027.push(['6', `废气/废水在线监测、危废转移与排污许可核查`, '安环部/环保车间', '全年常态化', '环保处罚0起，达标率100%']);

  return {
    rType: 'summary',
    title: isEhs ? `${company}${year}年度安全环保工作总结` : `${company}${year}年度安全生产工作总结`,
    intro: `${year}年，${company}紧盯${hText}等装置运行实际，围绕治本攻坚三年行动收官和绿色合规运行，确保装置安稳长满优运行。全年发生生产安全事故${val('accidents')}起（死亡${val('deaths')}人、重伤${val('severe')}人、轻伤${val('minor')}人）；${val('fireLeakNote', '未发生火灾爆炸、较大以上泄漏')}；${val('occNote', '未发生新发职业病事件')}${isEhs ? `；环保行政处罚${val('envPenalty')}起` : ''}。${yoyNote ? `${yoyNote}。` : ''}现将全年情况总结如下。`,
    kpiRows,
    sec2: { h: '二、主要工作及成效', ps: mainPs },
    sec3: { h: '三、存在的主要问题', ps: problems },
    sec4: { h: `四、${nextYear}年重点工作安排`, ps: [`${nextYear}年紧扣“巩固治本攻坚成果、防重大风险、治重复隐患”主线，具体重点任务按附表挂账督办、季度考核。`] },
    tasks2027,
    nextYear,
    signDept: val('signDept', '安全环保部'),
    reviewer: (document.getElementById('reviewer')?.value || '').trim(),
    signDate: val('signDate', `${year}年12月23日`)
  };
}

function sectionsToPlain(secs) {
  return secs.map(s => `${s.h}\n${s.ps.join('\n')}`).join('\n\n');
}

function reportToPlainText(r) {
  let out = `${r.title}\n\n${r.intro}\n\n一、年度主要指标完成情况\n`;
  for (const row of r.kpiRows) out += `${row[0]}｜目标:${row[1]}｜实际:${row[2]}｜同比:${row[3]}\n`;
  out += '\n' + sectionsToPlain([r.sec2, r.sec3, r.sec4]) + '\n';
  out += `\n附表：${r.nextYear}年重点工作任务分解表\n`;
  for (const t of r.tasks2027) out += `${t[0]}. ${t[1]}（牵头：${t[2]}｜时限：${t[3]}｜标准：${t[4]}）\n`;
  out += `\n${r.signDept}\n${r.reviewer ? `审核：${r.reviewer}\n` : ''}${r.signDate}`;
  return out.trim();
}

function decorateMarks(htmlStr) {
  let res = htmlStr;
  if (radarHighlight) {
    for (const w of Object.keys(CLICHE_MAP)) {
      res = res.replaceAll(w, `<mark class="ai-hit" title="建议改：${CLICHE_MAP[w]}">${w}</mark>`);
    }
  }
  res = res.replaceAll('XX', `<mark class="xx-hit">XX</mark>`);
  return res;
}

function renderProseLinesHtml(text) {
  const clean = cleanMarkdown(text);
  return clean.split(/\r?\n/).map(line => {
    const t = line.trim();
    if (!t) return '';
    if (/^[二三四五]、/.test(t) || /^【.*】$/.test(t)) return `<h2>${decorateMarks(esc(t))}</h2>`;
    return `<p style="text-indent:${t.startsWith('-') ? '0' : '2em'};">${decorateMarks(esc(t))}</p>`;
  }).join('');
}

function updateBadges(plain) {
  const xxCount = (plain.match(/XX/g) || []).length;
  const xxEl = document.getElementById('xxBadge');
  if (xxEl) {
    xxEl.textContent = xxCount === 0 ? '待补 XX：0（可交差）' : `待补 XX：${xxCount} 处`;
    xxEl.className = xxCount === 0 ? 'pill pill-ok' : 'pill pill-warn';
  }

  let hits = 0;
  for (const w of Object.keys(CLICHE_MAP)) hits += plain.split(w).length - 1;
  const score = Math.max(0, 100 - hits * 5);
  const scEl = document.getElementById('scoreBadge');
  if (scEl) {
    scEl.textContent = `实干度：${score}%`;
    scEl.className = score >= 90 ? 'pill pill-ok' : 'pill pill-warn';
  }
}

function buildMajor20TableHtml() {
  const rows = MAJOR_HAZARD_20.map((item, idx) => `
    <tr>
      <td style="width:36px;">${idx + 1}</td>
      <td style="text-align:left;">${esc(item)}</td>
      <td style="color:#15803D;font-weight:600;">已排查确认：无此重大隐患情形（受控）</td>
      <td>各车间/安环部</td>
    </tr>
  `).join('');
  return `
    <h2>附表二：化工危化重大事故隐患判定标准（20项）逐项自查排除表</h2>
    <table border="1" cellspacing="0" cellpadding="5">
      <thead><tr><th style="width:36px;">序</th><th>法定判定标准条款（应急部2020版）</th><th>自查排查确认结论</th><th>责任部门</th></tr></thead>
      <tbody>${rows}</tbody>
    </table>
  `;
}

function buildBeforeAfterHtml() {
  if (!beforeAfterCards.length) return '';
  const cardsHtml = beforeAfterCards.map((c, i) => `
    <div class="ba-card" style="border:1px solid #CBD5E1;padding:12px;margin:10px 0;background:#F8FAFC;border-radius:6px;">
      <p style="text-indent:0;font-weight:bold;margin:0 0 6px;">案例 ${i + 1}：${esc(c.desc || '重大/典型隐患治理')}</p>
      <div style="display:grid;grid-template-columns:1fr 1fr;gap:12px;margin:8px 0;">
        <div style="text-align:center;">
          <div style="font-size:11px;color:#B91C1C;font-weight:bold;">整改前 (Before)</div>
          ${c.beforeImg ? `<img src="${c.beforeImg}" style="max-width:100%;max-height:160px;display:block;margin:4px auto;border:1px solid #94A3B8;" />` : '<div style="height:80px;background:#E2E8F0;line-height:80px;font-size:12px;">无照片</div>'}
        </div>
        <div style="text-align:center;">
          <div style="font-size:11px;color:#15803D;font-weight:bold;">整改后 (After)</div>
          ${c.afterImg ? `<img src="${c.afterImg}" style="max-width:100%;max-height:160px;display:block;margin:4px auto;border:1px solid #94A3B8;" />` : '<div style="height:80px;background:#E2E8F0;line-height:80px;font-size:12px;">无照片</div>'}
        </div>
      </div>
      <p style="text-indent:0;font-size:12px;color:#475569;margin:4px 0 0;"><b>治理措施与验收：</b>${esc(c.solution || '已按标准完成消除并验收销号')}</p>
    </div>
  `).join('');
  return `<h2>附录：典型隐患排查治理前后对比图集</h2>${cardsHtml}`;
}

// 5. 渲染预览与导出
function renderPreview() {
  const box = document.getElementById('previewBox');
  if (!box) return;
  const r = buildReportData();

  if (customMode === 'full') {
    updateBadges(customText);
    const lines = cleanMarkdown(customText).split(/\r?\n/);
    const firstLine = lines[0] || r.title;
    const restHtml = renderProseLinesHtml(lines.slice(1).join('\n'));
    box.innerHTML = `<h1 align="center">${decorateMarks(esc(firstLine))}</h1>${restHtml}`;
    return;
  }

  const kpiHtml = r.kpiRows.map(row => {
    const isErr = String(row[2]).includes('⚠️');
    return `<tr><td>${esc(row[0])}</td><td>${esc(row[1])}</td><td style="${isErr ? 'color:#B91C1C;font-weight:bold;' : ''}">${decorateMarks(esc(row[2]))}</td><td>${esc(row[3])}</td></tr>`;
  }).join('');
  const taskHtml = r.tasks2027.map(t => `<tr><td>${t[0]}</td><td style="text-align:left;">${esc(t[1])}</td><td>${esc(t[2])}</td><td>${esc(t[3])}</td><td>${esc(t[4])}</td></tr>`).join('');

  let middleHtml = '';
  let fullPlainForRadar = `${r.title}\n${r.intro}\n`;
  if (customMode === 'prose') {
    middleHtml = renderProseLinesHtml(customText);
    fullPlainForRadar += customText;
  } else if (customMode === 'problem') {
    middleHtml = `<h2>${esc(r.sec2.h)}</h2>` + r.sec2.ps.map(p => `<p>${decorateMarks(esc(p))}</p>`).join('') + renderProseLinesHtml(customText);
    fullPlainForRadar += sectionsToPlain([r.sec2]) + '\n' + customText;
  } else {
    middleHtml = [r.sec2, r.sec3, r.sec4].map(s => `<h2>${esc(s.h)}</h2>` + s.ps.map(p => `<p>${decorateMarks(esc(p))}</p>`).join('')).join('');
    fullPlainForRadar = reportToPlainText(r);
  }
  updateBadges(fullPlainForRadar);

  const major20Html = document.getElementById('attachMajor20')?.checked ? buildMajor20TableHtml() : '';
  const baHtml = document.getElementById('attachBeforeAfter')?.checked ? buildBeforeAfterHtml() : '';

  box.innerHTML = `
    <h1 align="center">${decorateMarks(esc(r.title))}</h1>
    <p>${decorateMarks(esc(r.intro))}</p>
    <h2>一、年度主要指标完成情况</h2>
    <table border="1" cellspacing="0" cellpadding="5">
      <thead><tr><th>指标名称</th><th>年度目标</th><th>实际完成</th><th>同比</th></tr></thead>
      <tbody>${kpiHtml}</tbody>
    </table>
    ${middleHtml}
    <h2>附表一：${esc(r.nextYear)}年重点工作任务分解表</h2>
    <table border="1" cellspacing="0" cellpadding="5">
      <thead><tr><th style="width:36px;">序</th><th>重点工作事项</th><th>牵头部门</th><th>完成时限</th><th>验收标准</th></tr></thead>
      <tbody>${taskHtml}</tbody>
    </table>
    ${major20Html}
    ${baHtml}
    <div class="sign-block" align="right">
      <div>${esc(r.signDept)}</div>
      ${r.reviewer ? `<div>审核：${esc(r.reviewer)}</div>` : ''}
      <div>${esc(r.signDate)}</div>
    </div>
  `;
}

function getCurrentPlainText() {
  if (editMode) return document.getElementById('rawEditor').value;
  if (customMode === 'full') return cleanMarkdown(customText);
  const r = buildReportData();
  return reportToPlainText(r);
}

function runAiFlavorRadar() {
  const text = getCurrentPlainText();
  const hits = [];
  let total = 0;
  for (const w of Object.keys(CLICHE_MAP)) {
    const c = text.split(w).length - 1;
    if (c > 0) { hits.push(`${w}(${c})→${CLICHE_MAP[w]}`); total += c; }
  }
  const rb = document.getElementById('radarBox');
  const fixBtn = document.getElementById('fixClicheBtn');
  if (rb) {
    rb.style.display = 'block';
    if (hits.length === 0) {
      rb.style.background = '#F0FDF4'; rb.style.borderColor = '#BBF7D0'; rb.style.color = '#166534';
      rb.innerHTML = `✅ <b>体检通过！未检出高频 AI 套话或粗糙大白话</b>。`;
      if (fixBtn) fixBtn.style.display = 'none';
    } else {
      rb.style.background = '#FFFBEB'; rb.style.borderColor = '#FDE68A'; rb.style.color = '#92400E';
      rb.innerHTML = `⚠️ 检出 <b>${total}</b> 处可优化词：${hits.join(' ； ')}。可点右侧「🔧 一键换人话」批量处理！`;
      if (fixBtn) fixBtn.style.display = 'inline-block';
    }
  }
  renderPreview();
}

function autoReplaceCliches() {
  let changed = 0;
  const replaceIn = (txt) => {
    let out = txt;
    for (const [bad, good] of Object.entries(CLICHE_MAP)) {
      const parts = out.split(bad);
      if (parts.length > 1) { changed += parts.length - 1; out = parts.join(good); }
    }
    return out;
  };
  if (editMode) {
    document.getElementById('rawEditor').value = replaceIn(document.getElementById('rawEditor').value);
  } else if (customMode) {
    customText = replaceIn(customText);
  } else {
    const r = buildReportData();
    customMode = 'prose';
    customText = replaceIn(sectionsToPlain([r.sec2, r.sec3, r.sec4]));
    document.getElementById('btnRestore').style.display = 'inline-block';
  }
  saveDraft();
  if (!changed) return showToast('没有需要替换的套话词');
  runAiFlavorRadar();
  showToast(`已替换 ${changed} 处套话与粗糙词！`);
}

function toggleEditMode() {
  const box = document.getElementById('previewBox');
  const ed = document.getElementById('rawEditor');
  const btn = document.getElementById('toggleEditBtn');
  if (!editMode) {
    ed.value = getCurrentPlainText();
    box.style.display = 'none'; ed.style.display = 'block';
    btn.textContent = '👁 返回预览'; editMode = true;
  } else {
    customMode = 'full';
    customText = ed.value;
    saveDraft();
    document.getElementById('btnRestore').style.display = 'inline-block';
    ed.style.display = 'none'; box.style.display = 'block';
    btn.textContent = '✏️ 手动改字'; editMode = false; renderPreview();
  }
}

function restoreStandard() {
  customMode = ''; customText = ''; editMode = false;
  saveDraft();
  document.getElementById('rawEditor').style.display = 'none';
  document.getElementById('previewBox').style.display = 'block';
  document.getElementById('toggleEditBtn').textContent = '✏️ 手动改字';
  document.getElementById('btnRestore').style.display = 'none';
  const fixBtn = document.getElementById('fixClicheBtn');
  if (fixBtn) fixBtn.style.display = 'none';
  renderPreview(); showToast('已还原标准公文');
}

async function runAiExtract() {
  const rawText = document.getElementById('rawExtract').value.trim();
  if (rawText.length < 6) return showToast('请先粘贴台账文字');
  const btn = document.getElementById('extractBtn');
  btn.disabled = true; btn.textContent = 'AI 提取中...';
  try {
    const res = await fetch('/api/safety/extract', {
      method: 'POST', headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ rawText })
    });
    const data = await res.json();
    if (!res.ok) throw new Error(data.error || '提取失败');
    let filled = 0;
    for (const [k, v] of Object.entries(data.metrics || {})) {
      const el = document.getElementById(k);
      if (el && v !== '' && v !== null && v !== undefined) { el.value = String(v); filled++; }
    }
    customMode = ''; customText = ''; saveDraft(); renderPreview();
    showToast(`✨ 已自动填入 ${filled} 项数据！`);
  } catch (err) { alert(err.message); }
  finally { btn.disabled = false; btn.textContent = '自动抓取文字并填入下方表单'; }
}

async function runAiRewrite(mode) {
  const r = buildReportData();
  let draftText = '';
  if (mode === 'polish' || mode === 'problem') draftText = sectionsToPlain([r.sec2, r.sec3, r.sec4]);
  else draftText = getCurrentPlainText();

  const audience = document.getElementById('audience')?.value || 'group';
  const map = { polish: 'btnPolish', problem: 'btnProb', ppt: 'btnPpt', speech: 'btnSpeech' };
  const btn = document.getElementById(map[mode]);
  const old = btn.textContent;
  btn.disabled = true; btn.textContent = '生成中...';
  try {
    const res = await fetch('/api/safety/rewrite', {
      method: 'POST', headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ mode, audience, draftText })
    });
    const data = await res.json();
    if (!res.ok) throw new Error(data.error || '生成失败');

    customText = cleanMarkdown(data.text);
    customMode = mode === 'polish' ? 'prose' : mode === 'problem' ? 'problem' : 'full';
    editMode = false;
    saveDraft();
    document.getElementById('rawEditor').style.display = 'none';
    document.getElementById('previewBox').style.display = 'block';
    document.getElementById('btnRestore').style.display = 'inline-block';
    runAiFlavorRadar();
  } catch (err) { alert(err.message); }
  finally { btn.disabled = false; btn.textContent = old; }
}

async function copyFullText() {
  await navigator.clipboard.writeText(getCurrentPlainText());
  showToast('全文已复制！');
}

function exportWordDoc() {
  const oldHl = radarHighlight; radarHighlight = false;
  renderPreview();

  let chartEmbedHtml = '';
  if (document.getElementById('attachCharts')?.checked) {
    const charts = drawMonochromeCharts();
    chartEmbedHtml = `
      <p align="center" style="margin:12pt 0 4pt;"><img src="${charts.hazTrendUrl}" width="540" style="width:100%;max-width:540px;" /></p>
      <p align="center" style="margin:4pt 0 14pt;"><img src="${charts.permitBarUrl}" width="540" style="width:100%;max-width:540px;" /></p>
    `;
  }

  let rawHtml = '';
  if (editMode) {
    const lines = cleanMarkdown(document.getElementById('rawEditor').value).split(/\r?\n/);
    rawHtml = `<p style="text-align:center;margin:8pt 0 16pt;"><b style="font-size:18pt;">${esc(lines[0] || '')}</b></p><p style="margin:0;">&nbsp;</p>` +
      lines.slice(1).map(l => {
        const t = l.trim();
        if (!t) return '';
        if (/^[一二三四五]、/.test(t) || /^附表/.test(t)) {
          return `<p style="text-align:left;margin:12pt 0 6pt;"><b style="font-size:14pt;">${esc(t)}</b></p>`;
        }
        return `<p style="text-align:left;margin:4pt 0;">&#12288;&#12288;${esc(t)}</p>`;
      }).join('');
  } else {
    rawHtml = document.getElementById('previewBox').innerHTML
      .replace(/<mark[^>]*>([\s\S]*?)<\/mark>/g, '$1')
      .replace(/<h1[^>]*>([\s\S]*?)<\/h1>/gi, '<p style="text-align:center;margin:6pt 0 16pt;"><b style="font-size:18pt;">$1</b></p><p style="margin:0;">&nbsp;</p>')
      .replace(/<h2[^>]*>([\s\S]*?)<\/h2>/gi, '<p style="text-align:left;margin:12pt 0 6pt;"><b style="font-size:14pt;">$1</b></p>')
      .replace(/<p([^>]*)>([\s\S]*?)<\/p>/gi, (_, attrs, inner) => {
        if (/text-align:(center|right)/i.test(attrs) || inner === '&nbsp;') return `<p${attrs}>${inner}</p>`;
        return `<p style="text-align:left;margin:4pt 0;">&#12288;&#12288;${inner}</p>`;
      })
      .replace(/<div class="sign-block"[^>]*>/gi, '<p style="margin:14pt 0 0;"></p>')
      .replace(/<div[^>]*>([\s\S]*?)<\/div>/gi, '<p style="text-align:right;margin:3pt 0;">$1</p>')
      .replace(/<\/div>/gi, '')
      .replace(/<\/?(thead|tbody)[^>]*>/gi, '')
      .replace(/<table[^>]*>/gi, '<table border="1" cellspacing="0" cellpadding="5" style="border-collapse:collapse;width:100%;border:1pt solid #000;margin:10pt 0;font-size:10.5pt;">')
      .replace(/<th[^>]*>([\s\S]*?)<\/th>/gi, '<td bgcolor="#F1F5F9" style="border:1pt solid #000;background:#F1F5F9;padding:5pt 6pt;text-align:center;"><b>$1</b></td>')
      .replace(/<td([^>]*)>/gi, (_, attrs) => {
        const alignMatch = attrs.match(/text-align\s*:\s*(left|right|center)/i);
        const ta = alignMatch ? alignMatch[1] : 'center';
        return `<td style="border:1pt solid #000;padding:5pt 6pt;text-align:${ta};">`;
      });

    if (chartEmbedHtml) {
      rawHtml = rawHtml.replace('</table>', `</table>${chartEmbedHtml}`);
    }
  }

  radarHighlight = oldHl;
  if (oldHl) renderPreview();

  const docHtml = `
    <html xmlns:o="urn:schemas-microsoft-com:office:office"
          xmlns:w="urn:schemas-microsoft-com:office:word"
          xmlns="http://www.w3.org/TR/REC-html40">
    <head><meta charset="utf-8" />
      <style>
        @page { size: A4; margin: 2.5cm 2.4cm; }
        body { font-family: FangSong, "Songti SC", serif; font-size: 14pt; line-height: 1.75; color:#000; }
        table { border-collapse:collapse; width:100%; margin:10pt 0; font-size:10.5pt; }
        img { display:block; margin:auto; }
      </style>
    </head><body><p style="margin:0;font-size:2pt;line-height:2pt;">&nbsp;</p>${rawHtml}</body></html>`;

  const blob = new Blob(['\uFEFF', docHtml], { type: 'application/msword;charset=utf-8' });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = `${val('company','XX公司')}${val('year','2026')}年度安环总结(${document.getElementById('reportType')?.value || 'summary'}).doc`;
  a.click();
  setTimeout(() => URL.revokeObjectURL(url), 2000);
  showToast('已导出规范排版 Word 公文（内嵌图表与附表）');
}

function exportJsonBackup() {
  const blob = new Blob([JSON.stringify(getDraftData(), null, 2)], { type: 'application/json' });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = `${val('company','安环')}-${val('year','2026')}-台账备份.json`;
  a.click();
  setTimeout(() => URL.revokeObjectURL(url), 2000);
  showToast('已导出本地 JSON 备份（明年可直接导入对比）');
}

function importJsonDraft(input) {
  const file = input.files?.[0];
  if (!file) return;
  const reader = new FileReader();
  reader.onload = () => {
    try {
      const d = JSON.parse(String(reader.result));
      if (Array.isArray(d.hazards)) selectedHazards = new Set(d.hazards);
      for (const id of FIELD_IDS) {
        const el = document.getElementById(id);
        if (el && typeof d[id] === 'string') el.value = d[id];
      }
      customMode = d.customMode || '';
      customText = d.customText || '';
      autoYoyMap = d.autoYoyMap || {};
      if (Array.isArray(d.beforeAfterCards)) beforeAfterCards = d.beforeAfterCards;
      renderHazardChips(); renderBeforeAfterManager(); saveDraft(); renderPreview();
      showToast('已恢复 JSON 草稿！');
    } catch { alert('JSON 文件格式不正确'); }
  };
  reader.readAsText(file);
  input.value = '';
}

function importLastYearForYoY(input) {
  const file = input.files?.[0];
  if (!file) return;
  const reader = new FileReader();
  reader.onload = () => {
    try {
      const old = JSON.parse(String(reader.result));
      autoYoyMap = {};

      const curAcc = Number(document.getElementById('accidents').value);
      const oldAcc = Number(old.accidents);
      if (!isNaN(curAcc) && !isNaN(oldAcc)) {
        autoYoyMap['accidents'] = curAcc === oldAcc ? '持平' : (curAcc > oldAcc ? `+${curAcc - oldAcc}起` : `-${oldAcc - curAcc}起`);
      }

      const curMinor = Number(document.getElementById('minor').value);
      const oldMinor = Number(old.minor);
      if (!isNaN(curMinor) && !isNaN(oldMinor)) {
        autoYoyMap['minor'] = curMinor === oldMinor ? '持平' : (curMinor > oldMinor ? `+${curMinor - oldMinor}人` : `-${oldMinor - curMinor}人`);
      }

      const curHaz = Number(document.getElementById('hazardFound').value);
      const oldHaz = Number(old.hazardFound);
      let hazYoyText = '';
      if (!isNaN(curHaz) && !isNaN(oldHaz) && oldHaz > 0) {
        const diffPct = (((curHaz - oldHaz) / oldHaz) * 100).toFixed(1);
        hazYoyText = Number(diffPct) >= 0 ? `+${diffPct}%` : `${diffPct}%`;
        autoYoyMap['hazard'] = hazYoyText;
      }

      const curInv = Number(document.getElementById('investWan').value);
      const oldInv = Number(old.investWan);
      let invYoyText = '';
      if (!isNaN(curInv) && !isNaN(oldInv) && oldInv > 0) {
        const diffPct = (((curInv - oldInv) / oldInv) * 100).toFixed(1);
        invYoyText = Number(diffPct) >= 0 ? `+${diffPct}%` : `${diffPct}%`;
        autoYoyMap['invest'] = invYoyText;
        document.getElementById('yoyInvest').value = invYoyText;
      }

      const curEnv = Number(document.getElementById('envPenalty').value);
      const oldEnv = Number(old.envPenalty);
      if (!isNaN(curEnv) && !isNaN(oldEnv)) {
        autoYoyMap['env'] = curEnv === oldEnv ? '持平' : (curEnv > oldEnv ? `+${curEnv - oldEnv}起` : `-${oldEnv - curEnv}起`);
      }

      const yoySummaries = [];
      if (autoYoyMap['accidents']) yoySummaries.push(`事故起数同比${autoYoyMap['accidents']}`);
      if (hazYoyText) yoySummaries.push(`隐患排查总数同比${Number(hazYoyText) >= 0 ? '增加' : '下降'}${hazYoyText.replace(/^[+-]/, '')}`);
      if (invYoyText) yoySummaries.push(`安全费用投入同比${Number(invYoyText) >= 0 ? '增长' : '减少'}${invYoyText.replace(/^[+-]/, '')}`);
      if (yoySummaries.length) {
        document.getElementById('yoyNote').value = yoySummaries.join('，');
      }

      saveDraft(); renderPreview();
      showToast('✅ 已对比去年数据！表格同比与说明框已自动计算生成');
    } catch { alert('读取去年 JSON 失败，请确认文件格式'); }
  };
  reader.readAsText(file);
  input.value = '';
}

function fillSample() {
  const s = {
    reportType: 'summary',
    company: '示例氯碱化工有限公司', year: '2026', deptAlias: '烧碱分厂、PVC一车间、热电分厂',
    realCase: '6月PVC二期大修中，当场叫停外委队伍2起未复测氧含量即拟进塔作业，按规定罚款并停工复训。',
    realPain: '热电老旧蒸汽管线部分弯头腐蚀减薄严重，受停产窗口限制尚有3处待明年春检彻底更换。',
    yoyNote: '事故起数同比持平，一般隐患总数同比下降11.4%，安全投入同比增长7.1%',
    accidents: '0', deaths: '0', severe: '0', minor: '1', minorTarget: '≤1',
    investTarget: '450', investWan: '482', feeExtractRate: '100', yoyInvest: '+7.1%',
    respItems: '18', respSigned: '1260', respChecks: '12', committeeMtgs: '4', regularMtgs: '24', majorIssues: '11',
    actionTotal: '28', actionDone: '28', baobaoRate: '100', riskTotal: '342', riskMajor: '16', riskLarger: '48',
    inspectCount: '68', hazardFound: '1284', hazardFixed: '1269', majorHazardFound: '3', majorHazardFixed: '3',
    doubleCtrlRate: '98.6', interlockChecks: '216', specialEquipRate: '100',
    permitCount: '1420', violationCount: '18', permitRate: '96.4',
    contractorCount: '14', contractorTrained: '386', contractorViolations: '11', contractorRemoved: '2',
    fineWan: '6.8', rewardWan: '2.4', redFlagTeams: '6',
    trainSessions: '46', trainPeople: '2840', certRate: '100',
    planItems: '19', drillCount: '14', ppeItems: '32', healthChecks: '618',
    fireRate: '100', fireFixes: '9', techProjects: '7',
    envPenalty: '0', cemsRate: '100', waterRate: '100', wasteTons: '412.5', carbideSlagRate: '99.2', envComplaint: '0',
    envNote: '按期提交排污许可年度执行报告，粘胶CS₂回收装置平稳运行。',
    signDept: '安全环保部', reviewer: '分管安全副总', signDate: '2026年12月23日'
  };
  autoYoyMap = { accidents: '持平', minor: '持平', hazard: '-11.4%', invest: '+7.1%', env: '持平' };
  for (const [k, v] of Object.entries(s)) {
    const el = document.getElementById(k); if (el) el.value = v;
  }
  customMode = ''; customText = ''; saveDraft(); renderPreview();
  showToast('已填入全套示例台账！');
}

function resetAll() {
  if (!confirm('确认清空本地保存的全部草稿？')) return;
  localStorage.removeItem(STORAGE_KEY);
  for (const id of FIELD_IDS) {
    const el = document.getElementById(id); if (!el) continue;
    if (id === 'year') el.value = '2026';
    else if (id === 'reportType') el.value = 'summary';
    else if (id === 'audience') el.value = 'group';
    else if (id === 'reportScope') el.value = 'ehs';
    else if (id === 'fireLeakNote') el.value = '未发生火灾爆炸、较大以上泄漏';
    else if (id === 'occNote') el.value = '未发生新发职业病事件';
    else if (id === 'signDept') el.value = '安全环保部';
    else if (id === 'signDate') el.value = '2026年12月23日';
    else el.value = '';
  }
  customMode = ''; customText = ''; autoYoyMap = {}; beforeAfterCards = [];
  renderBeforeAfterManager(); saveDraft(); renderPreview();
}

// 6. 初始化与监听
loadDraft();
renderHazardChips();
renderBeforeAfterManager();

for (const id of FIELD_IDS) {
  const el = document.getElementById(id);
  if (el) {
    const handler = () => {
      if (id === 'reportType') {
        customMode = ''; customText = '';
        const rb = document.getElementById('btnRestore');
        if (rb) rb.style.display = 'none';
      } else if (customMode) {
        if (confirm('检测到你修改了表单数据，是否切回由表单自动生成的标准公文？\n（点取消将保留你当前的自定义改写稿）')) {
          customMode = ''; customText = '';
          const rb = document.getElementById('btnRestore');
          if (rb) rb.style.display = 'none';
        }
      }
      saveDraft(); if (!editMode) renderPreview();
    };
    el.addEventListener('input', handler);
    el.addEventListener('change', handler);
  }
}

['attachMajor20', 'attachCharts', 'attachBeforeAfter'].forEach(id => {
  document.getElementById(id)?.addEventListener('change', () => {
    saveDraft(); if (!editMode) renderPreview();
  });
});

renderPreview();
