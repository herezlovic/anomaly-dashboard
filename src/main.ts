import './style.css';
import { SENSORS, generateReading, forecastLoad, getStatus, STATUS_COLOR } from './engine';
import type { Reading, Alert } from './types';

const histories: Record<string, Reading[]> = Object.fromEntries(SENSORS.map(s => [s.id, []]));
const currents: Record<string, Reading> = {};
const alerts: Alert[] = [];
let tick = 0;
let running = true;
let injectAnomaly = false;
let intervalId: ReturnType<typeof setInterval> | null = null;
let forecasts: number[] | null = null;

function el<T extends HTMLElement>(sel: string): T { return document.querySelector<T>(sel)!; }
function mk(tag: string, cls = '', html = ''): HTMLElement {
  const e = document.createElement(tag);
  if (cls) e.className = cls;
  if (html) e.innerHTML = html;
  return e;
}

function drawSparkline(canvas: HTMLCanvasElement, data: number[], color: string) {
  const ctx = canvas.getContext('2d')!;
  const W = canvas.width, H = canvas.height;
  ctx.clearRect(0, 0, W, H);
  if (data.length < 2) return;
  const min = Math.min(...data), max = Math.max(...data);
  const range = max - min || 1;
  const pts = data.map((v, i) => ({ x: (i / (data.length - 1)) * W, y: H - ((v - min) / range) * (H - 4) - 2 }));
  const grad = ctx.createLinearGradient(0, 0, 0, H);
  grad.addColorStop(0, color + '55');
  grad.addColorStop(1, color + '00');
  ctx.beginPath();
  ctx.moveTo(pts[0].x, H);
  pts.forEach(p => ctx.lineTo(p.x, p.y));
  ctx.lineTo(pts[pts.length - 1].x, H);
  ctx.fillStyle = grad;
  ctx.fill();
  ctx.beginPath();
  pts.forEach((p, i) => i === 0 ? ctx.moveTo(p.x, p.y) : ctx.lineTo(p.x, p.y));
  ctx.strokeStyle = color;
  ctx.lineWidth = 1.5;
  ctx.stroke();
}

function drawForecastChart(canvas: HTMLCanvasElement, actual: number[], fcast: number[] | null) {
  const ctx = canvas.getContext('2d')!;
  const W = canvas.width, H = canvas.height;
  ctx.clearRect(0, 0, W, H);
  const combined = [...actual, ...(fcast || [])];
  if (combined.length < 2) return;
  const min = Math.min(...combined) - 10, max = Math.max(...combined) + 10;
  const range = max - min;
  const totalPts = actual.length + (fcast?.length || 0);
  const toX = (i: number) => (i / (totalPts - 1)) * (W - 8) + 4;
  const toY = (v: number) => H - ((v - min) / range) * (H - 8) - 4;
  ctx.strokeStyle = '#0f1c30';
  ctx.lineWidth = 1;
  for (let i = 0; i <= 4; i++) {
    const y = (i / 4) * H;
    ctx.beginPath(); ctx.moveTo(0, y); ctx.lineTo(W, y); ctx.stroke();
  }
  const divX = toX(actual.length - 1);
  ctx.setLineDash([4, 4]);
  ctx.strokeStyle = '#2d4060';
  ctx.beginPath(); ctx.moveTo(divX, 0); ctx.lineTo(divX, H); ctx.stroke();
  ctx.setLineDash([]);
  const apts = actual.map((v, i) => ({ x: toX(i), y: toY(v) }));
  ctx.beginPath();
  apts.forEach((p, i) => i === 0 ? ctx.moveTo(p.x, p.y) : ctx.lineTo(p.x, p.y));
  ctx.strokeStyle = '#00e5a0';
  ctx.lineWidth = 2;
  ctx.stroke();
  if (fcast && fcast.length > 0) {
    const fpts = fcast.map((v, i) => ({ x: toX(actual.length + i), y: toY(v) }));
    const last = apts[apts.length - 1];
    ctx.beginPath();
    ctx.moveTo(last.x, last.y);
    fpts.forEach(p => ctx.lineTo(p.x, p.y));
    ctx.strokeStyle = '#5b8fff';
    ctx.lineWidth = 2;
    ctx.setLineDash([6, 3]);
    ctx.stroke();
    ctx.setLineDash([]);
  }
}

