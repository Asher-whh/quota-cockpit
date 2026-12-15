import {
  App,
  applyDocumentTheme,
  applyHostStyleVariables,
} from "@modelcontextprotocol/ext-apps/app-with-deps";

const state = {
  data: null,
  activeTab: "quota",
  loading: false,
  toastMsg: "",
  autoTimer: null,
  tickTimer: null,
};

const SKINS = [
  { id: "liquid-glass", short: "🌊 液态玻璃", name: "Liquid Glass 液态毛玻璃", desc: "柔和极光渐变 + 半透明磨砂玻璃质感" },
  { id: "bento-minimal", short: "🍱 极简格", name: "Bento 便当格极简", desc: "高对比度清爽卡片，专注核心数据" },
  { id: "zen-warm", short: "🍵 禅意风", name: "禅意暖调护眼", desc: "温润宣纸与青玉配色，长时间阅读舒适" },
  { id: "cyber-neon", short: "⚡ 赛博风", name: "Cyber Neon 暗夜霓虹", desc: "深邃黑底 + 青紫霓虹微光仪表盘" },
];

const SERIES_META = [
  { key: "gemini-5h", label: "Gemini 5h", color: "#38bdf8" },
  { key: "gemini-weekly", label: "Gemini 每周", color: "#0ea5e9" },
  { key: "3p-5h", label: "Claude/GPT 5h", color: "#a855f7" },
  { key: "3p-weekly", label: "Claude/GPT 每周", color: "#10b981" },
];

const app = new App(
  { name: "Quota Cockpit", version: "1.0.0" },
  {},
  { autoResize: true }
);

function syncHostTheme(ctx) {
  if (!ctx) return;
  if (ctx.theme) {
    applyDocumentTheme(ctx.theme);
    document.documentElement.dataset.theme = ctx.theme;
  }
  if (ctx.styles && ctx.styles.variables) {
    applyHostStyleVariables(ctx.styles.variables);
  }
}

function esc(str) {
  return String(str ?? "")
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;");
}

function getRingColor(pct, warnThreshold) {
  if (pct <= warnThreshold) return "var(--qc-rose)";
  if (pct <= Math.max(warnThreshold + 20, 45)) return "var(--qc-amber)";
  return "var(--qc-emerald)";
}

function formatCountdown(resetEpoch) {
  if (!resetEpoch) return "重置时间未知";
  const nowSec = Date.now() / 1000;
  const diff = Math.max(0, Math.floor(resetEpoch - nowSec));
  if (diff <= 0) return "即将重置 / 已满额刷新";

  const days = Math.floor(diff / 86400);
  const hours = Math.floor((diff % 86400) / 3600);
  const mins = Math.floor((diff % 3600) / 60);
  const secs = diff % 60;

  const pad = (n) => String(n).padStart(2, "0");
  if (days > 0) {
    return `${days}天 ${pad(hours)}小时 ${pad(mins)}分`;
  }
  return `${pad(hours)}:${pad(mins)}:${pad(secs)}`;
}

function computeStrategyTip(groups, warnPct) {
  if (!groups || !groups.length) return "";
  let gemini5h = null;
  let claude5h = null;
  for (const g of groups) {
    const b5 = (g.buckets || []).find((b) => b.window === "5h");
    if (!b5) continue;
    if (g.name.toLowerCase().includes("gemini")) gemini5h = b5;
    else claude5h = b5;
  }

  if (gemini5h && gemini5h.remainingPct <= warnPct && claude5h && claude5h.remainingPct > 50) {
    return `Gemini 5h 额度已低于预警线（剩余 ${gemini5h.remainingPct.toFixed(1)}%），建议在 ${gemini5h.resetLocalLabel} 重置前临时切换至 Claude 模型组（剩余 ${claude5h.remainingPct.toFixed(1)}%）或使用轻量任务。`;
  }
  if (claude5h && claude5h.remainingPct <= warnPct && gemini5h && gemini5h.remainingPct > 50) {
    return `Claude/GPT 5h 额度接近上限（剩余 ${claude5h.remainingPct.toFixed(1)}%），建议切换至 Gemini 4 Carbon / Hydrogen（剩余 ${gemini5h.remainingPct.toFixed(1)}%）继续工作。`;
  }
  if (gemini5h && gemini5h.paceStatus === "fast") {
    const extra = claude5h
      ? `；Claude 组目前剩余 ${claude5h.remainingPct.toFixed(1)}%（${claude5h.paceLabel}），可交替分担复杂推理任务`
      : "";
    return `当前 Gemini 5h 消耗配速偏快（窗口已过 ${(gemini5h.timeElapsedPct || 0).toFixed(0)}%，已耗 ${gemini5h.usedPct.toFixed(1)}%），常规问答可用 Hydrogen / Orchestrator 省流${extra}。`;
  }
  return "各模型组额度与时间窗口配速健康，可放心使用高阶推理模型（Neon / Carbon / Opus）。";
}

