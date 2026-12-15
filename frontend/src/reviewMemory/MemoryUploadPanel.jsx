import { useEffect, useRef, useState } from 'react';
import { Alert, Button, Radio, Select, Space, Table, Tag, Typography, Upload } from 'antd';
import { CloudUploadOutlined } from '@ant-design/icons';
import { uploadSource } from './api.js';
import { DOCUMENT_ERRORS, KIND_OPTIONS, labelFor, STATE_LABELS, stateColor, uploadProblem } from './model.js';

const { Text } = Typography;
const kinds = KIND_OPTIONS.filter((item) => ['STANDARD', 'ARCHITECTURE'].includes(item.value));
const states = { pending: '待上传', uploading: '上传与解析中', failed: '上传失败', unknown: '结果待确认' };

function fileSize(bytes) {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KiB`;
  return `${(bytes / 1024 / 1024).toFixed(2)} MiB`;
}

function needsReview(row) {
  return row.source?.state === 'DRAFT' || (row.source?.state === 'PUBLISHED' &&
    row.source.entries.some((item) => item.state === 'DRAFT'));
}

export default function MemoryUploadPanel({
  libraryReady, onDirtyChange, onBusyChange, onSaved, onPreview
}) {
  const [kind, setKind] = useState('STANDARD');
  const [rows, setRows] = useState([]);
  const nextRowId = useRef(0);
  const [busy, setBusy] = useState(false);
  const [stopping, setStopping] = useState(false);
  const [error, setError] = useState(null);
  const controller = useRef(null);
  const mounted = useRef(true);
  const running = useRef(false);
  const stop = useRef(false);
  const dirty = rows.some((row) => row.status !== 'succeeded');
  const pending = rows.filter((row) => row.status === 'pending');
  const drafts = rows.filter(needsReview);

  useEffect(() => { onDirtyChange(dirty); }, [dirty, onDirtyChange]);
  useEffect(() => () => {
    mounted.current = false;
    stop.current = true;
    controller.current?.abort();
    onDirtyChange(false);
    onBusyChange(null);
  }, [onDirtyChange, onBusyChange]);
  useEffect(() => { mounted.current = true; }, []);

  function preview(row) {
    onPreview(row.source, (source) => {
      if (source.id === row.source.id) changeRow(row.id, { source });
    });
  }

  function changeRow(id, patch) {
    setRows((current) => current.map((row) => row.id === id ? { ...row, ...patch } : row));
  }

  function addFiles(files) {
    const addedRows = files.map((file) => ({ id: ++nextRowId.current, file, kind: null, status: 'pending' }));
    setRows((current) => {
      if (current.length + files.length > 20 || [...current.map((row) => row.file), ...files].reduce((sum, file) => sum + file.size, 0) > 50 * 1024 * 1024) {
        setError(new Error('队列最多 20 个文件、合计 50 MiB；本次选择未添加，请减少文件后重选。'));
        return current;
      }
      setError(null);
      return [...current, ...addedRows];
    });
  }

  async function submit(onlyId) {
    if (running.current) return;
    const selected = onlyId ? rows.filter((row) => row.id === onlyId && row.status === 'failed') : pending;
    if (!libraryReady || !selected.length) {
      setError(new Error(!libraryReady ? '公共资料创建尚未就绪，请完成迁移并重新读取。' : '没有待上传文件；失败项请逐项检查后重试。'));
      return;
    }
    running.current = true;
    stop.current = false;
    setBusy(true); setStopping(false);
    onBusyChange('upload');
    setError(null);
    try {
      for (const row of selected) {
        if (stop.current || !mounted.current) break;
        const problem = uploadProblem(row.file);
        if (problem) { changeRow(row.id, { status: 'failed', error: problem }); continue; }
        const metadata = { kind: row.kind || kind, title: row.file.name, loadMode: 'ON_DEMAND' };
        changeRow(row.id, { status: 'uploading', error: null, submitted: metadata });
        controller.current = new AbortController();
        try {
          const source = await uploadSource(null, row.file, metadata, controller.current.signal);
          if (!source?.id || source.projectId !== null || source.assetScope !== 'LIBRARY') throw new Error('响应缺少有效公共草稿信息');
          if (!mounted.current) break;
          changeRow(row.id, { status: 'succeeded', source });
          onSaved();
        } catch (err) {
          if (!mounted.current) break;
          const definite = err.status >= 400 && err.status < 500;
          changeRow(row.id, { status: definite ? 'failed' : 'unknown', error: DOCUMENT_ERRORS[err.code] || err.message });
        }
      }
    } finally {
      running.current = false;
      if (mounted.current) { setBusy(false); setStopping(false); onBusyChange(null); }
    }
  }

  return <div className="memory-upload-panel">
    {error && <Alert type="error" showIcon title="上传未完成，已保留文件队列"
      description={DOCUMENT_ERRORS[error.code] || error.message} />}
    <div className="memory-upload-options">
      <Text strong>资料类型</Text>
      <Radio.Group aria-label="资料类型" optionType="button" options={kinds} value={kind}
        disabled={busy} onChange={(event) => setKind(event.target.value)} />
    </div>
    <Upload.Dragger name="file" multiple showUploadList={false} disabled={busy}
      accept=".md,.txt,.docx,.pdf"
      beforeUpload={(file, files) => {
        if (file === files[0]) addFiles(files);
        return false;
      }}>
      <CloudUploadOutlined className="memory-upload-icon" />
      <div>拖拽文件到此处，或<span className="memory-upload-choose">点击选择文件</span></div>
      <Text type="secondary">MD / TXT ≤ 1 MiB · DOCX / PDF ≤ 5 MiB · PDF 最多 100 页，不支持扫描件 OCR</Text>
    </Upload.Dragger>
    <div className="memory-upload-footer">
      <Text type="secondary">{rows.length ? `已选 ${rows.length} 份 · ${fileSize(rows.reduce((sum, row) => sum + row.file.size, 0))}` : '最多 20 份，合计不超过 50 MiB'}
        {busy ? '。停止后当前文件仍会处理完毕。' : '。上传只生成草稿，核对发布后再关联项目。'}</Text>
      <Space wrap>
        {busy ? <Button disabled={stopping} onClick={() => { stop.current = true; setStopping(true); }}>
          {stopping ? '正在停止' : '停止后续上传'}
        </Button> : rows.length > 0 && <Button onClick={() => { setRows([]); setError(null); }}>清空队列</Button>}
        <Button aria-label="开始上传" type="primary" loading={busy} disabled={!pending.length || !libraryReady}
          onClick={() => submit()}>开始上传{pending.length > 0 && `（${pending.length}）`}</Button>
      </Space>
    </div>
    {!busy && drafts.length > 0 && <Alert type="success" showIcon
      title={`有 ${drafts.length} 份资料待核对发布`}
      action={<Button type="primary" size="small" onClick={() => preview(drafts[0])}>前往核对发布</Button>} />}
    {rows.length > 0 && <Table size="middle" rowKey="id" pagination={false} scroll={{ x: 800 }} dataSource={rows}
      columns={[
        { title: '文件名', render: (_, row) => <span className="memory-upload-name">{row.file.name}</span> },
        { title: '大小', width: 108, render: (_, row) => fileSize(row.file.size) },
        { title: '资料类型', width: 146, render: (_, row) => ['pending', 'failed'].includes(row.status)
          ? <Select aria-label={`${row.file.name} 资料类型`} disabled={busy} value={row.kind || ''} style={{ width: '100%' }}
            options={[{ value: '', label: '跟随批次' }, ...kinds]} onChange={(value) => changeRow(row.id, { kind: value || null })} />
          : labelFor(kinds, row.submitted.kind) },
        { title: '状态', className: 'memory-upload-status', width: 215, render: (_, row) => <>
          {needsReview(row) ? <Tag color="blue">待核对发布</Tag>
            : row.source ? <Tag color={stateColor(row.source.state)}>{STATE_LABELS[row.source.state]}</Tag>
            : <Tag color={['unknown', 'failed'].includes(row.status) ? 'orange' : 'default'}>{states[row.status]}</Tag>}
          {row.error && <div className="memory-feedback-summary">{row.error}</div>}
          {row.status === 'pending' && <Text type="danger">{uploadProblem(row.file)}</Text>}
          {row.status === 'unknown' && <div>请先到记忆资料核对是否已生成草稿，不能仅凭同名认定结果。本项不直接重试。</div>}
        </> },
        { title: '操作', className: 'memory-upload-actions', width: 168, render: (_, row) => <Space size={4} wrap>
          {row.source && <Button type="link" size="small" disabled={busy} onClick={() => preview(row)}>{needsReview(row) ? '核对草稿' : '查看资料'}</Button>}
          {row.status === 'failed' && <Button type="link" size="small" disabled={busy || !libraryReady} onClick={() => submit(row.id)}>重试此文件</Button>}
          <Button type="text" size="small" disabled={busy} onClick={() => setRows((current) => current.filter((item) => item.id !== row.id))}>移除</Button>
        </Space> }
      ]} />}
  </div>;
}