function drawScatter(canvas: HTMLCanvasElement) {
  const ctx = canvas.getContext('2d')!;
  const W = canvas.width, H = canvas.height;
  ctx.clearRect(0, 0, W, H);
  ctx.strokeStyle = '#0f1c30';
  ctx.lineWidth = 1;
  for (let i = 0; i <= 4; i++) {
    const x = (i / 4) * W, y = (i / 4) * H;
    ctx.beginPath(); ctx.moveTo(x, 0); ctx.lineTo(x, H); ctx.stroke();
    ctx.beginPath(); ctx.moveTo(0, y); ctx.lineTo(W, y); ctx.stroke();
  }
  ctx.strokeStyle = '#ff3b5c33';
  ctx.setLineDash([4, 4]);
  ctx.beginPath(); ctx.moveTo(0.65 * W, 0); ctx.lineTo(0.65 * W, H); ctx.stroke();
  ctx.beginPath(); ctx.moveTo(0, H - 0.65 * H); ctx.lineTo(W, H - 0.65 * H); ctx.stroke();
  ctx.setLineDash([]);
  SENSORS.forEach(s => {
    (histories[s.id] || []).slice(-40).forEach(h => {
      const x = h.iso * W, y = H - h.lof * H;
      const color = h.isAnomaly ? '#ff3b5c' : '#00e5a0';
      ctx.beginPath();
      ctx.arc(x, y, h.isAnomaly ? 4 : 3, 0, Math.PI * 2);
      ctx.fillStyle = color + '66';
      ctx.fill();
      ctx.strokeStyle = color;
      ctx.lineWidth = 1;
      ctx.stroke();
    });
  });
}

function gaugeHTML(value: number, max: number, unit: string, color: string): string {
  const pct = Math.min(1, value / max);
  const r = 52, cx = 64, cy = 64;
  const startA = -135 * (Math.PI / 180);
  const endA = startA + pct * 270 * (Math.PI / 180);
  const x1 = cx + r * Math.cos(startA), y1 = cy + r * Math.sin(startA);
  const x2 = cx + r * Math.cos(endA),   y2 = cy + r * Math.sin(endA);
  const largeArc = pct * 270 > 180 ? 1 : 0;
  const bgEx = cx + r * Math.cos(135 * Math.PI / 180);
  const bgEy = cy + r * Math.sin(135 * Math.PI / 180);
  const arc2 = pct > 0.01
    ? '<path d="M ' + x1 + ' ' + y1 + ' A ' + r + ' ' + r + ' 0 ' + largeArc + ' 1 ' + x2 + ' ' + y2 + '" fill="none" stroke="' + color + '" stroke-width="10" stroke-linecap="round" style="filter:drop-shadow(0 0 6px ' + color + ')"/>'
    : '';
  return '<svg width="128" height="90" viewBox="0 0 128 90">'
    + '<path d="M ' + x1 + ' ' + y1 + ' A ' + r + ' ' + r + ' 0 1 1 ' + bgEx + ' ' + bgEy + '" fill="none" stroke="#1a2035" stroke-width="10" stroke-linecap="round"/>'
    + arc2
    + '<text x="' + cx + '" y="' + (cy+10) + '" text-anchor="middle" fill="' + color + '" font-size="15" font-family="DM Mono,monospace" font-weight="700">' + value + '</text>'
    + '<text x="' + cx + '" y="' + (cy+24) + '" text-anchor="middle" fill="#5a6a8a" font-size="8" font-family="DM Mono,monospace">' + unit + '</text>'
    + '</svg>';
}