function renderGaugeSvg(pct, color, radius = 27) {
  const circ = 2 * Math.PI * radius;
  const clamped = Math.max(0, Math.min(100, pct));
  const offset = circ * (1 - clamped / 100);
  const size = (radius + 7) * 2;
  const center = size / 2;
  return `
    <svg class="gauge-svg" viewBox="0 0 ${size} ${size}">
      <circle class="gauge-track" cx="${center}" cy="${center}" r="${radius}" />
      <circle class="gauge-fill" cx="${center}" cy="${center}" r="${radius}"
        stroke="${color}"
        stroke-dasharray="${circ.toFixed(2)}"
        stroke-dashoffset="${offset.toFixed(2)}" />
    </svg>
  `;
}

function renderSparklineSvg(history) {
  if (!history || history.length < 2) {
    const count = history ? history.length : 0;
    return `<div style="color:var(--qc-text-muted);font-size:12px;">已记录 ${count} 个额度采样点，刷新或持续使用后将自动生成平滑消耗趋势曲线。</div>`;
  }

  const w = 600;
  const h = 96;
  const padX = 12;
  const padY = 10;
  const plotW = w - padX * 2;
  const plotH = h - padY * 2;

  const lines = [];
  // Horizontal guide lines at 25%, 50%, 75%, 100%
  for (const pct of [25, 50, 75, 100]) {
    const y = padY + plotH * (1 - pct / 100);
    lines.push(
      `<line x1="${padX}" y1="${y.toFixed(1)}" x2="${w - padX}" y2="${y.toFixed(1)}" stroke="rgba(148,163,184,0.14)" stroke-dasharray="3 3" stroke-width="1"/>`
    );
  }

  for (const s of SERIES_META) {
    const pts = [];
    history.forEach((item, idx) => {
      const val = item.buckets && typeof item.buckets[s.key] === "number" ? item.buckets[s.key] : null;
      if (val === null) return;
      const x = padX + (idx / (history.length - 1)) * plotW;
      const y = padY + plotH * (1 - Math.max(0, Math.min(100, val)) / 100);
      pts.push(`${x.toFixed(1)},${y.toFixed(1)}`);
    });
    if (pts.length >= 2) {
      lines.push(
        `<polyline fill="none" stroke="${s.color}" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round" points="${pts.join(" ")}" />`
      );
      const lastPt = pts[pts.length - 1].split(",");
      lines.push(`<circle cx="${lastPt[0]}" cy="${lastPt[1]}" r="3.2" fill="${s.color}" />`);
    }
  }

  const firstTime = esc(history[0].timeLabel || "");
  const lastTime = esc(history[history.length - 1].timeLabel || "");
  return `
    <div style="width:100%;display:flex;flex-direction:column;gap:2px;">
      <svg viewBox="0 0 ${w} ${h}" style="width:100%;height:82px;overflow:visible;">
        ${lines.join("")}
      </svg>
      <div style="display:flex;justify-content:space-between;font-size:10px;color:var(--qc-text-subtle);">
        <span>${firstTime}</span>
        <span>共 ${history.length} 次采样 (0% – 100%)</span>
        <span>${lastTime}</span>
      </div>
    </div>
  `;
}

