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
let excelStats = {
  workshopTop: '',
  typeTop: '',
  violTypeTop: '',
  monthlyHazards: null,
  permitBreakdown: null
};

function esc(s) {
  return String(s ?? '').replace(/[&<>"']/g, ch => ({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[ch]));
}
function showToast(msg) {
  const el = document.getElementById('toast');
  if (!el) return;
  el.textContent = msg; el.style.display = 'block';
  clearTimeout(el._t); el._t = setTimeout(() => { el.style.display = 'none'; }, 2800);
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

function topNEntries(freqMap, n = 3, unit = '项') {
  return Object.entries(freqMap)
    .filter(([k]) => k && !/^(合计|小计|总计|汇总|—|-|\/|无)$/.test(k))
    .sort((a, b) => b[1] - a[1])
    .slice(0, n)
    .map(([k, v]) => `${k}（${v}${unit}）`)
    .join('、');
}

function extractMonthIndex(raw) {
  if (raw === '' || raw === null || raw === undefined) return -1;
  if (typeof raw === 'number' && window.XLSX?.SSF?.parse_date_code) {
    const dt = XLSX.SSF.parse_date_code(raw);
    if (dt && dt.m >= 1 && dt.m <= 12) return dt.m - 1;
  }
  const s = String(raw).trim();
  const iso = s.match(/(?:20\d{2}[-/.年])?(\d{1,2})[-/.月]/);
  if (iso) {
    const m = Number(iso[1]);
    if (m >= 1 && m <= 12) return m - 1;
  }
  return -1;
}

// 1. 本地 Excel 智能表头扫描 + Top3 统计解析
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
  showToast('正在本地离线扫描表头并聚合统计...');

  try {
    const data = await file.arrayBuffer();
    const wb = XLSX.read(data, { type: 'array' });
    const firstSheet = wb.Sheets[wb.SheetNames[0]];
    const matrix = XLSX.utils.sheet_to_json(firstSheet, { header: 1, defval: '' });
    if (!matrix.length) throw new Error('表格中未检测到数据');

    const headerRe = /序号|编号|隐患|整改|级别|等级|状态|情况|车间|分厂|部门|单位|区域|类型|类别|作业|动火|受限|违章|日期|时间|描述|内容|措施/;
    let headerIdx = -1, bestScore = 0;
    for (let i = 0; i < Math.min(10, matrix.length); i++) {
      let score = 0;
      for (const cell of (matrix[i] || [])) {
        if (headerRe.test(String(cell || ''))) score++;
      }
      if (score > bestScore) { bestScore = score; headerIdx = i; }
    }
    if (headerIdx === -1) headerIdx = matrix.findIndex(r => r.filter(c => String(c).trim()).length >= 2);
    if (headerIdx === -1) throw new Error('未能识别表头行');

    const headers = matrix[headerIdx].map(h => String(h || '').trim());
    const dataRows = matrix.slice(headerIdx + 1).filter(row => {
      const nonEmpty = row.filter(c => String(c ?? '').trim() !== '');
      if (nonEmpty.length < 2) return false;
      return !/^(合计|小计|总计|汇总)/.test(nonEmpty.slice(0, 2).join('').trim());
    });
    if (!dataRows.length) throw new Error('表头下方没有有效数据行');

    const findCol = (re) => headers.findIndex(h => re.test(h));
    const headerText = headers.join(' ');
    let filled = 0;

    if (/隐患|整改|缺陷|问题|违规|风险/i.test(headerText) || /隐患/i.test(file.name)) {
      const statusCol = findCol(/状态|完成|闭环|销号|整改情况|结果/);
      const levelCol = findCol(/级别|等级|性质|分类/);
      const wsCol = findCol(/车间|分厂|部门|单位|区域|装置/);
      const typeCol = findCol(/隐患类型|类型|类别|专业/);
      const dateCol = findCol(/发现日期|排查日期|检查日期|日期|时间|月份/);

      let fixed = 0, major = 0, majorFixed = 0;
      const wsFreq = {}, typeFreq = {};
      const monthArr = new Array(12).fill(0);
      let datedCount = 0;

      for (const row of dataRows) {
        const statusStr = statusCol >= 0 ? String(row[statusCol] || '') : row.join(' ');
        const levelStr = levelCol >= 0 ? String(row[levelCol] || '') : row.join(' ');
        const isClosed = /已整改|已闭环|完成整改|已完成|已消除|已销号|闭环|完成/i.test(statusStr);
        const isMajor = /重大|A类|一类|特别严重/i.test(levelStr);
        if (isClosed) fixed++;
        if (isMajor) { major++; if (isClosed) majorFixed++; }

        if (wsCol >= 0) {
          const wName = String(row[wsCol] || '').trim().slice(0, 14);
          if (wName) wsFreq[wName] = (wsFreq[wName] || 0) + 1;
        }
        if (typeCol >= 0) {
          const tName = String(row[typeCol] || '').trim().slice(0, 14);
          if (tName) typeFreq[tName] = (typeFreq[tName] || 0) + 1;
        }
        if (dateCol >= 0) {
          const mIdx = extractMonthIndex(row[dateCol]);
          if (mIdx >= 0) { monthArr[mIdx]++; datedCount++; }
        }
      }

      document.getElementById('hazardFound').value = String(dataRows.length);
      document.getElementById('hazardFixed').value = String(fixed);
      if (major > 0) {
        document.getElementById('majorHazardFound').value = String(major);
        document.getElementById('majorHazardFixed').value = String(majorFixed);
      }
      const wsTop = topNEntries(wsFreq, 3, '项');
      const tpTop = topNEntries(typeFreq, 3, '项');
      if (wsTop) excelStats.workshopTop = wsTop;
      if (tpTop) excelStats.typeTop = tpTop;
      if (datedCount >= Math.max(3, dataRows.length * 0.4)) excelStats.monthlyHazards = monthArr;
      filled += 2;
      showToast(`✅ 第 ${headerIdx + 1} 行为表头！隐患 ${dataRows.length} 项、整改 ${fixed} 项`);
    } else if (/作业票|动火|受限|盲板|高处|吊装|票证|许可/i.test(headerText) || /作业/i.test(file.name)) {
      const typeCol = findCol(/作业类型|类型|类别|票种/);
      const statusCol = findCol(/状态|结果|合格|违章|检查/);

      let viol = 0;
      const pFreq = { '动火作业': 0, '受限空间': 0, '高处作业': 0, '盲板抽堵': 0, '临时用电/其他': 0 };
      const rawTypeFreq = {};

      for (const row of dataRows) {
        const sStr = statusCol >= 0 ? String(row[statusCol] || '') : row.join(' ');
        if (/违章|不合格|作废|叫停|不符合|违规/i.test(sStr)) viol++;
        const tStr = typeCol >= 0 ? String(row[typeCol] || '') : row.join(' ');
        if (/动火/.test(tStr)) pFreq['动火作业']++;
        else if (/受限|有限空间/.test(tStr)) pFreq['受限空间']++;
        else if (/高处/.test(tStr)) pFreq['高处作业']++;
        else if (/盲板/.test(tStr)) pFreq['盲板抽堵']++;
        else pFreq['临时用电/其他']++;

        if (typeCol >= 0) {
          const cleanT = tStr.trim().slice(0, 12);
          if (cleanT) rawTypeFreq[cleanT] = (rawTypeFreq[cleanT] || 0) + 1;
        }
      }

      const total = dataRows.length;
      document.getElementById('permitCount').value = String(total);
      document.getElementById('violationCount').value = String(viol);
      document.getElementById('permitRate').value = total > 0 ? (((total - viol) / total) * 100).toFixed(1) : '100';
      excelStats.permitBreakdown = Object.entries(pFreq).map(([name, count]) => ({ name, count }));
      const vt = topNEntries(rawTypeFreq, 3, '张');
      if (vt) excelStats.violTypeTop = vt;
      filled += 3;
      showToast(`✅ 已识别作业票 ${total} 张、违章 ${viol} 起（图表同步真实占比）`);
    } else {
      showToast(`读取了 ${dataRows.length} 行（表头第 ${headerIdx + 1} 行），未匹配专有列名`);
    }

    if (filled > 0) { customMode = ''; saveDraft(); renderPreview(); }
  } catch (err) {
    alert('解析 Excel 失败：' + err.message);
  } finally {
    if (fileInput) fileInput.value = '';
  }
}

// 2. 照片压缩 + Before / After 对比卡
function compressImageForWord(file, maxW = 640, quality = 0.68) {
  return new Promise((resolve, reject) => {
    const objUrl = URL.createObjectURL(file);
    const img = new Image();
    img.onload = () => {
      const scale = Math.min(1, maxW / img.width);
      const canvas = document.createElement('canvas');
      canvas.width = Math.round(img.width * scale);
      canvas.height = Math.round(img.height * scale);
      const ctx = canvas.getContext('2d');
      ctx.fillStyle = '#FFFFFF';
      ctx.fillRect(0, 0, canvas.width, canvas.height);
      ctx.drawImage(img, 0, 0, canvas.width, canvas.height);
      URL.revokeObjectURL(objUrl);
      resolve(canvas.toDataURL('image/jpeg', quality));
    };
    img.onerror = () => { URL.revokeObjectURL(objUrl); reject(new Error('图片读取失败')); };
    img.src = objUrl;
  });
}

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
      <input value="${esc(c.desc)}" placeholder="隐患部位与描述" oninput="beforeAfterCards[${idx}].desc=this.value;saveDraft();renderPreview();" style="margin-bottom:6px;font-size:12px;" />
      <input value="${esc(c.solution)}" placeholder="治理措施与责任单位" oninput="beforeAfterCards[${idx}].solution=this.value;saveDraft();renderPreview();" style="margin-bottom:6px;font-size:12px;" />
      <div class="ba-grid">
        <div class="ba-box">
          <div class="ba-label">🔴 整改前</div>
          ${c.beforeImg ? `<img src="${c.beforeImg}" style="cursor:pointer;" onclick="this.nextElementSibling.click()" /><input type="file" accept="image/*" hidden onchange="uploadBaImg(this, ${idx}, 'before')" />` : `
            <label class="btn btn-ghost" style="font-size:11px;padding:6px 0;width:100%;margin:0;cursor:pointer;">📷 上传前图 <input type="file" accept="image/*" hidden onchange="uploadBaImg(this, ${idx}, 'before')" /></label>`}
        </div>
        <div class="ba-box">
          <div class="ba-label">🟢 整改后</div>
          ${c.afterImg ? `<img src="${c.afterImg}" style="cursor:pointer;" onclick="this.nextElementSibling.click()" /><input type="file" accept="image/*" hidden onchange="uploadBaImg(this, ${idx}, 'after')" />` : `
            <label class="btn btn-ghost" style="font-size:11px;padding:6px 0;width:100%;margin:0;cursor:pointer;">📷 上传后图 <input type="file" accept="image/*" hidden onchange="uploadBaImg(this, ${idx}, 'after')" /></label>`}
        </div>
      </div>
    </div>
  `).join('');
}

function addBeforeAfterCard() {
  if (beforeAfterCards.length >= 4) return alert('对比画册最多添加 4 组经典现场案例');
  beforeAfterCards.push({ desc: '', solution: '', beforeImg: '', afterImg: '' });
  renderBeforeAfterManager(); saveDraft(); renderPreview();
}
function deleteBeforeAfterCard(idx) {
  beforeAfterCards.splice(idx, 1);
  renderBeforeAfterManager(); saveDraft(); renderPreview();
}
async function uploadBaImg(input, idx, type) {
  if (!input.files?.[0]) return;
  try {
    const url = await compressImageForWord(input.files[0], 640, 0.68);
    if (type === 'before') beforeAfterCards[idx].beforeImg = url;
    else beforeAfterCards[idx].afterImg = url;
    renderBeforeAfterManager(); saveDraft(); renderPreview();
    showToast(`✅ 已压缩至约 ${Math.round((url.length * 0.75) / 1024)}KB`);
  } catch (err) { alert(err.message); }
  finally { input.value = ''; }
}

// 3. 2x 高清打印级单色工程图表
function drawMonochromeCharts() {
  const year = val('year', '2026');
  const DPR = 2;

  const c1 = document.getElementById('canvasHazTrend');
  const W1 = 680, H1 = 260;
  c1.width = W1 * DPR; c1.height = H1 * DPR;
  const ctx1 = c1.getContext('2d');
  ctx1.setTransform(DPR, 0, 0, DPR, 0, 0);
  ctx1.fillStyle = '#FFFFFF'; ctx1.fillRect(0, 0, W1, H1);
  const isRealHaz = Array.isArray(excelStats.monthlyHazards) && excelStats.monthlyHazards.some(x => x > 0);
  ctx1.font = 'bold 13px "SimHei", sans-serif'; ctx1.fillStyle = '#0F172A'; ctx1.textAlign = 'left';
  ctx1.fillText(isRealHaz ? `图1：${year}年度隐患排查月度趋势（项 · 台账实测）` : `图1：${year}年度隐患排查月度分布（项 · 估算示意）`, 24, 24);

  const avg = Math.round((Number(document.getElementById('hazardFound')?.value) || 1200) / 12);
  const data12 = isRealHaz ? excelStats.monthlyHazards : [
    Math.round(avg * 0.9), Math.round(avg * 0.85), Math.round(avg * 1.1),
    Math.round(avg * 1.05), Math.round(avg * 1.15), Math.round(avg * 1.45),
    Math.round(avg * 0.95), Math.round(avg * 1.0), Math.round(avg * 1.2),
    Math.round(avg * 1.0), Math.round(avg * 0.85), Math.round(avg * 0.8)
  ];
  const maxD = Math.max(1, ...data12) * 1.2;

  ctx1.strokeStyle = '#E2E8F0'; ctx1.lineWidth = 0.8;
  for (let g = 1; g <= 3; g++) {
    const gy = (H1 - 40) - ((H1 - 80) * g) / 3;
    ctx1.beginPath(); ctx1.moveTo(48, gy); ctx1.lineTo(W1 - 24, gy); ctx1.stroke();
  }
  ctx1.strokeStyle = '#0F172A'; ctx1.lineWidth = 1.4;
  ctx1.beginPath(); ctx1.moveTo(48, 40); ctx1.lineTo(48, H1 - 36); ctx1.lineTo(W1 - 24, H1 - 36); ctx1.stroke();
  const stepX = (W1 - 88) / 11;
  ctx1.font = '10.5px sans-serif'; ctx1.fillStyle = '#475569'; ctx1.textAlign = 'center';

  ctx1.beginPath(); ctx1.strokeStyle = '#1E293B'; ctx1.lineWidth = 2.2;
  data12.forEach((num, i) => {
    const x = 58 + i * stepX, y = (H1 - 40) - (num / maxD) * (H1 - 82);
    if (i === 0) ctx1.moveTo(x, y); else ctx1.lineTo(x, y);
    ctx1.fillText(`${i + 1}月`, x, H1 - 18);
  });
  ctx1.stroke();
  data12.forEach((num, i) => {
    const x = 58 + i * stepX, y = (H1 - 40) - (num / maxD) * (H1 - 82);
    ctx1.fillStyle = '#0F172A'; ctx1.beginPath(); ctx1.arc(x, y, 3.2, 0, Math.PI * 2); ctx1.fill();
    ctx1.fillText(String(num), x, y - 8);
  });

  const c2 = document.getElementById('canvasPermitBar');
  const W2 = 680, H2 = 260;
  c2.width = W2 * DPR; c2.height = H2 * DPR;
  const ctx2 = c2.getContext('2d');
  ctx2.setTransform(DPR, 0, 0, DPR, 0, 0);
  ctx2.fillStyle = '#FFFFFF'; ctx2.fillRect(0, 0, W2, H2);
  ctx2.font = 'bold 13px "SimHei", sans-serif'; ctx2.fillStyle = '#0F172A'; ctx2.textAlign = 'left';
  const isRealPermit = Array.isArray(excelStats.permitBreakdown) && excelStats.permitBreakdown.some(x => x.count > 0);
  ctx2.fillText(isRealPermit ? '图2：GB 30871 特殊作业票证分布（张 · 台账实测）' : '图2：GB 30871 特殊作业票证分布（张 · 估算示意）', 24, 24);

  const totalPermits = Number(document.getElementById('permitCount')?.value) || 1400;
  const categories = isRealPermit ? excelStats.permitBreakdown : [
    { name: '动火作业', count: Math.round(totalPermits * 0.58) },
    { name: '受限空间', count: Math.round(totalPermits * 0.18) },
    { name: '高处作业', count: Math.round(totalPermits * 0.11) },
    { name: '盲板抽堵', count: Math.round(totalPermits * 0.07) },
    { name: '临时用电/其他', count: Math.round(totalPermits * 0.06) }
  ];
  const catSum = Math.max(1, categories.reduce((s, c) => s + c.count, 0));
  const maxBar = Math.max(1, ...categories.map(c => c.count));

  categories.forEach((cat, idx) => {
    const y = 48 + idx * 38;
    const pct = ((cat.count / catSum) * 100).toFixed(1);
    const barW = Math.max(4, Math.round((W2 - 260) * (cat.count / maxBar)));
    ctx2.font = '12px "Songti SC", sans-serif'; ctx2.fillStyle = '#1E293B';
    ctx2.fillText(cat.name, 28, y + 15);
    ctx2.fillStyle = idx === 0 ? '#0F172A' : idx === 1 ? '#334155' : '#64748B';
    ctx2.fillRect(130, y, barW, 22);
    ctx2.strokeStyle = '#0F172A'; ctx2.lineWidth = 0.8; ctx2.strokeRect(130, y, barW, 22);
    ctx2.fillStyle = '#0F172A'; ctx2.font = '11px sans-serif';
    ctx2.fillText(`${cat.count} 张 (${pct}%)`, 140 + barW, y + 15);
  });

  return { hazTrendUrl: c1.toDataURL('image/png'), permitBarUrl: c2.toDataURL('image/png') };
}

// 4. 六套法定报告生成引擎（校准 GB 45673—2025 与 T/CCASC 1005—2023）
function renderHazardChips() {
  const box = document.getElementById('hazardChips');
  if (!box) return;
  box.innerHTML = HAZARDS.map(h =>
    `<span class="chip ${selectedHazards.has(h) ? 'on' : ''}" onclick="toggleHazard('${h}')">${h}</span>`
  ).join('');
}
function toggleHazard(h) {
  if (selectedHazards.has(h)) selectedHazards.delete(h); else selectedHazards.add(h);
  renderHazardChips(); saveDraft(); renderPreview();
}

function getDraftData() {
  const obj = {
    hazards: Array.from(selectedHazards),
    customMode, customText, autoYoyMap, beforeAfterCards, excelStats,
    hubBackup: typeof hubData !== 'undefined' ? hubData : null,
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
    if (d.excelStats) excelStats = d.excelStats;
    if (Array.isArray(d.beforeAfterCards)) beforeAfterCards = d.beforeAfterCards;
    if (typeof d.attachMajor20 === 'boolean' && document.getElementById('attachMajor20')) document.getElementById('attachMajor20').checked = d.attachMajor20;
    if (typeof d.attachCharts === 'boolean' && document.getElementById('attachCharts')) document.getElementById('attachCharts').checked = d.attachCharts;
    if (typeof d.attachBeforeAfter === 'boolean' && document.getElementById('attachBeforeAfter')) document.getElementById('attachBeforeAfter').checked = d.attachBeforeAfter;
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

  const topInsightBits = [];
  if (excelStats.workshopTop) topInsightBits.push(`隐患集中车间前三为：${excelStats.workshopTop}`);
  if (excelStats.typeTop) topInsightBits.push(`高频类别前三为：${excelStats.typeTop}`);
  const topInsightStr = topInsightBits.length ? `${topInsightBits.join('；')}。` : '';

  const defaultHeaders = ['指标名称', '年度目标', '实际完成', '同比'];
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

  const baseSign = {
    nextYear,
    signDept: val('signDept', '安全环保部'),
    reviewer: (document.getElementById('reviewer')?.value || '').trim(),
    signDate: val('signDate', `${year}年12月23日`)
  };

  // === 报告 4：隐患排查治理年度分析报告 ===
  if (rType === 'hazard_analysis') {
    return {
      rType,
      title: `${company}${year}年度隐患排查治理分析报告`,
      intro: `${year}年，依据《危险化学品企业安全生产标准化通用规范》（GB 45673—2025）与《涉氯安全风险隐患排查指南》（T/CCASC 1005—2023），公司全年开展各类检查${val('inspectCount')}次，累计查出隐患${val('hazardFound')}项、完成整改${val('hazardFixed')}项（闭环率${hazRes.text}）；其中重大隐患${val('majorHazardFound')}项、已销号${val('majorHazardFixed')}项。${topInsightStr}现就高频问题及根源剖析如下。`,
      tableTitle: '一、年度隐患治理核心统计',
      tableHeaders: defaultHeaders,
      kpiRows: [
        ['各类安全检查（次）', '—', val('inspectCount'), '—'],
        ['排查隐患总数（项）', '—', val('hazardFound'), autoYoyMap['hazard'] || '—'],
        ['完成整改闭环（项）', '100%', val('hazardFixed'), '—'],
        ['隐患整改闭环率', '100%', hazRes.text, '—'],
        ['重大隐患销号（项）', '100%清零', `${val('majorHazardFixed')}/${val('majorHazardFound')}`, '—'],
        ['特殊作业查处违章（起）', '0', val('violationCount'), '—']
      ],
      sec2: {
        h: '二、四大高频风险隐患根源剖析',
        ps: [
          `（一）涉氯管线、阀门与法兰泄漏类。受潮湿氯气及酸雾腐蚀影响，金属软管、万向节和垫片易老化减薄，需对照T/CCASC 1005—2023加密测厚和点检频次。`,
          `（二）电石库及涉水区域防潮失效类。雨季与昼夜温差大时易造成库房密封条老化、通风换气不足，存在乙炔积聚风险。`,
          `（三）特殊作业票证缺陷与现场违章类。全年办票${val('permitCount')}张，查处违章${val('violationCount')}起（合格率${fmtPct('permitRate')}）。突出表现在气体检测超时、监护人脱岗及隔离牌挂锁确认不细。${realCase ? `${realCase}` : ''}`,
          `（四）联锁报警屏蔽与设备带病运行类。完成联锁核查${val('interlockChecks')}项，个别岗位在检修过渡期未严格执行联锁摘除审批和代用措施。`
        ]
      },
      sec3: {
        h: '三、重复隐患与管理深层原因',
        ps: [
          `1. ${topInsightStr}说明部分车间习惯依赖安环部门外部检查，班组自查自纠动力不足。`,
          `2. ${realPain || '部分老旧防腐管线因停产窗口受限只能采取局部补焊/夹箍，未能彻底根除隐患。'}`,
          `3. 隐患举一反三与追责深度不够，存在“只改这一处、不查同型号”现象。`
        ]
      },
      sec4: {
        h: `四、${nextYear}年治本攻坚靶向建议`,
        ps: [`将上述四大高频类别列为${nextYear}年专项检查必查清单，并优先纳入下年度安全费用技改预算，做到“账、物、方案、资金、验收”五要素全闭环。`]
      },
      tasks2027: [
        ['1', '涉氯管线、金属软管与吸收塔碱液专项排查', '烧碱分厂/安环部', '每月1次', '对照T/CCASC 1005逐项留痕'],
        ['2', '特殊作业票面审核+现场突击验证双层抽查', '安环部/各分厂', '每周覆盖', '合格率≥98%'],
        ['3', '重复出现隐患红黄牌追责与根因分析评审', '安环部/考核办', '每季度1次', '重复率同比下降30%以上']
      ],
      ...baseSign
    };
  }

  // === 报告 5：重大危险源包保履职年度评估报告（直连 hubData.baobao） ===
  if (rType === 'baobao_eval') {
    const list = (typeof hubData !== 'undefined' && Array.isArray(hubData.baobao)) ? hubData.baobao : [];
    const bbRows = list.length ? list.map(b => {
      const h = b.headCount === '' ? '未录' : `${b.headCount}/2`;
      const t = b.techCount === '' ? '未录' : `${b.techCount}/4`;
      const o = b.opCount === '' ? '未录' : `${b.opCount}/52`;
      const ok = Number(b.headCount) >= 2 && Number(b.techCount) >= 4 && Number(b.opCount) >= 52;
      const status = (b.headCount === '' && b.techCount === '' && b.opCount === '')
        ? '待核实'
        : (ok ? '频次达标' : '存在缺口(严禁补签)');
      return [`${b.name}（${b.level}）`, h, t, `${o}｜${status}`];
    }) : [['（请在「四账核对 & 包保频次」录入危险源）', '—', '—', '待录入']];

    return {
      rType,
      title: `${company}${year}年度重大危险源包保履职评估报告`,
      intro: `${year}年，公司严格执行重大危险源安全包保责任制，围绕主要负责人（每半年≥1次）、技术负责人（每季度≥1次）、操作负责人（每周≥1次）法定最低频次开展年度核查评估。严守“记录真实、严禁补签、拒绝模板化”红线。`,
      tableTitle: '一、各重大危险源三类责任人年度履职频次汇总（实有/应有）',
      tableHeaders: ['重大危险源及等级', '主要负责人(≥2次)', '技术负责人(≥4次)', '操作负责人(≥52次)｜结论'],
      kpiRows: bbRows,
      sec2: {
        h: '二、包保履职内容真实性与现场核查',
        ps: [
          `（一）排查内容针对性评估。逐源抽查书面履职记录，确认记录是否具体对应到液氯储槽液位/气化器状态、氯气与可燃有毒报警投用、SIS联锁及涉重大危险源特殊作业票证核查，杜绝“仅签名、写正常”的模板化记录。`,
          `（二）联锁与报警监测系统运行情况。全年完成安全仪表联锁核查${val('interlockChecks')}项，确保紧急切断与泄漏吸收设施处于有效备用状态。`
        ]
      },
      sec3: {
        h: '三、评估发现的问题与红线提示',
        ps: [
          `1. 如上表存在频次缺口项，严禁事后补签或伪造记录，安环部已书面下发催办与考核提示，并纳入年底责任制扣分。`,
          `2. 个别操作负责人周排查记录描述偏笼统，需细化到具体点位参数与异常处置。`
        ]
      },
      sec4: {
        h: `四、${nextYear}年包保履职质量提升要求`,
        ps: [`将三类包保履职与月度绩效强挂钩，实行“每周提醒、每月通报、季度点评”，确保记录真实连续、可追溯倒查。`]
      },
      tasks2027: [
        ['1', '重大危险源包保公示牌信息更新与承诺书重签', '安环部/各分厂', '2027年1月前', '人员变更24h内更新'],
        ['2', '操作负责人周排查记录真实性抽检（防模板化）', '安环部', '每月抽查', '覆盖率100%，零补签']
      ],
      ...baseSign
    };
  }

  // === 报告 6：安全费用年度核算与明年预算建议（直连 hubData.fees） ===
  if (rType === 'budget') {
    const fees = (typeof hubData !== 'undefined' && Array.isArray(hubData.fees)) ? hubData.fees : [];
    let sSum = 0, nSum = 0;
    const feeRows = fees.map(f => {
      const sp = Number(f.spent) || 0;
      const nb = Number(f.nextBudget) || 0;
      sSum += sp; nSum += nb;
      return [f.name, sp ? sp.toFixed(2) : '—', nb ? nb.toFixed(2) : '—', sp && nb ? `${(((nb - sp) / sp) * 100).toFixed(1)}%` : '—'];
    });
    feeRows.push(['合 计（万元）', sSum ? sSum.toFixed(2) : val('investWan'), nSum ? nSum.toFixed(2) : 'XX', yoyInvest || '—']);

    return {
      rType,
      title: `${company}${year}年度安全费用核算与${nextYear}年预算建议`,
      intro: `依据《企业安全生产费用提取和使用管理办法》（财资〔2022〕136号），公司${year}年足额提取安全生产费用（提取率${fmtPct('feeExtractRate', '100')}），年度目标投入${val('investTarget')}万元，实际投入${sSum ? sSum.toFixed(2) : val('investWan')}万元，科目归集与财务台账核对一致。`,
      tableTitle: '一、年度安全费用 7 大科目执行与下年度预算对照（万元）',
      tableHeaders: ['费用科目（财资〔2022〕136号）', `${year}年实际`, `${nextYear}年建议预算`, '变动幅度'],
      kpiRows: feeRows,
      sec2: {
        h: '二、本年度重点投入项目成效',
        ps: [
          `全年完成报警联锁改造、人员定位、老旧管线更换等技改项目${val('techProjects')}项，补充应急与个体防护物资${val('ppeItems')}项，组织安全培训${val('trainPeople')}人次、职业体检${val('healthChecks')}人。`
        ]
      },
      sec3: {
        h: '三、当前缺口与预算编制依据',
        ps: [
          `1. ${realPain || '部分老旧防腐管线、气体检测探头及联锁阀门需安排专项更新资金，防止带病运行。'}`,
          `2. 结合今年暴露的隐患分布与承包商管理压力，需在应急实操物资、无脚本演练与双控平台维护上保持稳定投入。`
        ]
      },
      sec4: {
        h: `四、${nextYear}年资金管控要求`,
        ps: [`坚持“专户核算、按季盘点、账实相符”，每季度与财务部门对账一次，确保安全投入不挤占、不挪用。`]
      },
      tasks2027: [
        ['1', '与财务部门季度核对安全费用提取与科目归集', '安环部/财务部', '每季度末', '账账一致、凭证齐全'],
        ['2', '优先保障老旧装置防腐更新与SIS联锁维护预算', '设备部/财务部', '结合春/秋检', '关键项目100%落地']
      ],
      ...baseSign
    };
  }

  // === 报告 2：安全总监年度履职报告 ===
  if (rType === 'director') {
    return {
      rType,
      title: `${company}安全总监${year}年度安全生产履职述职报告`,
      intro: `${year}年，作为${company}安全总监，本人依照《安全生产法》及危险化学品企业安全总监法定职责，对标GB 45673—2025围绕${hText}运行安全，把牢技术关口，推行安全一票否决。全年发生生产安全事故${val('accidents')}起（死亡${val('deaths')}人、重伤${val('severe')}人、轻伤${val('minor')}人），未发生火灾爆炸与较大泄漏事件。现将履职情况报告如下。`,
      tableTitle: '一、年度履职核心指标完成情况',
      tableHeaders: defaultHeaders,
      kpiRows,
      sec2: {
        h: '二、重点履职事项与把关成效',
        ps: [
          `（一）抓实责任考核与否决把关。组织修订全员责任制${val('respItems')}项，考核${val('respChecks')}次，兑现罚款${val('fineWan')}万元，一票否决不符合项${val('majorIssues')}起；向安委会汇报${val('committeeMtgs')}次。`,
          `（二）管牢重大危险源包保与安全联锁。督促三类包保责任人履职（履职率${fmtPct('baobaoRate', '100')}），重点盯防：${buildProcessDetail()}。完成联锁核查${val('interlockChecks')}项。`,
          `（三）严格特殊作业叫停与外委清退。按GB 30871审查作业票${val('permitCount')}张，查处违章${val('violationCount')}起。${realCase ? `${realCase}` : ''}清退不合格承包商${val('contractorRemoved')}家。`,
          `（四）推进治本攻坚与安全费用审核。把关安全费用实际投入${val('investWan')}万元；督办隐患整改${val('hazardFixed')}项，重大隐患${val('majorHazardFixed')}项全部销号。`
        ]
      },
      sec3: {
        h: '三、履职发现的深层次短板',
        ps: [
          `1. ${topInsightStr}车间技术员对GB 30871细则掌握不够深，个别盲板抽堵和动火交底不够透彻。`,
          `2. 承包商人员流动性大，连续检维修疲劳期仍有违规作业苗头。`,
          `3. ${realPain || '老旧装置管线局部减薄监测需常态化推进，仍有防腐薄弱点待春检更换。'}`
        ]
      },
      sec4: {
        h: `四、${nextYear}年安全总监履职承诺`,
        ps: [`本人承诺：${nextYear}年紧守“杜绝违章、管严外委、消除重大隐患”底线，坚持一线带班查夜，依法行使安全生产一票否决权。`]
      },
      tasks2027: [
        ['1', '深入一线带班开展特殊作业突击抽查', '安全总监/安环部', '每月≥4次', '违章当场叫停整改'],
        ['2', '重大危险源关键联锁及紧急切断设施评估', '安全总监/设备部', '2027年Q1前', '关键联锁投用率100%'],
        ['3', '承包商全生命周期记分清退制度刚性执行', '安全总监/工程部', '全年常态化', '屡犯队伍100%清退']
      ],
      ...baseSign,
      signDept: '述职人：安全总监',
      reviewer: ''
    };
  }

  // === 报告 3：主要负责人履职报告 ===
  if (rType === 'first_resp') {
    return {
      rType,
      title: `${company}主要负责人${year}年度安全生产履职报告`,
      intro: `${year}年，作为${company}安全生产第一责任人，本人严格恪守《安全生产法》法定职责，带头带班检查，足额保证安全投入，推动治本攻坚三年行动收官。全年发生生产安全事故${val('accidents')}起。现将履职情况报告如下。`,
      tableTitle: '一、年度主要指标完成情况',
      tableHeaders: defaultHeaders,
      kpiRows,
      sec2: {
        h: '二、主要负责人履职具体情况',
        ps: [
          `（一）带头落实全员责任制。签订责任书${val('respSigned')}份，主持安委会${val('committeeMtgs')}次，督办重大问题${val('majorIssues')}项，兑现考核罚款${val('fineWan')}万元。`,
          `（二）足额保障安全资金投入。按财资〔2022〕136号标准提取安全费用，审批投入${val('investWan')}万元，推进技改项目${val('techProjects')}项。`,
          `（三）带队检查并销号重大隐患。带队检查${val('inspectCount')}次，督促整改隐患${val('hazardFixed')}项，重大隐患${val('majorHazardFixed')}项全部挂牌销号。`,
          `（四）盯牢重点风险与应急准备。担任重大危险源主要负责人包保人，组织演练${val('drillCount')}次，补充物资${val('ppeItems')}项。`
        ]
      },
      sec3: {
        h: '三、查摆出的主要短板',
        ps: [
          `1. ${topInsightStr}对基层班组的安全穿透力还需加强，一线主动避险意识仍有差距。`,
          `2. 设备预防性维护资金结构需继续优化，${realPain || '老旧管线测厚检测需安排专项预算支持。'}`
        ]
      },
      sec4: {
        h: `四、${nextYear}年第一责任人安全承诺`,
        ps: [`本人郑重承诺：始终将职工生命安全放在首位，亲自主抓安全投入和重大风险防范，绝不以牺牲安全为代价换取产量和效益。`]
      },
      tasks2027: [
        ['1', '每季度主持召开安委会专题研究攻坚难题', '主要负责人', '每季度末', '决议100%督办'],
        ['2', '深入重大危险源车间带队大检查', '主要负责人', '每月≥1次', '现场解决实际困难'],
        ['3', `确保${nextYear}年安全费用足额提取使用`, '主要负责人/财务', '全年按进度', '技改与劳保无缺口']
      ],
      ...baseSign,
      signDept: '报告人：企业法定代表人/主要负责人',
      reviewer: ''
    };
  }

  // === 报告 1（默认）：企业安全环保综合大总结 ===
  const mainPs = [
    `（一）压实责任与奖惩兑现。${alias ? `围绕${alias}等单元，` : ''}修订全员安全责任制${val('respItems')}项，签订责任书${val('respSigned')}份，组织考核${val('respChecks')}次。全年召开安委会${val('committeeMtgs')}次、安全例会${val('regularMtgs')}次，协调解决重大问题${val('majorIssues')}项。全年累计兑现安全考核罚款${val('fineWan')}万元，发放隐患排查举报奖励${val('rewardWan')}万元，评选红旗/示范班组${val('redFlagTeams')}个。`,
    `（二）治本攻坚收官与标准化运行。对照治本攻坚三年行动（2024—2026年）清单，全年完成任务${val('actionDone')}/${val('actionTotal')}项（完成率${actionRes.text}）；对标GB 45673—2025和T/CCASC 1005—2023更新风险清单${val('riskTotal')}项（重大${val('riskMajor')}项、较大${val('riskLarger')}项）。开展检查${val('inspectCount')}次，查出隐患${val('hazardFound')}项、完成整改${val('hazardFixed')}项（整改率${hazRes.text}）；重大隐患${val('majorHazardFound')}项、已销号${val('majorHazardFixed')}项（销号率${majorRes.text}）。双控数字化巡检到位率${fmtPct('doubleCtrlRate')}。`,
    `（三）严管重大危险源与工艺风险。落实三类包保责任人（主要/技术/操作负责人）履职要求，包保履职率${fmtPct('baobaoRate', '100')}。重点盯防：${buildProcessDetail()}。全年完成安全仪表联锁核查${val('interlockChecks')}项，特种设备定期检验率${fmtPct('specialEquipRate', '100')}。`,
    `（四）严格特殊作业与检维修票证。按GB 30871-2022严格管控动火、受限空间、盲板抽堵、高处、吊装、临时用电等作业，抓实能量隔离、气体复测与现场专人监护。全年办票${val('permitCount')}张${excelStats.violTypeTop ? `（主要集中于：${excelStats.violTypeTop}）` : ''}，查处违章${val('violationCount')}起，票证抽查合格率${fmtPct('permitRate')}。${realCase ? `${realCase}` : ''}`,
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
    `1. 基层执行存在温差。${topInsightStr}部分车间班组风险自查流于形式，隐患排查仍靠安环部门查、靠检查组逼。`,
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
    intro: `${year}年，${company}紧盯${hText}等装置运行实际，对标GB 45673—2025围绕治本攻坚三年行动收官和绿色合规运行，确保装置安稳长满优运行。全年发生生产安全事故${val('accidents')}起（死亡${val('deaths')}人、重伤${val('severe')}人、轻伤${val('minor')}人）；${val('fireLeakNote', '未发生火灾爆炸、较大以上泄漏')}；${val('occNote', '未发生新发职业病事件')}${isEhs ? `；环保行政处罚${val('envPenalty')}起` : ''}。${yoyNote ? `${yoyNote}。` : ''}现将全年情况总结如下。`,
    tableTitle: '一、年度主要指标完成情况',
    tableHeaders: defaultHeaders,
    kpiRows,
    sec2: { h: '二、主要工作及成效', ps: mainPs },
    sec3: { h: '三、存在的主要问题', ps: problems },
    sec4: { h: `四、${nextYear}年重点工作安排`, ps: [`${nextYear}年紧扣“巩固治本攻坚成果、防重大风险、治重复隐患”主线，具体重点任务按附表挂账督办、季度考核。`] },
    tasks2027,
    ...baseSign
  };
}

function sectionsToPlain(secs) {
  return secs.map(s => `${s.h}\n${s.ps.join('\n')}`).join('\n\n');
}

function reportToPlainText(r) {
  let out = `${r.title}\n\n${r.intro}\n\n${r.tableTitle || '一、年度主要指标完成情况'}\n`;
  for (const row of r.kpiRows) out += `${row.join('｜')}\n`;
  out += '\n' + sectionsToPlain([r.sec2, r.sec3, r.sec4]) + '\n';
  out += `\n附表一：${r.nextYear}年重点工作任务分解表\n`;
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
      <td style="width:28px;padding:2.5pt 3pt;font-size:8.5pt;">${idx + 1}</td>
      <td style="text-align:left;padding:2.5pt 5pt;font-size:8.5pt;">${esc(item)}</td>
      <td style="color:#15803D;font-weight:600;width:136px;padding:2.5pt 4pt;font-size:8.5pt;">无此情形（受控）</td>
      <td style="width:78px;padding:2.5pt 4pt;font-size:8.5pt;">各车间/安环</td>
    </tr>
  `).join('');
  return `
    <h2>附表二：化工危化重大事故隐患判定标准（20项）逐项自查排除表</h2>
    <table border="1" cellspacing="0" cellpadding="3" style="font-size:8.5pt;">
      <thead><tr><th style="width:28px;">序</th><th>法定判定标准条款（对标GB 45673—2025）</th><th style="width:136px;">自查结论</th><th style="width:78px;">责任部门</th></tr></thead>
      <tbody>${rows}</tbody>
    </table>
  `;
}

