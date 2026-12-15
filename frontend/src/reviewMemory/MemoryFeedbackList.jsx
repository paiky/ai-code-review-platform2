import { useCallback, useEffect, useState } from 'react';
import { Alert, Button, Dropdown, Input, Modal, Pagination, Select, Space, Table, Tag, Typography } from 'antd';
import { EllipsisOutlined } from '@ant-design/icons';
import { assessFeedback, listGlobalMemoryFeedbacks, listMemoryFeedbacks, withdrawFeedback } from './api.js';
import { assessmentProgress, candidateStatus, FEEDBACK_STATUS_OPTIONS, isWritebackPending, memoryFeedbackState } from './feedbackModel.js';
import { labelFor } from './model.js';
import AssessmentDrawer from './AssessmentDrawer.jsx';

const assessmentSummary = {
  SCHEDULED: '待评估', QUEUED: '排队中', RUNNING: '评估中', CANDIDATE: '已生成候选',
  NO_CANDIDATE: '未生成候选', SKIPPED: '已跳过', FAILED: '评估失败'
};

export default function MemoryFeedbackList({ projectId, refresh, onOpen, globalView = false,
  projectOptions = [], projectLoading, onProjectSearch, projectLabel = (id) => `项目 #${id}` }) {
  const [draft, setDraft] = useState({ projectId: projectId || '', keyword: '', status: '' });
  const [filters, setFilters] = useState({ ...draft, pageNo: 1, pageSize: 20 });
  const [page, setPage] = useState({ items: [], total: 0 });
  const [loading, setLoading] = useState(globalView);
  const [error, setError] = useState(null);
  const [retry, setRetry] = useState(0);
  const [withdrawing, setWithdrawing] = useState(null);
  const [assessmentRow, setAssessmentRow] = useState(null);
  const updateAssessment = (id, fields) => setPage(current => ({ ...current,
    items: current.items.map(item => item.id === id ? { ...item, ...fields } : item) }));
  const assessmentDrawer = assessmentRow && <AssessmentDrawer key={assessmentRow.id} row={assessmentRow}
    onReassessed={fields => updateAssessment(assessmentRow.id, fields)}
    onOrganize={() => {
      setAssessmentRow(null);
      onOpen(assessmentRow.id, assessmentRow.projectId);
    }}
    onClose={() => setAssessmentRow(null)} />;
  const [submitting, setSubmitting] = useState(null);
  const loadPage = useCallback((signal) => globalView ? listGlobalMemoryFeedbacks(filters, signal)
    : listMemoryFeedbacks(projectId, { status: filters.status, pageNo: filters.pageNo, pageSize: filters.pageSize }, signal),
  [projectId, globalView, filters]);
  useEffect(() => {
    const controller = new AbortController();
    setPage({ items: [], total: 0 }); setLoading(true); setError(null);
    loadPage(controller.signal)
      .then((data) => { if (!controller.signal.aborted) setPage(data); })
      .catch((err) => { if (!controller.signal.aborted) setError(err.message); })
      .finally(() => { if (!controller.signal.aborted) setLoading(false); });
    return () => controller.abort();
  }, [loadPage, refresh, retry]);
  useEffect(() => {
    if (loading || submitting !== null) return undefined;
    const pending = page.items.filter(row => ['PENDING', 'VALID'].includes(row.status)
      && ['SCHEDULED', 'QUEUED', 'RUNNING'].includes(row.assessment?.state)
      && !['PUBLISHED', 'DELETED'].includes(row.sourceState));
    if (!pending.length) return undefined;
    const controller = new AbortController();
    const active = pending.some(row => row.assessment.state !== 'SCHEDULED');
    const timer = window.setTimeout(async () => {
      try {
        const data = await loadPage(controller.signal);
        if (!controller.signal.aborted) setPage(data);
      } catch (err) {
        if (!controller.signal.aborted) setError(err.message);
      }
    }, active ? 4000 : 60000);
    return () => { controller.abort(); window.clearTimeout(timer); };
  }, [page, loading, submitting, loadPage]);
  const filter = (patch) => setFilters((current) => ({ ...current, ...patch, pageNo: 1 }));
  const reload = () => setRetry((value) => value + 1);
  const evaluate = async (row) => {
    setSubmitting(row.id);
    setError(null);
    try {
      const assessment = await assessFeedback(row.projectId, row.id);
      updateAssessment(row.id, { assessment });
    } catch (err) { setError(err.message); }
    finally { setSubmitting(null); }
  };
  const assessmentAction = (row) => {
    if (row.feedbackType !== 'FALSE_POSITIVE' || !['PENDING', 'VALID'].includes(row.status)) return null;
    const state = row.assessment?.state;
    const canTrigger = !['PUBLISHED', 'DELETED'].includes(row.sourceState) && !isWritebackPending(row.writebackState)
      && (!state || ['FAILED', 'SCHEDULED'].includes(state));
    return <Space size={4} wrap>
      {state && <Button type="link" size="small" onClick={() => setAssessmentRow(row)}>
        {globalView ? assessmentSummary[state] || state
          : state === 'CANDIDATE' ? `评估完成 · ${candidateStatus(row)}` : assessmentProgress(row.assessment)}
      </Button>}
      {canTrigger && <Button size="small" type="link" disabled={submitting !== null} loading={submitting === row.id}
        onClick={() => evaluate(row)}>立即评估</Button>}
    </Space>;
  };
  const withdraw = (row) => Modal.confirm({
    title: '撤回此误报标记？',
    content: `反馈 #${row.id} 将变为已撤回 / 忽略，同源案例会停用，在途旧回写会取消；不修改原 AI 结论或历史审查背景。`,
    okText: '确认撤回', cancelText: '取消', okButtonProps: { danger: true },
    onOk: async () => {
      setWithdrawing(row.id); setError(null);
      try { await withdrawFeedback(row.id); setRetry((value) => value + 1); }
      catch (err) { setError(err.message); }
      finally { setWithdrawing(null); }
    }
  });
  const statusFilter = <Select aria-label="反馈状态筛选" allowClear placeholder="全部反馈状态" options={FEEDBACK_STATUS_OPTIONS}
    value={filters.status || undefined} onChange={(status) => filter({ status: status || '' })} />;
  const emptyText = error ? '加载失败，请重试' : filters.status || filters.keyword || (globalView && filters.projectId)
    ? '没有符合筛选条件的反馈' : '暂无反馈';
  const pagination = { current: filters.pageNo, pageSize: filters.pageSize, total: page.total,
    pageSizeOptions: [20, 50, 100],
    onChange: (pageNo, pageSize) => setFilters((current) => ({ ...current, pageNo, pageSize })) };
  const loadError = error && <Alert type="error" title={`反馈加载失败：${error}`} action={<Button onClick={reload}>重试</Button>} />;

  if (globalView) return (
    <>
      {assessmentDrawer}
      <form className="memory-marking-query" onSubmit={event => {
        event.preventDefault();
        filter({ ...draft, keyword: draft.keyword.trim() });
      }}>
        <label>关键词<Input aria-label="反馈关键词" placeholder="搜索原结论或误判原因" maxLength={128}
          value={draft.keyword} onChange={event => setDraft({ ...draft, keyword: event.target.value })} /></label>
        <label>项目<Select aria-label="反馈项目筛选" allowClear placeholder="全部项目" value={draft.projectId || undefined}
          showSearch={{ filterOption: false, onSearch: onProjectSearch }} loading={projectLoading}
          options={draft.projectId && !projectOptions.some(item => item.value === draft.projectId)
            ? [{ value: draft.projectId, label: projectLabel(draft.projectId) }, ...projectOptions] : projectOptions}
          onChange={value => setDraft({ ...draft, projectId: value || '' })} /></label>
        <label>反馈状态<Select aria-label="反馈状态筛选" allowClear placeholder="全部反馈状态" options={FEEDBACK_STATUS_OPTIONS}
          value={draft.status || undefined} onChange={value => setDraft({ ...draft, status: value || '' })} /></label>
        <Button type="primary" htmlType="submit">搜索</Button>
      </form>
      {loadError}
      <Table rowKey="id" size="small" loading={loading} dataSource={page.items} pagination={false}
        scroll={{ x: 950 }} locale={{ emptyText }} columns={[
          { title: '原审查结论', dataIndex: 'riskTitle', width: '36%', render: (value) =>
            <Typography.Text strong>{value || '未命名问题'}</Typography.Text> },
          { title: '项目 / 任务', dataIndex: 'projectId', width: '23%', render: (id, row) =>
            <Space wrap>{projectLabel(String(id))}
              <a href={`/tasks/${row.taskId}`} target="_blank" rel="noreferrer">任务 #{row.taskId}</a>
            </Space> },
          { title: '反馈类型', dataIndex: 'feedbackType', render: value =>
            <Tag>{{ LEVEL_TOO_HIGH: '评级过高', FALSE_POSITIVE: '误报', USEFUL: '有帮助', DUPLICATE: '重复' }[value] || value}</Tag> },
          { title: '案例整理方式', render: (_, row) => row.assessment?.state === 'CANDIDATE' ? '模型生成' : row.memorySourceId ? '人工整理' : '未整理' },
          { title: '模型评估', render: (_, row) => assessmentAction(row) },
          { title: '反馈状态', render: (_, row) => {
            const state = labelFor(FEEDBACK_STATUS_OPTIONS, row.status);
            const memory = memoryFeedbackState(row);
            return <Space size={4} wrap><Tag color={row.status === 'PENDING' ? 'gold' : undefined}>{state}</Tag>
              {row.feedbackType !== 'LEVEL_TOO_HIGH' && memory !== '尚未沉淀' && memory !== state && <Tag>{memory}</Tag>}
            </Space>;
          } },
          { title: '操作', width: 155, render: (_, row) => {
            const falsePositive = row.feedbackType === 'FALSE_POSITIVE';
            const canOrganize = falsePositive && ['PENDING', 'VALID'].includes(row.status) && !row.memorySourceId && !isWritebackPending(row.writebackState);
            return <Space size={4}>
              <Button type="link" size="small" onClick={() => onOpen(row.id, row.projectId)}>
                {canOrganize ? '整理案例' : falsePositive && row.memorySourceId ? '查看案例' : '查看反馈'}
              </Button>
              {falsePositive && !['IGNORED', 'CONVERTED'].includes(row.status) && <Dropdown trigger={['click']}
                menu={{ items: [{ key: 'withdraw', label: '撤回误报', danger: true, disabled: withdrawing !== null }], onClick: () => withdraw(row) }}>
                <Button size="small" aria-label={`反馈 #${row.id} 的更多操作`} icon={<EllipsisOutlined />} />
              </Dropdown>}
            </Space>;
          } }
        ]} />
      {page.total > 0 && <div className="memory-feedback-footer">
        <Typography.Text type="secondary">共 {page.total} 条反馈</Typography.Text>
        {page.total > 20 && <Pagination {...pagination} size="small" showSizeChanger />}
      </div>}
    </>
  );

  return (
    <>
      {assessmentDrawer}
      <Typography.Text strong>本项目人工误报反馈</Typography.Text>
      <Typography.Paragraph type="secondary">保存误报标记不会自动加入记忆库；已沉淀、已撤回及失败记录均保留。</Typography.Paragraph>
      <div className="memory-toolbar memory-top-space">
        {statusFilter}
        <Button aria-label="刷新反馈" onClick={reload} loading={loading}>刷新反馈</Button>
      </div>
      {loadError}
      <Table rowKey="id" dataSource={page.items} loading={loading} scroll={{ x: 1000 }}
        locale={{ emptyText }}
        columns={[
          { title: '原结论', dataIndex: 'riskTitle', width: 260, render: (value, row) => <><Typography.Text>{value || '未命名问题'}</Typography.Text><div>反馈 #{row.id}</div></> },
          { title: '人工说明 / 证据', dataIndex: 'reasonText', width: 260, render: (value) => <div className="memory-feedback-summary">{value || '尚未填写，整理案例时需补充证据'}</div> },
          { title: '反馈状态', dataIndex: 'status', width: 150, render: (value) => <Tag>{labelFor(FEEDBACK_STATUS_OPTIONS, value)}</Tag> },
          { title: '记忆状态', width: 170, render: (_, row) => <Tag>{memoryFeedbackState(row)}</Tag> },
          { title: '模型评估', render: (_, row) => assessmentAction(row) },
          { title: '操作', width: 220, render: (_, row) => <Space wrap>
            <Button onClick={() => onOpen(row.id, row.projectId)}>{row.memorySourceId ? '查看案例 / 反馈' : '整理 / 查看反馈'}</Button>
            <a href={`/tasks/${row.taskId}`} target="_blank" rel="noreferrer">任务 #{row.taskId}</a>
          </Space> }
        ]}
        pagination={{ ...pagination, showSizeChanger: true, showTotal: (total) => `共 ${total} 条反馈` }} />
    </>
  );
}
