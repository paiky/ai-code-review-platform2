import { useEffect, useState } from 'react';
import { Alert, Button, Drawer, Empty, Input, Tag, Timeline, Typography } from 'antd';
import { ArrowRightOutlined, CheckCircleOutlined, ClockCircleOutlined } from '@ant-design/icons';
import { getMemoryFeedback, reassessFeedback } from './api.js';
import { assessmentLabels, assessmentProgress, assessmentTime, candidateStatus, CASE_FIELDS, isWritebackPending } from './feedbackModel.js';

function assessmentTimeline(events) {
  const start = events.findLastIndex(event => event.stage === 'QUEUED');
  const claim = events.findLastIndex(event => event.stage === 'CLAIMED');
  const current = [];
  const history = [];
  events.forEach((event, index) => {
    if (index === start || index >= Math.max(start, claim)) current.push(event);
    else history.push(event);
  });
  return { current, history };
}

function eventKey(event) {
  return [event.at, event.stage, event.attempt].join('-');
}

export function CandidateFields({ value }) {
  return <dl className="memory-candidate-fields">{CASE_FIELDS.map(([key, label]) => (
    <div key={key} className={key === 'correctApproach' ? 'memory-candidate-method' : undefined}>
      <dt>{label}</dt><dd>{value?.[key]?.trim() || '未提供'}</dd>
    </div>
  ))}</dl>;
}

