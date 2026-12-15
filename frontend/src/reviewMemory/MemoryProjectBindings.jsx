import { useEffect, useState } from 'react';
import { Alert, Button, Modal, Segmented, Space, Table, Typography } from 'antd';
import { listProjectBindings, mutateSource } from './api.js';
import { KIND_OPTIONS, labelFor, bindingEntryLabel, sourceUseProblem } from './model.js';

const { Text } = Typography;

export default function MemoryProjectBindings({ projectId, memoryEnabled, refresh, projectLabel, onOpen, onAdd, onSaved, onBusyChange }) {
  const [filters, setFilters] = useState({ state: 'ACTIVE', pageNo: 1, pageSize: 20 });
  const [page, setPage] = useState({ items: [], total: 0 });
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState(null);
  const [retry, setRetry] = useState(0);
  const [removing, setRemoving] = useState(false);
  useEffect(() => {
    onBusyChange(removing ? 'save' : null);
    return () => onBusyChange(null);
  }, [removing, onBusyChange]);

  function remove(row) {
    Modal.confirm({
      title: '仅从该项目移除？',
      content: '资料正文和其他项目关联保留，只影响该项目后续审查；历史任务不变。',
      okText: '确认移除', cancelText: '取消', okButtonProps: { danger: true },
      onOk: async () => {
        setRemoving(true);
        setError(null);
        try {
          await mutateSource(projectId, `sources/${row.sourceId}/binding`, 'PUT', {
            expectedSourceVersion: row.source.version,
            expectedBindingVersion: row.binding.version,
            state: 'DISABLED', targetType: row.binding.targetType, pathGlobs: row.binding.pathGlobs
          });
          onSaved();
        } catch (err) {
          setError(err.status === 409 ? `关联或资料已变化，请刷新后核对再操作：${err.message}` : err.message);
        } finally {
          setRemoving(false);
        }
      }
    });
  }
  useEffect(() => {
    const controller = new AbortController();
    setPage({ items: [], total: 0 });
    setLoading(true);
    setError(null);
    listProjectBindings(projectId, filters, controller.signal).then((data) => {
      if (controller.signal.aborted) return;
      const last = Math.max(1, Math.ceil(data.total / filters.pageSize));
      if (filters.pageNo > last) setFilters((current) => ({ ...current, pageNo: last }));
      else setPage(data);
    }).catch((err) => {
      if (!controller.signal.aborted) setError(err.message);
    }).finally(() => {
      if (!controller.signal.aborted) setLoading(false);
    });
    return () => controller.abort();
  }, [projectId, filters, refresh, retry]);

  return <>
    {memoryEnabled === false && <div className="memory-project-context">关联仍会保留，请在「项目配置」中开启记忆库。</div>}
    <div className="memory-project-toolbar">
      <Segmented aria-label="资料关系状态" value={filters.state} disabled={removing}
        options={[{ value: 'ACTIVE', label: '已关联' }, { value: 'DISABLED', label: '已移除' }]}
        onChange={(state) => setFilters((v) => ({ ...v, state, pageNo: 1 }))} />
      <Button type="primary" className="memory-project-add" disabled={removing} onClick={onAdd}>添加记忆资料</Button>
    </div>
    {error && <Alert type="error" title="项目关联操作未完成" description={error}
      action={<Button onClick={() => setRetry((v) => v + 1)}>重新读取</Button>} />}
    <Table rowKey="sourceId" className="memory-library-table memory-project-table" size="middle"
      loading={loading} dataSource={page.items} scroll={{ x: 794 }} columns={[
        { title: '资料名称', render: (_, row) => <>
          <Text strong>{row.source?.title || `缺失资料 #${row.sourceId}`}</Text>
          {row.source && <div className="memory-scope-path">{row.source.origin === 'FEEDBACK' ? '本项目案例 · 确认后自动关联'
            : row.source.projectId == null ? '公共资料' : projectLabel(row.source.projectId)}</div>}
        </> },
        { title: '类型', width: 104, render: (_, row) => row.source ? labelFor(KIND_OPTIONS, row.source.kind) : '—' },
        { title: '使用范围', width: 166, render: (_, row) => <>
          {bindingEntryLabel(row.binding)}
          <div className="memory-scope-path">{row.binding.pathGlobs.join('、') || '所有路径'}</div>
        </> },
        { title: '使用条件', width: 157, render: (_, row) => {
          if (row.binding.state !== 'ACTIVE') return '已移除';
          const problem = sourceUseProblem(row.source, projectId, row.hasActiveEntries);
          if (problem) return <Text type="warning">{problem}</Text>;
          if (row.binding.entryIds?.length === 0) return <Text type="warning">未选择章节</Text>;
          return memoryEnabled == null ? '记忆状态待确认' : memoryEnabled ? '按变更匹配' : '项目记忆已关闭';
        } },
        { title: '操作', width: 212, fixed: 'end', render: (_, row) => <Space size={0} wrap>
          <Button size="small" type="link" disabled={removing || !row.canReadSource || row.sourceMissing}
            onClick={() => onOpen({ mode: 'view', sourceId: row.sourceId })}>查看资料</Button>
          <Button size="small" type="link" disabled={removing || row.sourceMissing}
            onClick={() => onOpen({ mode: 'binding', source: row.source })}>
            {row.binding.state === 'ACTIVE' ? '调整范围' : '恢复关联'}
          </Button>
          {row.binding.state === 'ACTIVE' && <Button size="small" type="link" danger
            disabled={removing || row.sourceMissing} onClick={() => remove(row)}>移除</Button>}
        </Space> }
      ]}
      locale={{ emptyText: error ? '加载失败，请重试' : filters.state === 'ACTIVE' ? '暂未关联资料，点击「添加记忆资料」开始' : '暂无已移除的资料' }}
      pagination={{ current: filters.pageNo, pageSize: filters.pageSize, total: page.total, showSizeChanger: true,
        hideOnSinglePage: page.total <= 20, pageSizeOptions: [20, 50, 100], showTotal: (total) => `共 ${total} 份资料`,
        onChange: (pageNo, pageSize) => setFilters((v) => ({ ...v, pageNo, pageSize })) }} />
  </>;
}
