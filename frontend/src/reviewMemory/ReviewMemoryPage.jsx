import { useCallback, useEffect, useRef, useState } from 'react';
import { useLocation, useNavigate } from 'react-router-dom';
import {
  Alert,
  Button,
  Collapse,
  Drawer,
  Empty,
  Input,
  message,
  Modal,
  Popover,
  Select,
  Space,
  Spin,
  Table,
  Tabs,
  Tag,
  Tooltip,
  Typography
} from 'antd';
import { DownOutlined, FilterOutlined, InfoCircleOutlined, PlusOutlined, SearchOutlined, UndoOutlined } from '@ant-design/icons';
import { fetchApi } from '../api.js';
import { registerSettingsNavigationGuard } from '../settingsNavigation.js';
import { getMemoryCapabilities, getMemorySettings, listLibrarySources } from './api.js';
import {
  ISSUE_OPTIONS,
  KIND_OPTIONS,
  labelFor,
  ORIGIN_LABELS,
  STATE_LABELS,
  STATE_OPTIONS,
  stateColor,
  TARGET_TYPE_OPTIONS
} from './model.js';
import MemorySourceDrawer from './MemorySourceDrawer.jsx';
import MemoryUploadPanel from './MemoryUploadPanel.jsx';
import MemoryAssociationDrawer from './MemoryAssociationDrawer.jsx';
import MemoryFeedbackDrawer from './MemoryFeedbackDrawer.jsx';
import MemoryFeedbackList from './MemoryFeedbackList.jsx';
import MemoryProjectBindings from './MemoryProjectBindings.jsx';
import MemoryProjectsTable from './MemoryProjectsTable.jsx';
import MemorySourceProjectsDrawer from './MemorySourceProjectsDrawer.jsx';
import './reviewMemory.css';

const { Paragraph, Text } = Typography;
const DOCUMENT_KINDS = ['STANDARD', 'ARCHITECTURE'];
const CASE_KINDS = ['PITFALL', 'INCIDENT'];
const CASE_BLOCKERS = {
  PROJECT_MISSING: '归属项目不存在', DRAFT: '草稿未发布', DISABLED: '案例已停用', DELETED: '案例已删除',
  FEEDBACK_STALE: '来源反馈已变更或失效', SETTINGS_PENDING: '记忆配置未就绪', MEMORY_DISABLED: '项目记忆已关闭',
  UNBOUND: '尚未关联项目', REMOVED: '已移除关联', NO_ENTRIES: '范围内无已发布章节'
};

