import { lazy, Suspense, useEffect, useRef, useState } from 'react';
import {
  Alert,
  Button,
  Checkbox,
  Drawer,
  Dropdown,
  Empty,
  Form,
  Input,
  Modal,
  Select,
  Space,
  Spin,
  Tag,
  Typography,
  Upload
} from 'antd';
import { DownOutlined, EditOutlined, PlusOutlined, UploadOutlined } from '@ant-design/icons';
import { formatDateTime } from '../dateTime.js';
import MemoryEntryFields from './MemoryEntryFields.jsx';
import { downloadOriginal, getSource, getSourceImpact, mutateSource, uploadSource } from './api.js';
import {
  allowsCore,
  blankEntry,
  bytes,
  entryDraft,
  bindingEntryLabel,
  ISSUE_OPTIONS,
  KIND_OPTIONS,
  labelFor,
  ORIGIN_LABELS,
  publicationError,
  STATE_LABELS,
  stateColor,
  TARGET_TYPE_OPTIONS,
  validateEntry,
  uploadProblem,
  DOCUMENT_ERRORS
} from './model.js';

const { Text, Title, Paragraph } = Typography;
const Markdown = lazy(() => import('react-markdown'));

export default function MemorySourceDrawer({
  projectId: initialProjectId,
  projectName,
  ownerOptions,
  ownerLoading,
  onOwnerSearch,
  initial,
  libraryReady,
  onClose,
  onDirtyChange,
  onBusyChange,
  onSaved,
  projectLabel,
  onManageBinding,
  onViewFeedback,
  onLoaded
}) {
  const [selectedOwner, setSelectedOwner] = useState(initialProjectId || '');
  const [source, setSource] = useState(null);
  const projectId = initial.library ? source?.projectId ?? null : selectedOwner;
  const [creation, setCreation] = useState(initial.mode === 'view' ? null : initial.mode);
  const [metadata, setMetadata] = useState({
    kind: initial.kind,
    title: '',
    description: ''
  });
  const [creationEntry, setCreationEntry] = useState(() => blankEntry(initial.kind));
  const [file, setFile] = useState(null);
  const [touched, setTouched] = useState(false);
  const [editor, setEditor] = useState(null);
  const [activeId, setActiveId] = useState(null);
  const [selected, setSelected] = useState([]);
  const [busy, setBusy] = useState(null);
  const [loading, setLoading] = useState(initial.mode === 'view');
  const [error, setError] = useState(null);
  const [retry, setRetry] = useState(0);
  const [latest, setLatest] = useState(null);
  const [replacement, setReplacement] = useState(null);
  const [publishPreview, setPublishPreview] = useState(null);
  const [publishedNow, setPublishedNow] = useState(0);
  const [projectCount, setProjectCount] = useState(initial.activeBindingCount);
  const [operatorName, setOperatorName] = useState('');
  const [impactView, setImpactView] = useState(null);
  const uploadController = useRef(null);
  const mounted = useRef(true);
  const active = source?.entries.find((item) => item.id === activeId);
  const dirty = creation
    ? touched
    : Boolean(editor && JSON.stringify(editor.value) !== editor.baseline);
  const readOnly = !source?.canManage;
  const publishedCount = source?.state === 'PUBLISHED'
    ? source.entries.filter((item) => item.state === 'ACTIVE').length : 0;
  const hasDrafts = source?.entries.some((item) => item.state === 'DRAFT');
  const disabledSource = source?.state === 'DISABLED';
  const showPublish = !readOnly && (disabledSource || hasDrafts || selected.length > 0);
  const publishLabel = disabledSource ? '重新发布' : source?.state === 'PUBLISHED' ? '发布变更' : '确认发布';
  const caseSource = ['PITFALL', 'INCIDENT'].includes(source?.kind);
  const projectAction = !ownerOptions || caseSource ? '项目使用范围' : projectCount === 0 ? '关联项目' : '管理使用项目';

  useEffect(() => {
    if (source) onLoaded?.(source);
  }, [source, onLoaded]);

  useEffect(() => {
    onDirtyChange(dirty);
  }, [dirty, onDirtyChange]);
  useEffect(() => {
    onBusyChange(busy);
  }, [busy, onBusyChange]);
  useEffect(() => {
    mounted.current = true;
    return () => {
      mounted.current = false;
      uploadController.current?.abort();
      onDirtyChange(false);
      onBusyChange(null);
    };
  }, [onDirtyChange, onBusyChange]);

  function adopt(next) {
    const uncheckedDrafts = new Set(source?.entries
      .filter((item) => item.state === 'DRAFT' && !selected.includes(item.id))
      .map((item) => item.id));
    setSource(next);
    setPublishedNow(0);
    if (source && next.id !== source.id) setProjectCount(undefined);
    setCreation(null);
    setTouched(false);
    setEditor(null);
    const preferred = ['PITFALL', 'INCIDENT'].includes(next.kind) && next.binding?.state === 'ACTIVE'
      ? next.entries.find((item) => item.state === 'ACTIVE' && (next.binding.entryIds == null
        ? !next.binding.targetType && !item.targetType : next.binding.entryIds.includes(item.id))) : null;
    setActiveId((current) =>
      next.entries.some((item) => item.id === current) ? current : preferred?.id ?? next.entries[0]?.id
    );
    setSelected(!next.canManage || next.state === 'DISABLED' ? [] :
      next.entries
        .filter((item) => item.state === 'DRAFT' && !uncheckedDrafts.has(item.id) && !publicationError(item))
        .map((item) => item.id)
    );
    setLatest(null);
    setError(null);
    setImpactView(null);
  }

  useEffect(() => {
    if (initial.mode !== 'view') return undefined;
    const controller = new AbortController();
    setLoading(true);
    setError(null);
    getSource(projectId, initial.sourceId, controller.signal)
      .then((next) => {
        if (!controller.signal.aborted) adopt(next);
      })
      .catch((err) => {
        if (err.name !== 'AbortError') setError(err);
      })
      .finally(() => {
        if (!controller.signal.aborted) setLoading(false);
      });
    return () => controller.abort();
  }, [initial.sourceId, initial.mode, projectId, retry]);

  function guardLocal(action) {
    if (busy) return;
    if (!dirty) {
      action();
      return;
    }
    Modal.confirm({
      title: '放弃当前未保存修改？',
      content: '已保存的草稿仍会保留。',
      okText: '放弃修改',
      cancelText: '继续编辑',
      onOk: () => {
        setEditor(null);
        action();
      }
    });
  }

  async function perform(action, { upload = false, adoptResult = true } = {}) {
    if (busy) return null;
    setBusy(upload ? 'upload' : 'save');
    onBusyChange(upload ? 'upload' : 'save');
    setError(null);
    try {
      const result = await action();
      if (!mounted.current) return null;
      if (result == null) return null;
      if (adoptResult) {
        adopt(result);
        onSaved();
      }
      return result;
    } catch (err) {
      if (mounted.current && err.name !== 'AbortError') setError(err);
      return null;
    } finally {
      if (mounted.current) {
        setBusy(null);
        onBusyChange(null);
      }
    }
  }

  function impactContent(impact, editingPublished = false) {
    return (
      <>
        <Paragraph>
          {impact.projectIds.length
            ? `影响 ${impact.projectIds.length} 个已关联项目：${impact.projectIds.map(projectLabel).join('、')}。历史任务不变。`
            : '当前没有已关联项目。'}
        </Paragraph>
        {editingPublished && <Paragraph>保存后本章节将转为草稿，重新发布前所有项目均无法使用该章节。</Paragraph>}
      </>
    );
  }

  function assertImpactVersion(impact, version) {
    if (impact.sourceVersion !== version) {
      const conflict = new Error('资料或关联已变化，请查看最新版本并重新核对影响范围。');
      conflict.status = 409;
      throw conflict;
    }
  }

  async function changeSource(suffix, method, payload) {
    const impact = await getSourceImpact(projectId, source.id);
    assertImpactVersion(impact, source.version);
    const needsConfirmation =
      source.visibility === 'SHARED' ||
      payload?.visibility === 'SHARED' ||
      impact.projectIds.some((id) => String(id) !== String(projectId));
    const approved =
      !needsConfirmation ||
      (await new Promise((resolve) =>
        Modal.confirm({
          title: '确认修改资料及其项目影响',
          content: impactContent(impact, payload?.entry && method === 'PUT' && active?.state === 'ACTIVE'),
          okText: '确认影响并继续',
          cancelText: '取消',
          onOk: () => {
            resolve(true);
          },
          onCancel: () => {
            resolve(false);
          }
        })
      ));
    if (!approved) return null;
    if (method === 'DELETE') {
      const query = new URLSearchParams({
        expectedVersion: String(source.version)
      });
      impact.projectIds.forEach((id) => query.append('acknowledgedProjectIds', String(id)));
      return mutateSource(projectId, `sources/${source.id}?${query}`, method);
    }
    return mutateSource(projectId, suffix, method, {
      ...payload,
      acknowledgedProjectIds: impact.projectIds
    });
  }

  async function saveCreation() {
    if (initial.library && projectId == null ? !libraryReady : !projectId) {
      setError(new Error(initial.library && projectId == null ? '公共资料创建尚未就绪，请完成迁移并重新读取。' : '请选择归属项目。'));
      return;
    }
    if (creation === 'manual' && !metadata.title.trim()) {
      setError(new Error('请填写资料标题。'));
      return;
    }
    if (creation === 'manual') {
      const problem = validateEntry(creationEntry);
      if (problem) {
        setError(new Error(problem));
        return;
      }
    } else if (!file) {
      setError(new Error('请选择一个 MD／TXT／DOCX／PDF 文件。'));
      return;
    }
    if (creation === 'upload') {
      const problem = uploadProblem(file);
      if (problem) {
        setError(new Error(problem));
        return;
      }
      const { heading: _heading, content: _content, ...labels } = creationEntry;
      const payload = {
        ...metadata,
        ...labels,
        ...(metadata.title.trim() ? { title: metadata.title.trim() } : {})
      };
      if (!payload.title) delete payload.title;
      if (!payload.description) delete payload.description;
      if (replacement)
        Object.assign(payload, {
          replacementOfId: replacement.id,
          expectedReplacedVersion: replacement.version
        });
      uploadController.current = new AbortController();
      await perform(() => uploadSource(projectId, file, payload, uploadController.current.signal), {
        upload: true
      });
    } else {
      await perform(() =>
        mutateSource(projectId, 'sources', 'POST', {
          ...metadata,
          entries: [creationEntry]
        })
      );
    }
  }

  async function saveEditor() {
    if (!editor || !source) return;
    if (editor.type === 'meta') {
      if (!editor.value.title.trim()) {
        setError(new Error('资料标题不能为空。'));
        return;
      }
      await perform(() =>
        changeSource(`sources/${source.id}`, 'PUT', {
          ...editor.value,
          expectedVersion: source.version
        })
      );
      return;
    }
    const problem = validateEntry(editor.value);
    if (problem) {
      setError(new Error(problem));
      return;
    }
    if (editor.type === 'add') {
      const result = await perform(() =>
        changeSource(`sources/${source.id}/entries`, 'POST', {
          expectedSourceVersion: source.version,
          entry: editor.value
        })
      );
      if (result) setActiveId(result.entries.at(-1)?.id);
    } else {
      await perform(() =>
        changeSource(`sources/${source.id}/entries/${active.id}`, 'PUT', {
          expectedSourceVersion: source.version,
          expectedVersion: active.version,
          entry: editor.value
        })
      );
    }
  }

  function beginEdit(type) {
    guardLocal(() => {
      const value =
        type === 'meta'
          ? {
              title: source.title,
              description: source.description || '',
              visibility: source.visibility
            }
          : type === 'add'
            ? blankEntry(source.kind)
            : entryDraft(active);
      setEditor({
        type,
        value,
        baseline: type === 'add' ? '' : JSON.stringify(value)
      });
    });
  }

  function confirmAction(title, action, content) {
    guardLocal(() =>
      Modal.confirm({
        title,
        content,
        okText: '确认',
        cancelText: '取消',
        okButtonProps: { danger: true },
        onOk: () => perform(action)
      })
    );
  }

  async function preparePublish() {
    const entries = source.entries.filter((item) => selected.includes(item.id));
    if (!entries.length || entries.some(publicationError)) return;
    const preview = await perform(
      async () => {
        const old =
          source.replacementOfId && !source.confirmedAt
            ? await getSource(projectId, source.replacementOfId)
            : null;
        const impact = await getSourceImpact(projectId, old?.id || source.id);
        assertImpactVersion(impact, old?.version || source.version);
        return { entries, old, impact };
      },
      { adoptResult: false }
    );
    if (preview) setPublishPreview(preview);
  }

  async function publish() {
    const result = await perform(() =>
      mutateSource(projectId, `sources/${source.id}/publish`, 'POST', {
        expectedVersion: source.version,
        acknowledgedProjectIds: publishPreview.impact.projectIds,
        selectedEntries: publishPreview.entries.map((item) => ({
          id: item.id,
          expectedVersion: item.version
        })),
        ...(publishPreview.old
          ? { expectedReplacedVersion: publishPreview.impact.sourceVersion }
          : {}),
        ...(operatorName.trim() ? { operatorName: operatorName.trim() } : {})
      })
    );
    if (result) {
      setPublishedNow(publishPreview.entries.length);
      setProjectCount(publishPreview.impact.projectIds.length);
      setSelected([]);
      setPublishPreview(null);
    }
  }

  async function compareLatest() {
    const result = await perform(() => getSource(projectId, source.id), {
      adoptResult: false
    });
    if (result) setLatest(result);
  }

  function startReplacement() {
    guardLocal(() => {
      setReplacement(source);
      setMetadata({ kind: source.kind, title: source.title, description: source.description || '' });
      setCreationEntry(blankEntry(source.kind));
      setFile(null);
      setTouched(false);
      setEditor(null);
      setCreation('upload');
    });
  }

  async function previewImpact() {
    const impact = await perform(() => getSourceImpact(projectId, source.id), { adoptResult: false });
    if (impact) {
      setImpactView(impact);
      setProjectCount(impact.projectIds.length);
    }
  }

  const actions = [
    !readOnly && { key: 'edit', label: '编辑资料信息', onClick: () => beginEdit('meta') },
    source?.canDownloadOriginal && {
      key: 'download', label: '下载原件',
      onClick: () => perform(() => downloadOriginal(projectId, source, initial.library), { adoptResult: false })
    },
    !readOnly && { key: 'replace', label: '替换文件', onClick: startReplacement },
    !readOnly && { key: 'impact', label: '查看影响项目', onClick: previewImpact },
    source && !publishedCount && {
      key: 'projects', label: ownerOptions && !caseSource ? '管理使用项目' : '项目使用范围', onClick: () => onManageBinding(source)
    },
    !readOnly && { type: 'divider' },
    !readOnly && source.state === 'PUBLISHED' && {
      key: 'disable', label: '停用资料',
      onClick: () => confirmAction(
        '停用资料并影响全部使用项目？',
        () => changeSource(`sources/${source.id}/state`, 'PUT', { state: 'DISABLED', expectedVersion: source.version }),
        '所有使用项目均无法在后续审查中检索这份资料；历史任务不变。'
      )
    },
    !readOnly && {
      key: 'delete', label: '删除资料', danger: true,
      onClick: () => confirmAction(
        '删除资料并影响全部使用项目？',
        () => changeSource(`sources/${source.id}?expectedVersion=${source.version}`, 'DELETE'),
        '影响全部使用项目，资料仅保留用于追溯，当前没有恢复入口。'
      )
    }
  ].filter(Boolean);

  const footer = creation ? (
    <Space wrap>
      <Button onClick={onClose}>取消</Button>
      <Button
        aria-label={creation === 'upload' ? '上传并预览草稿' : '保存草稿并预览'}
        type="primary"
        loading={Boolean(busy)}
        disabled={initial.library && projectId == null && !libraryReady}
        onClick={saveCreation}
      >
        {creation === 'upload' ? '上传并预览草稿' : '保存草稿并预览'}
      </Button>
    </Space>
  ) : editor ? (
    <Space>
      <Button disabled={Boolean(busy)} onClick={() => guardLocal(() => setEditor(null))}>取消编辑</Button>
      <Button type="primary" loading={Boolean(busy)} onClick={saveEditor}>
        {editor.type === 'meta' ? '保存资料信息' : '保存章节草稿'}
      </Button>
    </Space>
  ) : (
    <div className="memory-detail-footer">
      <Text type="secondary">
        {showPublish && selected.length > 0 ? `已选 ${selected.length} 章，核对内容后发布`
          : publishedCount > 0 && ownerOptions && projectCount === 0 && !publishedNow ? '关联项目后，资料才可用于审查。'
          : showPublish ? '请选择要发布的章节' : null}
      </Text>
      <Space wrap>
        <Button onClick={onClose}>关闭</Button>
        {publishedCount > 0 && (
          <Button type={selected.length || readOnly ? 'default' : 'primary'} disabled={Boolean(busy)}
            onClick={() => onManageBinding(source)}>{projectAction}</Button>
        )}
        {showPublish && (!publishedCount || selected.length > 0) && (
          <Button type="primary" disabled={!selected.length || Boolean(busy)} onClick={preparePublish}>
            {publishLabel}
          </Button>
        )}
      </Space>
    </div>
  );

  return (
    <Drawer
      open
      title={creation
        ? replacement ? '替换资料 · 先保存新草稿' : creation === 'upload' ? '上传资料' : initial.library ? '新建资料' : '新建案例'
        : source ? <div className="memory-detail-title">
          <span title={source.title}>{source.title}</span><Tag color={stateColor(source.state)}>{STATE_LABELS[source.state]}</Tag>
        </div> : '资料详情'}
      extra={!creation && !editor && actions.length > 0 && (
        <Dropdown menu={{ items: actions }} trigger={['click']} disabled={Boolean(busy)}>
          <Button aria-label="更多操作">更多操作 <DownOutlined /></Button>
        </Dropdown>
      )}
      size={creation ? 960 : 'min(1160px, 100vw)'}
      className={creation ? 'memory-source-drawer' : 'memory-source-drawer memory-detail-drawer'}
      onClose={onClose}
      footer={footer}
      mask={{ closable: !busy }}
      keyboard={!busy}
    >
      {creation && <Paragraph type="secondary" className="memory-top-space">
        {initial.library && projectId == null ? '公共资料，无归属项目' : ownerOptions ? `归属项目：${projectId ? projectLabel(projectId) : '待选择'}` : `查看项目：${projectName}`} · 保存草稿或发布资料均不会立即触发审查。
      </Paragraph>}
      {error && (
        <Alert
          type="error"
          showIcon
          title={error.status === 409 ? '版本或发布条件冲突，本地输入已保留' : '操作未完成'}
          description={DOCUMENT_ERRORS[error.code] || error.message}
          action={
            source && error.status === 409 ? (
              <Button onClick={compareLatest} disabled={Boolean(busy)}>
                查看最新版本
              </Button>
            ) : !source && !creation ? (
              <Button onClick={() => setRetry((value) => value + 1)}>重试</Button>
            ) : undefined
          }
        />
      )}
      {latest && (
        <Alert
          className="memory-top-space"
          type="warning"
          title={`服务端最新资料：${latest.title} · v${latest.version}`}
          description={
            <>
              <Paragraph>
                当前编辑内容仍保留在下方。请对照后明确选择是否采用最新版本号重试。
              </Paragraph>
              <details>
                <summary>查看服务端完整章节</summary>
                {latest.entries.map((item) => (
                  <div key={item.id}>
                    <Text strong>
                      {item.heading} · v{item.version}
                    </Text>
                    <pre className="memory-plain-text">{item.content}</pre>
                  </div>
                ))}
              </details>
              <Button
                className="memory-top-space"
                disabled={
                  Boolean(busy) ||
                  (editor?.type === 'entry' && !latest.entries.some((item) => item.id === activeId))
                }
                onClick={() =>
                  Modal.confirm({
                    title: '确认对比后，采用最新版本号？',
                    content: '保留本地编辑；下一次保存将基于服务端最新版本。',
                    okText: '保留草稿并采用最新版本',
                    cancelText: '继续对比',
                    onOk: () => {
                      setSource(latest);
                      setSelected([]);
                      setPublishedNow(0);
                      setProjectCount(undefined);
                      setLatest(null);
                      setError(null);
                    }
                  })
                }
              >
                保留编辑并采用最新版本号
              </Button>
            </>
          }
        />
      )}
      <Spin spinning={loading}>
        {creation ? (
          <div className="memory-top-space">
            {replacement && (
              <Alert
                type="info"
                showIcon
                title={`替换「${replacement.title}」v${replacement.version}`}
                description="新资料未发布前旧资料继续有效。首次发布会重新读取旧版本并由你确认。"
              />
            )}
            <Form layout="vertical" disabled={Boolean(busy)}>
              {ownerOptions && !initial.library && (
                <Form.Item label="归属项目" required>
                  <Select
                    aria-label="归属项目"
                    value={projectId || undefined}
                    disabled={Boolean(busy) || Boolean(replacement)}
                    showSearch={{ filterOption: false, onSearch: onOwnerSearch }}
                    loading={ownerLoading}
                    options={projectId && !ownerOptions.some((item) => item.value === projectId)
                      ? [{ value: projectId, label: projectLabel(projectId) }, ...ownerOptions] : ownerOptions}
                    placeholder="搜索并选择归属项目"
                    onChange={(value) => { setSelectedOwner(value); setTouched(true); }}
                  />
                  <Text type="secondary">创建后默认添加到归属项目；发布及开启记忆后，仍需按本次变更匹配。</Text>
                </Form.Item>
              )}
              <Form.Item label="资料类型">
                <Select
                  aria-label="资料类型"
                  disabled={Boolean(replacement) || Boolean(busy)}
                  options={KIND_OPTIONS.filter((item) => replacement ? item.value === replacement.kind : initial.library
                    ? ['STANDARD', 'ARCHITECTURE'].includes(item.value)
                    : ['PITFALL', 'INCIDENT'].includes(item.value))}
                  value={metadata.kind}
                  onChange={(kind) => {
                    setMetadata((current) => ({ ...current, kind }));
                    const problem = file && uploadProblem(file);
                    setError(problem ? new Error(problem) : null);
                    setCreationEntry((current) => ({
                      ...current,
                      content: current.content || blankEntry(kind).content,
                      loadMode: allowsCore(kind) ? current.loadMode : 'ON_DEMAND'
                    }));
                    setTouched(true);
                  }}
                />
              </Form.Item>
              <Form.Item label="资料标题" required={creation === 'manual'}>
                <Input
                  aria-label="资料标题"
                  maxLength={255}
                  value={metadata.title}
                  placeholder={
                    creation === 'upload' ? '留空采用文件名' : '例如：订单服务缓存约定'
                  }
                  onChange={(event) => {
                    setMetadata((current) => ({
                      ...current,
                      title: event.target.value
                    }));
                    setTouched(true);
                  }}
                />
              </Form.Item>
              <Form.Item label="简介">
                <Input.TextArea
                  aria-label="资料简介"
                  maxLength={4000}
                  value={metadata.description}
                  onChange={(event) => {
                    setMetadata((current) => ({
                      ...current,
                      description: event.target.value
                    }));
                    setTouched(true);
                  }}
                />
              </Form.Item>
              {creation === 'upload' && (
                <Form.Item
                  label="原文件"
                  required
                  extra="每次选择一个文件：UTF-8 .md / .txt 不超过 1 MiB；.docx / 文本 .pdf 不超过 5 MiB。PDF 最多 100 页，不支持扫描件 OCR、旧 .doc、图片或压缩包。"
                >
                  <Upload
                    accept=".md,.txt,.docx,.pdf"
                    maxCount={1}
                    fileList={
                      file
                        ? [
                            {
                              uid: 'memory-file',
                              name: file.name,
                              status: 'done',
                              originFileObj: file
                            }
                          ]
                        : []
                    }
                    beforeUpload={(next) => {
                      const problem = uploadProblem(next);
                      if (problem) {
                        setError(new Error(problem));
                        return Upload.LIST_IGNORE;
                      }
                      setFile(next);
                      setError(null);
                      setTouched(true);
                      return false;
                    }}
                    onRemove={() => {
                      setFile(null);
                      setError(null);
                      setTouched(true);
                    }}
                    disabled={Boolean(busy)}
                  >
                    <Button aria-label="选择文件" icon={<UploadOutlined />}>
                      选择文件
                    </Button>
                  </Upload>
                  <Paragraph type="secondary" className="memory-top-space">
                    上传后请对照原件核对章节、适用条件和解析诊断，再选择章节发布；超长章节需人工拆分。多份团队规范、架构约定和案例可分别添加，按项目范围共同使用。
                  </Paragraph>
                </Form.Item>
              )}
            </Form>
            <MemoryEntryFields
              value={creationEntry}
              onChange={(next) => {
                setCreationEntry(next);
                setTouched(true);
              }}
              kind={metadata.kind}
              content={creation === 'manual'}
              disabled={Boolean(busy)}
            />
          </div>
        ) : source ? (
          <>
            <section className="memory-detail-summary" aria-label="资料信息">
              <details>
                <summary>
                  {labelFor(KIND_OPTIONS, source.kind)} · 共 {source.entries.length} 章，已发布 {publishedCount} 章
                  {projectCount != null && <> · 已关联 {projectCount} 个项目</>}
                  <span>资料信息 <DownOutlined /></span>
                </summary>
                <Paragraph>{source.title}</Paragraph>
                {source.description && <Paragraph>{source.description}</Paragraph>}
                <Paragraph>
                  {source.projectId == null ? '公共资料' : `归属项目：${projectLabel(source.projectId)}`} · {source.visibility === 'SHARED' ? '共享资料' : '项目私有'} · {ORIGIN_LABELS[source.origin]} · 来源 v{source.version}
                  {source.parserVersion && <> · {source.parserVersion}</>}
                  {source.originalFilename && source.originalFilename !== source.title && <> · 原件：{source.originalFilename}</>}
                </Paragraph>
                {source.projectId != null && <Paragraph>
                  {ownerOptions ? '归属项目关联' : '本项目关联'}：{source.binding?.state === 'ACTIVE' ? '已关联' : '已解除 / 未关联'} · 范围：
                  {bindingEntryLabel(source.binding)} / {source.binding?.pathGlobs?.join('、') || '所有路径'}
                </Paragraph>}
                <Paragraph>发布确认：{source.confirmedAt
                  ? <>{source.confirmedBy || '未记录身份'} · <time>{formatDateTime(source.confirmedAt)}</time></>
                  : '尚未发布确认'}</Paragraph>
                {source.hasOriginal && !source.canDownloadOriginal && <Paragraph>原件包含未发布章节，当前不可下载。</Paragraph>}
                {!!source.legacyPolicyIds?.length && <Paragraph>同源旧策略：{source.legacyPolicyIds.map(id => `#${id}`).join('、')}</Paragraph>}
              </details>
              {source.sourceFeedbackId && <Button type="link" onClick={() => onViewFeedback?.(source.sourceFeedbackId)}>
                查看来源反馈 #{source.sourceFeedbackId}
              </Button>}
              {readOnly && <Text type="secondary">
                {source.origin === 'FEEDBACK' ? '反馈来源只读，通过来源反馈的专用确认流程维护。'
                  : source.state === 'DELETED' ? '资料已删除，只保留追溯信息。'
                  : '引用资料只读，请从记忆资料页进入维护。'}
              </Text>}
              {disabledSource && <Alert type="warning" title="当前资料已停用。重新发布只恢复本次明确勾选的章节。" />}
              {publishedNow > 0 && !editor && <Alert type="success" showIcon
                title={`已发布 ${publishedNow} 章${hasDrafts ? '，其余草稿可稍后发布' : ''}。${projectCount === 0 && ownerOptions ? '下一步：选择使用项目，并确认项目记忆已开启。' : ''}`} />}
              {impactView && <Alert type="info" closable onClose={() => setImpactView(null)}
                title={`来源 v${impactView.sourceVersion} 的影响预览`} description={impactContent(impactView)} />}
              {Boolean(source.parseWarnings?.length) && (
                <details className="memory-parse-diagnostics" open={source.parserVersion === 'docx-pdf-v1'}>
                  <summary>查看解析诊断（{source.parseWarnings.length} 条）</summary>
                  <Paragraph type="secondary">请对照原件确认提取完整性，诊断不代表内容已经发布。</Paragraph>
                  <div className="memory-parse-diagnostics-list">
                    {source.parseWarnings.map((warning, index) => (
                      <Alert key={index} type="warning" title={warning} />
                    ))}
                  </div>
                </details>
              )}
            </section>
            {editor?.type === 'meta' ? (
              <Form layout="vertical">
                <Form.Item label="资料标题" required>
                  <Input
                    aria-label="编辑资料标题"
                    maxLength={255}
                    disabled={Boolean(busy)}
                    value={editor.value.title}
                    onChange={(event) =>
                      setEditor((current) => ({
                        ...current,
                        value: { ...current.value, title: event.target.value }
                      }))
                    }
                  />
                </Form.Item>
                <Form.Item label="简介">
                  <Input.TextArea
                    aria-label="编辑资料简介"
                    maxLength={4000}
                    disabled={Boolean(busy)}
                    value={editor.value.description}
                    onChange={(event) =>
                      setEditor((current) => ({
                        ...current,
                        value: {
                          ...current.value,
                          description: event.target.value
                        }
                      }))
                    }
                  />
                </Form.Item>
                {source.projectId != null && ['STANDARD', 'ARCHITECTURE'].includes(source.kind) && (
                  <Form.Item
                    label="共享范围"
                    extra="仅已发布共享资料进入共享目录；存在其他 ACTIVE 引用时不能改回私有。"
                  >
                    <Select
                      aria-label="共享范围"
                      value={editor.value.visibility}
                      disabled={Boolean(busy)}
                      options={[
                        { value: 'PROJECT', label: '项目私有' },
                        { value: 'SHARED', label: '共享给其他项目选用' }
                      ]}
                      onChange={(visibility) =>
                        setEditor((current) => ({
                          ...current,
                          value: { ...current.value, visibility }
                        }))
                      }
                    />
                  </Form.Item>
                )}
              </Form>
            ) : (
              <div className="memory-chapter-layout">
                <aside className="memory-chapters" aria-label="章节">
                  <div className="memory-chapter-heading">
                    <Title level={5}>章节目录</Title>
                    {!readOnly && <Button type="link" size="small" icon={<PlusOutlined />}
                      disabled={Boolean(busy) || source.entries.length >= 200}
                      onClick={() => beginEdit('add')}>新增 / 拆分章节</Button>}
                  </div>
                  {source.entries.map((item) => (
                    <div
                      className={`memory-chapter ${activeId === item.id ? 'is-active' : ''}`}
                      key={item.id}
                    >
                      {!readOnly && (disabledSource || item.state !== 'ACTIVE') && (
                        <Checkbox
                          aria-label={`发布章节：${item.heading}`}
                          checked={selected.includes(item.id)}
                          disabled={Boolean(busy || editor || publicationError(item))}
                          onChange={(event) =>
                            setSelected((current) =>
                              event.target.checked
                                ? [...current, item.id]
                                : current.filter((id) => id !== item.id)
                            )
                          }
                        />
                      )}
                      <button
                        type="button"
                        title={item.heading}
                        aria-pressed={activeId === item.id}
                        disabled={Boolean(busy)}
                        onClick={() =>
                          guardLocal(() => {
                            setEditor(null);
                            setActiveId(item.id);
                          })
                        }
                      >
                        <strong>{item.heading}</strong>
                        {(item.state !== 'ACTIVE' || disabledSource || hasDrafts) && (
                          <Text type="secondary">{disabledSource && item.state === 'ACTIVE' ? '已停用' : STATE_LABELS[item.state]}</Text>
                        )}
                        {publicationError(item) && <Text type="danger">{publicationError(item)}</Text>}
                      </button>
                    </div>
                  ))}
                </aside>
                <section className="memory-chapter-body" aria-label="章节内容预览">
                  {editor && ['entry', 'add'].includes(editor.type) ? (
                    <>
                      <Title level={5}>{editor.type === 'add' ? '新增草稿章节' : '编辑章节'}</Title>
                      {active?.state === 'ACTIVE' && editor.type === 'entry' && (
                        <Alert
                          type="warning"
                          title="保存后本章节转回草稿，重新发布后才参与新检索。"
                        />
                      )}
                      <MemoryEntryFields
                        value={editor.value}
                        kind={source.kind}
                        disabled={Boolean(busy)}
                        onChange={(value) => setEditor((current) => ({ ...current, value }))}
                      />
                    </>
                  ) : active ? (
                    <>
                      <div className="memory-chapter-heading">
                        <Title level={5}>{active.heading}</Title>
                        {!readOnly && <Space size={4}>
                          <Button size="small" type="link" icon={<EditOutlined />} disabled={Boolean(busy)}
                            onClick={() => beginEdit('entry')}>编辑章节</Button>
                          {active.state !== 'DISABLED' && (
                            <Button size="small" type="text" disabled={Boolean(busy)}
                              onClick={() => confirmAction('停用本章节？', () =>
                                changeSource(`sources/${source.id}/entries/${active.id}`, 'PUT', {
                                  state: 'DISABLED', expectedSourceVersion: source.version, expectedVersion: active.version
                                })
                              )}>停用章节</Button>
                          )}
                        </Space>}
                      </div>
                      <Paragraph type="secondary" className="memory-chapter-properties">
                        {active.loadMode === 'CORE' ? '核心约定' : '按需背景'} · {caseSource && '章节路径：'}{active.pathGlobs.join('、') || '所有路径'}
                        {caseSource && source.binding && <> · 项目路径：{source.binding.pathGlobs.join('、') || '所有路径'}</>}
                        {active.issueType && <> · {labelFor(ISSUE_OPTIONS, active.issueType)}</>}
                        {active.targetType && <> · 历史端标签：{labelFor(TARGET_TYPE_OPTIONS, active.targetType)}</>}
                      </Paragraph>
                      {publicationError(active) ? <Alert type="error" title={publicationError(active)} />
                        : bytes(active.content) >= 3600 && <Alert type="warning" title={`正文已用 ${bytes(active.content)} / 4000 字节，接近发布上限。`} />}
                      {/\.(md|markdown)$/i.test(source.originalFilename || source.title) || source.mediaType === 'text/markdown' || !source.originalFilename
                        ? <article className="memory-chapter-markdown">
                          <Suspense fallback={<Spin size="small" />}>
                            <Markdown components={{ img: ({ alt }) => alt || '图片' }}>{active.content}</Markdown>
                          </Suspense>
                        </article>
                        : <pre className="memory-chapter-text">{active.content}</pre>}
                    </>
                  ) : (
                    <Empty description="暂无章节，可新增草稿" />
                  )}
                </section>
              </div>
            )}
          </>
        ) : (
          !loading && <Empty description="资料暂不可用" />
        )}
      </Spin>
      <Modal
        open={Boolean(publishPreview)}
        title="确认发布所选章节"
        okText="确认发布资料"
        okButtonProps={{ 'aria-label': '确认发布资料' }}
        cancelText="返回预览"
        confirmLoading={Boolean(busy)}
        onOk={publish}
        onCancel={() => {
          if (!busy) setPublishPreview(null);
        }}
        mask={{ closable: !busy }}
        keyboard={!busy}
      >
        {publishPreview && (
          <>
            <Paragraph>将发布「{source.title}」的 {publishPreview.entries.length} 个章节。</Paragraph>
            {impactContent(publishPreview.impact)}
            <Paragraph type="secondary">
              {publishPreview.impact.projectIds.length === 0 && '发布后还需关联项目。'}
              发布不会自动开启项目记忆。审查时仍需匹配范围并满足项目预算。
            </Paragraph>
            {publishPreview.entries.map((item) => (
              <Paragraph key={item.id}>
                {item.heading} ·{' '}
                {item.targetType && <>历史端标签：{labelFor(TARGET_TYPE_OPTIONS, item.targetType)} · </>}
                {item.pathGlobs.join('、') || '整个项目'} ·{' '}
                {item.loadMode === 'CORE' ? '核心约定' : '按需背景'}
              </Paragraph>
            ))}
            {publishPreview.old && (
              <Alert
                type="warning"
                title={`发布后停用旧资料「${publishPreview.old.title}」v${publishPreview.old.version}`}
                description={
                  <>
                    <Paragraph>
                      {replacement && replacement.version !== publishPreview.old.version
                        ? '旧资料自上传后已变化，请核对当前版本后再确认替换。'
                        : '请确认替换当前旧版本；期间再次变化会返回版本冲突。'}
                    </Paragraph>
                    新资料继承旧资料的共享标识、全部项目关联、端/路径范围及解除状态，不恢复已解除项目。
                  </>
                }
              />
            )}
            <Form layout="vertical">
              <Form.Item label="操作人（选填，填报身份未经验证）">
                <Input
                  aria-label="操作人"
                  maxLength={96}
                  value={operatorName}
                  onChange={(event) => setOperatorName(event.target.value)}
                  disabled={Boolean(busy)}
                />
              </Form.Item>
            </Form>
            {error && <Alert type="error" title={error.message} />}
          </>
        )}
      </Modal>
    </Drawer>
  );
}