function buildBeforeAfterHtml() {
  if (!beforeAfterCards.length) return '';
  const cardsHtml = beforeAfterCards.map((c, i) => `
    <p style="text-align:left;text-indent:0;margin:10pt 0 3pt;"><b>案例 ${i + 1}：${esc(c.desc || '典型隐患治理')}</b></p>
    <table class="ba-card" border="1" cellspacing="0" cellpadding="6" style="width:100%;border-collapse:collapse;border:1pt solid #000;margin:4pt 0;">
      <tr>
        <td width="50%" style="width:50%;text-align:center;vertical-align:top;">
          <p style="text-align:center;text-indent:0;margin:0 0 4pt;color:#B91C1C;"><b>整改前 (Before)</b></p>
          ${c.beforeImg
            ? `<p style="text-align:center;text-indent:0;margin:0;"><img src="${c.beforeImg}" width="220" /></p>`
            : `<p style="text-align:center;text-indent:0;color:#64748B;">未上传照片</p>`}
        </td>
        <td width="50%" style="width:50%;text-align:center;vertical-align:top;">
          <p style="text-align:center;text-indent:0;margin:0 0 4pt;color:#15803D;"><b>整改后 (After)</b></p>
          ${c.afterImg
            ? `<p style="text-align:center;text-indent:0;margin:0;"><img src="${c.afterImg}" width="220" /></p>`
            : `<p style="text-align:center;text-indent:0;color:#64748B;">未上传照片</p>`}
        </td>
      </tr>
    </table>
    <p style="text-align:left;text-indent:0;margin:3pt 0 12pt;"><b>治理措施与验收：</b>${esc(c.solution || '已按标准完成整改并验收销号')}</p>
  `).join('');
  return `<h2>附录：典型隐患排查治理前后对比图集</h2>${cardsHtml}`;
}