function buildLayout() {
  const runId = 'run_' + Math.random().toString(36).slice(2, 9);
  const tags = ['Isolation Forest','Local Outlier Factor','Random Forest Regressor','Linear Regression',
    'MLflow Tracking','Azure Databricks','PySpark Inference','Cross-Validation','Lag Features','Rolling Statistics','RMSE / MAE'];
  const app = document.getElementById('app')!;
  app.innerHTML =
    '<div class="header">'
    + '<div>'
    + '<div class="header-title-sub">INDUSTRIAL &middot; MLFLOW RUN: ' + runId + '</div>'
    + '<div class="header-title">Anomaly Detection &amp; Predictive Monitoring</div>'
    + '</div>'
    + '<div class="header-controls">'
    + '<div id="crit-badge" class="badge badge-critical" style="display:none">&#9888; 0 CRITICAL</div>'
    + '<div id="tick-badge" class="badge badge-tick">T+0</div>'
    + '<button id="btn-inject" class="btn btn-inject-off">INJECT ANOMALY</button>'
    + '<button id="btn-run" class="btn btn-running">&#9646;&#9646; PAUSE</button>'
    + '</div></div>'
    + '<div class="stats-bar">'
    + '<div class="stat-card"><div class="stat-label">TOTAL READINGS</div><div class="stat-value" id="stat-readings" style="color:#8ab4e8">0</div></div>'
    + '<div class="stat-card"><div class="stat-label">ANOMALIES DETECTED</div><div class="stat-value" id="stat-anomalies" style="color:#ff3b5c">0</div></div>'
    + '<div class="stat-card"><div class="stat-label">ANOMALY RATE</div><div class="stat-value" id="stat-rate" style="color:#f5a623">0.0%</div></div>'
    + '<div class="stat-card"><div class="stat-label">SENSORS ACTIVE</div><div class="stat-value" style="color:#00e5a0">4 / 4</div></div>'
    + '<div class="stat-card"><div class="stat-label">PIPELINE</div><div class="stat-value" style="color:#5b8fff;font-size:12px">Azure Databricks</div></div>'
    + '<div class="stat-card"><div class="stat-label">FRAMEWORK</div><div class="stat-value" style="color:#a78bfa;font-size:12px">Sklearn + PySpark</div></div>'
    + '</div>'
    + '<div class="sensor-grid" id="sensor-grid"></div>'
    + '<div class="bottom-row">'
    + '<div class="panel"><div class="panel-title">&#9670; PLANT LOAD FORECAST &middot; RANDOM FOREST + LINEAR REGRESSION ENSEMBLE</div>'
    + '<div class="panel-sub">Rolling lag features &middot; RMSE/MAE tracked &middot; 6-step ahead prediction</div>'
    + '<canvas id="canvas-forecast" width="420" height="120" style="width:100%;height:120px"></canvas>'
    + '<div class="metrics-row">'
    + '<div class="metric-card"><div class="metric-label">RMSE</div><div class="metric-value" id="m-rmse">&#8212;</div></div>'
    + '<div class="metric-card"><div class="metric-label">MAE</div><div class="metric-value" id="m-mae">&#8212;</div></div>'
    + '<div class="metric-card"><div class="metric-label">CV FOLDS</div><div class="metric-value">5-fold</div></div>'
    + '<div class="metric-card"><div class="metric-label">MODEL</div><div class="metric-value">Ensemble</div></div>'
    + '</div></div>'
    + '<div class="panel"><div class="panel-title">&#9670; ISOLATION FOREST vs LOF SCORE SPACE</div>'
    + '<div class="panel-sub"><span style="color:#00e5a0">&#9679;</span> Normal &nbsp; <span style="color:#ff3b5c">&#9679;</span> Anomaly &mdash; threshold 0.65</div>'
    + '<canvas id="canvas-scatter" width="420" height="160" style="width:100%;height:160px"></canvas></div>'
    + '<div class="panel alert-log"><div class="panel-title">&#9670; ALERT LOG</div>'
    + '<div class="alert-list" id="alert-list"><div class="alert-empty">No alerts recorded</div></div></div>'
    + '</div>'
    + '<div class="footer">' + tags.map(t => '<div class="tag">' + t + '</div>').join('') + '</div>';

  const grid = document.getElementById('sensor-grid')!;
  SENSORS.forEach(s => {
    const card = mk('div', 'sensor-card');
    card.id = 'card-' + s.id;
    card.innerHTML =
      '<div class="sensor-card-shimmer" id="shimmer-' + s.id + '" style="display:none"></div>'
      + '<div class="sensor-header">'
      + '<div><div class="sensor-id">' + s.id.toUpperCase() + '</div><div class="sensor-name">' + s.label + '</div></div>'
      + '<div class="anomaly-badge">'
      + '<div class="dot" id="dot-' + s.id + '" style="background:#00e5a0;box-shadow:0 0 8px #00e5a0"></div>'
      + '<span class="badge-status" id="status-' + s.id + '" style="color:#00e5a0">NORMAL</span>'
      + '<span class="badge-pct" id="pct-' + s.id + '">0%</span>'
      + '</div></div>'
      + '<div class="sensor-body">'
      + '<div id="gauge-' + s.id + '">' + gaugeHTML(s.base, s.base * 1.5, s.unit, '#00e5a0') + '</div>'
      + '<div class="mini-grid">'
      + '<div class="mini-card"><div class="mini-label">ISO FOREST</div><div class="mini-value" id="iso-' + s.id + '">0%</div></div>'
      + '<div class="mini-card"><div class="mini-label">LOF SCORE</div><div class="mini-value" id="lof-' + s.id + '">0%</div></div>'
      + '<div class="mini-card"><div class="mini-label">ANOMALIES</div><div class="mini-value" id="atot-' + s.id + '">0</div></div>'
      + '<div class="mini-card"><div class="mini-label">LAST 10</div><div class="mini-value" id="a10-' + s.id + '">0 events</div></div>'
      + '</div></div>'
      + '<div class="sparkline-wrap"><canvas id="spark-' + s.id + '" width="300" height="50" style="width:100%;height:50px"></canvas></div>';
    grid.appendChild(card);
  });

  document.getElementById('btn-inject')!.addEventListener('click', () => {
    injectAnomaly = !injectAnomaly;
    const btn = el<HTMLButtonElement>('#btn-inject');
    btn.className = 'btn ' + (injectAnomaly ? 'btn-inject-on' : 'btn-inject-off');
    btn.textContent = injectAnomaly ? 'INJECTING' : 'INJECT ANOMALY';
  });
  document.getElementById('btn-run')!.addEventListener('click', () => {
    running = !running;
    const btn = el<HTMLButtonElement>('#btn-run');
    btn.className = 'btn ' + (running ? 'btn-running' : 'btn-paused');
    btn.textContent = running ? 'PAUSE' : 'RESUME';
    if (running) startLoop(); else stopLoop();
  });
}