function renderQuotaTab(d, isInline) {
  const prefs = d.prefs || { warnThresholdPct: 20, compactMode: false };
  const warnPct = prefs.warnThresholdPct || 20;
  const groups = d.groups || [];
  const storage = d.storage || {};

  // Build KPI cards
  const kpiCards = [];
  for (const g of groups) {
    const b5 = (g.buckets || []).find((b) => b.window === "5h");
    const bw = (g.buckets || []).find((b) => b.window === "weekly");
    const shortGroup = g.name.toLowerCase().includes("gemini") ? "Gemini" : "Claude / GPT";
    if (b5) {
      const col = getRingColor(b5.remainingPct, warnPct);
      kpiCards.push(`
        <div class="kpi-card" style="--kpi-color:${col}">
          <div class="kpi-label">
            <span>${esc(shortGroup)} · 5h 剩余</span>
            <span class="badge badge-${esc(b5.paceStatus)}">${esc(b5.paceLabel)}</span>
          </div>
          <div class="kpi-val">${b5.remainingPct.toFixed(2)}%</div>
          <div class="kpi-foot" data-countdown-epoch="${b5.resetEpoch || ""}" data-reset-label="${esc(b5.resetLocalLabel || "")}">
            ⏱ ${formatCountdown(b5.resetEpoch)}${b5.resetLocalLabel ? ` (${esc(b5.resetLocalLabel)})` : ""}
          </div>
        </div>
      `);
    }
    if (bw && !isInline) {
      const col = getRingColor(bw.remainingPct, warnPct);
      kpiCards.push(`
        <div class="kpi-card" style="--kpi-color:${col}">
          <div class="kpi-label">
            <span>${esc(shortGroup)} · 每周剩余</span>
            <span>已用 ${bw.usedPct.toFixed(1)}%</span>
          </div>
          <div class="kpi-val">${bw.remainingPct.toFixed(2)}%</div>
          <div class="kpi-foot">重置于 ${esc(bw.resetLocalLabel || "-")}</div>
        </div>
      `);
    }
  }

  const tip = computeStrategyTip(groups, warnPct);

  const groupCardsHtml = groups
    .map((g) => {
      const bucketsHtml = (g.buckets || [])
        .map((b) => {
          const ringColor = getRingColor(b.remainingPct, warnPct);
          const timeElapsed = typeof b.timeElapsedPct === "number" ? b.timeElapsedPct : 0;
          const paceText =
            typeof b.paceRatio === "number" && b.paceRatio > 0
              ? `配速 ${b.paceRatio.toFixed(2)}x`
              : b.paceLabel;

          return `
            <div class="bucket-box">
              <div class="bucket-top">
                <div class="gauge-wrap">
                  ${renderGaugeSvg(b.remainingPct, ringColor)}
                  <div class="gauge-center">
                    <span class="gauge-pct">${b.remainingPct.toFixed(1)}%</span>
                    <span class="gauge-sub">剩余</span>
                  </div>
                </div>
                <div class="bucket-meta">
                  <div class="bucket-name">
                    <span>${esc(b.title)}</span>
                    <span class="badge badge-${esc(b.paceStatus)}">${esc(paceText)}</span>
                  </div>
                  <div class="bucket-used">精确剩余 ${b.remainingPct.toFixed(2)}% · 已耗 ${b.usedPct.toFixed(2)}%</div>
                  <div class="bucket-countdown" data-countdown-epoch="${b.resetEpoch || ""}" data-reset-label="${esc(b.resetLocalLabel || "")}">
                    ⏱ ${formatCountdown(b.resetEpoch)}${b.resetLocalLabel ? ` · ${esc(b.resetLocalLabel)}` : ""}
                  </div>
                </div>
              </div>
              <div class="pace-compare">
                <div class="micro-row">
                  <span class="micro-label">额度已耗</span>
                  <div class="micro-track">
                    <div class="micro-bar" style="width:${Math.min(100, b.usedPct)}%;background:${ringColor};"></div>
                  </div>
                  <span class="micro-val">${b.usedPct.toFixed(1)}%</span>
                </div>
                <div class="micro-row">
                  <span class="micro-label">时间已过</span>
                  <div class="micro-track">
                    <div class="micro-bar" style="width:${Math.min(100, timeElapsed)}%;background:var(--qc-indigo);"></div>
                  </div>
                  <span class="micro-val">${timeElapsed.toFixed(1)}%</span>
                </div>
              </div>
            </div>
          `;
        })
        .join("");

      const chipsHtml = (g.models || [])
        .map((m) => `<span class="model-chip">${esc(m)}</span>`)
        .join("");

      return `
        <div class="group-card">
          <div class="group-header">
            <div class="group-title">
              <span>${g.name.toLowerCase().includes("gemini") ? "✦" : "◈"}</span>
              <span>${esc(g.displayName)}</span>
            </div>
            <span class="badge badge-${esc(g.overallStatus)}">${esc(g.overallLabel)}</span>
          </div>
          <div class="buckets-grid">
            ${bucketsHtml}
          </div>
          ${!isInline && chipsHtml ? `<div class="models-wrap">${chipsHtml}</div>` : ""}
        </div>
      `;
    })
    .join("");

  if (isInline) {
    return `
      <div class="groups-grid">${groupCardsHtml}</div>
      ${tip ? `<div class="strategy-banner"><span class="strategy-icon">💡</span><div>${esc(tip)}</div></div>` : ""}
    `;
  }

  const hostCaps = app.getHostCapabilities() || {};
  const canAttach = Boolean(hostCaps.updateModelContext);
  const canMessage = Boolean(hostCaps.message);

  const legendHtml = SERIES_META.map(
    (s) =>
      `<span class="legend-item"><span class="legend-swatch" style="background:${s.color}"></span>${esc(s.label)}</span>`
  ).join("");

  return `
    <div class="kpi-grid">${kpiCards.join("")}</div>
    ${tip ? `<div class="strategy-banner"><span class="strategy-icon">💡</span><div><strong>智能配速建议：</strong>${esc(tip)}</div></div>` : ""}
    <div class="groups-grid">${groupCardsHtml}</div>

    <div class="panel-card">
      <div class="panel-head">
        <span class="panel-title">📈 额度剩余变化趋势</span>
        <div class="legend-row">${legendHtml}</div>
      </div>
      <div class="chart-box">
        ${renderSparklineSvg(d.history)}
      </div>
    </div>

    ${
      canAttach || canMessage
        ? `
      <div class="bridge-bar">
        <div style="font-size:12px;color:var(--qc-text-muted);">
          与当前会话联动（共 ${storage.sessionCount || 0} 个本地会话 · 占用 ${storage.totalMB || 0} MB）
        </div>
        <div class="bridge-btns">
          ${canAttach ? `<button class="btn" id="btn-attach-ctx">📎 附加额度快照到输入框</button>` : ""}
          ${canMessage ? `<button class="btn btn-primary" id="btn-ask-strategy">✨ 让 AI 按当前额度推荐选模策略</button>` : ""}
        </div>
      </div>
    `
        : ""
    }
  `;
}