function renderPreview() {
  const box = document.getElementById('previewBox');
  if (!box) return;
  const r = buildReportData();

  if (customMode === 'full') {
    updateBadges(customText);
    const lines = cleanMarkdown(customText).split(/\r?\n/);
    const firstLine = lines[0] || r.title;
    box.innerHTML = `<h1 align="center">${decorateMarks(esc(firstLine))}</h1>${renderProseLinesHtml(lines.slice(1).join('\n'))}`;
    return;
  }

  const headersHtml = (r.tableHeaders || ['指标名称', '年度目标', '实际完成', '同比']).map(h => `<th>${esc(h)}</th>`).join('');
  const kpiHtml = r.kpiRows.map(row => {
    const isErr = row.some(cell => /⚠️|缺口/.test(String(cell)));
    return `<tr>${row.map((cell, ci) => `<td style="${ci === 0 ? 'text-align:left;' : ''}${isErr && ci === row.length - 1 ? 'color:#B91C1C;font-weight:bold;' : ''}">${decorateMarks(esc(cell))}</td>`).join('')}</tr>`;
  }).join('');
  const taskHtml = r.tasks2027.map(t => `<tr><td>${t[0]}</td><td style="text-align:left;">${esc(t[1])}</td><td>${esc(t[2])}</td><td>${esc(t[3])}</td><td>${esc(t[4])}</td></tr>`).join('');

  let chartHtml = '';
  if (document.getElementById('attachCharts')?.checked && !['baobao_eval', 'budget'].includes(r.rType)) {
    const charts = drawMonochromeCharts();
    chartHtml = `
      <p style="text-align:center;text-indent:0;margin:10pt 0 4pt;"><img src="${charts.hazTrendUrl}" width="520" height="199" style="max-width:100%;height:auto;" /></p>
      <p style="text-align:center;text-indent:0;margin:4pt 0 12pt;"><img src="${charts.permitBarUrl}" width="520" height="199" style="max-width:100%;height:auto;" /></p>
    `;
  }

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
    <h2>${esc(r.tableTitle || '一、年度主要指标完成情况')}</h2>
    <table border="1" cellspacing="0" cellpadding="5">
      <thead><tr>${headersHtml}</tr></thead>
      <tbody>${kpiHtml}</tbody>
    </table>
    ${chartHtml}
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
  return reportToPlainText(buildReportData());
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
  if (editMode) document.getElementById('rawEditor').value = replaceIn(document.getElementById('rawEditor').value);
  else if (customMode) customText = replaceIn(customText);
  else {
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
    customMode = 'full'; customText = ed.value; saveDraft();
    document.getElementById('btnRestore').style.display = 'inline-block';
    ed.style.display = 'none'; box.style.display = 'block';
    btn.textContent = '✏️ 手动改字'; editMode = false; renderPreview();
  }
}

