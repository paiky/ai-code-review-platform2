import { useState } from 'react';

const GiB = 1024 ** 3;
const timeLabel = new Intl.DateTimeFormat('zh-CN', { hour: '2-digit', minute: '2-digit', second: '2-digit', timeZone: 'Asia/Shanghai', hour12: false });

function amount(value) {
  return value > 0 && value < 0.01 ? value.toPrecision(2) : value.toFixed(2);
}

function resourceUsage(samples, memory) {
  const used = memory ? 'memoryBytes' : 'cpuCores';
  const quota = memory ? 'memoryLimitBytes' : 'cpuQuotaCores';
  const scale = memory ? GiB : 1;
  const unit = memory ? 'GiB' : '核';
  const total = samples.reduce((sum, sample) => sum + sample[used], 0) / scale;
  const limited = samples.every(sample => Number.isFinite(sample[quota]) && sample[quota] > 0);
  const capacity = limited ? samples.reduce((sum, sample) => sum + sample[quota], 0) / scale : null;
  return { total: amount(total), unit, capacity: limited ? Number(amount(capacity)) : null,
    percent: limited ? 100 * total / capacity : null };
}

export function ResourceValue({ samples, memory = false }) {
  if (!samples.length) return '暂无采样';
  const { total, unit, capacity, percent } = resourceUsage(samples, memory);
  return <>
    <strong>{percent === null ? `${total} ${unit}` : `${percent.toFixed(1)}%`}</strong>
    <small>{capacity === null ? '配额未知' : `${total} / ${capacity} ${unit}`}</small>
  </>;
}

export function PoolResourceMeter({ samples, memory = false }) {
  const usage = samples.length ? resourceUsage(samples, memory) : null;
  const percent = usage?.percent;
  return <div className={'agent-runtime-meter' + (memory ? ' is-memory' : '')}>
    <header><small>Worker {memory ? '内存' : 'CPU'}</small>
      <strong>{percent != null ? `${percent.toFixed(1)}%` : usage ? `${usage.total} ${usage.unit}` : '—'}</strong>
    </header>
    <div className="agent-runtime-meter-track" aria-hidden="true">
      {percent != null && <i style={{ width: Math.min(100, percent) + '%' }} />}
    </div>
    <small>{!usage ? '暂无采样' : percent === null ? '配额未知'
      : `${usage.total} ${usage.unit} / ${usage.capacity} ${usage.unit}${memory ? ' 限额' : '配额'}`}</small>
  </div>;
}

export function sampleTime(value) {
  return timeLabel.format(new Date(value));
}

function TrendSeries({ points, memory }) {
  const [inspectedAt, setInspectedAt] = useState(null);
  const label = memory ? '内存' : 'CPU';
  const unit = memory ? 'GiB' : '核';
  const values = points.map(point => {
    const value = memory ? point.memoryBytes : point.cpuCores;
    return point.sampledCount > 0 && point.sampledCount === point.onlineCount && Number.isFinite(value)
      ? value / (memory ? GiB : 1) : null;
  });
  const peak = Math.max(0, ...values.filter(value => value !== null));
  const magnitude = peak ? 10 ** Math.floor(Math.log10(peak)) : 0.01;
  const maximum = magnitude * ([1, 2, 5, 10].find(step => step * magnitude >= peak) ?? 10);
  const latest = values.findLastIndex(value => value !== null);
  const inspected = points.findIndex((point, i) => point.at === inspectedAt && values[i] !== null);
  const shown = inspected >= 0 ? inspected : latest;
  const times = points.map(point => Date.parse(point.at));
  const start = times[0], end = times.at(-1);
  const x = index => end === start ? 50 : 100 * (times[index] - start) / (end - start);
  const y = value => 100 * (1 - value / maximum);
  const path = values.map((value, index) => value === null ? ''
    : `${values[index - 1] == null ? 'M' : 'L'}${x(index)},${y(value)}`).join(' ');
  const timeTicks = start === end ? [start] : [start, (start + end) / 2, end];
  const pointLabel = i => `${sampleTime(points[i].at)} · ${amount(values[i])} ${unit}`;
  return <div className={'agent-runtime-series' + (memory ? ' is-memory' : '')}>
    <header><b>{label} <small>({unit})</small></b>
      <small>{shown < 0 ? '暂无有效样本' : <>{inspected >= 0 ? '选中样本' : '最近有效值'} <strong>{amount(values[shown])} {unit}</strong> · {sampleTime(points[shown].at)}</>}</small>
    </header>
    <div className="agent-runtime-chart">
      <div className="agent-runtime-y-axis" aria-hidden="true">
        {[maximum, maximum / 2, 0].map(value => <span key={value}>{Number(value.toPrecision(3))}</span>)}
      </div>
      <div className="agent-runtime-chart-area">
        <svg viewBox="0 0 100 100" preserveAspectRatio="none" role="img" aria-label={`${label}用量，纵轴 0 至 ${maximum} ${unit}`}>
          {[0, 50, 100].map(tick => <line key={tick} x1="0" x2="100" y1={tick} y2={tick} stroke="#d9dfe6" vectorEffect="non-scaling-stroke" />)}
          <path d={path} fill="none" stroke="currentColor" strokeWidth="1.6" vectorEffect="non-scaling-stroke" />
        </svg>
        {values.map((value, i) => value !== null && <button key={points[i].at} type="button"
          className="agent-runtime-sample" style={{ left: x(i) + '%', top: y(value) + '%' }}
          aria-label={label + ' ' + pointLabel(i)} title={pointLabel(i)}
          onMouseEnter={() => setInspectedAt(points[i].at)} onMouseLeave={() => setInspectedAt(null)}
          onFocus={() => setInspectedAt(points[i].at)} onBlur={() => setInspectedAt(null)}
          onClick={() => setInspectedAt(points[i].at)} />)}
      </div>
      <div className="agent-runtime-x-axis" aria-hidden="true">
        {timeTicks.map(time => <time key={time}>{sampleTime(time)}</time>)}
      </div>
    </div>
  </div>;
}

export function ResourceTrend({ pool }) {
  const points = pool?.resourceTrend ?? [];
  const hasCoverage = !pool?.resourceTrendBounded && points.some(point => point.sampledCount > 0 && point.sampledCount === point.onlineCount);
  const last = points.at(-1);
  return <section className="agent-runtime-panel agent-runtime-trend">
    <header><h2>Worker 资源趋势</h2><small>近 15 分钟 · 每分钟一点</small></header>
    {hasCoverage ? <>
      <div className="agent-runtime-series-grid"><TrendSeries points={points} /><TrendSeries points={points} memory /></div>
      <small>{sampleTime(points[0].at)} – {sampleTime(last.at)} · 末点覆盖 {last.sampledCount} / {last.onlineCount} · 缺测处断开</small>
    </> : <div className="agent-runtime-plot"><span>{pool?.resourceTrendBounded ? 'Worker 明细已截断，集群趋势暂不可用'
      : points.some(point => point.sampledCount > 0) ? '采样仅覆盖部分在线 Worker' : '暂无 CPU 与内存历史采样'}</span></div>}
  </section>;
}