function renderStorageTab(d) {
  const st = d.storage || {};
  const total = Math.max(0.01, (st.brainMB || 0) + (st.scratchMB || 0));
  const brainPct = Math.round(((st.brainMB || 0) / total) * 100);
  const scratchPct = Math.max(0, 100 - brainPct);

  const rowsHtml = (st.recentSessions || [])
    .map(
      (s) => `
      <div class="session-row">
        <div style="display:flex;align-items:center;gap:9px;min-width:0;">
          <span class="mono-pill">${esc(s.shortId)}</span>
          <div style="display:flex;flex-direction:column;min-width:0;">
            <span style="font-weight:600;font-size:12px;">会话 ${esc(s.shortId)}</span>
            <span style="font-size:11px;color:var(--qc-text-muted);">最后活跃：${esc(s.updatedLabel)}${
              s.artifacts && s.artifacts.length ? ` · 产物: ${esc(s.artifacts.join(", "))}` : ""
            }</span>
          </div>
        </div>
        <span style="font-weight:600;font-variant-numeric:tabular-nums;font-size:12px;">${s.sizeMB} MB</span>
      </div>
    `
    )
    .join("");

  return `
    <div class="kpi-grid">
      <div class="kpi-card" style="--kpi-color:var(--qc-accent)">
        <div class="kpi-label"><span>本地会话总数</span></div>
        <div class="kpi-val">${st.sessionCount || 0}</div>
        <div class="kpi-foot">~/.gemini/antigravity/brain</div>
      </div>
      <div class="kpi-card" style="--kpi-color:var(--qc-indigo)">
        <div class="kpi-label"><span>总存储占用</span></div>
        <div class="kpi-val">${st.totalMB || 0} MB</div>
        <div class="kpi-foot">Brain ${st.brainMB || 0} MB · Scratch ${st.scratchMB || 0} MB</div>
      </div>
      <div class="kpi-card" style="--kpi-color:var(--qc-emerald)">
        <div class="kpi-label"><span>会话产物文件</span></div>
        <div class="kpi-val">${st.totalArtifacts || 0}</div>
        <div class="kpi-foot">Scratch 含 ${st.scratchFiles || 0} 个工程文件</div>
      </div>
    </div>

    <div class="panel-card">
      <div class="panel-head">
        <span class="panel-title">💾 本地客户端空间分布</span>
        <span style="font-size:11.5px;color:var(--qc-text-muted);">Brain ${brainPct}% / Scratch ${scratchPct}%</span>
      </div>
      <div class="storage-bar-track">
        <div style="width:${brainPct}%;background:var(--qc-accent);" title="Brain 会话记录"></div>
        <div style="width:${scratchPct}%;background:var(--qc-indigo);" title="Scratch 临时目录"></div>
      </div>
      <div class="legend-row">
        <span class="legend-item"><span class="legend-swatch" style="background:var(--qc-accent)"></span>Brain 会话与日志 (${st.brainMB || 0} MB)</span>
        <span class="legend-item"><span class="legend-swatch" style="background:var(--qc-indigo)"></span>Scratch 项目工作区 (${st.scratchMB || 0} MB)</span>
      </div>
    </div>

    <div class="panel-card">
      <div class="panel-head">
        <span class="panel-title">🕒 最近活跃本地会话</span>
      </div>
      <div class="session-list">
        ${rowsHtml || `<div style="color:var(--qc-text-muted);font-size:12px;">暂无本地会话记录</div>`}
      </div>
    </div>
  `;
}