function restoreStandard() {
  customMode = ''; customText = ''; editMode = false; saveDraft();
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
  const draftText = (mode === 'polish' || mode === 'problem')
    ? sectionsToPlain([r.sec2, r.sec3, r.sec4])
    : getCurrentPlainText();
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
    editMode = false; saveDraft();
    document.getElementById('rawEditor').style.display = 'none';
    document.getElementById('previewBox').style.display = 'block';
    document.getElementById('btnRestore').style.display = 'inline-block';
    runAiFlavorRadar();
  } catch (err) { alert(err.message); }
  finally { btn.disabled = false; btn.textContent = old; }
}

async function copyFullText() {
  const plain = getCurrentPlainText();
  const oldHl = radarHighlight; radarHighlight = false;
  renderPreview();
  const html = document.getElementById('previewBox').innerHTML
    .replace(/<mark[^>]*>([\s\S]*?)<\/mark>/g, '$1')
    .replace(/<table[^>]*>/gi, '<table border="1" cellspacing="0" cellpadding="5" style="border-collapse:collapse;width:100%;border:1px solid #334155;">')
    .replace(/<(th|td)([^>]*)>/gi, '<$1$2 style="border:1px solid #334155;padding:5px 6px;">');
  radarHighlight = oldHl;
  if (oldHl) renderPreview();

  try {
    if (window.ClipboardItem && navigator.clipboard?.write) {
      await navigator.clipboard.write([
        new ClipboardItem({
          'text/html': new Blob([html], { type: 'text/html' }),
          'text/plain': new Blob([plain], { type: 'text/plain' })
        })
      ]);
      showToast('✅ 已双模复制（微信纯文本 / 邮件钉钉带表格）');
      return;
    }
  } catch {}
  await navigator.clipboard.writeText(plain);
  showToast('全文已复制！');
}

