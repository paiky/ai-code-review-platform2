import { useCallback, useEffect, useState } from 'react';
import { Alert, Button, Drawer, Modal, Spin, Tag } from 'antd';
import { getSource } from './api.js';
import { KIND_OPTIONS, labelFor, STATE_LABELS, stateColor } from './model.js';
import MemoryAssociationDrawer from './MemoryAssociationDrawer.jsx';
import MemoryProjectsTable from './MemoryProjectsTable.jsx';

export default function MemorySourceProjectsDrawer({
  initial, projectLabel, onClose, onDirtyChange, onBusyChange, onSaved
}) {
  const [source, setSource] = useState(null);
  const [error, setError] = useState(null);
  const [refresh, setRefresh] = useState(0);
  const [editor, setEditor] = useState(null);
  const [dirty, setDirty] = useState(false);
  const [busy, setBusy] = useState(null);
  const handleDirty = useCallback((value) => { setDirty(value); onDirtyChange(value); }, [onDirtyChange]);
  const handleBusy = useCallback((value) => { setBusy(value); onBusyChange(value); }, [onBusyChange]);

  useEffect(() => {
    const controller = new AbortController();
    setError(null);
    getSource(initial.source.projectId, initial.source.id, controller.signal).then((current) => {
      if (!controller.signal.aborted) setSource(current);
    }).catch((err) => {
      if (!controller.signal.aborted) setError(err.message);
    });
    return () => controller.abort();
  }, [initial.source.id, initial.source.projectId, refresh]);

  function back() {
    if (busy) return;
    const leave = () => setEditor(null);
    if (!dirty) leave();
    else Modal.confirm({ title: '放弃未保存的使用范围？', okText: '放弃修改', cancelText: '继续编辑', onOk: leave });
  }

  return <>
    <Drawer open={!editor} title="管理使用项目" size="min(940px, 100vw)" className="memory-source-drawer"
      onClose={onClose} footer={<Button onClick={onClose}>关闭</Button>}>
      {error ? <Alert type="error" title="资料加载失败" description={error}
        action={<Button onClick={() => setRefresh((v) => v + 1)}>重试</Button>} /> : !source ? <Spin /> : <>
        <div className="memory-project-context">
          <strong>{source.title}</strong><Tag color={stateColor(source.state)}>{STATE_LABELS[source.state]}</Tag>
          <span>{labelFor(KIND_OPTIONS, source.kind)} · {source.projectId == null ? '公共资料' : projectLabel(source.projectId)}</span>
        </div>
        <MemoryProjectsTable source={source} refresh={refresh} onManage={setEditor} />
      </>}
    </Drawer>
    {editor && <MemoryAssociationDrawer
      projectId={String(editor.projectId)} projectName={editor.projectName}
      initial={{ mode: 'binding', source: { ...source, binding: editor.binding } }}
      projectLabel={projectLabel} onClose={onClose} onBack={back}
      onDirtyChange={handleDirty} onBusyChange={handleBusy}
      onSaved={() => { setRefresh((v) => v + 1); onSaved(); }}
    />}
  </>;
}