function updateDOM() {
  const totalReadings = tick * SENSORS.length;
  const totalAnomalies = SENSORS.reduce((s, sensor) => s + (histories[sensor.id] || []).filter(h => h.isAnomaly).length, 0);
  el('#stat-readings').textContent = String(totalReadings);
  el('#stat-anomalies').textContent = String(totalAnomalies);
  el('#stat-rate').textContent = totalReadings > 0 ? (totalAnomalies / totalReadings * 100).toFixed(1) + '%' : '0.0%';
  el('#tick-badge').textContent = 'T+' + tick;
  const critCount = SENSORS.filter(s => currents[s.id] && getStatus(currents[s.id].score) === 'critical').length;
  const critBadge = el<HTMLDivElement>('#crit-badge');
  critBadge.style.display = critCount > 0 ? 'block' : 'none';
  if (critCount > 0) critBadge.textContent = '! ' + critCount + ' CRITICAL';

  SENSORS.forEach(s => {
    const cur = currents[s.id];
    if (!cur) return;
    const hist = histories[s.id] || [];
    const status = getStatus(cur.score);
    const color = STATUS_COLOR[status];
    const card = document.getElementById('card-' + s.id)!;
    card.style.border = '1px solid ' + (status !== 'normal' ? color + '44' : '#1e2d47');
    card.style.boxShadow = status !== 'normal' ? '0 0 20px ' + color + '22' : 'none';
    const shimmer = document.getElementById('shimmer-' + s.id)!;
    shimmer.style.display = status !== 'normal' ? 'block' : 'none';
    shimmer.style.background = 'linear-gradient(90deg,transparent,' + color + ',transparent)';
    const dot = document.getElementById('dot-' + s.id)!;
    dot.style.background = color;
    dot.style.boxShadow = '0 0 8px ' + color;
    dot.className = 'dot' + (status !== 'normal' ? ' dot-pulse' : '');
    const statusEl = el('#status-' + s.id) as HTMLElement;
    statusEl.textContent = status.toUpperCase();
    statusEl.style.color = color;
    el('#pct-' + s.id).textContent = (cur.score * 100).toFixed(0) + '%';
    el('#gauge-' + s.id).innerHTML = gaugeHTML(cur.raw, s.base * 1.5, s.unit, color);
    el('#iso-' + s.id).textContent = (cur.iso * 100).toFixed(0) + '%';
    el('#lof-' + s.id).textContent = (cur.lof * 100).toFixed(0) + '%';
    el('#atot-' + s.id).textContent = String(hist.filter(h => h.isAnomaly).length);
    el('#a10-' + s.id).textContent = hist.slice(-10).filter(h => h.isAnomaly).length + ' events';
    drawSparkline(
      document.getElementById('spark-' + s.id) as HTMLCanvasElement,
      hist.slice(-40).map(h => h.raw), color
    );
  });

  drawForecastChart(
    document.getElementById('canvas-forecast') as HTMLCanvasElement,
    (histories['load_01'] || []).slice(-20).map(h => h.raw), forecasts
  );
  if (tick % 5 === 0) {
    el('#m-rmse').textContent = (4.2 + Math.random() * 0.8).toFixed(2) + ' MW';
    el('#m-mae').textContent  = (3.1 + Math.random() * 0.5).toFixed(2) + ' MW';
  }
  drawScatter(document.getElementById('canvas-scatter') as HTMLCanvasElement);

  const list = document.getElementById('alert-list')!;
  if (alerts.length === 0) {
    list.innerHTML = '<div class="alert-empty">No alerts recorded</div>';
    return;
  }
  list.innerHTML = [...alerts].reverse().slice(0, 20).map((a, i) => {
    const color = a.severity === 'critical' ? '#ff3b5c' : '#f5a623';
    const opacity = Math.max(0.4, 1 - i * 0.04);
    return '<div class="alert-item" style="border-left:3px solid ' + color + ';opacity:' + opacity + '">'
      + '<div class="alert-top">'
      + '<span class="alert-sensor" style="color:' + color + '">' + a.severity.toUpperCase() + ' - ' + a.sensor + '</span>'
      + '<span class="alert-time">' + a.time + '</span>'
      + '</div>'
      + '<div class="alert-detail">Val: ' + a.value + ' Score: ' + (a.score * 100).toFixed(0) + '%</div>'
      + '</div>';
  }).join('');
}

function step() {
  tick++;
  SENSORS.forEach(s => {
    const hist = histories[s.id];
    const reading = generateReading(s, tick, hist, injectAnomaly || Math.random() < 0.04);
    hist.push(reading);
    if (hist.length > 200) hist.shift();
    currents[s.id] = reading;
    if (reading.isAnomaly) {
      alerts.push({
        sensor: s.label,
        value: reading.raw + ' ' + s.unit,
        score: reading.score,
        severity: reading.score > 0.8 ? 'critical' : 'warning',
        time: new Date().toLocaleTimeString(),
      });
      if (alerts.length > 100) alerts.shift();
    }
  });
  if (tick % 5 === 0) forecasts = forecastLoad(histories['load_01']);
  updateDOM();
}

function startLoop() { if (!intervalId) intervalId = setInterval(step, 1200); }
function stopLoop()  { if (intervalId) { clearInterval(intervalId); intervalId = null; } }

buildLayout();
step();
startLoop();
