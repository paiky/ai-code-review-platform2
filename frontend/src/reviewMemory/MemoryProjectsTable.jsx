import { useEffect, useState } from 'react';
import { Alert, Button, Input, Select, Table, Tag, Tooltip, Typography } from 'antd';
import { SearchOutlined, UndoOutlined } from '@ant-design/icons';
import { listMemoryProjects } from './api.js';
import { bindingEntryLabel, sourceUseProblem } from './model.js';

const relations = { ACTIVE: '已关联', DISABLED: '已移除', UNBOUND: '未关联' };
const initialFilters = { keyword: '', memoryEnabled: undefined, hasBindings: undefined, relation: undefined, pageNo: 1, pageSize: 20 };

export default function MemoryProjectsTable({ source, refresh, onManage, onProjectsLoaded }) {
  const [filters, setFilters] = useState(initialFilters);
  const [search, setSearch] = useState('');
  const [page, setPage] = useState({ items: [], total: 0 });
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState(null);
  const sourceId = source?.id;
  const hasChapters = source?.entries.some((entry) => entry.state === 'ACTIVE');
  const change = (patch) => setFilters((current) => ({ ...current, pageNo: 1, ...patch }));
  const submit = () => change({ keyword: search.trim() });

  useEffect(() => {
    const controller = new AbortController();
    setLoading(true);
    setError(null);
    listMemoryProjects({ ...filters, sourceId }, controller.signal).then((data) => {
      if (controller.signal.aborted) return;
      const last = Math.max(1, Math.ceil(data.total / filters.pageSize));
      if (filters.pageNo > last) {
        setFilters((current) => ({ ...current, pageNo: last }));
        return;
      }
      setPage(data);
      onProjectsLoaded?.(data.items);
    }).catch((err) => {
      if (!controller.signal.aborted) {
        setError(err.message);
        setPage({ items: [], total: 0 });
      }
    }).finally(() => {
      if (!controller.signal.aborted) setLoading(false);
    });
    return () => controller.abort();
  }, [filters, sourceId, refresh, onProjectsLoaded]);

  const usageColumns = source ? [
    { title: '关联状态', width: 104, render: (_, row) => (
      <Tag color={row.binding?.state === 'ACTIVE' ? 'blue' : 'default'}>{relations[row.binding?.state || 'UNBOUND']}</Tag>
    ) },
    { title: '使用范围', width: 190, render: (_, { binding }) => binding ? <>
      {bindingEntryLabel(binding)}<div className="memory-scope-path">{binding.pathGlobs.join('、') || '所有路径'}</div>
    </> : '—' }
  ] : [
    { title: <Tooltip title="统计已关联的资料和案例，不代表本次审查实际加载的数量。">已关联总数</Tooltip>, dataIndex: 'activeBindingCount', width: 116, onCell: () => ({ 'data-label': '已关联' }) },
    { title: '团队规范', dataIndex: 'standardCount', width: 104, onCell: () => ({ 'data-label': '规范' }) },
    { title: '架构约定', dataIndex: 'architectureCount', width: 104, onCell: () => ({ 'data-label': '架构' }) },
    { title: '案例', dataIndex: 'caseCount', width: 84, onCell: () => ({ 'data-label': '案例' }) }
  ];

  function action(row) {
    const active = row.binding?.state === 'ACTIVE';
    const problem = source && !active && sourceUseProblem(source, row.projectId, hasChapters);
    if (problem) return <Typography.Text type="secondary">{problem}</Typography.Text>;
    const label = !source ? '管理资料' : active ? '管理范围' : row.binding ? '恢复关联' : '关联';
    return <Button type="link" size="small" disabled={loading} onClick={() => onManage(row)}>{label}</Button>;
  }

  return <div className="memory-project-list">
    <div className="memory-project-toolbar">
      <Input aria-label="搜索项目" allowClear prefix={<SearchOutlined />} placeholder="项目名称、仓库地址或编号"
        maxLength={128} value={search} onChange={(event) => setSearch(event.target.value)}
        onClear={() => change({ keyword: '' })} onPressEnter={submit} />
      <Select aria-label="项目记忆" placeholder="项目记忆" allowClear value={filters.memoryEnabled}
        options={[{ value: 'true', label: '记忆已开启' }, { value: 'false', label: '记忆已关闭' }]}
        onChange={(memoryEnabled) => change({ memoryEnabled })} />
      {source ? <Select aria-label="关联状态" placeholder="关联状态" allowClear value={filters.relation}
        options={Object.entries(relations).map(([value, label]) => ({ value, label }))}
        onChange={(relation) => change({ relation })} />
        : <Select aria-label="资料关联" placeholder="资料关联" allowClear value={filters.hasBindings}
          options={[{ value: 'true', label: '有关联' }, { value: 'false', label: '无关联' }]}
          onChange={(hasBindings) => change({ hasBindings })} />}
      <Button type="primary" icon={<SearchOutlined />} onClick={submit} loading={loading}>搜索</Button>
      <Button type="link" icon={<UndoOutlined />} disabled={!search && !filters.keyword && !filters.memoryEnabled && !filters.relation && !filters.hasBindings}
        onClick={() => { setSearch(''); setFilters({ ...initialFilters, pageSize: filters.pageSize }); }}>重置</Button>
    </div>
    {error && <Alert type="error" title="项目列表加载失败" description={error}
      action={<Button onClick={() => change({ pageNo: filters.pageNo })}>重试</Button>} />}
    <Table rowKey="projectId" size="middle" className="memory-library-table memory-project-table"
      dataSource={page.items} loading={loading} scroll={{ x: source ? 720 : 844 }}
      columns={[
        { title: '项目名称', render: (_, row) => <><Typography.Text strong>{row.projectName}</Typography.Text>
          {row.projectStatus !== 'ENABLED' && <Tag>已停用</Tag>}</> },
        { title: '项目记忆', width: 106, onCell: () => ({ 'data-label': '记忆' }), render: (_, row) => row.memoryEnabled == null ? '待确认' :
          <Tag color={row.memoryEnabled ? 'green' : 'default'}>{row.memoryEnabled ? '已开启' : '已关闭'}</Tag> },
        ...usageColumns,
        { title: '操作', width: source ? 142 : 112, fixed: 'end', render: (_, row) => action(row) }
      ]}
      locale={{ emptyText: error ? '加载失败，请重试' : '暂无符合条件的项目' }}
      pagination={{ current: filters.pageNo, pageSize: filters.pageSize, total: page.total, showSizeChanger: true,
        showTotal: (total) => `共 ${total} 个项目`, pageSizeOptions: [20, 50, 100],
        onChange: (pageNo, pageSize) => change({ pageNo: pageSize === filters.pageSize ? pageNo : 1, pageSize }) }} />
  </div>;
}
