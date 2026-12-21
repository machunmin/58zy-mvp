<!doctype html>
<html lang="zh-CN">
<head>
  <meta charset="utf-8" />
  <meta name="viewport" content="width=device-width,initial-scale=1" />
  <title>58ZY.VIP · 58小时幽灵微应用</title>
  <link rel="stylesheet" href="/style.css" />
</head>
<body>
  <div class="wrap">
    <span class="badge">58ZY.VIP · DISPOSABLE SPACE</span>
    <h1>创建一个 58 小时的<br/>限定 VIP 小世界</h1>
    <p class="sub">用完即走，不留僵尸群。为一次露营、聚会或派对即时生成独立子域名，58 小时后自动销毁并寄出《数字纪念杂志》。</p>

    <form id="createForm" class="card">
      <label>这次相聚的主题</label>
      <input name="title" placeholder="例如：莫干山周末精酿露营" required />

      <label>专属子域名（将生成 xxx.58zy.vip）</label>
      <div class="row">
        <input name="slug" placeholder="mogan58" pattern="[a-z0-9-]{2,24}" required />
        <span class="muted" style="white-space:nowrap;">.58zy.vip</span>
      </div>

      <label>氛围皮肤</label>
      <select name="theme">
        <option value="film">🎞️ 复古胶片纸感</option>
        <option value="forest">🌲 山野露营手账</option>
        <option value="y2k">👾 千禧电子派对</option>
      </select>

      <label>存在时长</label>
      <select name="hours">
        <option value="58">⏳ 58 小时（经典周末限定）</option>
        <option value="48">🥂 48 小时（两天一夜）</option>
        <option value="0.05">⚡ 3 分钟（快速体验自动销毁）</option>
      </select>

      <label>你的邮箱（接收管理钥匙 & 最终回忆报，选填）</label>
      <input name="creatorEmail" type="email" placeholder="you@example.com" />

      <button class="btn btn-accent" type="submit" id="submitBtn">✨ 1秒生成专属空间</button>
    </form>

    <div id="result" class="card" style="display:none;"></div>
  </div>

  <script>
    const form = document.getElementById('createForm');
    const result = document.getElementById('result');
    const btn = document.getElementById('submitBtn');

    form.addEventListener('submit', async (e) => {
      e.preventDefault();
      btn.disabled = true;
      btn.textContent = '正在唤醒独立沙盒...';
      const fd = new FormData(form);
      const payload = {
        title: fd.get('title'),
        slug: fd.get('slug'),
        theme: fd.get('theme'),
        hours: Number(fd.get('hours')),
        creatorEmail: fd.get('creatorEmail'),
      };

      try {
        const res = await fetch('/api/rooms', {
          method: 'POST',
          headers: { 'content-type': 'application/json' },
          body: JSON.stringify(payload),
        });
        const raw = await res.text();
        let data;
        try {
          data = JSON.parse(raw);
        } catch {
          throw new Error(`接口返回异常 (HTTP ${res.status})，请检查 D1 与 Worker 日志`);
        }
        if (!res.ok) throw new Error(data.error || '创建失败');

        localStorage.setItem(`zy58_admin_${data.slug}`, data.adminToken);
        const sep = data.roomUrl.includes('?') ? '&' : '?';
        const enterUrl = `${data.roomUrl}${sep}admin=${encodeURIComponent(data.adminToken)}`;

        result.style.display = 'block';
        result.innerHTML = `
          <div class="badge">READY</div>
          <h2 style="margin:10px 0 6px;">专属空间已开启！</h2>
          <p class="muted">管理员密钥：<b>${data.adminToken}</b>（已在当前设备自动保存）</p>
          ${data.emailNotice ? `<p class="muted" style="margin-top:6px;">${data.emailNotice}</p>` : ''}
          <a class="btn" href="${enterUrl}">进入 ${data.slug}.58zy.vip →</a>
        `;
        result.scrollIntoView({ behavior: 'smooth' });
      } catch (err) {
        alert(err.message);
      } finally {
        btn.disabled = false;
        btn.textContent = '✨ 1秒生成专属空间';
      }
    });
  </script>
</body>
</html>