export default function AssessmentDrawer({ row, onClose, onReassessed, onOrganize }) {
  const [detail, setDetail] = useState(row);
  const [error, setError] = useState('');
  const [retry, setRetry] = useState(0);
  const [supplement, setSupplement] = useState('');
  const [saving, setSaving] = useState(false);
  const [saveError, setSaveError] = useState('');
  useEffect(() => {
    const controller = new AbortController();
    let timer;
    const refresh = async () => {
      try {
        const data = await getMemoryFeedback(row.projectId, row.id, controller.signal);
        if (controller.signal.aborted) return;
        setDetail(data);
        setError('');
        const state = data.assessment?.state;
        if (['VALID', 'PENDING'].includes(data.status) && (['SCHEDULED', 'QUEUED', 'RUNNING'].includes(state)
          || (state === 'CANDIDATE' && isWritebackPending(data.writebackState)))) {
          timer = window.setTimeout(refresh, state === 'SCHEDULED' ? 30000 : 3000);
        }
      } catch (err) {
        if (!controller.signal.aborted) setError(err.message);
      }
    };
    refresh();
    return () => { controller.abort(); window.clearTimeout(timer); };
  }, [row.id, row.projectId, retry]);

  const info = detail.assessment;
  const candidate = info?.state === 'CANDIDATE';
  const canEdit = !error && detail.findingAvailable && detail.feedbackDigest
    && detail.feedbackType === 'FALSE_POSITIVE' && ['VALID', 'PENDING'].includes(detail.status)
    && !['PUBLISHED', 'DELETED'].includes(detail.sourceState) && !isWritebackPending(detail.writebackState);
  const canSupplement = info?.state === 'NO_CANDIDATE' && canEdit;
  const remaining = 4000 - (detail.reasonText ? detail.reasonText.length + 1 : 0);
  const reassess = async () => {
    setSaving(true);
    setSaveError('');
    try {
      const text = supplement.trim();
      const assessment = await reassessFeedback(detail.projectId, detail.id, detail.feedbackDigest, text);
      const reasonText = detail.reasonText ? `${detail.reasonText}\n${text}` : text;
      setDetail({ ...detail, reasonText, assessment });
      onReassessed({ assessment, reasonText });
      setSupplement('');
      setRetry(value => value + 1);
    } catch (err) {
      setSaveError(err.message);
    } finally { setSaving(false); }
  };
  const { current, history } = assessmentTimeline(info?.events || []);
  const attempts = history.filter(event => event.stage === 'CLAIMED').length;
  const lastError = history.findLast(event => event.error);
  const last = current.at(-1);
  const duration = current[0]?.stage === 'QUEUED' && last?.stage === 'CANDIDATE'
    ? Math.round((Date.parse(last.at) - Date.parse(current[0].at)) / 1000) : null;
  const snapshot = detail.itemSnapshot;
  const status = candidate && candidateStatus(detail);
  return <Drawer open title="模型评估详情" size={candidate ? 'min(1160px, 100vw)' : 'min(640px, 100vw)'}
    onClose={saving ? undefined : onClose} footer={candidate && <div className="memory-assessment-actions">
      <Button onClick={onClose}>关闭</Button>
      {canEdit && <Button type="primary" onClick={onOrganize}>{detail.memorySourceId ? '整理案例' : '去确认案例'} <ArrowRightOutlined /></Button>}
    </div>}>
    <div className={candidate ? 'memory-assessment-compare' : undefined}>
    {candidate && <details className="memory-assessment-original" open={window.matchMedia('(min-width: 1000px)').matches}>
      <summary>原反馈依据</summary>
      <h3>原审查结论</h3>
      <p>{snapshot?.body || detail.riskTitle}</p>
      {snapshot?.filePath && <Typography.Text type="secondary">{snapshot.filePath}{snapshot.startLine && `:${snapshot.startLine}`}</Typography.Text>}
      <h3>误报说明</h3>
      <p>{detail.reasonText || '未填写说明'}</p>
    </details>}
    <div className="memory-assessment-result">
    <Typography.Title level={4}>{detail.riskTitle || '未命名问题'}</Typography.Title>
    <Typography.Paragraph type="secondary">反馈 #{detail.id} · <a href={`/tasks/${detail.taskId}`}>任务 #{detail.taskId}</a>
      {candidate && last?.stage === 'CANDIDATE' && ` · ${assessmentTime(last.at)}`}</Typography.Paragraph>
    {error && <Alert type="warning" title={error} action={<Button onClick={() => setRetry(value => value + 1)}>重新加载</Button>} />}
    {info && <>
      {candidate ? <>
        <section className="memory-assessment-verdict">
          <div><strong><CheckCircleOutlined /> {assessmentLabels.CANDIDATE}</strong>
            <Tag color={status === '待人工确认' ? 'gold' : undefined}>{status}</Tag></div>
          {info.result?.reason && <p><b>评估依据：</b>{info.result.reason}</p>}
        </section>
        <div className="memory-candidate-heading"><h3>候选案例</h3><Typography.Text type="secondary">模型生成</Typography.Text></div>
        <CandidateFields value={info.result} />
      </> : <>
        <Tag>{assessmentProgress(info)}</Tag>
        {info.result?.reason && <Typography.Paragraph className="memory-top-space">评估依据 · {info.result.reason}</Typography.Paragraph>}
      </>}
      {canSupplement && <section className="memory-assessment-supplement">
        {detail.reasonText && <Typography.Paragraph ellipsis={{ rows: 3, expandable: true, symbol: '展开' }}>
          原说明 · {detail.reasonText}
        </Typography.Paragraph>}
        {remaining > 0 ? <>
          <label htmlFor="assessment-supplement">补充误报依据</label>
          <Input.TextArea id="assessment-supplement" value={supplement} disabled={saving} maxLength={remaining}
            autoSize={{ minRows: 3, maxRows: 6 }} placeholder="例如：适用的业务约定、代码位置或能反驳原结论的事实"
            onChange={event => setSupplement(event.target.value)} />
          <Button type="primary" loading={saving} disabled={!supplement.trim()} onClick={reassess}>保存并重新评估</Button>
          {saveError && <Alert type="error" title={saveError} action={<Button onClick={() => {
            setSaveError(''); setRetry(value => value + 1);
          }}>刷新反馈</Button>} />}
        </> : <Typography.Text type="secondary">说明已达长度上限，请在原任务中修改。</Typography.Text>}
      </section>}
      {info.error && <Alert type="warning" title={info.error} />}
      <details className="memory-assessment-trace" open={!candidate}>
      <summary><ClockCircleOutlined /> 评估时间线
        {candidate && <Typography.Text type="secondary">{info.attempt > 0 && `第 ${info.attempt} 次完成`}
          {Number.isFinite(duration) && duration >= 0 && ` · 耗时 ${duration} 秒`}</Typography.Text>}
      </summary>
      {info.workerId && !current.some(event => event.workerId) && <Typography.Paragraph>领取 worker · {info.workerId} · {assessmentTime(info.claimedAt)}</Typography.Paragraph>}
      {current.length ? <Timeline className="memory-assessment-timeline" items={current.map((event, index) => ({
        key: eventKey(event),
        color: event.error ? 'red' : ['CANDIDATE', 'NO_CANDIDATE'].includes(event.stage) ? 'green' : 'blue',
        content: <div key={eventKey(event)} className="memory-assessment-step" style={{ '--step': index }}>
          <strong>{assessmentLabels[event.stage] || event.stage}</strong>
          <div><Typography.Text type="secondary">{assessmentTime(event.at)}{event.stage === 'CLAIMED' && event.attempt > 0 && ` · 第 ${event.attempt} 次`}{event.workerId && ` · ${event.workerId}`}</Typography.Text></div>
          {event.error && event.error !== info.error && <div>{event.error}</div>}
        </div>
      }))} /> : <Empty description="暂无阶段事件" />}
      {history.length > 0 && <details className="memory-assessment-history">
        <summary>历史记录{attempts > 0 && ` · ${attempts} 次领取`}{lastError && ` · ${lastError.error}`}</summary>
        <ol>{history.map(event => <li key={eventKey(event)}>
          {assessmentTime(event.at)} · {assessmentLabels[event.stage] || event.stage}
          {event.workerId && ` · ${event.workerId}`}{event.error && ` · ${event.error}`}
        </li>)}</ol>
      </details>}
      </details>
    </>}
    </div>
    </div>
  </Drawer>;
}