function exportWordDoc() {
  const oldHl = radarHighlight; radarHighlight = false;
  renderPreview();

  let rawHtml = '';
  if (editMode) {
    const lines = cleanMarkdown(document.getElementById('rawEditor').value).split(/\r?\n/);
    rawHtml = `<p style="text-align:center;margin:8pt 0 16pt;"><b style="font-size:18pt;">${esc(lines[0] || '')}</b></p><p style="margin:0;">&nbsp;</p>` +
      lines.slice(1).map(l => {
        const t = l.trim();
        if (!t) return '';
        if (/^[一二三四五]、/.test(t) || /^附表|^附录/.test(t)) {
          return `<p style="text-align:left;margin:12pt 0 6pt;"><b style="font-size:14pt;">${esc(t)}</b></p>`;
        }
        return `<p style="text-align:left;margin:4pt 0;">&#12288;&#12288;${esc(t)}</p>`;
      }).join('');
  } else {
    const pageBreak = '<p style="page-break-before:always;margin:0;font-size:1pt;line-height:1pt;">&nbsp;</p>';
    rawHtml = document.getElementById('previewBox').innerHTML
      .replace(/<mark[^>]*>([\s\S]*?)<\/mark>/g, '$1')
      .replace(/<h1[^>]*>([\s\S]*?)<\/h1>/gi, '<p style="text-align:center;margin:6pt 0 16pt;"><b style="font-size:18pt;">$1</b></p><p style="margin:0;">&nbsp;</p>')
      .replace(/<h2[^>]*>([\s\S]*?)<\/h2>/gi, (_, title) => {
        const needBreak = /^附表|^附录/.test(title.trim());
        return `${needBreak ? pageBreak : ''}<p style="text-align:left;margin:10pt 0 5pt;"><b style="font-size:14pt;">${title}</b></p>`;
      })
      .replace(/<p([^>]*)>([\s\S]*?)<\/p>/gi, (_, attrs, inner) => {
        if (/text-align:(center|right)/i.test(attrs) || inner === '&nbsp;' || /text-indent\s*:\s*0/.test(attrs)) {
          return `<p${attrs}>${inner}</p>`;
        }
        return `<p style="text-align:left;margin:4pt 0;">&#12288;&#12288;${inner}</p>`;
      })
      .replace(/<div class="sign-block"[^>]*>/gi, '<p style="margin:14pt 0 0;">&nbsp;</p>')
      .replace(/<div([^>]*)>([\s\S]*?)<\/div>/gi, (_, attrs, inner) => {
        if (/font-weight\s*:\s*bold/i.test(attrs)) return `<div${attrs}>${inner}</div>`;
        return `<p style="text-align:right;margin:3pt 0;">${inner}</p>`;
      })
      .replace(/<\/?(thead|tbody)[^>]*>/gi, '')
      // Word 单元格内去掉 max-width/height:auto，保留纯 width/height 属性
      .replace(/<img([^>]*)style="[^"]*"([^>]*)>/gi, '<img$1$2>')
      .replace(/<table([^>]*)>/gi, (_, attrs) => {
        const isSmall = /8\.5pt/.test(attrs);
        return `<table border="1" cellspacing="0" cellpadding="${isSmall ? 3 : 5}" style="border-collapse:collapse;width:100%;border:1pt solid #000;margin:8pt 0;font-size:${isSmall ? '8.5pt' : '10.5pt'};">`;
      })
      .replace(/<th([^>]*)>([\s\S]*?)<\/th>/gi, (_, attrs, inner) => {
        const wCss = attrs.match(/width\s*:\s*[^;"]+/i);
        return `<td bgcolor="#F1F5F9" style="${wCss ? wCss[0] + ';' : ''}border:1pt solid #000;background:#F1F5F9;padding:4pt 4pt;text-align:center;"><b>${inner}</b></td>`;
      })
      .replace(/<td([^>]*)>/gi, (_, attrs) => {
        const alignMatch = attrs.match(/text-align\s*:\s*(left|right|center)/i);
        const ta = alignMatch ? alignMatch[1] : 'center';
        const wAttr = /width="50%"/i.test(attrs) ? ' width="50%"' : '';
        const wCss = attrs.match(/width\s*:\s*[^;"]+/i);
        const fsCss = attrs.match(/font-size\s*:\s*[^;"]+/i);
        const padCss = attrs.match(/padding\s*:\s*[^;"]+/i);
        return `<td${wAttr} style="${wCss ? wCss[0] + ';' : ''}${fsCss ? fsCss[0] + ';' : ''}${padCss ? padCss[0] + ';' : 'padding:4pt 5pt;'}border:1pt solid #000;text-align:${ta};vertical-align:top;">`;
      });
  }

  radarHighlight = oldHl;
  if (oldHl) renderPreview();

  // 将所有 data:image/...;base64 抽离为真正的 MHTML 二进制附件，解决 Word/WPS 丢弃内联 Base64 图片问题
  const mimeParts = [];
  let imgIdx = 0;
  const wrapB64 = (s) => s.replace(/(.{76})/g, '$1\r\n');
  rawHtml = rawHtml.replace(/src="data:(image\/(?:png|jpeg|jpg|webp));base64,([A-Za-z0-9+/=]+)"/gi, (_, mime, b64) => {
    const ext = mime.includes('png') ? 'png' : mime.includes('webp') ? 'webp' : 'jpg';
    const loc = `file:///C:/doc/img_${imgIdx++}.${ext}`;
    mimeParts.push(
      `--${'----=_NextPart_58ZY_DOC'}\r\n` +
      `Content-Location: ${loc}\r\n` +
      `Content-Transfer-Encoding: base64\r\n` +
      `Content-Type: ${mime}\r\n\r\n` +
      `${wrapB64(b64)}\r\n`
    );
    return `src="${loc}"`;
  });

  const docHtml =
    `<html xmlns:o="urn:schemas-microsoft-com:office:office" xmlns:w="urn:schemas-microsoft-com:office:word" xmlns="http://www.w3.org/TR/REC-html40">` +
    `<head><meta charset="utf-8" /><style>` +
    `@page { size: A4; margin: 2.0cm 2.0cm; }` +
    `body { font-family: FangSong, "Songti SC", serif; font-size: 13.5pt; line-height: 1.65; color:#000; }` +
    `table { border-collapse:collapse; width:100%; margin:8pt 0; }` +
    `</style></head><body><p style="margin:0;font-size:2pt;line-height:2pt;">&nbsp;</p>${rawHtml}</body></html>`;

  let blob;
  if (mimeParts.length > 0) {
    const b = '----=_NextPart_58ZY_DOC';
    const mhtml =
      `MIME-Version: 1.0\r\n` +
      `Content-Type: multipart/related; boundary="${b}"\r\n\r\n` +
      `--${b}\r\n` +
      `Content-Location: file:///C:/doc/report.htm\r\n` +
      `Content-Transfer-Encoding: 8bit\r\n` +
      `Content-Type: text/html; charset="utf-8"\r\n\r\n` +
      `${docHtml}\r\n\r\n` +
      mimeParts.join('') +
      `--${b}--\r\n`;
    blob = new Blob(['\uFEFF', mhtml], { type: 'application/msword;charset=utf-8' });
  } else {
    blob = new Blob(['\uFEFF', docHtml], { type: 'application/msword;charset=utf-8' });
  }

  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = `${val('company','XX公司')}${val('year','2026')}-${document.getElementById('reportType')?.value || 'summary'}.doc`;
  a.click();
  setTimeout(() => URL.revokeObjectURL(url), 2000);
  showToast('已导出含高清图表与对比照片的 Word 公文！');
}

function exportJsonBackup() {
  const blob = new Blob([JSON.stringify(getDraftData(), null, 2)], { type: 'application/json' });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url; a.download = `${val('company','安环')}-${val('year','2026')}-全站台账备份.json`; a.click();
  setTimeout(() => URL.revokeObjectURL(url), 2000);
  showToast('已导出 4 个视图的全量 JSON 备份！');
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
      if (d.excelStats) excelStats = d.excelStats;
      if (Array.isArray(d.beforeAfterCards)) beforeAfterCards = d.beforeAfterCards;
      if (d.hubBackup && typeof hubData !== 'undefined') {
        hubData = { ...hubData, ...d.hubBackup };
        if (typeof saveHubData === 'function') saveHubData();
      }
      renderHazardChips(); renderBeforeAfterManager(); saveDraft(); renderPreview();
      showToast('已完整恢复 JSON 备份（含 4 个视图）！');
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
      const curAcc = Number(document.getElementById('accidents').value), oldAcc = Number(old.accidents);
      if (!isNaN(curAcc) && !isNaN(oldAcc)) autoYoyMap['accidents'] = curAcc === oldAcc ? '持平' : (curAcc > oldAcc ? `+${curAcc - oldAcc}起` : `-${oldAcc - curAcc}起`);
      const curMinor = Number(document.getElementById('minor').value), oldMinor = Number(old.minor);
      if (!isNaN(curMinor) && !isNaN(oldMinor)) autoYoyMap['minor'] = curMinor === oldMinor ? '持平' : (curMinor > oldMinor ? `+${curMinor - oldMinor}人` : `-${oldMinor - curMinor}人`);
      const curHaz = Number(document.getElementById('hazardFound').value), oldHaz = Number(old.hazardFound);
      let hazYoyText = '';
      if (!isNaN(curHaz) && !isNaN(oldHaz) && oldHaz > 0) {
        const diffPct = (((curHaz - oldHaz) / oldHaz) * 100).toFixed(1);
        hazYoyText = Number(diffPct) >= 0 ? `+${diffPct}%` : `${diffPct}%`;
        autoYoyMap['hazard'] = hazYoyText;
      }
      const curInv = Number(document.getElementById('investWan').value), oldInv = Number(old.investWan);
      let invYoyText = '';
      if (!isNaN(curInv) && !isNaN(oldInv) && oldInv > 0) {
        const diffPct = (((curInv - oldInv) / oldInv) * 100).toFixed(1);
        invYoyText = Number(diffPct) >= 0 ? `+${diffPct}%` : `${diffPct}%`;
        autoYoyMap['invest'] = invYoyText;
        document.getElementById('yoyInvest').value = invYoyText;
      }
      const curEnv = Number(document.getElementById('envPenalty').value), oldEnv = Number(old.envPenalty);
      if (!isNaN(curEnv) && !isNaN(oldEnv)) autoYoyMap['env'] = curEnv === oldEnv ? '持平' : (curEnv > oldEnv ? `+${curEnv - oldEnv}起` : `-${oldEnv - curEnv}起`);
      const yoySummaries = [];
      if (autoYoyMap['accidents']) yoySummaries.push(`事故起数同比${autoYoyMap['accidents']}`);
      if (hazYoyText) yoySummaries.push(`隐患排查总数同比${Number(hazYoyText) >= 0 ? '增加' : '下降'}${hazYoyText.replace(/^[+-]/, '')}`);
      if (invYoyText) yoySummaries.push(`安全费用投入同比${Number(invYoyText) >= 0 ? '增长' : '减少'}${invYoyText.replace(/^[+-]/, '')}`);
      if (yoySummaries.length) document.getElementById('yoyNote').value = yoySummaries.join('，');
      saveDraft(); renderPreview();
      showToast('✅ 已自动对比去年数据并填充同比列！');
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
  excelStats = {
    workshopTop: 'PVC一车间（412项）、热电分厂（285项）、烧碱分厂（198项）',
    typeTop: '设备设施（362项）、电气接地（144项）、警示标识（96项）',
    violTypeTop: '动火作业（824张）、受限空间（256张）、高处作业（156张）',
    monthlyHazards: [96, 88, 112, 108, 121, 168, 102, 99, 126, 98, 86, 80],
    permitBreakdown: [
      { name: '动火作业', count: 824 }, { name: '受限空间', count: 256 },
      { name: '高处作业', count: 156 }, { name: '盲板抽堵', count: 98 },
      { name: '临时用电/其他', count: 86 }
    ]
  };
  if (typeof hubData !== 'undefined') {
    hubData.baobao = [
      { name: '液氯储库/气化系统', level: '一级', headCount: '2', techCount: '4', opCount: '52' },
      { name: '甲醇储罐区', level: '二级', headCount: '2', techCount: '4', opCount: '50' },
      { name: '电石库', level: '三级', headCount: '2', techCount: '4', opCount: '52' }
    ];
    hubData.fees = [
      { name: '安全设施设备更新（报警/联锁/防腐）', spent: '198', nextBudget: '220' },
      { name: '个体防护用品（呼吸器/防化服/检测仪）', spent: '76', nextBudget: '82' },
      { name: '安全教育培训与取证复审', spent: '42', nextBudget: '45' },
      { name: '应急物资储备与实战演练', spent: '58', nextBudget: '65' },
      { name: '安全生产责任保险（安责险）', spent: '48', nextBudget: '50' },
      { name: '标准化（GB 45673）与双控平台建设', spent: '36', nextBudget: '40' },
      { name: '安全评价、检测检验及其他合规支出', spent: '24', nextBudget: '28' }
    ];
    if (typeof saveHubData === 'function') saveHubData();
  }
  for (const [k, v] of Object.entries(s)) {
    const el = document.getElementById(k); if (el) el.value = v;
  }
  customMode = ''; customText = ''; saveDraft(); renderPreview();
  showToast('已填入全套 4 视图示例数据，可切换报告类型与顶部标签体验！');
}

function resetAll() {
  if (!confirm('确认清空本地保存的全部草稿与中枢台数据？')) return;
  localStorage.removeItem(STORAGE_KEY);
  if (typeof HUB_STORAGE_KEY !== 'undefined') localStorage.removeItem(HUB_STORAGE_KEY);
  if (typeof createDefaultHub === 'function') hubData = createDefaultHub();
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
  excelStats = { workshopTop: '', typeTop: '', violTypeTop: '', monthlyHazards: null, permitBreakdown: null };
  renderBeforeAfterManager(); saveDraft(); renderPreview();
}

// 初始化与监听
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
