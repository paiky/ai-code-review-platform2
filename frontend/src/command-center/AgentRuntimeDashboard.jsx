import { Link } from 'react-router-dom';
import { reviewTaskTarget, stageLabel } from './commandCenterPresentation.js';
import { presentSnapshotResource } from './commandCenterResourceState.js';
import { useCommandCenterSnapshots } from './useCommandCenterSnapshots.js';
import { PoolResourceMeter, ResourceTrend, ResourceValue, sampleTime } from './WorkerResources.jsx';
import './agentRuntimeDashboard.css';

const workerStates = { IDLE: '空闲', BUSY: '忙碌', DRAINING: '正在退出' };
const alertTypes = {
  JOB_FAILED: '调度任务失败', AGENT_RUN_FAILED: 'Agent 执行失败',
  NOTIFICATION_FAILED: '通知失败', FALLBACK: '已降级至 Standard',
  CRITICAL_FINDING: '严重风险发现', LEASE_EXPIRED: '任务租约过期', WORKER_DRAINING: 'Worker 正在退出'
};
const clock = new Intl.DateTimeFormat('zh-CN', {
  timeZone: 'Asia/Shanghai', month: '2-digit', day: '2-digit',
  hour: '2-digit', minute: '2-digit', second: '2-digit', hour12: false
});

function Time({ value }) {
  return value ? <time dateTime={value}>{clock.format(new Date(value))}</time> : '—';
}

function duration(seconds) {
  if (seconds == null) return '—';
  if (seconds < 60) return `${seconds} 秒`;
  return `${Math.floor(seconds / 60)} 分 ${seconds % 60} 秒`;
}

function TaskLink({ item }) {
  const target = reviewTaskTarget(item);
  return target ? <Link to={target}>{item.projectName} · #{item.taskId}</Link> : '任务标识不可用';
}

function WorkerPool({ pool }) {
  const sweep = pool?.onlineCount ? 270 * Math.min(1, pool.busyCount / pool.onlineCount) : 0;
  const samples = (pool?.workers ?? []).filter(worker => worker.online && worker.resourceSample).map(worker => worker.resourceSample);
  return (
    <section className="agent-runtime-panel agent-runtime-pool">
      <header><h2>Worker 运行池</h2><small>当前部署</small></header>
      <div className="agent-runtime-capacity">
        <div className="agent-runtime-dial" style={{ '--sweep': `${sweep}deg` }}>
          <strong>{pool?.busyCount ?? '—'} / {pool?.onlineCount ?? '—'}</strong>
          <small>忙碌 / 在线</small>
        </div>
        <div className="agent-runtime-resources">
          <PoolResourceMeter samples={samples} />
          <PoolResourceMeter samples={samples} memory />
        </div>
      </div>
      <footer><small>{pool ? `资源样本覆盖 ${samples.length} / ${pool.onlineCount} 个在线 Worker` : '等待 Worker 快照'}</small>
        {samples.length > 0 && <small>最近采样 {sampleTime(Math.max(...samples.map(sample => Date.parse(sample.sampledAt))))}</small>}
      </footer>
    </section>
  );
}

function groupsForWorker(worker, item) {
  return item?.workerId === worker.workerId && worker.activeRunId && worker.activeRunId === item.runId
    ? item.groupProgressSummary : null;
}

function GroupProgress({ summary }) {
  if (!summary) return '暂无分组记录';
  const counts = summary.statusCounts;
  const total = Object.values(counts).reduce((sum, count) => sum + count, summary.omittedCount);
  return <><b>{counts.RUNNING ?? 0} 组执行中</b><small>共 {total} 组 · 待审 {counts.QUEUED ?? 0}</small>
    <small>成功 {counts.SUCCESS ?? 0} · 失败 {counts.FAILED ?? 0}</small>
    <small>跳过 {counts.SKIPPED ?? 0} · 取消 {counts.CANCELLED ?? 0}</small>
    {summary.omittedCount > 0 && <small>{summary.omittedCount} 组状态未知</small>}</>;
}

