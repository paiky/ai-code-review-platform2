import { useEffect, useRef, useState } from 'react';
import {
  Alert,
  Button,
  Checkbox,
  Collapse,
  Drawer,
  Empty,
  Form,
  Input,
  Modal,
  Select,
  Space,
  Spin,
  Table,
  Tag,
  Typography
} from 'antd';
import {
  downloadOriginal,
  getBinding,
  getSource,
  listSources,
  getSharedSource,
  listSharedSources,
  mutateSource
} from './api.js';
import { KIND_OPTIONS, labelFor, TARGET_TYPE_OPTIONS, STATE_LABELS, sourceUseProblem, validateEntry } from './model.js';

const { Paragraph, Text, Title } = Typography;
const draftFor = (binding) => ({
  entryIds: binding ? binding.entryIds ?? null : [],
  pathGlobs: binding?.pathGlobs || []
});

export default function MemoryAssociationDrawer({
  projectId,
  projectName,
  initial,
  projectLabel,
  onClose,
  onDirtyChange,
  onBusyChange,
  onSaved,
  onBack
}) {
  const [filters, setFilters] = useState({
    kind: '',
    keyword: '',
    pageNo: 1,
    pageSize: 20
  });
  const [catalog, setCatalog] = useState('shared');
  const [conflict, setConflict] = useState(false);
  const [saved, setSaved] = useState(false);
  const [search, setSearch] = useState('');
  const [page, setPage] = useState({ items: [], total: 0 });
  const [record, setRecord] = useState(initial.source || null);
  const [detail, setDetail] = useState(null);
  const [snapshot, setSnapshot] = useState(null);
  const [draft, setDraft] = useState(draftFor(initial.source?.binding));
  const [baseline, setBaseline] = useState(JSON.stringify(draftFor(initial.source?.binding)));
  const [loading, setLoading] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState(null);
  const [previewError, setPreviewError] = useState(null);
  const [retry, setRetry] = useState(0);
  const [chapterSearch, setChapterSearch] = useState('');
  const mounted = useRef(true);
  const dirty = JSON.stringify(draft) !== baseline;
  useEffect(() => {
    onDirtyChange(dirty);
  }, [dirty, onDirtyChange]);
  useEffect(() => {
    onBusyChange(busy ? 'save' : null);
  }, [busy, onBusyChange]);
  useEffect(() => {
    mounted.current = true;
    return () => {
      mounted.current = false;
      onDirtyChange(false);
      onBusyChange(null);
    };
  }, [onDirtyChange, onBusyChange]);

  useEffect(() => {
    if (record) return undefined;
    const controller = new AbortController();
    setLoading(true);
    setError(null);
    const request = catalog === 'owned'
      ? listSources(projectId, { ...filters, view: 'OWNED', state: 'PUBLISHED' }, controller.signal)
      : listSharedSources(filters, controller.signal);
    request
      .then((next) => {
        if (!controller.signal.aborted) setPage(next);
      })
      .catch((err) => {
        if (err.name !== 'AbortError') setError(err);
      })
      .finally(() => {
        if (!controller.signal.aborted) setLoading(false);
      });
    return () => controller.abort();
  }, [record, filters, retry, catalog, projectId]);

  useEffect(() => {
    if (!record) return undefined;
    const controller = new AbortController();
    setLoading(true);
    setError(null);
    setPreviewError(null);
    setDetail(null);
    setSnapshot(null);
    setConflict(false);
    setSaved(false);
    async function load() {
      try {
        // Only an explicit 404 means a first association. Network failures must not imply absence.
        let next = null;
        try {
          next = await getBinding(projectId, record.id, controller.signal);
        } catch (err) {
          if (err.status !== 404) throw err;
        }
        if (controller.signal.aborted) return;
        let current = null;
        try {
          current = String(record.projectId) === String(projectId)
            ? await getSource(projectId, record.id, controller.signal)
            : await getSharedSource(record.id, controller.signal);
        } catch (err) {
          if (!next || err.name === 'AbortError') throw err;
          setPreviewError(err.message);
        }
        if (controller.signal.aborted) return;
        setDetail(current);
        setSnapshot(next || { sourceVersion: current.version, binding: null });
        const value = draftFor(next?.binding);
        if (!next && current) {
          value.entryIds = current.entries.filter((entry) => entry.state === 'ACTIVE').map((entry) => entry.id);
        }
        // A path-only edit of a legacy binding must follow the latest saved chapter scope.
        setDraft(dirty || conflict ? { ...draft, entryIds: draft.entryIds ?? next?.binding.entryIds ?? null } : value);
        setBaseline(JSON.stringify(value));
      } catch (err) {
        if (err.name !== 'AbortError') setError(err);
      } finally {
        if (!controller.signal.aborted) setLoading(false);
      }
    }
    load();
    return () => controller.abort();
    // Only reload on navigation or an explicit retry, not on every draft edit.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [record, projectId, retry]);

  function select(next) {
    const action = () => {
      const value = draftFor(next?.binding);
      setDraft(value);
      setBaseline(JSON.stringify(value));
      setRecord(next);
      setChapterSearch('');
      setConflict(false);
      setError(null);
      setSaved(false);
    };
    if (dirty)
      Modal.confirm({
        title: '放弃未保存的关联范围？',
        okText: '放弃修改',
        cancelText: '继续编辑',
        onOk: action
      });
    else action();
  }

  function requestRefresh() {
    if (busy || loading) return;
    if (!record) { setRetry((v) => v + 1); return; }
    Modal.confirm({
      title: '保留输入并刷新关联版本？',
      content: '请核对最新状态后再重试；不会自动重新提交。',
      okText: '刷新版本', cancelText: '取消', onOk: () => setRetry((v) => v + 1)
    });
  }

  async function save(state) {
    if (!snapshot || busy || loading || conflict) return;
    if (state === 'ACTIVE' && (useProblem || selectionProblem)) return;
    const value = state === 'DISABLED' ? draftFor(snapshot.binding) : draft;
    const problem = validateEntry({
      ...value,
      heading: 'scope',
      content: 'scope',
      keywords: []
    });
    if (problem) {
      setError(new Error(problem));
      return;
    }
    setBusy(true);
    setSaved(false);
    onBusyChange('save');
    setError(null);
    try {
      const next = await mutateSource(projectId, `sources/${record.id}/binding`, 'PUT', {
        ...value,
        state,
        expectedSourceVersion: snapshot.sourceVersion,
        expectedBindingVersion: snapshot.binding?.version || null
      });
      if (!mounted.current) return;
      setSnapshot(next);
      setDetail((current) => current ? { ...current, version: next.sourceVersion } : current);
      setSaved(true);
      const savedScope = draftFor(next.binding);
      setDraft(savedScope);
      setBaseline(JSON.stringify(savedScope));
      onSaved();
    } catch (err) {
      if (mounted.current) { setError(err); setConflict(err.status === 409); }
    } finally {
      if (mounted.current) {
        setBusy(false);
        onBusyChange(null);
      }
    }
  }

  const activeBinding = snapshot?.binding?.state === 'ACTIVE';
  const saveLabel = activeBinding ? '保存使用范围'
    : snapshot?.binding ? '恢复到该项目' : '关联到该项目';
  const chapters = detail?.entries.filter((entry) => entry.state === 'ACTIVE') || [];
  const available = new Set(chapters.map((entry) => entry.id));
  const legacyRange = activeBinding && draft.entryIds === null;
  const selected = legacyRange ? chapters.filter((entry) => !entry.targetType && !snapshot.binding.targetType).map((entry) => entry.id)
    : draft.entryIds || [];
  const unavailable = selected.filter((id) => !available.has(id));
  const visible = chapters.filter((entry) => entry.heading.toLowerCase().includes(chapterSearch.trim().toLowerCase()));
  const selectedCount = selected.length - unavailable.length;
  const selectionProblem = !legacyRange && (!selectedCount || unavailable.length > 0);
  const changeSelection = (ids) => setDraft((value) => ({ ...value, entryIds: ids }));
  const useProblem = !detail || detail.id !== record?.id ? '资料当前不可引用，不能添加或恢复'
    : detail.version !== snapshot?.sourceVersion ? '资料版本已变化，请刷新版本后核对'
      : sourceUseProblem(detail, projectId, detail.entries.some((entry) => entry.state === 'ACTIVE'));

  return (
    <Drawer
      open
      title={record ? '项目使用范围' : '添加记忆资料'}
      size="min(880px, 100vw)" styles={{ wrapper: { maxWidth: '100vw', minWidth: 0 } }}
      className="memory-source-drawer memory-association-drawer"
      onClose={onClose}
      mask={{ closable: !busy }}
      keyboard={!busy}
      footer={
        <Space wrap>
          {onBack ? <Button disabled={busy || loading} onClick={onBack}>返回使用项目</Button>
            : record && initial.mode === 'candidates' ? <Button disabled={busy || loading} onClick={() => select(null)}>返回资料目录</Button>
            : null}
          <Button onClick={onClose}>关闭</Button>
          {record && snapshot && <>
            {activeBinding && (
              <Button
                danger
                disabled={busy || loading || conflict}
                onClick={() =>
                  Modal.confirm({
                    title: '仅从该项目移除？',
                    content:
                      '其他项目的关系和资料正文保留；本地未保存范围将丢弃，恢复时使用已保存范围。',
                    okText: '从该项目移除',
                    cancelText: '取消',
                    onOk: () => save('DISABLED')
                  })
                }
              >
                从该项目移除
              </Button>
            )}
            <Button type="primary" aria-label={saveLabel}
              disabled={loading || conflict || Boolean(useProblem) || selectionProblem || (activeBinding && !dirty)}
              loading={busy} onClick={() => save('ACTIVE')}>{saveLabel}</Button>
          </>}
        </Space>
      }
    >
      <div className="memory-project-context">使用项目：<strong>{projectName}</strong></div>
      {error && (
        <Alert
          type="error"
          title={error.status === 409 ? '关联版本或预算冲突，输入已保留' : '操作未完成'}
          description={error.message}
          action={
            <Button
              disabled={busy || loading}
              onClick={requestRefresh}
            >
              重试 / 刷新版本
            </Button>
          }
        />
      )}
      {saved && !dirty && <Alert type="success" showIcon title={activeBinding ? '已保存该项目的使用范围' : '已从该项目移除，其他项目不受影响'} />}
      <Spin spinning={loading}>
        {!record ? (
          <>
            <div className="memory-project-toolbar memory-catalog-toolbar">
              <Input aria-label="搜索共享资料" allowClear value={search} maxLength={128} placeholder="搜索已发布标题或正文"
                onChange={(event) => setSearch(event.target.value)}
                onClear={() => setFilters((v) => ({ ...v, keyword: '', pageNo: 1 }))}
                onPressEnter={() => setFilters((v) => ({ ...v, keyword: search.trim(), pageNo: 1 }))} />
              <Select aria-label="资料目录" value={catalog}
                options={[{ value: 'shared', label: '公共与共享资料' }, { value: 'owned', label: '本项目资料' }]}
                onChange={(value) => { setCatalog(value); setFilters((v) => ({ ...v, kind: '', pageNo: 1 })); }} />
              <Select aria-label="共享资料类型" value={filters.kind || undefined} allowClear placeholder="全部类型"
                options={KIND_OPTIONS.filter((item) => catalog === 'owned' || ['STANDARD', 'ARCHITECTURE'].includes(item.value))}
                onChange={(kind) => setFilters((v) => ({ ...v, kind: kind || '', pageNo: 1 }))} />
              <Button type="primary" loading={loading} onClick={() => setFilters((v) => ({ ...v, keyword: search.trim(), pageNo: 1 }))}>搜索</Button>
            </div>
            <Table
              rowKey="id" size="middle" className="memory-library-table memory-project-table"
              dataSource={error ? [] : page.items} loading={loading} scroll={{ x: 586 }}
              columns={[
                { title: '资料名称', dataIndex: 'title' },
                { title: '类型', dataIndex: 'kind', width: 108, render: (kind) => labelFor(KIND_OPTIONS, kind) },
                { title: '归属项目', dataIndex: 'projectId', width: 156,
                  render: (id) => id == null ? '公共资料' : projectLabel(id) },
                { title: '操作', fixed: 'end', width: 110,
                  render: (_, item) => <Button type="link" size="small" disabled={loading} onClick={() => select(item)}>选择章节</Button> }
              ]}
              locale={{
                emptyText: error ? '加载失败，请重试' : '暂无该目录的已发布资料'
              }}
              pagination={{
                current: filters.pageNo,
                pageSize: filters.pageSize,
                total: page.total,
                showSizeChanger: false,
                onChange: (pageNo) => setFilters((v) => ({ ...v, pageNo }))
              }}
            />
          </>
        ) : (
          <>
            <div className="memory-project-context">
              <Title level={5}>{detail?.title || record.title}</Title>
              <span>{STATE_LABELS[detail?.state || record.state]} · {record.projectId == null ? '公共资料' : projectLabel(record.projectId)}</span>
              {snapshot && <Tag color={activeBinding ? 'blue' : 'default'}>
                {activeBinding ? '已关联' : snapshot.binding ? '已移除' : '未关联'}
              </Tag>}
            </div>
            {previewError && <Alert type="warning" title="资料正文不可预览"
              description={`${previewError}；已有关系仍可移除，添加或恢复需先满足资料条件。`}
              action={<Button onClick={requestRefresh}>重试</Button>} />}
            {snapshot && <>
              {useProblem && !previewError && <Alert type="warning" title={useProblem}
                action={<Button onClick={requestRefresh}>重新读取</Button>} />}
              {detail && <>
                <div className="memory-project-toolbar memory-chapter-select-head">
                  <Text strong>使用章节</Text>
                  <Text type="secondary">已选 {selectedCount} / {chapters.length} 章</Text>
                  {chapters.length > 6 && <Input allowClear aria-label="搜索章节" placeholder="搜索章节标题"
                    value={chapterSearch} onChange={(event) => setChapterSearch(event.target.value)} />}
                  <Button type="link" size="small" disabled={busy || Boolean(useProblem) || !chapters.length}
                    onClick={() => changeSelection(chapters.map((entry) => entry.id))}>全选已发布</Button>
                  <Button type="link" size="small" disabled={busy || Boolean(useProblem) || !selected.length} onClick={() => changeSelection([])}>清空</Button>
                </div>
                {legacyRange && <Paragraph type="secondary">沿用原关联范围。只调整路径不改变章节；重新勾选后按所选章节保存。</Paragraph>}
                {unavailable.length > 0 && <Alert type="warning"
                  title={`原选择中有 ${unavailable.length} 章已不可用，请核对后再保存。`}
                  action={<Button disabled={busy} onClick={() => changeSelection(selected.filter((id) => available.has(id)))}>去除不可用章节</Button>} />}
                <div className="memory-entry-picker" role="group" aria-label="本项目使用的章节">
                  {visible.map((entry) => <div key={entry.id} className="memory-entry-option">
                    <Checkbox disabled={busy || loading || Boolean(useProblem)} checked={selected.includes(entry.id)}
                      onChange={(event) => changeSelection(event.target.checked ? [...selected, entry.id] : selected.filter((id) => id !== entry.id))}>
                      {entry.heading}
                    </Checkbox>
                    <span>{entry.loadMode === 'CORE' ? '核心约定' : '按需背景'}</span>
                    <details>
                      <summary>预览</summary>
                      <div className="memory-scope-path">{entry.targetType && <>历史端标签：{labelFor(TARGET_TYPE_OPTIONS, entry.targetType)} · </>}
                        {entry.pathGlobs.join('、') || '所有路径'}</div>
                      <pre className="memory-plain-text">{entry.content}</pre>
                    </details>
                  </div>)}
                  {!visible.length && <Empty image={Empty.PRESENTED_IMAGE_SIMPLE} description={chapters.length ? '未找到匹配的章节' : '暂无已发布章节'} />}
                </div>
                {!legacyRange && !selectedCount && !useProblem && <Text type="warning">请至少选择一个已发布章节。</Text>}
                <Collapse className="memory-top-space" size="small" items={[{ key: 'scope',
                  label: draft.pathGlobs.length ? `路径范围 · ${draft.pathGlobs.join('、')}` : '路径范围 · 所有路径',
                  children: <Form layout="vertical" disabled={busy || loading}>
                    <Form.Item label="本项目路径范围" extra="每行一个相对路径模式，最多 8 条；留空不限，与章节自身的路径限制同时生效。">
                      <Input.TextArea aria-label="本项目路径范围" rows={3} placeholder="例如 src/order/**"
                        value={draft.pathGlobs.join('\n')}
                        onChange={(event) => setDraft((v) => ({ ...v, pathGlobs: event.target.value ? event.target.value.split('\n') : [] }))} />
                    </Form.Item>
                  </Form>
                }]} />
                <Paragraph className="memory-top-space" type="secondary">
                  {legacyRange ? '' : '仅使用所选章节，后续新增章节需另行勾选。'}关联不会自动开启项目记忆。
                </Paragraph>
              </>}
            </>}
            {initial.mode === 'candidates' && detail?.canDownloadOriginal && (
              <Button
                className="memory-top-space"
                disabled={busy}
                onClick={async () => {
                  setBusy(true);
                  onBusyChange('save');
                  try {
                    await downloadOriginal(String(record.projectId) === String(projectId) ? projectId : null, detail);
                  } catch (err) {
                    if (mounted.current) setError(err);
                  } finally {
                    if (mounted.current) {
                      setBusy(false);
                      onBusyChange(null);
                    }
                  }
                }}
              >
                下载共享原件
              </Button>
            )}
            {initial.mode === 'candidates' && detail?.hasOriginal && !detail.canDownloadOriginal && (
              <Paragraph type="secondary">原件包含未发布章节，当前不可下载。</Paragraph>
            )}
            {dirty && <Text type="warning">使用范围有未保存修改</Text>}
          </>
        )}
      </Spin>
    </Drawer>
  );
}