export default function ReviewMemoryPage() {
  const location = useLocation();
  const navigate = useNavigate();
  const [messageApi, contextHolder] = message.useMessage();
  const params = new URLSearchParams(location.search);
  const legacyStyle = params.get('tab') === 'style';
  const activeTab = legacyStyle ? 'cases' : ['upload', 'cases', 'projects'].includes(params.get('tab')) ? params.get('tab') : 'library';
  const isProjects = activeTab === 'projects';
  const isCases = activeTab === 'cases';
  const isLibrary = activeTab === 'library' || isCases;
  const kindOptions = isCases ? CASE_KINDS : DOCUMENT_KINDS;
  const usingProjectId = /^[1-9]\d*$/.test(params.get('usingProjectId') || '') ? params.get('usingProjectId') : '';
  const rawProjectId = params.get('projectId') || '';
  const linkedSourceId = params.get('sourceId') || '';
  const projectId = /^[1-9]\d*$/.test(rawProjectId) ? rawProjectId : '';
  const [projects, setProjects] = useState([]);
  const [projectNames, setProjectNames] = useState({});
  const [projectSearch, setProjectSearch] = useState('');
  const [projectLoading, setProjectLoading] = useState(false);
  const [projectError, setProjectError] = useState(null);
  const [projectRetry, setProjectRetry] = useState(0);
  const caseTab = legacyStyle || params.get('view') === 'saved' ? 'saved' : 'feedbacks';
  const ownerProjectId = isCases && projectId ? projectId
    : /^[1-9]\d*$/.test(params.get('ownerProjectId') || '') ? params.get('ownerProjectId') : '';
  const caseEffective = legacyStyle ? 'true' : isCases && ['true', 'false'].includes(params.get('caseEffective')) ? params.get('caseEffective') : '';
  const caseOrigin = legacyStyle ? 'FEEDBACK' : isCases && Object.hasOwn(ORIGIN_LABELS, params.get('caseOrigin')) ? params.get('caseOrigin') : '';
  const [advancedDraft, setAdvancedDraft] = useState(null);
  const [projectFeedbackOpen, setProjectFeedbackOpen] = useState(false);
  const feedbackView = isCases && caseTab === 'feedbacks';
  const showList = isLibrary && !feedbackView;
  useEffect(() => {
    if (!legacyStyle) return;
    const query = new URLSearchParams(location.search);
    query.set('tab', 'cases');
    query.set('view', 'saved');
    query.set('caseEffective', 'true');
    query.set('caseOrigin', 'FEEDBACK');
    query.delete('usingProjectId');
    query.delete('ownerProjectId');
    navigate({ pathname: location.pathname, search: query.toString(), hash: location.hash }, { replace: true });
  }, [legacyStyle, location, navigate]);
  const [uploadReset, setUploadReset] = useState(0);
  const uploadDirtyRef = useRef(false);
  const uploadBusyRef = useRef(null);
  const handleUploadDirty = useCallback((dirty) => { uploadDirtyRef.current = dirty; }, []);
  const handleUploadBusy = useCallback((busy) => { uploadBusyRef.current = busy; }, []);
  const [projectSettings, setProjectSettings] = useState(null);
  const [filters, setFilters] = useState({
    kind: '',
    state: '',
    targetType: '',
    issueType: '',
    keyword: '',
    pageNo: 1,
    pageSize: 20
  });
  const [search, setSearch] = useState('');
  const [page, setPage] = useState({ items: [], total: 0 });
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState(null);
  const [refresh, setRefresh] = useState(0);
  const [capabilities, setCapabilities] = useState(null);
  const [capabilityError, setCapabilityError] = useState(null);
  const [capabilityRetry, setCapabilityRetry] = useState(0);
  const [drawer, setDrawer] = useState(() => {
    return /^[1-9]\d*$/.test(linkedSourceId)
      ? { mode: 'view', sourceId: linkedSourceId, projectId, library: !projectId, key: 0 } : null;
  });
  const [legacyOpen, setLegacyOpen] = useState(false);
  const [legacy, setLegacy] = useState(null);
  const [legacyError, setLegacyError] = useState(null);
  const [legacyRetry, setLegacyRetry] = useState(0);
  const dirtyRef = useRef(false);
  const busyRef = useRef(null);
  const currentUrl = useRef('');
  const drawerSequence = useRef(0);
  const previousSourceLink = useRef(`${projectId}:${linkedSourceId}`);
  currentUrl.current = `${location.pathname}${location.search}${location.hash}`;
  const handleDirty = useCallback((dirty) => {
    dirtyRef.current = dirty;
  }, []);
  const handleBusy = useCallback((busy) => {
    busyRef.current = busy;
  }, []);
  const handleSaved = useCallback(() => setRefresh((value) => value + 1), []);
  const rememberProjects = useCallback((items) => {
    setProjectNames((names) => ({ ...names, ...Object.fromEntries(items.map((item) => [item.projectId, item.projectName])) }));
  }, []);

  useEffect(() => {
    if (!isProjects || !projectId) return;
    const controller = new AbortController();
    setProjectSettings(null);
    getMemorySettings(projectId, controller.signal).then((settings) => {
      if (!controller.signal.aborted) setProjectSettings({ projectId, settings });
    }).catch(() => {
      if (!controller.signal.aborted) setProjectSettings(null);
    });
    return () => controller.abort();
  }, [isProjects, projectId, location.key]);

  useEffect(() => {
    const controller = new AbortController();
    setCapabilities(null);
    setCapabilityError(null);
    getMemoryCapabilities(controller.signal).then((data) => {
      if (!controller.signal.aborted) setCapabilities(data);
    }).catch((err) => {
      if (!controller.signal.aborted) setCapabilityError(err.message);
    });
    return () => controller.abort();
  }, [capabilityRetry]);

  const discard = useCallback(() => {
    dirtyRef.current = false;
    setDrawer(null);
    if (uploadDirtyRef.current || uploadBusyRef.current) {
      uploadDirtyRef.current = false; uploadBusyRef.current = null;
      setUploadReset((value) => value + 1);
    }
  }, []);
  const requestLeave = useCallback(
    (next) => {
      if (busyRef.current === 'save') {
        messageApi.info('正在保存或发布，请等待完成后再离开。');
        return;
      }
      if (!dirtyRef.current && !busyRef.current && !uploadDirtyRef.current && !uploadBusyRef.current) {
        discard();
        next();
        return;
      }
      Modal.confirm({
        title: (busyRef.current === 'upload' || uploadBusyRef.current) ? '取消上传等待并离开？' : '放弃当前未保存修改？',
        content:
          (busyRef.current === 'upload' || uploadBusyRef.current)
            ? '取消客户端等待不代表撤销服务端保存；请刷新列表检查是否已有草稿。'
            : '已保存内容继续保留，未保存的资料输入将丢弃。',
        okText: '放弃并离开',
        cancelText: '继续编辑',
        okButtonProps: { danger: true },
        onOk: () => {
          discard();
          next();
        }
      });
    },
    [discard, messageApi]
  );

  function leaveDrawer(next) {
    if (activeTab !== 'upload') return requestLeave(next);
    if (busyRef.current) {
      messageApi.info('正在保存或发布，请等待完成后再离开。');
      return;
    }
    const close = () => { dirtyRef.current = false; setDrawer(null); next(); };
    if (!dirtyRef.current) { close(); return; }
    Modal.confirm({ title: '放弃当前未保存修改？', content: '未保存的详情修改将丢弃，文件队列继续保留。',
      okText: '放弃并离开', cancelText: '继续编辑', onOk: close });
  }

  useEffect(() => {
    const link = `${projectId}:${linkedSourceId}`;
    if (previousSourceLink.current === link) return;
    previousSourceLink.current = link;
    drawerSequence.current += 1;
    setDrawer(/^[1-9]\d*$/.test(linkedSourceId)
      ? { mode: 'view', sourceId: linkedSourceId, projectId, library: !projectId, key: drawerSequence.current } : null);
  }, [projectId, linkedSourceId]);

  useEffect(
    () =>
      registerSettingsNavigationGuard({
        isDirty: () => dirtyRef.current || Boolean(busyRef.current) || uploadDirtyRef.current || Boolean(uploadBusyRef.current),
        canNavigate: () => busyRef.current !== 'save',
        shouldConfirmNavigation: () => true,
        currentUrl: () => currentUrl.current,
        discard,
        requestNavigation: requestLeave
      }),
    [discard, requestLeave, location.key]
  );

  useEffect(() => {
    const onBeforeUnload = (event) => {
      if (!dirtyRef.current && !busyRef.current && !uploadDirtyRef.current && !uploadBusyRef.current) return;
      event.preventDefault();
      event.returnValue = '';
    };
    window.addEventListener('beforeunload', onBeforeUnload);
    return () => window.removeEventListener('beforeunload', onBeforeUnload);
  }, []);

  const needsProjectOptions = !isProjects || Boolean(projectId);
  useEffect(() => {
    if (!needsProjectOptions) return;
    const controller = new AbortController();
    const timer = window.setTimeout(
      () => {
        setProjectLoading(true);
        setProjectError(null);
        const query = new URLSearchParams({
          pageNo: '1',
          pageSize: '100',
          keyword: projectSearch
        });
        fetchApi(`/api/projects?${query}`, { signal: controller.signal })
          .then((data) => {
            if (!controller.signal.aborted) {
              const items = Array.isArray(data) ? data : data?.items || [];
              setProjects(items);
              setProjectNames((current) => ({
                ...current,
                ...Object.fromEntries(items.map((item) => [String(item.id), item.name]))
              }));
            }
          })
          .catch((err) => {
            if (err.name !== 'AbortError') setProjectError(err.message);
          })
          .finally(() => {
            if (!controller.signal.aborted) setProjectLoading(false);
          });
      },
      projectSearch ? 250 : 0
    );
    return () => {
      window.clearTimeout(timer);
      controller.abort();
    };
  }, [needsProjectOptions, projectSearch, projectRetry]);

  useEffect(() => {
    setPage({ items: [], total: 0 });
    setError(null);
    if (!showList) {
      setLoading(false);
      return undefined;
    }
    const controller = new AbortController();
    setLoading(true);
    const request = listLibrarySources({ ...filters, kind: kindOptions.includes(filters.kind) ? filters.kind : '',
      category: isCases ? 'CASE' : 'DOCUMENT', ownerProjectId, usingProjectId, caseEffective, caseOrigin }, controller.signal);
    request
      .then((data) => {
        if (controller.signal.aborted) return;
        const last = Math.max(1, Math.ceil(data.total / filters.pageSize));
        if (isCases && filters.pageNo > last) setFilters((current) => ({ ...current, pageNo: last }));
        else setPage(data);
      })
      .catch((err) => {
        if (err.name !== 'AbortError') setError(err.message);
      })
      .finally(() => {
        if (!controller.signal.aborted) setLoading(false);
      });
    return () => controller.abort();
  }, [filters, refresh, showList, isCases, ownerProjectId, usingProjectId, caseEffective, caseOrigin]);

  useEffect(() => {
    setLegacy(null);
    setLegacyError(null);
    if (!isProjects || !projectId || !legacyOpen) return undefined;
    const controller = new AbortController();
    fetchApi(`/api/projects/${projectId}/review-policies`, {
      signal: controller.signal
    })
      .then((data) => {
        if (!controller.signal.aborted) setLegacy(Array.isArray(data) ? data : data?.items || []);
      })
      .catch((err) => {
        if (err.name !== 'AbortError') setLegacyError(err.message);
      });
    return () => controller.abort();
  }, [projectId, legacyOpen, legacyRetry, isProjects]);

  const currentProject = projects.find((item) => String(item.id) === projectId);
  const projectName = projectNames[projectId] || `项目 #${projectId}`;
  const projectOptions = projects.map((item) => ({
    value: String(item.id),
    label: item.name
  }));
  if (projectId && !currentProject)
    projectOptions.unshift({ value: projectId, label: projectName });
  const updateQuery = (patch, filterPatch = {}) => requestLeave(() => {
    const query = new URLSearchParams(location.search);
    Object.entries(patch).forEach(([key, value]) => value ? query.set(key, value) : query.delete(key));
    query.delete('sourceId');
    navigate({ pathname: location.pathname, search: query.toString(), hash: location.hash });
    changeFilter(patch.tab ? { kind: '', keyword: '', state: '', targetType: '', issueType: '' } : filterPatch);
    setAdvancedDraft(null);
    if (patch.tab) setSearch('');
  });
  const openDrawer = (initial) => {
    drawerSequence.current += 1;
    setDrawer({ ...initial, key: drawerSequence.current });
  };
  const viewSource = (record) => openDrawer({
    mode: 'view', sourceId: record.id, library: record.projectId == null,
    projectId: record.projectId == null ? null : String(record.projectId),
    activeBindingCount: record.activeBindingCount
  });
  const changeFilter = (patch) => setFilters((current) => ({ ...current, ...patch, pageNo: 1 }));
  const projectLabel = (id) =>
    `${projectNames[String(id)] || '项目'} #${id}`;
  const manageSource = (source) => {
    const bind = isProjects || CASE_KINDS.includes(source.kind);
    openDrawer({ mode: bind ? 'binding' : 'projects', source,
      projectId: isProjects ? projectId : source.projectId == null ? null : String(source.projectId) });
  };

  const columns = isCases ? [
    { title: '案例名称', render: (_, row) => <Button type="link" className="memory-title-link"
      onClick={() => viewSource(row)}>{row.title}</Button> },
    { title: '归属项目', width: '18%', render: (_, row) => row.caseUsage?.projectName || projectLabel(row.projectId) },
    { title: '案例类型', width: 96, render: (_, row) => labelFor(KIND_OPTIONS, row.kind) },
    { title: '来源', width: 132, render: (_, row) => row.origin === 'FEEDBACK' && row.caseUsage?.taskId ? <>
      <Button type="link" size="small" onClick={() => openDrawer({ mode: 'feedback', projectId: String(row.projectId), feedbackId: row.sourceFeedbackId })}>
        来源反馈 #{row.sourceFeedbackId}
      </Button>
      <div><a href={`/tasks/${row.caseUsage.taskId}`} target="_blank" rel="noreferrer">原任务 #{row.caseUsage.taskId}</a></div>
    </> : ORIGIN_LABELS[row.origin] || row.origin },
    { title: '发布状态', width: 92, render: (_, row) => <Tag color={stateColor(row.state)}>{STATE_LABELS[row.state]}</Tag> },
    { title: <>生效状态 <Tooltip title="生效中表示可参与项目检索，实际采用取决于本次变更、路径和审查预算。">
      <InfoCircleOutlined tabIndex={0} aria-label="生效状态说明" /></Tooltip></>, width: 164, render: (_, row) => {
      const status = row.caseUsage?.status;
      if (!status) return <Text type="secondary">待确认</Text>;
      return status === 'EFFECTIVE' ? <Tag color="green">生效中</Tag> : <>
        <Tag>未生效</Tag><div className="memory-scope-path">{CASE_BLOCKERS[status]}</div>
      </>;
    } },
    { title: '操作', width: 162, fixed: 'end', render: (_, row) => {
      const status = row.caseUsage?.status;
      const canAssociate = row.state === 'PUBLISHED' && status !== 'FEEDBACK_STALE';
      const action = row.activeBindingCount ? (canAssociate ? '调整范围' : '管理关联')
        : status === 'REMOVED' ? '恢复关联' : '关联项目';
      return <Space size={8}>
        <Button type="link" size="small" onClick={() => viewSource(row)}>{row.state === 'DRAFT' ? '查看草稿' : '查看经验'}</Button>
        {row.projectId && row.state !== 'DELETED' && status !== 'PROJECT_MISSING' && (row.activeBindingCount > 0 || canAssociate) &&
          <Button type="link" size="small" onClick={() => manageSource(row)}>{action}</Button>}
      </Space>;
    } }
  ] : [
    {
      title: '资料名称',
      dataIndex: 'title',
      width: 250,
      render: (value, record) => (
        <div className="memory-source-name"><span className="memory-document-icon" aria-hidden="true" /><Button
          type="link"
          className="memory-title-link"
          onClick={() => viewSource(record)}
        >
          {value}
        </Button>
          <div className="memory-source-meta"><Text type="secondary">{record.projectId == null ? '公共资料' : `归属：${projectLabel(record.projectId)}`}</Text>
            <Text type="secondary">{record.visibility === 'SHARED' ? '共享' : '项目私有'} · {ORIGIN_LABELS[record.origin] || record.origin}</Text></div>
        </div>
      )
    },
    {
      title: '类型',
      dataIndex: 'kind',
      width: 100,
      render: (value) => labelFor(KIND_OPTIONS, value)
    },
    {
      title: <>历史端标签 <Tooltip title="历史端标签包含草稿和停用章节。审查按项目已关联的章节和路径选择资料。">
        <InfoCircleOutlined tabIndex={0} aria-label="历史端标签说明" /></Tooltip></>,
      width: 116,
      render: (_, record) => <>
        {!record.hasEntries ? '未设置' : <>
          {record.hasUnrestrictedTarget && <Tag>未标注</Tag>}
          {record.targetTypes?.map((target) => <Tag key={target} color="purple">{labelFor(TARGET_TYPE_OPTIONS, target)}</Tag>)}
        </>}
      </>
    },
    {
      title: '状态',
      dataIndex: 'state',
      width: 90,
      render: (value) => <Tag color={stateColor(value)}>{STATE_LABELS[value]}</Tag>
    },
    {
      title: '已添加项目',
      width: 165,
      render: (_, record) => (
        <div>
          <Text>{record.activeBindingCount} 个项目</Text>
          {record.usingProjectIds?.map((id) => <div key={id}>{projectLabel(id)}</div>)}
          {record.usingProjectsTruncated && <Text type="secondary">仅展示前 3 个项目</Text>}
        </div>
      )
    },
    {
      title: '更新时间',
      dataIndex: 'updatedAt',
      width: 108,
      render: (value) => value ? <time dateTime={value}>{value.slice(0, 10)}<br />{value.slice(11, 16)}</time> : '—'
    },
    {
      title: '操作',
      width: 118,
      render: (_, record) => (
        <Space className="memory-library-row-actions">
          <Button onClick={() => viewSource(record)}>查看</Button>
          <Button onClick={() => manageSource(record)}>管理使用项目</Button>
        </Space>
      )
    }
  ];

  const onSourceLoaded = useCallback((source) => {
    if (isProjects || !linkedSourceId || String(source.id) !== linkedSourceId) return;
    const tab = CASE_KINDS.includes(source.kind) ? 'cases' : 'library';
    if (activeTab !== tab || (tab === 'cases' && caseTab !== 'saved')) {
      const query = new URLSearchParams(location.search);
      query.set('tab', tab);
      if (tab === 'cases') query.set('view', 'saved');
      else query.delete('view');
      navigate({ pathname: location.pathname, search: query.toString(), hash: location.hash }, { replace: true });
    }
  }, [isProjects, linkedSourceId, activeTab, caseTab, location.pathname, location.search, location.hash, navigate]);
  const changeCaseTab = (next) => updateQuery({ view: next === 'saved' ? 'saved' : null });
  const selectedKind = kindOptions.includes(filters.kind) ? filters.kind : undefined;
  const advanced = isCases
    ? { caseOrigin, state: filters.state, targetType: filters.targetType, usingProjectId, issueType: filters.issueType }
    : { ownerProjectId, usingProjectId, issueType: filters.issueType };
  const advancedCount = Object.values(advanced).filter(Boolean).length;
  const displayed = advancedDraft || advanced;
  const changeAdvanced = (key, value) => setAdvancedDraft(current => ({ ...current, [key]: value || '' }));
  const applyAdvanced = (draft) => {
    const patch = { usingProjectId: draft.usingProjectId };
    const fields = { issueType: draft.issueType || '', keyword: search.trim() };
    if (isCases) {
      patch.caseOrigin = draft.caseOrigin;
      fields.state = draft.state || '';
      fields.targetType = draft.targetType || '';
    } else patch.ownerProjectId = draft.ownerProjectId;
    updateQuery(patch, fields);
  };
  const resetLibrary = () => {
    setSearch('');
    updateQuery({ ownerProjectId: null, usingProjectId: null, ...(isCases && { projectId: null, caseEffective: null, caseOrigin: null }) },
      { targetType: '', kind: '', state: '', issueType: '', keyword: '' });
  };
  const searchLibrary = () => changeFilter({ keyword: search.trim() });
  const projectFilter = (label, value, onChange) => <Select aria-label={`${label}筛选`} allowClear
    showSearch={{ filterOption: false, onSearch: setProjectSearch }} value={value || undefined} loading={projectLoading}
    options={value && !projectOptions.some((item) => item.value === value)
      ? [{ value, label: projectLabel(value) }, ...projectOptions] : projectOptions}
    placeholder="全部项目" onChange={onChange} />;
  const targetFilter = <label>{isCases && <Text strong>历史端标签</Text>}
    <Select aria-label="历史端标签筛选" allowClear value={(isCases ? displayed : filters).targetType || undefined}
      placeholder="历史端标签" options={TARGET_TYPE_OPTIONS}
      onChange={(targetType) => isCases ? changeAdvanced('targetType', targetType) : changeFilter({ targetType: targetType || '' })} /></label>;
  const stateFilter = <label>{isCases && <Text strong>发布状态</Text>}
    <Select aria-label="资料状态筛选" allowClear value={(isCases ? displayed : filters).state || undefined}
      placeholder="发布状态" options={STATE_OPTIONS}
      onChange={(state) => isCases ? changeAdvanced('state', state) : changeFilter({ state: state || '' })} /></label>;
  const sourceFilters = <>
    {isCases ? <label>{projectFilter('归属项目', ownerProjectId,
      (value) => updateQuery({ projectId: value, ownerProjectId: null }))}</label> : targetFilter}
    <label><Select aria-label={isCases ? '案例类型筛选' : '资料类型筛选'} allowClear
      value={selectedKind} placeholder={isCases ? '案例类型' : '资料类型'}
      options={KIND_OPTIONS.filter((item) => kindOptions.includes(item.value))}
      onChange={(kind) => changeFilter({ kind: kind || '' })} /></label>
    {isCases ? <label><Select aria-label="生效状态筛选" allowClear placeholder="生效状态" value={caseEffective || undefined}
      options={[{ value: 'true', label: '生效中' }, { value: 'false', label: '未生效' }]}
      onChange={(value) => updateQuery({ caseEffective: value })} /></label> : stateFilter}
  </>;
  const advancedSourceFilters = <>
    {isCases ? <>
      <label><Text strong>案例来源</Text><Select aria-label="案例来源筛选" allowClear placeholder="全部来源"
        value={displayed.caseOrigin || undefined} onChange={(value) => changeAdvanced('caseOrigin', value)}
        options={Object.entries(ORIGIN_LABELS).map(([value, label]) => ({ value, label }))} /></label>
      {stateFilter}
      {targetFilter}
    </> : <label><Text strong>归属项目</Text>
      {projectFilter('归属项目', displayed.ownerProjectId, (value) => changeAdvanced('ownerProjectId', value))}</label>}
    <label><Text strong>使用项目 <Tooltip title="使用项目按已添加关系筛选，不代表本次审查加载。"><InfoCircleOutlined tabIndex={0} aria-label="使用项目说明" /></Tooltip></Text>
      {projectFilter('使用项目', displayed.usingProjectId, (value) => changeAdvanced('usingProjectId', value))}</label>
    <label><Text strong>问题类型</Text><Select aria-label="问题类型筛选" allowClear value={displayed.issueType || undefined}
      placeholder="全部问题" options={ISSUE_OPTIONS} onChange={(value) => changeAdvanced('issueType', value)} /></label>
  </>;
  const sourceActions = <Space>
    <Button icon={<SearchOutlined />} loading={loading} onClick={searchLibrary}>搜索</Button>
    <Button type="primary" icon={<PlusOutlined />}
      onClick={() => openDrawer({ mode: 'manual', kind: selectedKind || (isCases ? 'PITFALL' : 'STANDARD'),
        library: !isCases, projectId: isCases ? ownerProjectId : undefined })}>
      {isCases ? '新建案例' : '新建条目'}
    </Button>
  </Space>;
  const filterCount = (isCases ? [ownerProjectId, selectedKind, caseEffective] : [filters.targetType, selectedKind, filters.state])
    .filter(Boolean).length + advancedCount;
  const sourceList = <>
      <section className="memory-library-filters" aria-label={isCases ? '案例筛选' : '资料筛选'}>
        <div className="memory-library-toolbar">
          <Input aria-label={isCases ? '搜索案例' : '搜索资料'} placeholder="搜索标题或正文" value={search} allowClear maxLength={128}
            prefix={<SearchOutlined />} onChange={event => setSearch(event.target.value)} onPressEnter={searchLibrary}
            onClear={() => changeFilter({ keyword: '' })} />
          {sourceFilters}
          <Popover trigger="click" placement="bottomRight" title="更多筛选" open={!!advancedDraft}
            onOpenChange={open => setAdvancedDraft(open ? advanced : null)}
            content={<div className="memory-advanced-fields" onKeyDown={event => {
              if (event.key === 'Escape') setAdvancedDraft(null);
            }}>
              {advancedSourceFilters}
              <div className="memory-filter-actions">
                <Button type="link" onClick={() => setAdvancedDraft({})}>清空条件</Button>
                <Button onClick={() => setAdvancedDraft(null)}>取消</Button>
                <Button type="primary" onClick={() => applyAdvanced(displayed)}>应用</Button>
              </div>
            </div>}>
            <Button icon={<FilterOutlined />} aria-expanded={!!advancedDraft} type={advancedCount ? 'primary' : 'default'} ghost={!!advancedCount}>
              更多筛选{advancedCount ? ` (${advancedCount})` : ''}<DownOutlined />
            </Button>
          </Popover>
          <Button type="link" icon={<UndoOutlined />} disabled={!filterCount && !search && !filters.keyword} onClick={resetLibrary}>重置</Button>
          {sourceActions}
        </div>
      </section>
    {error && <Alert type="error" showIcon title={isCases ? '案例加载失败' : '资料加载失败'} description={error}
      action={<Button onClick={() => setRefresh((value) => value + 1)}>重试</Button>} />}
    {isCases && page.total === 0 ? <Spin spinning={loading}>
      <div className="memory-case-results" aria-busy={loading}>
        {!loading && <Empty image={Empty.PRESENTED_IMAGE_SIMPLE}
          description={error ? '加载失败，请重试' : filterCount || filters.keyword ? '没有符合筛选条件的案例' : '暂无已沉淀案例'}>
          {!error && !filterCount && !filters.keyword && <Button type="link" onClick={() => changeCaseTab('feedbacks')}>去整理误报</Button>}
        </Empty>}
      </div>
    </Spin> : <Table className={isCases ? 'memory-library-table memory-project-table memory-saved-table' : 'memory-library-table'} size="middle"
      rowKey="id" dataSource={page.items} columns={columns} loading={loading} scroll={{ x: isCases ? 1020 : 947 }}
      locale={{ emptyText: error ? '加载失败，请重试' : '暂无符合条件的资料，可以上传或新建' }}
      pagination={{ current: filters.pageNo, pageSize: filters.pageSize, total: page.total,
        hideOnSinglePage: isCases && page.total <= 20, showSizeChanger: !isCases || page.total > 20,
        pageSizeOptions: [20, 50, 100], showTotal: (total) => isCases ? `共 ${total} 条案例` : `共 ${total} 份资料`,
        onChange: (pageNo, pageSize) => setFilters(current => ({
          ...current, pageNo: pageSize !== current.pageSize ? 1 : pageNo, pageSize
        })) }} />}
  </>;

  const isUploadTab = activeTab === 'upload';
  const memoryEnabled = projectSettings?.projectId === projectId && projectSettings.settings?.schemaReady
    ? projectSettings.settings.enabled : null;

  return (
    <section className="settings-route-panel memory-page" aria-label="项目记忆库" data-settings-section="review-memory">
      {contextHolder}
      <Tabs aria-label="项目记忆库页签" activeKey={activeTab}
        items={[{ key: 'library', label: '记忆资料' }, { key: 'upload', label: '上传资料' },
          { key: 'projects', label: '项目关联' }, { key: 'cases', label: '案例与打标' }]}
        onChange={(tab) => updateQuery({ tab, projectId: null, view: null, ownerProjectId: null,
          usingProjectId: null, caseEffective: null, caseOrigin: null })} />
      <div className="settings-content">
        {(capabilityError || capabilities?.schemaReady === false) && <Alert type="warning" showIcon
          title="公共资料创建尚未就绪"
          description={capabilityError ? `无法确认数据库状态：${capabilityError}。请更新后端后重新读取；旧资料和案例仍可维护。` : '请完成 V60 数据库迁移后重新读取；旧资料和案例仍可维护。'}
          action={<Button onClick={() => setCapabilityRetry((value) => value + 1)}>重新检查资料库</Button>} />}
        {needsProjectOptions && projectError && <Alert type="error" title={`项目加载失败：${projectError}`}
          action={<Button onClick={() => setProjectRetry((value) => value + 1)}>重试</Button>} />}
        {(isProjects || isCases) && rawProjectId && !projectId && <Alert type="warning" title="项目参数无效，请重新选择项目。" />}
        {isUploadTab ? <MemoryUploadPanel key={uploadReset}
          libraryReady={capabilities?.schemaReady === true}
          onDirtyChange={handleUploadDirty} onBusyChange={handleUploadBusy} onSaved={handleSaved}
          onPreview={(source, onLoaded) => openDrawer({ mode: 'view', sourceId: source.id, library: true, onLoaded })} /> : isProjects ? (
          <>
          <MemoryProjectsTable refresh={refresh} onProjectsLoaded={rememberProjects}
            onManage={(row) => {
              setLegacyOpen(false);
              setProjectFeedbackOpen(false);
              updateQuery({ projectId: String(row.projectId) });
            }} />
          {projectId && <Drawer title={<Space wrap><span>管理资料 · {projectName}</span>
            <Tag color={memoryEnabled ? 'green' : 'default'}>
              {memoryEnabled == null ? '项目记忆待确认' : memoryEnabled ? '项目记忆已开启' : '项目记忆已关闭'}
            </Tag>
          </Space>} className="memory-source-drawer"
            size="min(1060px, 100vw)" open={!drawer} onClose={() => updateQuery({ projectId: null })}
            footer={<Button onClick={() => updateQuery({ projectId: null })}>关闭</Button>}>
            <MemoryProjectBindings key={projectId} projectId={projectId} refresh={refresh}
                onBusyChange={handleBusy} onSaved={handleSaved}
                memoryEnabled={memoryEnabled}
                projectLabel={projectLabel} onOpen={openDrawer} onAdd={() => openDrawer({ mode: 'candidates' })} />
            <Collapse ghost size="small" className="memory-top-space" activeKey={projectFeedbackOpen ? ['feedbacks'] : []}
              onChange={(keys) => setProjectFeedbackOpen(keys.includes('feedbacks'))}
              items={[{ key: 'feedbacks', label: '更多信息 · 本项目待确认反馈', children: projectFeedbackOpen &&
                <MemoryFeedbackList key={projectId} projectId={projectId} refresh={refresh}
                  onOpen={(feedbackId) => openDrawer({ mode: 'feedback', feedbackId })} /> }]} />
            <Collapse ghost size="small"
              activeKey={legacyOpen ? ['legacy'] : []}
              onChange={(keys) => setLegacyOpen(keys.includes('legacy'))}
              items={[
                {
                  key: 'legacy',
                  label: '更多信息 · 旧项目策略（只读）',
                  children: (
                    <>
                      <Paragraph type="secondary">
                        旧策略继续按原机制加载，此处只读展示，不复制到新记忆库。
                      </Paragraph>
                      {legacyError ? (
                        <Alert
                          type="error"
                          title={legacyError}
                          action={
                            <Button onClick={() => setLegacyRetry((value) => value + 1)}>重试</Button>
                          }
                        />
                      ) : legacy == null ? (
                        <Text>正在加载…</Text>
                      ) : !legacy.length ? (
                        <Empty description="暂无旧项目策略" />
                      ) : (
                        legacy.map((item) => (
                          <div key={item.id} className="memory-legacy-item">
                            <Text strong>{item.title}</Text>
                            <Tag>{item.enabled ? '已启用' : '已停用'}</Tag>
                            <pre className="memory-plain-text">{item.content}</pre>
                          </div>
                        ))
                      )}
                    </>
                  )
                }
              ]}
            />
          </Drawer>}
          </>
        ) : isCases ? <div className="memory-case-content">
          <Tabs aria-label="案例与打标视图" activeKey={caseTab}
            items={[{ key: 'feedbacks', label: '审查反馈' }, { key: 'saved', label: '已沉淀案例' }]}
            onChange={changeCaseTab} />
          {feedbackView ? <MemoryFeedbackList key={`global-${projectId}`} globalView projectId={projectId} refresh={refresh}
            projectOptions={projectOptions} projectLoading={projectLoading} onProjectSearch={setProjectSearch} projectLabel={projectLabel}
            onOpen={(feedbackId, actualProjectId) => openDrawer({ mode: 'feedback', feedbackId, projectId: String(actualProjectId) })} /> : sourceList}
        </div> : sourceList}
      </div>
      {drawer?.mode === 'feedback' ? (
        <MemoryFeedbackDrawer key={`${drawer.projectId || projectId}-${drawer.key}`} projectId={drawer.projectId || projectId}
          feedbackId={drawer.feedbackId} projectLabel={projectLabel} onClose={() => requestLeave(() => {})}
          onDirtyChange={handleDirty} onBusyChange={handleBusy} onSaved={handleSaved} />
      ) : drawer?.mode === 'projects' ? (
        <MemorySourceProjectsDrawer key={drawer.key} initial={drawer} projectLabel={projectLabel}
          onClose={() => leaveDrawer(() => {})} onDirtyChange={handleDirty} onBusyChange={handleBusy} onSaved={handleSaved} />
      ) : drawer && ['candidates', 'binding'].includes(drawer.mode) ? (
        <MemoryAssociationDrawer
          key={`${projectId}-${drawer.key}`}
          projectId={drawer.projectId || projectId}
          projectName={drawer.projectId ? projectLabel(drawer.projectId) : projectName}
          projectLabel={projectLabel}
          initial={drawer}
          onClose={() => requestLeave(() => {})}
          onDirtyChange={handleDirty}
          onBusyChange={handleBusy}
          onSaved={handleSaved}
        />
      ) : (
        drawer && (
          <MemorySourceDrawer
            key={`${projectId}-${drawer.key}`}
            projectId={drawer.projectId || (isProjects ? projectId : undefined)}
            projectName={drawer.projectId ? projectLabel(drawer.projectId) : projectName}
            ownerOptions={isProjects ? undefined : projectOptions}
            ownerLoading={projectLoading}
            onOwnerSearch={setProjectSearch}
            initial={drawer}
            libraryReady={capabilities?.schemaReady === true}
            onClose={() => leaveDrawer(() => {})}
            onDirtyChange={handleDirty}
            onBusyChange={handleBusy}
            onSaved={handleSaved}
            onLoaded={drawer.onLoaded || onSourceLoaded}
            projectLabel={projectLabel}
            onViewFeedback={(feedbackId) => requestLeave(() => openDrawer({ mode: 'feedback', feedbackId, projectId: drawer.projectId || projectId }))}
            onManageBinding={(source) => leaveDrawer(() => manageSource(source))}
          />
        )
      )}
    </section>
  );
}