function WorkerSchedule({ pool, queue, lane, limit }) {
  const workers = pool?.workers ?? [];
  const online = workers.filter(worker => worker.online);
  const byJob = new Map(lane?.runningItems.map(item => [item.jobId, item]));
  const next = lane?.nextQueued;
  return (
    <section className="agent-runtime-panel">
      <header><h2>Worker 调度实况</h2><small>每个 Worker 同时领取 1 个 Job</small></header>
      <table className="agent-runtime-workers">
        <thead><tr>{['Worker / 心跳', '状态', '当前任务 / 阶段', '审查组进度', 'CPU 使用率', '内存使用率'].map(label => <th scope="col" key={label}>{label}</th>)}</tr></thead>
        <tbody>{online.map(worker => {
          const item = byJob.get(worker.activeJobId);
          const matched = item && (!item.workerId || item.workerId === worker.workerId);
          const samples = worker.resourceSample ? [worker.resourceSample] : [];
          return (
            <tr key={worker.workerId}>
              <td data-label="Worker / 心跳"><b>{worker.workerId}</b><small><Time value={worker.lastHeartbeatAt} /></small></td>
              <td data-label="状态"><span className={'agent-runtime-state is-' + worker.state}>{workerStates[worker.state]}</span></td>
              <td data-label="当前任务 / 阶段">{matched
                ? <><TaskLink item={item} /><small>{stageLabel(item.stage)} · {duration(item.durationSeconds)}</small></>
                : worker.activeJobId ? `Job #${worker.activeJobId} · 暂无任务明细`
                  : worker.state === 'IDLE' ? '等待领取' : '暂无任务明细'}</td>
              <td data-label="审查组进度">{worker.state === 'IDLE' && !worker.activeJobId ? '—' : <GroupProgress summary={groupsForWorker(worker, item)} />}</td>
              <td data-label="CPU 使用率" title={samples.length ? sampleTime(samples[0].sampledAt) : undefined}><ResourceValue samples={samples} /></td>
              <td data-label="内存使用率" title={samples.length ? sampleTime(samples[0].sampledAt) : undefined}><ResourceValue samples={samples} memory /></td>
            </tr>
          );
        })}</tbody>
      </table>
      {!online.length && <p className="agent-runtime-empty">{pool ? '快照中暂无在线 Worker' : '等待 Worker 快照'}</p>}
      {lane?.runningItemsTruncated && <p className="agent-runtime-note">运行项仅返回 {lane.runningItems.length} / {lane.runningCount} 条，部分任务明细不可见。</p>}
      {limit > 0 && workers.length >= limit && <p className="agent-runtime-note">Worker 登记已达快照上限 {limit} 条，数量按本次可见记录统计。</p>}
      <div className="agent-runtime-queue"><b>下一待领取</b><span>{next ? <TaskLink item={next} /> : queue?.queued === 0 ? '无人等待' : '暂无队首明细'}</span>
        {next?.queuedAt && <small><Time value={next.queuedAt} /> 入队</small>}
      </div>
    </section>
  );
}