function renderSettingsTab(d) {
  const prefs = d.prefs || { autoRefreshSec: 60, warnThresholdPct: 20, compactMode: false, themeSkin: "liquid-glass" };
  const activeSkin = prefs.themeSkin || "liquid-glass";
  const skinCardsHtml = SKINS.map(
    (s) => `
      <button class="skin-card ${activeSkin === s.id ? "active" : ""}" data-skin-pick="${s.id}">
        <div style="font-weight:700;font-size:12.5px;">${s.name}</div>
        <div style="font-size:11px;color:var(--qc-text-muted);">${s.desc}</div>
      </button>
    `
  ).join("");
  return `
    <div class="panel-card">
      <div class="panel-head">
        <span class="panel-title">🎨 视觉皮肤风格（一键切换并自动保存）</span>
      </div>
      <div class="skin-cards-grid">${skinCardsHtml}</div>
    </div>

    <div class="panel-card">
      <div class="panel-head">
        <span class="panel-title">⚙️ 看板显示与告警偏好（自动持久化保存）</span>
      </div>

      <div class="setting-row">
        <div>
          <div style="font-weight:600;">自动刷新频率</div>
          <div class="setting-desc">看板打开期间后台静默同步官方 agy usage 额度的间隔</div>
        </div>
        <select class="select-pill" id="pref-refresh">
          ${[
            [0, "仅手动刷新"],
            [30, "每 30 秒"],
            [60, "每 1 分钟（推荐）"],
            [180, "每 3 分钟"],
            [300, "每 5 分钟"],
          ]
            .map(
              ([val, label]) =>
                `<option value="${val}" ${Number(prefs.autoRefreshSec) === val ? "selected" : ""}>${label}</option>`
            )
            .join("")}
        </select>
      </div>

      <div class="setting-row">
        <div>
          <div style="font-weight:600;">低额度红色预警阈值（当前：${prefs.warnThresholdPct}%）</div>
          <div class="setting-desc">当任意模型组剩余百分比低于此阈值时高亮红色告警</div>
        </div>
        <select class="select-pill" id="pref-warn">
          ${[10, 15, 20, 30, 40]
            .map(
              (val) =>
                `<option value="${val}" ${Number(prefs.warnThresholdPct) === val ? "selected" : ""}>剩余 ≤ ${val}%</option>`
            )
            .join("")}
        </select>
      </div>

      <div class="setting-row">
        <div>
          <div style="font-weight:600;">紧凑卡片模式</div>
          <div class="setting-desc">适合在较窄的右侧分栏常驻挂载时隐藏配速对比条</div>
        </div>
        <button class="btn" id="pref-compact">${prefs.compactMode ? "✅ 已开启紧凑模式" : "切换为紧凑模式"}</button>
      </div>

      <div class="setting-row">
        <div>
          <div style="font-weight:600;">历史趋势采样数据</div>
          <div class="setting-desc">当前已保存 ${(d.history || []).length} 条本地采样快照</div>
        </div>
        <button class="btn" id="btn-clear-history">🗑 清空历史曲线</button>
      </div>
    </div>

    <div class="panel-card">
      <div class="panel-title">💡 客户端原生搭配小贴士</div>
      <div style="font-size:12px;color:var(--qc-text-muted);display:flex;flex-direction:column;gap:5px;">
        <div>• <strong>固定到右侧面板</strong>：右键点击上方「额度与会话看板」标签页，选择 <strong>Pin Tab</strong> 即可常驻显示。</div>
        <div>• <strong>输入框迷你圆环</strong>：在客户端 <code>Settings (Ctrl+,) → Appearance → Advanced Settings → Chat Layout</code> 中开启 <code>Context and quota indicator</code>，可在发送按钮旁同时看到单次对话上下文 Token 占比环。</div>
      </div>
    </div>
  `;
}

function updateLiveCountdownsOnly() {
  const nodes = document.querySelectorAll("[data-countdown-epoch]");
  nodes.forEach((el) => {
    const raw = Number(el.getAttribute("data-countdown-epoch"));
    if (!raw) return;
    const label = el.getAttribute("data-reset-label") || "";
    const isKpi = el.classList.contains("kpi-foot");
    el.textContent = isKpi
      ? `⏱ ${formatCountdown(raw)}${label ? ` (${label})` : ""}`
      : `⏱ ${formatCountdown(raw)}${label ? ` · ${label}` : ""}`;
  });
}

function scheduleAutoRefresh() {
  if (state.autoTimer) {
    clearInterval(state.autoTimer);
    state.autoTimer = null;
  }
  const sec = Number(state.data?.prefs?.autoRefreshSec || 0);
  if (sec > 0) {
    state.autoTimer = setInterval(() => {
      if (!state.loading) triggerRefresh(false);
    }, sec * 1000);
  }
}

async function triggerRefresh(forceAuth = false) {
  if (state.loading) return;
  state.loading = true;
  render();
  try {
    const surface = state.data?.surface || "pane";
    const res = await app.callServerTool({
      name: "app_refresh_data",
      arguments: { surface, forceAuth },
    });
    if (res && res.structuredContent) {
      state.data = res.structuredContent;
      state.toastMsg = "已同步最新额度";
      setTimeout(() => {
        state.toastMsg = "";
        render();
      }, 2000);
    }
  } catch (err) {
    state.toastMsg = `刷新失败: ${err?.message || err}`;
  } finally {
    state.loading = false;
    scheduleAutoRefresh();
    render();
  }
}

async function updatePrefs(patch) {
  state.loading = true;
  render();
  try {
    const surface = state.data?.surface || "pane";
    const res = await app.callServerTool({
      name: "app_update_prefs",
      arguments: { ...patch, surface },
    });
    if (res && res.structuredContent) {
      state.data = res.structuredContent;
      state.toastMsg = "设置已保存";
      setTimeout(() => {
        state.toastMsg = "";
        render();
      }, 1800);
    }
  } catch (err) {
    state.toastMsg = `保存失败: ${err?.message || err}`;
  } finally {
    state.loading = false;
    scheduleAutoRefresh();
    render();
  }
}

function buildContextSummaryText(d) {
  const lines = [`[Quota Cockpit 实时额度快照 @ ${d.fetchedAtLabel || ""}]`];
  for (const g of d.groups || []) {
    for (const b of g.buckets || []) {
      lines.push(
        `- ${g.displayName} (${b.title}): 剩余 ${b.remainingPct.toFixed(2)}%, 已用 ${b.usedPct.toFixed(2)}%, 状态=${b.paceLabel}, 重置=${b.resetLocalLabel}`
      );
    }
  }
  return lines.join("\n");
}