function RuntimeAlerts({ snapshot }) {
  const records = snapshot?.observed.alerts ? snapshot.alerts : null;
  const alerts = records?.filter(alert => alert.type !== 'WORKER_OFFLINE');
  const limit = snapshot?.coverage.limits.alertLimit;
  return (
    <section className="agent-runtime-panel agent-runtime-alerts">
      <header><h2>最近运行告警</h2><small>全平台{alerts && ` · ${alerts.length} 条`}</small></header>
      {alerts?.length ? <ul>{alerts.map(alert => (
        <li key={alert.id}>
          <b>{alertTypes[alert.type] || alert.type}</b>
          <small><Time value={alert.occurredAt} /></small>
          {alert.taskId > 0 && alert.navigationTarget === `/tasks/${alert.taskId}` &&
            <Link to={alert.navigationTarget}>{alert.projectName || '任务'} · #{alert.taskId}</Link>}
          {alert.type === 'WORKER_DRAINING' && <small>{alert.id.replace(/^WORKER_DRAINING:/, '')}</small>}
        </li>
      ))}</ul> : <p className="agent-runtime-empty">{alerts ? '当前快照暂无运行告警' : '等待告警快照'}</p>}
      {limit > 0 && records?.length >= limit && <p className="agent-runtime-note">从最近 {limit} 条记录中筛选运行告警。</p>}
    </section>
  );
}

export default function AgentRuntimeDashboard() {
  const { runtime, runtimeLoading, runtimeError, reloadRuntime } = useCommandCenterSnapshots({ runtimeOnly: true });
  const resource = presentSnapshotResource({ data: runtime, loading: runtimeLoading, error: runtimeError });
  const snapshot = resource.available && resource.schemaCompatible ? runtime : null;
  const pool = snapshot?.observed.workerPool ? snapshot.agent.workerPool : null;
  const queue = snapshot?.observed.queueMetrics ? snapshot.agent.queueMetrics : null;
  const lane = snapshot?.reviewLanes.agent;
  const runningGroups = lane?.runningItems.map(item => {
    const worker = pool?.workers.find(node => node.online && node.activeJobId === item.jobId && node.workerId === item.workerId);
    return worker ? groupsForWorker(worker, item) : null;
  }) ?? [];
  const complete = queue && lane && !lane.runningItemsTruncated && lane.runningCount === queue.running && runningGroups.length === queue.running
    && runningGroups.every(summary => summary && summary.omittedCount === 0);
  const metrics = [
    ['在线 Worker', pool?.onlineCount], ['执行中 Job', queue?.running], ['待领取 Job', queue?.queued],
    ['最长排队', queue?.queued === 0 ? '无人等待' : duration(queue?.oldestQueuedSeconds)],
    ['执行中的审查组', complete ? runningGroups.reduce((sum, summary) => sum + (summary.statusCounts.RUNNING ?? 0), 0)
      : runningGroups.some(Boolean) || lane?.runningItemsTruncated ? '部分记录缺失' : '暂无分组记录']
  ];
  return (
    <main className="agent-dashboard">
      <div className="agent-runtime-title">
        <h1>Agent 运行总览</h1>
        <small>快照 <Time value={resource.generatedAt} /> UTC+8</small>
      </div>
      {runtimeError && <div className="agent-runtime-notice" role="alert">
        <span>{snapshot ? '刷新失败，显示上次成功快照。' : '运行快照加载失败。'} {runtimeError}</span>
        <button type="button" disabled={runtimeLoading} onClick={reloadRuntime}>重新加载</button>
      </div>}
      {!runtimeError && !snapshot && <p className="agent-runtime-notice" role="status">{runtimeLoading ? '正在读取运行快照…' : resource.available ? '当前 Runtime 版本暂不支持。' : '等待有效的运行快照。'}</p>}
      {snapshot?.freshness === 'STALE' && <p className="agent-runtime-notice">运行快照已过期，请参考快照时间。</p>}
      {snapshot?.coverage.truncated && <p className="agent-runtime-notice">本次快照部分截断，明细仅展示已返回的记录。</p>}
      <dl className="agent-runtime-kpis">{metrics.map(([label, value]) => <div key={label}><dt>{label}</dt><dd className={typeof value === 'string' ? 'agent-runtime-text-value' : ''}>{value ?? '—'}</dd></div>)}</dl>
      <div className="agent-runtime-mid">
        <WorkerPool pool={pool} />
        <ResourceTrend pool={pool} />
      </div>
      <div className="agent-runtime-lower">
        <WorkerSchedule pool={pool} queue={queue} lane={snapshot?.reviewLanes.agent} limit={snapshot?.coverage.limits.workerLimit} />
        <RuntimeAlerts snapshot={snapshot} />
      </div>
    </main>
  );
}