function render() {
  const root = document.getElementById("app");
  if (!root) return;

  const d = state.data;
  if (!d) {
    root.innerHTML = `
      <div class="cockpit-shell">
        <div class="topbar">
          <div class="brand-row">
            <div class="brand-title"><span class="live-dot"></span>正在加载实时模型额度与会话数据...</div>
          </div>
        </div>
      </div>
    `;
    return;
  }

  const isInline = d.surface === "inline";
  document.body.classList.toggle("is-inline", isInline);

  const activeSkin = (d.prefs && d.prefs.themeSkin) || "liquid-glass";
  document.body.dataset.skin = activeSkin;

  const compactClass = d.prefs && d.prefs.compactMode ? "is-compact" : "";
  const auth = d.auth || {};
  const subText = auth.account
    ? `${auth.account} · agy v${auth.cliVersion || "?"} · 更新于 ${d.fetchedAtLabel || "-"}`
    : `更新于 ${d.fetchedAtLabel || "-"}`;

  const skinBarHtml = SKINS.map(
    (s) =>
      `<button class="skin-pill ${activeSkin === s.id ? "active" : ""}" data-skin-pick="${s.id}" title="${s.name}">${s.short}</button>`
  ).join("");

  let bodyHtml = "";
  if (!d.ok) {
    bodyHtml = `
      <div class="error-card">
        <div style="font-weight:700;font-size:14px;">⚠️ 暂时无法读取额度数据</div>
        <div style="font-size:12.5px;color:var(--qc-text-muted);">${esc(d.errorMessage || "未知错误")}</div>
        <div><button class="btn btn-primary" id="btn-retry-auth">重试同步</button></div>
      </div>
    `;
  } else if (isInline) {
    bodyHtml = renderQuotaTab(d, true);
  } else if (state.activeTab === "storage") {
    bodyHtml = renderStorageTab(d);
  } else if (state.activeTab === "settings") {
    bodyHtml = renderSettingsTab(d);
  } else {
    bodyHtml = renderQuotaTab(d, false);
  }

  root.innerHTML = `
    <div class="cockpit-shell ${compactClass}">
      <div class="topbar">
        <div class="brand-row">
          <div class="brand-icon">
            <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="#38bdf8" stroke-width="2.2" stroke-linecap="round">
              <path d="M4.9 16.1A9 9 0 1 1 19.1 16.1" />
              <path d="M12 13l4-4" stroke="#f8fafc" />
              <circle cx="12" cy="13" r="1.8" fill="#38bdf8" />
            </svg>
          </div>
          <div class="brand-title-wrap">
            <div class="brand-title">
              <span>Quota Cockpit · 额度看板</span>
              <span class="live-dot ${d.ok ? "" : "is-error"}"></span>
              ${state.toastMsg ? `<span class="toast">${esc(state.toastMsg)}</span>` : ""}
            </div>
            <div class="brand-sub">${esc(subText)}</div>
          </div>
        </div>
        <div class="topbar-actions">
          ${!isInline ? `<div class="skin-bar">${skinBarHtml}</div>` : ""}
          ${
            !isInline
              ? `<button class="btn" id="btn-toggle-compact" title="切换紧凑/标准视图">${
                  d.prefs?.compactMode ? "展开详情" : "紧凑视图"
                }</button>`
              : ""
          }
          <button class="btn btn-primary" id="btn-refresh" ${state.loading ? "disabled" : ""}>
            <span class="${state.loading ? "spin" : ""}" style="display:inline-block;">↻</span>
            <span>${state.loading ? "同步中" : "刷新"}</span>
          </button>
        </div>
      </div>

      ${
        !isInline
          ? `
        <div class="nav-tabs">
          <button class="tab-btn ${state.activeTab === "quota" ? "active" : ""}" data-tab="quota">📊 实时额度总览</button>
          <button class="tab-btn ${state.activeTab === "storage" ? "active" : ""}" data-tab="storage">🗂️ 本地会话与空间</button>
          <button class="tab-btn ${state.activeTab === "settings" ? "active" : ""}" data-tab="settings">⚙️ 显示与预警</button>
        </div>
      `
          : ""
      }

      ${bodyHtml}
    </div>
  `;

  // Wire events
  const btnRefresh = document.getElementById("btn-refresh");
  if (btnRefresh) btnRefresh.onclick = () => triggerRefresh(false);

  const btnRetry = document.getElementById("btn-retry-auth");
  if (btnRetry) btnRetry.onclick = () => triggerRefresh(true);

  const btnCompact = document.getElementById("btn-toggle-compact");
  if (btnCompact) {
    btnCompact.onclick = () => updatePrefs({ compactMode: !Boolean(d.prefs?.compactMode) });
  }

  document.querySelectorAll("[data-skin-pick]").forEach((btn) => {
    btn.onclick = () => {
      const nextSkin = btn.getAttribute("data-skin-pick");
      if (!nextSkin) return;
      // Optimistic instant visual switch
      if (state.data && state.data.prefs) {
        state.data.prefs.themeSkin = nextSkin;
      }
      document.body.dataset.skin = nextSkin;
      render();
      updatePrefs({ themeSkin: nextSkin });
    };
  });

  document.querySelectorAll(".tab-btn[data-tab]").forEach((btn) => {
    btn.onclick = () => {
      state.activeTab = btn.getAttribute("data-tab") || "quota";
      render();
    };
  });

  const selRefresh = document.getElementById("pref-refresh");
  if (selRefresh) {
    selRefresh.onchange = (e) => updatePrefs({ autoRefreshSec: Number(e.target.value) });
  }

  const selWarn = document.getElementById("pref-warn");
  if (selWarn) {
    selWarn.onchange = (e) => updatePrefs({ warnThresholdPct: Number(e.target.value) });
  }

  const prefCompact = document.getElementById("pref-compact");
  if (prefCompact) {
    prefCompact.onclick = () => updatePrefs({ compactMode: !Boolean(d.prefs?.compactMode) });
  }

  const btnClearHist = document.getElementById("btn-clear-history");
  if (btnClearHist) {
    btnClearHist.onclick = () => updatePrefs({ clearHistory: true });
  }

  const btnAttach = document.getElementById("btn-attach-ctx");
  if (btnAttach) {
    btnAttach.onclick = async () => {
      try {
        const g0 = (d.groups || [])[0]?.buckets?.[0];
        const g1 = (d.groups || [])[1]?.buckets?.[0];
        const shortLabel = `额度快照 (${g0 ? `Gemini ${g0.remainingPct.toFixed(0)}%` : ""}${
          g1 ? ` / Claude ${g1.remainingPct.toFixed(0)}%` : ""
        })`;
        await app.updateModelContext({
          content: [
            {
              type: "text",
              text: buildContextSummaryText(d),
              _meta: { "com.google.antigravity/ui": { label: shortLabel } },
            },
          ],
        });
        state.toastMsg = "已附加到输入框上下文";
        render();
      } catch (err) {
        state.toastMsg = `附加失败: ${err?.message || err}`;
        render();
      }
    };
  }

  const btnAsk = document.getElementById("btn-ask-strategy");
  if (btnAsk) {
    btnAsk.onclick = async () => {
      try {
        await app.sendMessage({
          role: "user",
          content: [
            {
              type: "text",
              text: `${buildContextSummaryText(d)}\n\n请根据我上面最新的 5 小时和每周剩余额度及重置时间，给我一个今天接下来的模型搭配与省流使用建议。`,
            },
          ],
        });
      } catch (err) {
        state.toastMsg = `发送失败: ${err?.message || err}`;
        render();
      }
    };
  }
}

// Register handlers BEFORE connect() so initial notifications are never missed
app.addEventListener("toolinput", () => {
  if (!state.data) render();
});

app.addEventListener("toolresult", (params) => {
  if (params && params.structuredContent) {
    state.data = params.structuredContent;
    if (params.structuredContent.initialTab) {
      state.activeTab = params.structuredContent.initialTab;
    }
    scheduleAutoRefresh();
    render();
  }
});

app.addEventListener("hostcontextchanged", (ctx) => {
  syncHostTheme(ctx);
});

async function boot() {
  render();
  state.tickTimer = setInterval(updateLiveCountdownsOnly, 1000);
  try {
    await app.connect();
    syncHostTheme(app.getHostContext());
    // Fallback: if launched manually with empty result or delayed result, fetch fresh snapshot after 800ms if still empty
    setTimeout(() => {
      if (!state.data && !state.loading) {
        triggerRefresh(false);
      }
    }, 800);
  } catch (err) {
    console.error("Quota Cockpit connect error:", err);
  }
}

boot();
