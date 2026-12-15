import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useId,
  useMemo,
  useRef,
  useState
} from 'react';
import {
  Alert,
  Badge,
  Button,
  Card,
  Checkbox,
  Col,
  Collapse,
  Descriptions,
  Divider,
  Drawer,
  Dropdown,
  Empty,
  Input,
  InputNumber,
  Layout,
  Menu,
  message,
  Modal,
  Popover,
  Radio,
  Row,
  Select,
  Space,
  Spin,
  Switch,
  Table,
  Tabs,
  Tag,
  Tooltip,
  Typography
} from 'antd';
import {
  ApartmentOutlined,
  ArrowLeftOutlined,
  BellOutlined,
  BranchesOutlined,
  CheckCircleOutlined,
  ClockCircleOutlined,
  CloseOutlined,
  ClusterOutlined,
  ControlOutlined,
  CopyOutlined,
  DashboardOutlined,
  DeleteOutlined,
  DownOutlined,
  ExportOutlined,
  EyeOutlined,
  FileTextOutlined,
  FileSearchOutlined,
  MenuFoldOutlined,
  MenuOutlined,
  MenuUnfoldOutlined,
  PlusOutlined,
  ReloadOutlined,
  RobotOutlined,
  SearchOutlined,
  SettingOutlined,
  MoonOutlined,
  QuestionCircleOutlined,
  SunOutlined,
  TeamOutlined
} from '@ant-design/icons';
import Box from '@mui/material/Box';
import MuiButton from '@mui/material/Button';
import Paper from '@mui/material/Paper';
import Stack from '@mui/material/Stack';
import MuiTypography from '@mui/material/Typography';
import { Link, Navigate, Route, Routes, useLocation, useNavigate, useParams } from 'react-router-dom';
import Prism from 'prismjs';
import 'prismjs/components/prism-bash';
import 'prismjs/components/prism-java';
import 'prismjs/components/prism-json';
import 'prismjs/components/prism-jsx';
import 'prismjs/components/prism-markdown';
import 'prismjs/components/prism-python';
import 'prismjs/components/prism-sql';
import 'prismjs/components/prism-tsx';
import 'prismjs/components/prism-typescript';
import 'prismjs/components/prism-yaml';
import SeverityPolicySettings from './SeverityPolicySettings.jsx';
import { fetchApi, riskColor, statusColor } from './api.js';
import { formatDateTime, parseEventTime } from './dateTime.js';
import AutoFixProgress from './AutoFixProgress.jsx';
import ReviewMemoryPage from './reviewMemory/ReviewMemoryPage.jsx';
import ReviewMemorySummary from './reviewMemory/ReviewMemorySummary.jsx';
import FalsePositiveControl from './reviewMemory/FalsePositiveControl.jsx';
import LocalAssessmentAction, { eligibleAssessmentItems } from './LocalAssessmentAction.jsx';
import { FEEDBACK_STATUS_OPTIONS, MISSING_CONTEXT_TYPE_OPTIONS, REVIEW_FEEDBACK_REASON_OPTIONS } from './reviewMemory/feedbackModel.js';
import { AppFrameOperationsContext } from './appFrameOperations.js';
import {
  buildAppShellNavigation,
  readSidebarCollapsedPreference,
  resolveAppShellOpenKeys,
  resolveAppShellSelectedKey,
  resolveAppShellViewport,
  writeSidebarCollapsedPreference
} from './appShell.js';
import {
  AI_REVIEW_SETTINGS_TABS,
  DEFAULT_SETTINGS_ROUTE,
  registerSettingsNavigationGuard,
  requestSettingsNavigation,
  resolveSettingsRedirect,
  resolveSettingsSection,
  settingsSectionHasDirtyDraft
} from './settingsNavigation.js';
import CommandCenterPage from './command-center/CommandCenterPage.jsx';
import AgentRuntimeDashboard from './command-center/AgentRuntimeDashboard.jsx';
import ProjectConfigurationPage from './project-config/ProjectConfigurationPage.jsx';
import { createVisibilityRefreshLifecycle } from './visibilityRefreshLifecycle.js';
import {
  formatAgentFailureChain
} from './agentReviewTrace.js';
import {
  buildReviewJourney,
  buildReviewJourneys,
  resolveReviewSelectionKey,
  selectReviewJourneyEvents,
  reviewJourneyStatusLabel
} from './reviewJourney.js';
import {
  buildReviewHeroModel,
  buildStageAlertModel,
  isReviewJourneyDismissKey,
  isReviewStageActivationKey,
  resolveOpenReviewJourneyStage,
  reviewTimelineMode,
  shouldAnimateReview,
  visibleReviewJourneyStages
} from './reviewJourneyPresentation.js';
import { buildFinalResponse, buildReviewExecutionPresentation } from './reviewExecutionPresentation.js';
import { traceRetrievalReason } from './safeTracePresentation.js';
import {
  buildTerminalReviewResultPresentation,
  isTerminalReviewStatus,
  initializeFindingExpansionRegistry,
  mergeDeepLinkedFinding,
  resolveFindingDeepLink,
  resolveReviewPresentationKey,
  severityWeight,
  setReviewExpandedFindingIndexes
} from './reviewResultPresentation.js';
import {
  buildReviewImmersivePresentation,
  normalizeReviewWorkspaceMode,
  resolveReviewWorkspaceFrame
} from './reviewImmersivePresentation.js';
import ReviewImmersiveCanvas from './ReviewImmersiveCanvas.jsx';
import {
  agentBudgetLimits,
  bytesToKilobytes,
  kilobytesToBytes,
  normalizeAgentBudgets,
  normalizeGroupedReview,
  validateAgentBudgets,
  validateGroupedReview
} from './agentReviewBudgets.js';
import { normalizeAgentWorkerPool } from './agentWorkerPool.js';
import {
  agentConfigurationTestPollTimeoutMs,
  customAgentRuntime,
  defaultAgentRuntime,
  normalizeAgentRuntimeDraft,
  selectedRuntimeSettings,
  validateAgentRuntimeDraft
} from './agentReviewRuntime.js';
import {
  agentReviewConnection,
  buildReviewModelConnectionCatalog,
  connectionConfigurationStatus,
  resolveReviewModelConnectionSelection
} from './reviewModelConnections.js';
import {
  agentRuntimeDeleteAvailability,
  buildTestAgentRuntimeRequest,
  buildUpdateAgentRuntimeRequest,
  createAgentRuntimeDraft,
  matchesAgentRuntimeDeleteConfirmation,
  validateAgentRuntimeDraft as validateDynamicAgentRuntimeDraft
} from './agentRuntimeLifecycle.js';
import {
  applyReviewModelPreset,
  applyReviewModelVariant,
  buildReviewModelConnectionRequest,
  createReviewModelConnectionDraft,
  draftModelOptions,
  draftReasoningEfforts,
  normalizeReviewModelPresets,
  presetForDraft,
  presetProtocolOptions,
  validateReviewModelConnectionDraft
} from './reviewModelPresetLifecycle.js';
import { releaseNotes } from './releaseNotes.js';

const { Header, Content, Sider } = Layout;
const { Title, Text, Paragraph } = Typography;

const ReviewWorkspaceModeContext = createContext({
  mode: 'RESULT',
  reportMode: () => {}
});

function useReviewWorkspaceMode() {
  return useContext(ReviewWorkspaceModeContext);
}

const fineChangeTypes = new Set([
  'DB_SCHEMA',
  'DB_SQL',
  'ORM_MAPPING',
  'ENTITY_MODEL',
  'DATA_MIGRATION',
  'CACHE_KEY',
  'CACHE_TTL',
  'CACHE_INVALIDATION',
  'CACHE_READ_WRITE',
  'CACHE_SERIALIZATION',
  'MQ_PRODUCER',
  'MQ_CONSUMER',
  'MQ_MESSAGE_SCHEMA',
  'MQ_TOPIC_CONFIG',
  'MQ_RETRY_DLQ'
]);

const HOME_ROUTE = '/';
const TASK_LIST_ROUTE = '/tasks';
const FEEDBACK_ROUTE = '/risk-feedback';
const SETTINGS_ROUTE = '/settings';
const RELEASES_ROUTE = '/releases';
const HELP_ROUTE = '/help';
const REVIEW_LEARNING_UI_ENABLED = String(import.meta.env.VITE_REVIEW_LEARNING_UI_ENABLED || '').toLowerCase() === 'true';
const PROJECT_REVIEW_POLICY_UI_ENABLED = REVIEW_LEARNING_UI_ENABLED
  && String(import.meta.env.VITE_PROJECT_REVIEW_POLICY_UI_ENABLED || '').toLowerCase() === 'true';
const TASK_DETAIL_AUTO_IMMERSIVE_ENTRY_ENABLED = false;
const FINDING_REFINEMENT_ACTION_VISIBLE = false;
const JOB_QUEUE_REFRESH_EVENT = 'ai-review-job-queue-refresh';
const FAILURE_NOTIFICATION_REFRESH_EVENT = 'ai-review-failure-notification-refresh';
const TARGET_TYPE_OPTIONS = [
  { label: '后端', value: 'BACKEND' },
  { label: 'PC Web / H5', value: 'WEB_PC' },
  { label: 'iOS', value: 'APP_IOS' },
  { label: 'Android', value: 'APP_ANDROID' },
  { label: '跨端应用', value: 'APP_CROSS_PLATFORM' },
  { label: '通用', value: 'GENERAL' }
];
const TASK_TRIGGER_TYPE_OPTIONS = [
  { label: 'MR', value: 'GITLAB_MR_WEBHOOK' },
  { label: 'Push', value: 'GITLAB_PUSH_WEBHOOK' }
];
const TASK_REVIEW_STATUS_OPTIONS = [
  { label: '未触发审查', value: 'NOT_TRIGGERED' },
  { label: '审查中', value: 'REVIEWING' },
  { label: '无风险', value: 'NO_RISK' },
  { label: '低风险', value: 'LOW' },
  { label: '中风险', value: 'MINOR' },
  { label: '高风险', value: 'MAJOR' },
  { label: '紧急', value: 'CRITICAL' },
  { label: '已跳过', value: 'SKIPPED' },
  { label: '审查失败', value: 'REVIEW_FAILED' },
  { label: '部分完成', value: 'REVIEW_PARTIAL' },
  { label: '任务失败', value: 'TASK_FAILED' }
];
const PROJECT_TARGET_TYPE_OPTIONS = TARGET_TYPE_OPTIONS.filter(item => item.value !== 'APP_CROSS_PLATFORM');
const TARGET_TYPE_PATH_MAPPING_OPTIONS = TARGET_TYPE_OPTIONS.filter(
  item => !['GENERAL', 'APP_CROSS_PLATFORM'].includes(item.value)
);
const REVIEW_PROFILE_DROPDOWN_ITEMS = [
  { profileCode: 'backend-default-ai-review', label: '后端' },
  { profileCode: 'web-pc-default-ai-review', label: '前端' },
  { profileCode: 'app-android-default-ai-review', label: 'Android' },
  { profileCode: 'app-ios-default-ai-review', label: 'IOS' }
];
const REVIEW_PROFILE_DROPDOWN_LABELS = REVIEW_PROFILE_DROPDOWN_ITEMS.reduce(
  (labels, item) => ({ ...labels, [item.profileCode]: item.label }),
  {}
);
const DEFAULT_PUSH_REVIEW_POLICY = {
  reviewEngine: 'AGENT',
  agentSourceExportAllowed: true,
  aiReviewEnabled: true,
  triggerOnManual: true,
  triggerOnMr: true,
  triggerOnPush: true,
  triggerOnlyWhenRiskMatched: false,
  pushBranchPatterns: ['master'],
  pushMinChangedFiles: 10,
  pushMinDiffBytes: 30000,
  pushMinCommitCount: 3,
  pushMaxChangedFiles: -1,
  pushMaxDiffBytes: -1,
  pushDebounceSeconds: 300
};
const REVIEW_FEEDBACK_SOURCE_OPTIONS = [
  { label: '规则提醒', value: 'RULE_REMINDER' },
  { label: 'AI Finding', value: 'AI_FINDING' }
];
const REVIEW_FEEDBACK_TYPE_OPTIONS = [
  { label: '有用', value: 'USEFUL' },
  { label: '误判', value: 'FALSE_POSITIVE' },
  { label: '等级过高', value: 'LEVEL_TOO_HIGH' },
  { label: '重复提醒', value: 'DUPLICATE' },
  { label: '已修复', value: 'FIXED' }
];
const REVIEW_FEEDBACK_STATUS_OPTIONS = [
  { label: '待分析', value: 'PENDING' },
  { label: '有效反馈', value: 'VALID' },
  { label: '信息不足', value: 'INSUFFICIENT' },
  { label: '已忽略', value: 'IGNORED' },
  { label: '已沉淀', value: 'CONVERTED' }
];
const PROJECT_REVIEW_POLICY_TYPE_OPTIONS = [
  { label: '项目规则', value: 'PROJECT_RULE' },
  { label: '项目事实', value: 'CONTEXT_FACT' }
];

function targetTypeLabel(value) {
  return TARGET_TYPE_OPTIONS.find(item => item.value === value)?.label || value || '-';
}

function requestJobQueueRefresh() {
  window.dispatchEvent(new Event(JOB_QUEUE_REFRESH_EVENT));
  window.dispatchEvent(new Event(FAILURE_NOTIFICATION_REFRESH_EVENT));
}

function profileLabel(profile) {
  const labels = {
    ...REVIEW_PROFILE_DROPDOWN_LABELS,
    'app-cross-platform-default-ai-review': '跨端应用默认 AI Review'
  };
  return profile?.profileName || labels[profile?.profileCode] || profile?.profileCode || '-';
}

function currentRoute(location) {
  return `${location.pathname}${location.search || ''}${location.hash || ''}`;
}

function resolveBackTarget(location, fallbackPath) {
  const from = location?.state?.from;
  return typeof from === 'string' && from.trim() ? from : fallbackPath;
}

function confidenceLabel(value) {
  switch (value) {
    case 'HIGH':
      return '高';
    case 'MEDIUM':
      return '中';
    case 'LOW':
      return '低';
    default:
      return value || '-';
  }
}

function contextStatusLabel(value) {
  switch (value) {
    case 'SUFFICIENT':
      return '充分';
    case 'PARTIAL':
      return '部分';
    case 'INSUFFICIENT':
      return '不足';
    default:
      return value || '-';
  }
}

function missingContextLabel(value) {
  return MISSING_CONTEXT_TYPE_OPTIONS.find(item => item.value === value)?.label || value;
}

const REFINEMENT_CANDIDATE_SEVERITIES = new Set(['CRITICAL', 'MAJOR', 'HIGH']);
const REFINEMENT_CANDIDATE_CONTEXT_STATUSES = new Set(['PARTIAL', 'INSUFFICIENT']);

function isRefinementCandidate(finding) {
  return REFINEMENT_CANDIDATE_SEVERITIES.has(String(finding?.severity || '').toUpperCase())
    && REFINEMENT_CANDIDATE_CONTEXT_STATUSES.has(String(finding?.contextStatus || '').toUpperCase());
}

function refinementStatusColor(status) {
  switch (String(status || '').toUpperCase()) {
    case 'COMPLETED':
      return 'green';
    case 'FAILED':
      return 'red';
    default:
      return 'default';
  }
}

function refinementStatusLabel(status) {
  switch (String(status || '').toUpperCase()) {
    case 'COMPLETED':
      return '已完成';
    case 'FAILED':
      return '失败';
    default:
      return status || '未触发';
  }
}

function refinementTriggerReasonLabel(value) {
  switch (value) {
    case 'HIGH_IMPACT_CONTEXT_INSUFFICIENT':
      return '高影响且上下文不足';
    default:
      return value || '-';
  }
}

function sanitizeRefinementText(value) {
  return String(value ?? '')
    .replace(/Authorization:\s*Bearer\s+[^\s,;]+/gi, 'Authorization: Bearer ***')
    .replace(/\b[A-Za-z]:\\[^\s"',;]+/g, '[local-path]')
    .replace(/\b(?:sk|api|token|key)-[A-Za-z0-9._-]{8,}\b/gi, '[secret]')
    .slice(0, 500);
}

function normalizeTextList(value) {
  const raw = Array.isArray(value) ? value : (value ? [value] : []);
  return raw
    .map(item => {
      if (item && typeof item === 'object') {
        return item.text || item.summary || item.snippet || item.type || '';
      }
      return item;
    })
    .map(item => String(item || '').trim())
    .filter(Boolean);
}

function severityColor(value) {
  if (value === 'CRITICAL') return 'red';
  if (value === 'MAJOR') return 'volcano';
  if (value === 'MINOR') return 'gold';
  if (value === 'HIGH') return 'volcano';
  if (value === 'MEDIUM') return 'gold';
  if (value === 'LOW') return 'green';
  return riskColor(value);
}

function severityLabel(value) {
  switch (value) {
    case 'CRITICAL':
      return '紧急';
    case 'HIGH':
    case 'MAJOR':
      return '高风险';
    case 'MEDIUM':
    case 'MINOR':
      return '中风险';
    case 'LOW':
      return '低风险';
    default:
      return value || '-';
  }
}

function reviewFeedbackSourceLabel(value) {
  return REVIEW_FEEDBACK_SOURCE_OPTIONS.find(item => item.value === value)?.label || value || '-';
}

function reviewFeedbackTypeLabel(value) {
  return REVIEW_FEEDBACK_TYPE_OPTIONS.find(item => item.value === value)?.label || value || '-';
}

function reviewFeedbackReasonLabel(value) {
  return REVIEW_FEEDBACK_REASON_OPTIONS.find(item => item.value === value)?.label || value || '-';
}

function reviewFeedbackStatusLabel(value) {
  return REVIEW_FEEDBACK_STATUS_OPTIONS.find(item => item.value === value)?.label || value || '-';
}

function reviewFeedbackStatusColor(value) {
  if (value === 'VALID') return 'green';
  if (value === 'INSUFFICIENT') return 'orange';
  if (value === 'IGNORED') return 'default';
  if (value === 'CONVERTED') return 'purple';
  return 'blue';
}

function projectReviewPolicyTypeLabel(value) {
  return PROJECT_REVIEW_POLICY_TYPE_OPTIONS.find(item => item.value === value)?.label || value || '-';
}

function projectReviewPolicyTypeColor(value) {
  if (value === 'PROJECT_RULE') return 'blue';
  if (value === 'CONTEXT_FACT') return 'cyan';
  return 'default';
}

function reviewFeedbackTypeColor(value) {
  if (value === 'USEFUL' || value === 'FIXED') return 'green';
  if (value === 'FALSE_POSITIVE') return 'red';
  if (value === 'LEVEL_TOO_HIGH') return 'orange';
  if (value === 'DUPLICATE') return 'purple';
  return 'default';
}

function defaultReasonTypeForFeedback(feedbackType) {
  if (feedbackType === 'LEVEL_TOO_HIGH') return 'LEVEL_TOO_HIGH';
  if (feedbackType === 'DUPLICATE') return 'DUPLICATE';
  return 'OTHER';
}

function taskReviewStatusLabel(value) {
  return TASK_REVIEW_STATUS_OPTIONS.find(item => item.value === value)?.label || value || '-';
}

function taskReviewStatusColor(value) {
  return {
    NOT_TRIGGERED: 'default',
    REVIEWING: 'processing',
    NO_RISK: 'green',
    LOW: 'green',
    MINOR: 'gold',
    MAJOR: 'volcano',
    CRITICAL: 'red',
    SKIPPED: 'default',
    REVIEW_FAILED: 'red',
    REVIEW_PARTIAL: 'gold',
    TASK_FAILED: 'red'
  }[value] || 'default';
}

function terminalReviewStatusFromTask(value) {
  const status = String(value || '').toUpperCase();
  if (status === 'SKIPPED') return 'SKIPPED';
  if (status === 'REVIEW_FAILED' || status === 'TASK_FAILED') return 'FAILED';
  if (status === 'REVIEW_PARTIAL') return 'PARTIAL';
  if (status === 'CANCELLED') return 'CANCELLED';
  return null;
}

function taskExecutionStatusLabel(value) {
  return {
    PENDING: '待处理',
    QUEUED: '排队中',
    RUNNING: '执行中',
    SUCCESS: '已完成',
    FAILED: '失败',
    CANCELLED: '已取消',
    SKIPPED: '已跳过'
  }[String(value || '').toUpperCase()] || value || '-';
}

function taskExecutionStatusColor(value) {
  return {
    PENDING: 'blue',
    QUEUED: 'blue',
    RUNNING: 'processing',
    SUCCESS: 'green',
    FAILED: 'red',
    CANCELLED: 'default',
    SKIPPED: 'gold'
  }[String(value || '').toUpperCase()] || 'default';
}

function codeQualitySummary(review, findings) {
  if (review?.status === 'RUNNING') return 'AI Review 正在执行，完成后会自动刷新。';
  if (review?.status === 'FAILED') return review?.errorMessage || 'AI Review 执行失败。';
  if (review?.status === 'SKIPPED') return review?.errorMessage || 'AI Review 已跳过。';
  if (findings.length > 0) {
    const highCount = findings.filter(item => ['CRITICAL', 'HIGH', 'MAJOR'].includes(item.severity)).length;
    const mediumCount = findings.filter(item => ['MEDIUM', 'MINOR'].includes(item.severity)).length;
    const lowCount = findings.filter(item => item.severity === 'LOW').length;
    return `发现 ${findings.length} 个代码质量问题，其中高风险 ${highCount} 个，中风险 ${mediumCount} 个${lowCount ? `，低风险 ${lowCount} 个` : ''}。`;
  }
  if (!review?.summary || review.summary === '**Findings**') return '未解析到结构化代码质量问题。';
  return review.summary;
}

function categoryLabel(value) {
  switch (value) {
    case 'CODE_QUALITY':
      return '代码质量';
    case 'CORRECTNESS':
      return '正确性';
    case 'SECURITY':
      return '安全';
    case 'TRANSACTION':
      return '事务一致性';
    case 'SQL_PERFORMANCE':
      return 'SQL 性能';
    case 'CACHE_CONSISTENCY':
      return '缓存一致性';
    case 'MQ_CONSISTENCY':
      return 'MQ 一致性';
    case 'EXCEPTION_HANDLING':
      return '异常处理';
    case 'TEST_GAP':
      return '测试缺口';
    default:
      return value || '-';
  }
}

function sourceLabel(value) {
  switch (value) {
    case 'OPENAI':
      return 'OpenAI';
    case 'ANTHROPIC':
      return 'Claude';
    case 'DEEPSEEK':
      return 'DeepSeek';
    case 'XIAOMIMO':
      return 'XiaoMIMO';
    case 'GLM':
      return 'GLM';
    case 'CUSTOM':
      return '自定义';
    case 'CODEX_CLI':
      return 'Codex CLI（历史）';
    case 'OPENAI_API':
      return 'OpenAI API（历史）';
    case 'ANTHROPIC_API':
      return 'Anthropic API（历史）';
    default:
      return value || '-';
  }
}

function reviewConnectionProtocolLabel(value) {
  switch (value) {
    case 'OPENAI_RESPONSES':
      return 'OpenAI Responses';
    case 'ANTHROPIC_COMPATIBLE':
      return 'Anthropic Compatible';
    case 'ANTHROPIC_MESSAGES':
      return 'Anthropic Messages';
    case 'OPENAI_CHAT_COMPATIBLE':
      return 'OpenAI Chat Compatible';
    default:
      return value || '-';
  }
}

function reviewConnectionStatusLabel(value) {
  switch (value) {
    case connectionConfigurationStatus.READY:
      return '可用';
    case connectionConfigurationStatus.UNAVAILABLE:
      return '不可用';
    case connectionConfigurationStatus.DISABLED:
      return '未启用';
    case connectionConfigurationStatus.WORKER_UNSUPPORTED:
      return 'Worker 不支持';
    default:
      return '配置不完整';
  }
}

function reviewConnectionStatusColor(value) {
  switch (value) {
    case connectionConfigurationStatus.READY:
      return 'green';
    case connectionConfigurationStatus.WORKER_UNSUPPORTED:
      return 'orange';
    case connectionConfigurationStatus.UNAVAILABLE:
      return 'red';
    case connectionConfigurationStatus.INCOMPLETE:
      return 'gold';
    default:
      return 'default';
  }
}

function taskTypeLabel(value) {
  if (value === 'GITLAB_MR_WEBHOOK') return 'MR';
  if (value === 'GITLAB_PUSH_WEBHOOK') return 'Push';
  if (value === 'CODE_QUALITY_MANUAL') return '手动';
  if (value === 'AUTO_FIX_REVIEW') return '修复复审';
  return value || '-';
}

function taskTitle(detail) {
  if (!detail) return '-';
  if (detail.triggerType === 'GITLAB_PUSH_WEBHOOK') {
    return `${detail.projectName} Push ${detail.commitSha ? detail.commitSha.slice(0, 8) : ''}`.trim();
  }
  if (detail.triggerType === 'GITLAB_MR_WEBHOOK') return `${detail.projectName} MR !${detail.mrId || '-'}`;
  return `${detail.projectName} ${taskTypeLabel(detail.triggerType)}`;
}

function branchSummary(detail) {
  if (!detail) return '-';
  if (detail.triggerType === 'GITLAB_PUSH_WEBHOOK') return `推送分支：${detail.sourceBranch || '-'}`;
  return `${detail.sourceBranch || '-'} -> ${detail.targetBranch || '-'}`;
}

function taskListBranchText(row) {
  if (!row) return '-';
  if (row.triggerType === 'GITLAB_PUSH_WEBHOOK') return `推送分支：${row.sourceBranch || '-'}`;
  return `${row.sourceBranch || '-'} -> ${row.targetBranch || '-'}`;
}

function cleanAiMarkdown(text) {
  if (!text) return '';
  return text
    .replace(/\[([^\]]+)]\(<?[^)>\n]+>?\)/g, '$1')
    .replace(/`([^`]+)`/g, '$1');
}

function codeLocationText(filePath, startLine, endLine) {
  if (!filePath) return '-';
  if (startLine == null) return filePath;
  const lineRange = endLine != null && endLine !== startLine ? `${startLine}-${endLine}` : `${startLine}`;
  return `${filePath}:${lineRange}`;
}

function normalizeCodePath(path) {
  return String(path || '')
    .replace(/\\/g, '/')
    .replace(/^[ab]\//, '')
    .replace(/^\/+/, '');
}

function findChangedFileForFinding(finding, changedFilesSummary) {
  const files = Array.isArray(changedFilesSummary?.files) ? changedFilesSummary.files : [];
  const verified = finding?.anchor?.status === 'MATCHED' && finding.anchor.location;
  if (verified && !verified.source) {
    const matches = files.filter(file => {
      const path = verified.side === 'OLD' ? file.oldPath || file.old_path : file.newPath || file.new_path;
      return (path || file.path) === verified.filePath;
    });
    return matches.length === 1 ? matches[0] : null;
  }
  const targetPath = normalizeCodePath(finding?.filePath);
  if (!targetPath) return null;
  const exact = files.filter(file => [file.path, file.newPath, file.oldPath].includes(finding.filePath));
  if (exact.length) return exact.length === 1 ? exact[0] : null;
  const matches = files.filter(file => {
    const candidates = [file.path, file.newPath, file.oldPath].map(normalizeCodePath).filter(Boolean);
    return candidates.some(candidate => (
      candidate === targetPath
      || candidate.endsWith(`/${targetPath}`)
      || targetPath.endsWith(`/${candidate}`)
    ));
  });
  return matches.length === 1 ? matches[0] : null;
}

function parseUnifiedDiff(diffText) {
  const lines = String(diffText || '').split(/\r?\n/);
  const hunks = [];
  let current = null;
  let oldLine = 0;
  let newLine = 0;

  lines.forEach((line, index) => {
    if (index === lines.length - 1 && line === '') return;
    const hunkMatch = line.match(/^@@\s+-(\d+)(?:,(\d+))?\s+\+(\d+)(?:,(\d+))?\s+@@/);
    if (hunkMatch) {
      current = {
        id: `hunk-${hunks.length}`,
        header: line,
        oldStart: Number(hunkMatch[1]),
        oldCount: Number(hunkMatch[2] ?? 1),
        newStart: Number(hunkMatch[3]),
        newCount: Number(hunkMatch[4] ?? 1),
        lines: []
      };
      oldLine = current.oldStart;
      newLine = current.newStart;
      hunks.push(current);
      return;
    }

    if (!current) {
      if (line.startsWith('diff --') || line.startsWith('index ') || line.startsWith('--- ') || line.startsWith('+++ ') || line === '') {
        return;
      }
      current = {
        id: 'hunk-raw',
        header: 'Diff',
        oldStart: null,
        newStart: null,
        oldCount: null,
        newCount: null,
        lines: []
      };
      hunks.push(current);
    }

    if (line.startsWith('\\')) {
      current.lines.push({ type: 'meta', text: line, oldLine: null, newLine: null });
      return;
    }
    const insideHunk = current.oldStart != null && (
      oldLine < current.oldStart + current.oldCount || newLine < current.newStart + current.newCount
    );
    if (line.startsWith('+') && (insideHunk || !line.startsWith('+++'))) {
      current.lines.push({ type: 'add', text: line.slice(1), oldLine: null, newLine });
      newLine += 1;
      return;
    }
    if (line.startsWith('-') && (insideHunk || !line.startsWith('---'))) {
      current.lines.push({ type: 'delete', text: line.slice(1), oldLine, newLine: null });
      oldLine += 1;
      return;
    }

    const text = line.startsWith(' ') ? line.slice(1) : line;
    current.lines.push({
      type: current.oldStart == null ? 'raw' : 'context',
      text,
      oldLine: current.oldStart == null ? null : oldLine,
      newLine: current.newStart == null ? null : newLine
    });
    if (current.oldStart != null) oldLine += 1;
    if (current.newStart != null) newLine += 1;
  });

  return hunks;
}

function buildSideBySideRows(parsedDiff, targetStartLine, targetEndLine, targetSide = 'NEW') {
  const start = Number(targetStartLine);
  const end = Number(targetEndLine ?? targetStartLine);
  const hasTarget = Number.isFinite(start);
  const rows = [];

  parsedDiff.forEach(hunk => {
    hunk.lines.forEach((line, index) => {
      const number = targetSide === 'OLD' ? line.oldLine : line.newLine;
      const highlight = hasTarget && number != null && number >= start && number <= end;
      rows.push({
        id: `${hunk.id}-${index}`,
        type: line.type,
        oldLine: line.oldLine ?? '',
        newLine: line.newLine ?? '',
        oldText: line.type === 'add' ? '' : line.text,
        newText: line.type === 'delete' ? '' : line.text,
        highlight
      });
    });
  });

  return rows;
}

function diffLanguageForPath(filePath) {
  const extension = String(filePath || '').split('.').pop()?.toLowerCase();
  return {
    java: 'java',
    py: 'python',
    js: 'javascript',
    jsx: 'jsx',
    ts: 'typescript',
    tsx: 'tsx',
    sql: 'sql',
    xml: 'xml',
    json: 'json',
    yml: 'yaml',
    yaml: 'yaml',
    css: 'css',
    scss: 'css',
    sh: 'shell',
    bash: 'shell',
    md: 'markdown'
  }[extension] || 'text';
}

function prismGrammarForLanguage(language) {
  const grammarName = {
    shell: 'bash',
    xml: 'markup'
  }[language] || language;
  return Prism.languages[grammarName] || null;
}

function prismTokenClassName(token) {
  const aliases = Array.isArray(token.alias) ? token.alias : token.alias ? [token.alias] : [];
  return ['token', token.type, ...aliases].join(' ');
}

function renderPrismTokens(tokens, keyPrefix = 'token') {
  return tokens.map((token, index) => {
    if (typeof token === 'string') return token;
    const content = Array.isArray(token.content)
      ? renderPrismTokens(token.content, `${keyPrefix}-${index}`)
      : token.content;
    return (
      <span key={`${keyPrefix}-${index}`} className={prismTokenClassName(token)}>
        {content}
      </span>
    );
  });
}

function SyntaxHighlightedCode({ text, language }) {
  const content = String(text || '');
  const grammar = prismGrammarForLanguage(language);
  return grammar ? renderPrismTokens(Prism.tokenize(content, grammar)) : content;
}

function hunkLineCounts(hunk) {
  return hunk.lines.reduce((counts, line) => {
    if (line.type === 'context' || line.type === 'delete') counts.oldCount += 1;
    if (line.type === 'context' || line.type === 'add') counts.newCount += 1;
    return counts;
  }, { oldCount: 0, newCount: 0 });
}

function validateParsedHunks(parsedDiff) {
  for (const hunk of parsedDiff) {
    if (hunk.oldStart == null || hunk.newStart == null) {
      return 'Patch 缺少标准 unified diff hunk 行号。';
    }
    const counts = hunkLineCounts(hunk);
    if (counts.oldCount !== hunk.oldCount || counts.newCount !== hunk.newCount) {
      return `Patch hunk 行数与头部声明不一致：${hunk.header}`;
    }
  }
  return null;
}

function sourceLineMatches(lines, lineNumber, text) {
  return !Array.isArray(lines) || lines[lineNumber - 1] === text;
}

function validateDiffAgainstSources(parsedDiff, leftLines, rightLines) {
  const hunkError = validateParsedHunks(parsedDiff);
  if (hunkError) return hunkError;
  for (const hunk of parsedDiff) {
    for (const line of hunk.lines) {
      if (
        (line.type === 'context' || line.type === 'delete')
        && !sourceLineMatches(leftLines, line.oldLine, line.text)
      ) {
        return `保存的 Diff 与左侧源码不匹配：${hunk.header}`;
      }
      if (
        (line.type === 'context' || line.type === 'add')
        && !sourceLineMatches(rightLines, line.newLine, line.text)
      ) {
        return `保存的 Diff 与右侧源码不匹配：${hunk.header}`;
      }
    }
  }
  return null;
}

function applyUnifiedDiffToLines(parsedDiff, baseLines) {
  const hunkError = validateParsedHunks(parsedDiff);
  if (hunkError) return { error: hunkError, lines: null };
  const result = [];
  let baseIndex = 0;
  for (const hunk of parsedDiff) {
    const hunkStartIndex = hunk.oldCount === 0 ? hunk.oldStart : hunk.oldStart - 1;
    if (hunkStartIndex < baseIndex || hunkStartIndex > baseLines.length) {
      return { error: `Patch hunk 行号超出当前源码范围：${hunk.header}`, lines: null };
    }
    result.push(...baseLines.slice(baseIndex, hunkStartIndex));
    baseIndex = hunkStartIndex;
    for (const line of hunk.lines) {
      if (line.type === 'meta') continue;
      if (line.type === 'add') {
        result.push(line.text);
        continue;
      }
      if (baseLines[baseIndex] !== line.text) {
        return { error: `Patch 上下文与当前源码不匹配：${hunk.header}`, lines: null };
      }
      if (line.type === 'context') result.push(line.text);
      baseIndex += 1;
    }
  }
  result.push(...baseLines.slice(baseIndex));
  return { error: null, lines: result };
}

function linesBeforeHunk(start, count, consumed) {
  return Math.max(0, start - consumed - (count === 0 ? 0 : 1));
}

function consumedAfterHunk(start, count) {
  return start + (count === 0 ? 0 : count - 1);
}

function contextRow(gap, offset, leftLines, rightLines) {
  const oldLine = gap.oldStart + offset;
  const newLine = gap.newStart + offset;
  return {
    id: `${gap.id}-context-${offset}`,
    type: 'context',
    oldLine,
    newLine,
    oldText: leftLines[oldLine - 1] ?? '',
    newText: rightLines[newLine - 1] ?? '',
    highlight: false
  };
}

function appendGapRows(rows, gap, gapExpansions, leftLines, rightLines) {
  if (gap.count <= 0) return;
  const expansion = gapExpansions[gap.id] || {};
  const topCount = Math.min(gap.count, expansion.top || 0);
  const bottomCount = Math.min(gap.count - topCount, expansion.bottom || 0);
  for (let offset = 0; offset < topCount; offset += 1) {
    rows.push(contextRow(gap, offset, leftLines, rightLines));
  }
  const hiddenCount = gap.count - topCount - bottomCount;
  if (hiddenCount > 0) {
    rows.push({
      id: `${gap.id}-collapsed`,
      type: 'gap',
      gap,
      hiddenCount
    });
  }
  for (let offset = gap.count - bottomCount; offset < gap.count; offset += 1) {
    rows.push(contextRow(gap, offset, leftLines, rightLines));
  }
}

function buildExpandedRows(parsedDiff, sourceContext, viewType, gapExpansions, targetStartLine, targetEndLine, targetSide) {
  const leftLines = Array.isArray(sourceContext?.left?.lines) ? sourceContext.left.lines : [];
  let rightLines = Array.isArray(sourceContext?.right?.lines) ? sourceContext.right.lines : [];
  if (viewType === 'FIX_PREVIEW') {
    const applied = applyUnifiedDiffToLines(parsedDiff, leftLines);
    if (applied.error) return { error: applied.error, rows: null };
    rightLines = applied.lines;
  } else {
    const sourceError = validateDiffAgainstSources(
      parsedDiff,
      sourceContext?.left ? leftLines : null,
      sourceContext?.right ? rightLines : null
    );
    if (sourceError) return { error: sourceError, rows: null };
  }

  const rows = [];
  let oldConsumed = 0;
  let newConsumed = 0;
  for (const [hunkIndex, hunk] of parsedDiff.entries()) {
    const counts = hunkLineCounts(hunk);
    const oldGapCount = linesBeforeHunk(hunk.oldStart, counts.oldCount, oldConsumed);
    const newGapCount = linesBeforeHunk(hunk.newStart, counts.newCount, newConsumed);
    if (oldGapCount !== newGapCount) {
      return { error: `完整源码与 Diff 的隐藏上下文范围不一致：${hunk.header}`, rows: null };
    }
    appendGapRows(rows, {
      id: `gap-${hunkIndex}`,
      oldStart: oldConsumed + 1,
      newStart: newConsumed + 1,
      count: oldGapCount
    }, gapExpansions, leftLines, rightLines);
    rows.push(...buildSideBySideRows([hunk], targetStartLine, targetEndLine, targetSide));
    oldConsumed = consumedAfterHunk(hunk.oldStart, counts.oldCount);
    newConsumed = consumedAfterHunk(hunk.newStart, counts.newCount);
  }
  const oldTailCount = leftLines.length - oldConsumed;
  const newTailCount = rightLines.length - newConsumed;
  if (oldTailCount !== newTailCount) {
    return { error: '完整源码与 Diff 的隐藏上下文范围不一致。', rows: null };
  }
  appendGapRows(rows, {
    id: 'gap-tail',
    oldStart: oldConsumed + 1,
    newStart: newConsumed + 1,
    count: oldTailCount
  }, gapExpansions, leftLines, rightLines);
  return { error: null, rows };
}

function changeTypeLabel(value) {
  const labels = {
    API: '接口',
    DB: '数据库',
    DB_SCHEMA: 'DB 表结构',
    DB_SQL: 'SQL',
    ORM_MAPPING: 'ORM/MyBatis 映射',
    ENTITY_MODEL: '实体模型',
    DATA_MIGRATION: '数据迁移',
    CACHE: '缓存',
    CACHE_KEY: '缓存 Key',
    CACHE_TTL: '缓存 TTL',
    CACHE_INVALIDATION: '缓存失效',
    CACHE_READ_WRITE: '缓存读写',
    CACHE_SERIALIZATION: '缓存序列化',
    MQ: 'MQ',
    MQ_PRODUCER: 'MQ 生产者',
    MQ_CONSUMER: 'MQ 消费者',
    MQ_MESSAGE_SCHEMA: 'MQ 消息结构',
    MQ_TOPIC_CONFIG: 'MQ Topic/消费组配置',
    MQ_RETRY_DLQ: 'MQ 重试/死信',
    CONFIG: '配置'
  };
  return labels[value] || value || '-';
}

function reminderGroupKey(category) {
  if (['DB', 'DB_DATA_WRITE', 'DB_SCHEMA', 'DB_SQL', 'ORM_MAPPING', 'ENTITY_MODEL', 'DATA_MIGRATION'].includes(category)) return 'DB';
  if (['MQ', 'MQ_CONFIG', 'MQ_PRODUCER', 'MQ_CONSUMER', 'MQ_MESSAGE_SCHEMA', 'MQ_TOPIC_CONFIG', 'MQ_RETRY_DLQ'].includes(category)) return 'MQ';
  if (['CACHE', 'CACHE_WRITE_DELETE', 'CACHE_KEY', 'CACHE_TTL', 'CACHE_INVALIDATION', 'CACHE_READ_WRITE', 'CACHE_SERIALIZATION'].includes(category)) return 'CACHE';
  if (category === 'CONFIG') return 'CONFIG';
  return category || 'OTHER';
}

const reminderGroupMeta = {
  DB: { label: 'DB', titleColor: '#526a7a', sort: 1 },
  MQ: { label: 'MQ', titleColor: '#d48806', sort: 2 },
  CACHE: { label: 'Redis', titleColor: '#cf1322', sort: 3 },
  CONFIG: { label: 'Nacos', titleColor: '#1677ff', sort: 4 },
  OTHER: { label: '其他提醒', titleColor: '#595959', sort: 99 }
};

function buildReminderGroups(riskItems) {
  const groups = new Map();
  for (const item of riskItems) {
    const key = reminderGroupKey(item.category);
    const meta = reminderGroupMeta[key] || {
      label: `${changeTypeLabel(item.category)}提醒`,
      titleColor: '#595959',
      sort: 90
    };
    if (!groups.has(key)) {
      groups.set(key, { key, ...meta, items: [], categories: new Set() });
    }
    groups.get(key).items.push(item);
    if (item.category) groups.get(key).categories.add(item.category);
  }
  return [...groups.values()]
    .map(group => ({ ...group, categories: [...group.categories] }))
    .sort((a, b) => a.sort - b.sort || a.label.localeCompare(b.label));
}

function schedulerStatusColor(status) {
  return {
    QUEUED: 'default',
    RUNNING: 'processing',
    SUCCESS: 'success',
    PARTIAL: 'warning',
    FAILED: 'error',
    SKIPPED: 'warning'
  }[status] || 'default';
}

function schedulerStatusLabel(status) {
  return {
    QUEUED: '排队中',
    RUNNING: '运行中',
    SUCCESS: '已完成',
    PARTIAL: '部分完成',
    FAILED: '失败',
    SKIPPED: '已跳过'
  }[status] || status || '-';
}

function jobDurationText(job) {
  const start = parseEventTime(job?.startedAt || job?.queuedAt);
  const end = parseEventTime(job?.finishedAt || job?.updatedAt);
  if (!start || !end) return '-';
  return formatDuration(Math.max(0, (end - start) / 1000));
}

function JobQueueModal({ open, queue, onClose, onOpenTask, onCancelJob }) {
  const groups = Array.isArray(queue?.groups) ? queue.groups : [];
  const canCancelJob = job => ['QUEUED', 'RUNNING'].includes(job?.status);
  const reviewColumns = [
    {
      title: '模型',
      width: 180,
      render: (_, row) => row.displayName || row.provider || row.label || '-'
    },
    { title: 'Provider', dataIndex: 'provider', width: 120, render: value => value || '-' },
    { title: 'Model', dataIndex: 'model', width: 180, ellipsis: true, render: value => value || '-' },
    { title: 'Review Key', dataIndex: 'reviewKey', width: 150, ellipsis: true, render: value => value || '-' },
    { title: '状态', dataIndex: 'status', width: 100, render: value => <Tag color={schedulerStatusColor(value)}>{schedulerStatusLabel(value)}</Tag> },
    { title: '排队时间', dataIndex: 'queuedAt', width: 190, render: formatDateTime },
    { title: '开始时间', dataIndex: 'startedAt', width: 190, render: formatDateTime },
    { title: '耗时', width: 90, render: (_, row) => jobDurationText(row) },
    { title: '错误', dataIndex: 'errorMessage', ellipsis: true, render: value => value || '-' },
    {
      title: '操作',
      width: 150,
      render: (_, row) => (
        <Space size={4}>
          <Button type="link" size="small" onClick={() => onOpenTask?.(row.taskId)}>详情</Button>
          {canCancelJob(row) && (
            <Button danger type="link" size="small" onClick={() => onCancelJob?.(row)}>中断</Button>
          )}
        </Space>
      )
    }
  ];
  const fixColumns = [
    { title: '风险点', dataIndex: 'findingIndex', width: 90, render: value => value == null ? '-' : `#${value}` },
    { title: '文件', dataIndex: 'filePath', ellipsis: true, render: value => value || '-' },
    { title: '状态', dataIndex: 'status', width: 100, render: value => <Tag color={schedulerStatusColor(value)}>{schedulerStatusLabel(value)}</Tag> },
    { title: '排队时间', dataIndex: 'queuedAt', width: 190, render: formatDateTime },
    { title: '开始时间', dataIndex: 'startedAt', width: 190, render: formatDateTime },
    { title: '耗时', width: 90, render: (_, row) => jobDurationText(row) },
    { title: '错误', dataIndex: 'errorMessage', ellipsis: true, render: value => value || '-' },
    {
      title: '操作',
      width: 120,
      render: (_, row) => (
        <Space size={4}>
          <Button type="link" size="small" onClick={() => onOpenTask?.(row.taskId)}>详情</Button>
          {canCancelJob(row) && (
            <Button danger type="link" size="small" onClick={() => onCancelJob?.(row)}>中断</Button>
          )}
        </Space>
      )
    }
  ];
  return (
    <Modal title="AI Review 调度队列" open={open} onCancel={onClose} footer={null} width="min(1100px, 96vw)">
      <div className="bounded-modal-scroll">
        {groups.length === 0 ? (
          <Empty description="暂无调度任务" />
        ) : (
          <Collapse
            items={groups.map(group => {
              const reviewJobs = Array.isArray(group.reviewJobs) ? group.reviewJobs : (group.reviewJob ? [group.reviewJob] : []);
              const activeReviewCount = reviewJobs.filter(job => ['QUEUED', 'RUNNING'].includes(job.status)).length;
              const activeFixCount = (group.fixPreviewJobs || []).filter(job => ['QUEUED', 'RUNNING'].includes(job.status)).length;
              return {
                key: group.taskId,
                label: (
                  <Space wrap>
                    <Text strong>任务 #{group.taskId}</Text>
                    <Text>{group.projectName || '-'}</Text>
                    {reviewJobs.length > 0 && (
                      <Tag color={activeReviewCount > 0 ? 'processing' : 'default'}>
                        Review {reviewJobs.length} 个{activeReviewCount > 0 ? `，${activeReviewCount} 个进行中` : ''}
                      </Tag>
                    )}
                    {activeFixCount > 0 && <Tag color="processing">修复预览 {activeFixCount} 个进行中</Tag>}
                  </Space>
                ),
                children: (
                  <Space direction="vertical" className="full-width">
                    {reviewJobs.length > 0 ? (
                      <>
                        <Descriptions
                          size="small"
                          column={2}
                          items={[
                            { key: 'triggerType', label: '触发类型', children: group.triggerType || '-' },
                            { key: 'branch', label: '分支', children: taskListBranchText(group) }
                          ]}
                        />
                        <Table
                          size="small"
                          rowKey="id"
                          columns={reviewColumns}
                          dataSource={reviewJobs}
                          pagination={false}
                          scroll={{ x: 1250 }}
                        />
                      </>
                    ) : (
                      <div className="job-queue-review-row">
                        <Alert className="job-queue-review-descriptions" type="info" showIcon message="该任务当前只有修复预览调度记录" />
                        <Button type="link" onClick={() => onOpenTask?.(group.taskId)}>查看任务详情</Button>
                      </div>
                    )}
                    <Table
                      size="small"
                      rowKey="id"
                      columns={fixColumns}
                      dataSource={group.fixPreviewJobs || []}
                      pagination={false}
                    />
                  </Space>
                )
              };
            })}
          />
        )}
      </div>
    </Modal>
  );
}

function FailureNotificationsModal({ open, notifications, onClose, onOpenTask }) {
  const items = Array.isArray(notifications?.items) ? notifications.items : [];
  const columns = [
    {
      title: '任务',
      dataIndex: 'taskId',
      width: 90,
      render: value => value ? `#${value}` : '-'
    },
    { title: '项目', dataIndex: 'projectName', width: 180, ellipsis: true, render: value => value || '-' },
    { title: '触发类型', dataIndex: 'triggerType', width: 120, render: value => taskTypeLabel(value) },
    { title: '分支', width: 220, ellipsis: true, render: (_, row) => taskListBranchText(row) },
    {
      title: 'Provider',
      dataIndex: 'provider',
      width: 130,
      render: value => value ? sourceLabel(value) : '-'
    },
    { title: '失败原因', dataIndex: 'errorMessage', width: 260, ellipsis: true, render: value => value || '-' },
    { title: '失败时间', dataIndex: 'createdAt', width: 190, render: formatDateTime },
    {
      title: '操作',
      width: 90,
      render: (_, row) => <Button type="link" size="small" onClick={() => onOpenTask?.(row.taskId)}>详情</Button>
    }
  ];
  return (
    <Modal
      title="AI Review 失败通知"
      open={open}
      onCancel={onClose}
      footer={null}
      width="min(1180px, 96vw)"
    >
      <div className="bounded-modal-scroll">
        {items.length === 0 ? (
          <Empty description="最近 24 小时暂无 AI Review 执行失败" />
        ) : (
          <Table
            size="small"
            rowKey="id"
            columns={columns}
            dataSource={items}
            pagination={false}
            scroll={{ x: 1120 }}
          />
        )}
      </div>
    </Modal>
  );
}

const artifactTypeLabels = {
  SQL: 'SQL',
  REDIS_COMMAND: 'Redis 命令',
  MQ_CONFIG_CODE: 'MQ 配置',
  NACOS_CONFIG: 'Nacos 配置'
};

function artifactLanguageLabel(language) {
  return {
    sql: 'SQL',
    text: 'TEXT',
    java: 'JAVA',
    yaml: 'YAML',
    properties: 'PROPERTIES'
  }[language] || String(language || 'TEXT').toUpperCase();
}

function artifactCodeClassName(artifact) {
  const language = artifact?.language;
  return [
    'maintenance-artifact-code',
    ['java', 'sql', 'yaml'].includes(language) ? 'maintenance-artifact-code-dark' : '',
    language === 'java' ? 'maintenance-artifact-code-java' : '',
    language === 'sql' ? 'maintenance-artifact-code-sql' : '',
    language === 'yaml' ? 'maintenance-artifact-code-yaml' : ''
  ]
    .filter(Boolean)
    .join(' ');
}

function renderArtifactCode(artifact) {
  const content = String(artifact?.content || '');
  const tokenPattern = artifact?.language === 'java'
    ? /(\/\/.*|"[^"\\]*(?:\\.[^"\\]*)*"|'[^'\\]*(?:\\.[^'\\]*)*'|@\w+|\b(?:public|private|protected|return|new|class|interface|void|static|final|true|false|null)\b|\b(?:Queue|Binding|TopicExchange|DirectExchange|FanoutExchange|HeadersExchange|CustomExchange|BindingBuilder)\b)/g
    : artifact?.language === 'sql'
      ? /(--.*|\/\*[\s\S]*?\*\/|"[^"\\]*(?:\\.[^"\\]*)*"|'[^'\\]*(?:\\.[^'\\]*)*'|\b(?:CREATE|ALTER|DROP|TABLE|PRIMARY|KEY|NOT|NULL|DEFAULT|COMMENT|INDEX|UNIQUE|INSERT|INTO|VALUES|UPDATE|SET|DELETE|FROM|SELECT|WHERE|JOIN|LEFT|RIGHT|INNER|OUTER|ON|AND|OR|INT|BIGINT|VARCHAR|CHAR|TEXT|DATETIME|TIMESTAMP|DECIMAL|BOOLEAN|TINYINT|AUTO_INCREMENT)\b)/gi
      : artifact?.language === 'yaml'
        ? /(#.*|"[^"\\]*(?:\\.[^"\\]*)*"|'[^'\\]*(?:\\.[^'\\]*)*'|\b(?:true|false|null)\b|^[ \t-]*[A-Za-z0-9_.-]+(?=\s*:))/gim
        : null;
  if (!tokenPattern) return content;
  const lines = content.split('\n');
  return lines.flatMap((line, lineIndex) => {
    const parts = [];
    let lastIndex = 0;
    for (const match of line.matchAll(tokenPattern)) {
      if (match.index > lastIndex) parts.push(line.slice(lastIndex, match.index));
      const token = match[0];
      const className = token.startsWith('//')
        || token.startsWith('--')
        || token.startsWith('/*')
        || token.startsWith('#')
        ? 'code-token-comment'
        : token.startsWith('"') || token.startsWith("'")
          ? 'code-token-string'
          : token.startsWith('@')
            ? 'code-token-annotation'
            : artifact?.language === 'yaml' && /^[ \t-]*[A-Za-z0-9_.-]+$/.test(token)
              ? 'code-token-type'
            : artifact?.language === 'java' && /^[A-Z]/.test(token)
              ? 'code-token-type'
              : 'code-token-keyword';
      parts.push(<span key={`${lineIndex}-${match.index}`} className={className}>{token}</span>);
      lastIndex = match.index + token.length;
    }
    if (lastIndex < line.length) parts.push(line.slice(lastIndex));
    if (lineIndex < lines.length - 1) parts.push('\n');
    return parts;
  });
}

async function copyTextToClipboard(text, successMessage = '已复制可维护内容') {
  if (!text) return;
  try {
    await navigator.clipboard.writeText(text);
    message.success(successMessage);
  } catch (err) {
    message.error(err?.message || '复制失败');
  }
}

function MaintenanceArtifacts({ artifacts }) {
  const items = Array.isArray(artifacts) ? artifacts.filter(item => item?.content) : [];
  if (items.length === 0) return null;
  return (
    <Space direction="vertical" size="small" className="full-width">
      {items.map((artifact, index) => (
        <div key={`${artifact.artifactType}-${artifact.sourceFilePath}-${index}`} className="maintenance-artifact">
          <div className="maintenance-artifact-head">
            <Space wrap size={[6, 6]}>
              <Text strong>{artifact.title || artifactTypeLabels[artifact.artifactType] || '维护内容'}</Text>
              <Tag color="blue">{artifactTypeLabels[artifact.artifactType] || artifact.artifactType}</Tag>
              <Tag>{artifactLanguageLabel(artifact.language)}</Tag>
              <Tag color={artifact.confidence === 'EXACT' ? 'green' : 'gold'}>{artifact.confidence || 'INFERRED'}</Tag>
            </Space>
            {artifact.copyable && (
              <Tooltip title="复制">
                <Button
                  icon={<CopyOutlined />}
                  size="small"
                  onClick={() => copyTextToClipboard(artifact.content)}
                />
              </Tooltip>
            )}
          </div>
          <pre className={artifactCodeClassName(artifact)}>{renderArtifactCode(artifact)}</pre>
          <Space wrap size={[4, 4]}>
            {artifact.sourceFilePath && <Tag className="path-tag">{artifact.sourceFilePath}</Tag>}
            {artifact.sourceChangeType && <Tag>{changeTypeLabel(artifact.sourceChangeType)}</Tag>}
          </Space>
          {artifact.notes && <Text type="secondary" className="maintenance-artifact-notes">{artifact.notes}</Text>}
        </div>
      ))}
    </Space>
  );
}

function TaskWorkspaceShell({ title, description, actions, children, leading, meta }) {
  return (
    <Box
      sx={{
        px: { xs: 2, md: 3 },
        py: { xs: 2, md: 2.5 },
        minHeight: 'calc(100dvh - 56px)',
        backgroundColor: '#f6f8fb'
      }}
    >
      <Stack spacing={2.5}>
        {(title || description || actions || leading) && <Paper variant="outlined" sx={{ p: { xs: 2, md: 2.25 }, borderRadius: 1, backgroundColor: '#ffffff' }}>
          <Stack
            direction={{ xs: 'column', lg: 'row' }}
            spacing={2}
            sx={{ justifyContent: 'space-between', alignItems: { xs: 'stretch', lg: 'center' } }}
          >
            <Box sx={{ minWidth: 0, flex: '1 1 auto', maxWidth: 900 }}>
              {leading && (
                <Box sx={{ mb: 0.75 }}>
                  {leading}
                </Box>
              )}
              <MuiTypography variant="h5" component="h1" sx={{ fontWeight: 750, mb: description ? 0.75 : 0, color: '#1f2933', overflowWrap: 'anywhere' }}>
                {title}
              </MuiTypography>
              {description && (
                <MuiTypography variant="body2" sx={{ color: '#5f6b76', overflowWrap: 'anywhere' }}>
                  {description}
                </MuiTypography>
              )}
              {meta && (
                <Box sx={{ mt: description ? 1.25 : 0 }}>
                  {meta}
                </Box>
              )}
            </Box>
            {actions && (
              <Stack
                direction="row"
                spacing={1}
                useFlexGap
                sx={{
                  flex: '0 0 auto',
                  flexWrap: 'wrap',
                  justifyContent: { xs: 'flex-start', lg: 'flex-end' },
                  alignItems: 'center',
                  '& .MuiButton-root': { minHeight: 36, height: 36, px: 1.75, flex: '0 0 auto' }
                }}
              >
                {actions}
              </Stack>
            )}
          </Stack>
        </Paper>}
        {children}
      </Stack>
    </Box>
  );
}

function positiveListNumber(value, fallback) {
  const number = Number(value);
  return Number.isSafeInteger(number) && number > 0 ? number : fallback;
}

function taskListParams(filters, pageNo, pageSize) {
  const params = new URLSearchParams({ pageNo, pageSize });
  for (const key of ['keyword', 'projectId', 'triggerType']) {
    if (filters[key]) params.set(key, filters[key]);
  }
  filters.reviewStatuses.forEach(value => params.append('reviewStatus', value));
  return params;
}

function TaskListPage() {
  const location = useLocation();
  const navigate = useNavigate();
  const params = useMemo(() => new URLSearchParams(location.search), [location.search]);
  const filters = useMemo(() => ({
    keyword: params.get('keyword') || '',
    projectId: positiveListNumber(params.get('projectId'), undefined),
    triggerType: params.get('triggerType') || undefined,
    reviewStatuses: params.getAll('reviewStatus').filter(Boolean)
  }), [params]);
  const pageNo = positiveListNumber(params.get('pageNo'), 1);
  const pageSize = positiveListNumber(params.get('pageSize'), 20);
  const [loading, setLoading] = useState(false);
  const [keyword, setKeyword] = useState(filters.keyword);
  const [projects, setProjects] = useState([]);
  const requestId = useRef(0);
  const [tasks, setTasks] = useState([]);
  const [total, setTotal] = useState(0);
  const [error, setError] = useState(null);

  const load = useCallback(async () => {
    const id = ++requestId.current;
    setLoading(true);
    setError(null);
    try {
      const data = await fetchApi(`/api/review-tasks?${taskListParams(filters, pageNo, pageSize)}`);
      if (id !== requestId.current) return;
      setTasks(data.items || []);
      setTotal(data.total);
    } catch (err) {
      if (id === requestId.current) setError(err.message);
    } finally {
      if (id === requestId.current) setLoading(false);
    }
  }, [filters, pageNo, pageSize]);

  const showList = (nextFilters, nextPage, nextSize) => {
    const search = `?${taskListParams(nextFilters, nextPage, nextSize)}`;
    if (search === location.search) return load();
    navigate({ pathname: location.pathname, search, hash: location.hash }, { replace: true, state: location.state });
  };

  const applyFilters = (patch = {}) => {
    showList({ ...filters, keyword: keyword.trim(), ...patch }, 1, pageSize);
  };

  useEffect(() => { setKeyword(filters.keyword); }, [filters.keyword]);
  useEffect(() => {
    load();
    return () => { requestId.current++; };
  }, [load]);

  useEffect(() => {
    fetchApi('/api/projects').then(projectData => {
      setProjects(projectData.items || []);
    }).catch(err => setError(err.message));
  }, []);

  const projectOptions = useMemo(
    () => projects.map(project => ({ label: project.name, value: project.id })),
    [projects]
  );

  const columns = [
    { title: 'ID', dataIndex: 'id', width: 60, className: 'task-list-number' },
    { title: '项目', dataIndex: 'projectName', width: 166, render: name => <span className="task-list-project" title={name}>{name || '-'}</span> },
    {
      title: '作者',
      width: 70,
      ellipsis: true,
      render: (_, row) => row.authorName || row.authorUsername || '-'
    },
    { title: '类型', dataIndex: 'triggerType', width: 56, render: taskTypeLabel },
    { title: '分支', width: 222, render: (_, row) => (
      <span className="task-list-branch" title={taskListBranchText(row)}>
        {row.triggerType === 'GITLAB_PUSH_WEBHOOK' && '推送分支：'}
        <span>{row.sourceBranch || '-'}</span>
        {row.triggerType !== 'GITLAB_PUSH_WEBHOOK' && <> → <span>{row.targetBranch || '-'}</span></>}
      </span>
    ) },
    { title: '状态', dataIndex: 'reviewStatus', width: 98, render: value => <Tag className="task-list-status" color={taskReviewStatusColor(value)}>{taskReviewStatusLabel(value)}</Tag> },
    { title: '风险点', dataIndex: 'riskItemCount', width: 68, align: 'center', className: 'task-list-number',
      render: value => value > 0 ? <strong className="task-list-risk">{value}</strong> : value ?? 0 },
    { title: '创建时间', dataIndex: 'createdAt', width: 145, className: 'task-list-number', render: value => {
      const full = formatDateTime(value);
      return full === '-' ? '-' : <time dateTime={value} title={full} aria-label={full}>{full.slice(5, 19)}</time>;
    } },
    { title: '操作', width: 73, render: (_, row) => (
      <Link to={`/tasks/${row.id}`} state={{ from: currentRoute(location) }} aria-label={`任务 ${row.id} 详情`}>详情</Link>
    ) }
  ];

  return (
    <TaskWorkspaceShell>
      <section className="task-list-panel" aria-label="任务列表">
        <form className="task-list-filters" aria-label="任务筛选" onSubmit={event => { event.preventDefault(); applyFilters(); }}>
          <Select
            allowClear
            showSearch
            optionFilterProp="label"
            aria-label="项目"
            placeholder="项目"
            value={filters.projectId}
            options={projectOptions}
            onChange={value => applyFilters({ projectId: value })}
          />
          <Select
            allowClear
            aria-label="类型"
            placeholder="类型"
            value={filters.triggerType}
            options={TASK_TRIGGER_TYPE_OPTIONS}
            onChange={value => applyFilters({ triggerType: value })}
          />
          <Select
            allowClear
            mode="multiple"
            aria-label="审查状态"
            maxTagCount="responsive"
            placeholder="审查状态"
            value={filters.reviewStatuses}
            options={TASK_REVIEW_STATUS_OPTIONS}
            onChange={value => applyFilters({ reviewStatuses: value })}
          />
          <Input
            allowClear
            prefix={<SearchOutlined />}
            className="task-list-search"
            aria-label="项目、分支或任务"
            placeholder="项目、分支或任务"
            value={keyword}
            onChange={event => setKeyword(event.target.value)}
          />
          <Button type="primary" htmlType="submit">搜索</Button>
        </form>
        {error && <Alert type="error" showIcon title={error} />}
        <Table
          rowKey="id"
          loading={loading}
          columns={columns}
          dataSource={tasks}
          tableLayout="fixed"
          scroll={{ x: 958 }}
          locale={{ emptyText: error ? '加载失败' : filters.projectId || filters.triggerType || filters.keyword || filters.reviewStatuses.length
            ? <Space>没有符合条件的任务<Button type="link" onClick={() => {
              setKeyword('');
              showList({ reviewStatuses: [] }, 1, pageSize);
            }}>清除筛选</Button></Space> : '暂无任务' }}
          pagination={{
            current: pageNo,
            pageSize,
            total,
            showTotal: total => `共 ${total} 条`,
            onChange: (nextPage, nextSize) => showList(filters, nextPage, nextSize)
          }}
        />
      </section>
    </TaskWorkspaceShell>
  );
}

function ReviewFeedbackControl({
  taskId,
  sourceType,
  itemFingerprint,
  feedback,
  payload,
  compact = false
}) {
  const [localFeedback, setLocalFeedback] = useState(feedback || null);
  const [modalOpen, setModalOpen] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [draft, setDraft] = useState({
    feedbackType: 'USEFUL',
    reasonType: 'OTHER',
    reasonText: '',
    missingContextTypes: [],
    suggestAsProjectRule: false
  });

  useEffect(() => {
    setLocalFeedback(feedback || null);
  }, [feedback?.id, feedback?.feedbackType, feedback?.status, feedback?.missingContextTypes]);

  if (!REVIEW_LEARNING_UI_ENABLED) return null;

  const openModal = feedbackType => {
    const defaultReasonType = defaultReasonTypeForFeedback(feedbackType);
    setDraft({
      feedbackType,
      reasonType: defaultReasonType,
      reasonText: localFeedback?.reasonText || '',
      missingContextTypes: defaultReasonType === 'CONTEXT_MISSING' ? (localFeedback?.missingContextTypes || []) : [],
      suggestAsProjectRule: localFeedback?.suggestAsProjectRule || false
    });
    setModalOpen(true);
  };

  const submit = async () => {
    if (!taskId || !itemFingerprint) return;
    setSubmitting(true);
    try {
      const nextFeedback = await fetchApi(`/api/review-tasks/${taskId}/feedback`, {
        method: 'POST',
        body: JSON.stringify({
          sourceType,
          itemFingerprint,
          ...payload,
          ...draft,
          missingContextTypes: draft.reasonType === 'CONTEXT_MISSING' ? draft.missingContextTypes : [],
          suggestAsProjectRule: PROJECT_REVIEW_POLICY_UI_ENABLED ? draft.suggestAsProjectRule : false
        })
      });
      setLocalFeedback(nextFeedback);
      setModalOpen(false);
      message.success('反馈已保存');
    } catch (err) {
      message.error(err.message);
    } finally {
      setSubmitting(false);
    }
  };

  const buttons = [
    ['USEFUL', '有用'],
    ['FALSE_POSITIVE', '误判'],
    ['LEVEL_TOO_HIGH', '等级过高'],
    ['DUPLICATE', '重复'],
    ['FIXED', '已修复']
  ];

  return (
    <div className={compact ? 'feedback-control feedback-control-compact' : 'feedback-control'}>
      <Space wrap>
        {localFeedback && (
          <>
            <Tag color={reviewFeedbackTypeColor(localFeedback.feedbackType)}>
              {reviewFeedbackTypeLabel(localFeedback.feedbackType)}
            </Tag>
            <Tag color={reviewFeedbackStatusColor(localFeedback.status)}>
              {reviewFeedbackStatusLabel(localFeedback.status)}
            </Tag>
            {(localFeedback.missingContextTypes || []).map(item => (
              <Tag key={item} color="orange">{missingContextLabel(item)}</Tag>
            ))}
          </>
        )}
        {buttons.map(([value, label]) => (
          <Button
            key={value}
            size="small"
            disabled={!taskId || !itemFingerprint}
            onClick={() => openModal(value)}
          >
            {label}
          </Button>
        ))}
      </Space>
      <Modal
        title="提交反馈"
        open={modalOpen}
        onCancel={() => setModalOpen(false)}
        onOk={submit}
        confirmLoading={submitting}
        okText="保存"
        cancelText="取消"
      >
        <Space direction="vertical" size="middle" className="full-width">
          <Select
            className="full-width"
            value={draft.feedbackType}
            options={REVIEW_FEEDBACK_TYPE_OPTIONS}
            onChange={value => setDraft(current => ({
              ...current,
              feedbackType: value,
              reasonType: defaultReasonTypeForFeedback(value),
              missingContextTypes: []
            }))}
          />
          <Select
            className="full-width"
            value={draft.reasonType}
            options={REVIEW_FEEDBACK_REASON_OPTIONS}
            onChange={value => setDraft(current => ({
              ...current,
              reasonType: value,
              missingContextTypes: value === 'CONTEXT_MISSING' ? current.missingContextTypes : []
            }))}
          />
          {draft.reasonType === 'CONTEXT_MISSING' && (
            <Select
              mode="multiple"
              allowClear
              className="full-width"
              placeholder="选择缺失的上下文"
              value={draft.missingContextTypes}
              options={MISSING_CONTEXT_TYPE_OPTIONS}
              onChange={value => setDraft(current => ({ ...current, missingContextTypes: value }))}
            />
          )}
          <Input.TextArea
            value={draft.reasonText}
            rows={4}
            maxLength={4000}
            placeholder="补充说明"
            onChange={event => setDraft(current => ({ ...current, reasonText: event.target.value }))}
          />
          {PROJECT_REVIEW_POLICY_UI_ENABLED && (
            <Switch
              checked={draft.suggestAsProjectRule}
              checkedChildren="沉淀"
              unCheckedChildren="不沉淀"
              onChange={checked => setDraft(current => ({ ...current, suggestAsProjectRule: checked }))}
            />
          )}
        </Space>
      </Modal>
    </div>
  );
}

function TaskRuleResult({ taskId, updatedAt }) {
  const [result, setResult] = useState();
  const [error, setError] = useState('');
  useEffect(() => {
    let active = true;
    setError('');
    fetchApi(`/api/review-tasks/${taskId}/result`).then(value => {
      if (active) setResult(value);
    }).catch(err => {
      if (!active) return;
      if (err.status === 404) setResult(null);
      else setError(err.message);
    });
    return () => { active = false; };
  }, [taskId, updatedAt]);

  if (error) return <Alert type="error" message={error} />;
  if (result === undefined) return <Spin size="small" />;
  if (!result) return <Text type="secondary">暂无规则分析结果</Text>;
  if (result.riskCard) return <RiskCardView riskCard={result.riskCard} />;
  return <Text type="secondary">已保存变更分析，本次未生成规则提醒卡。</Text>;
}

function RiskCardView({ riskCard }) {
  const location = useLocation();
  const [activeReminderItemKeys, setActiveReminderItemKeys] = useState([]);

  const riskItems = useMemo(
    () => (riskCard?.riskItems || []).filter(item => item.ruleCode !== 'API_COMPATIBILITY_CHECK' && item.category !== 'API'),
    [riskCard]
  );
  const reminderGroups = useMemo(() => buildReminderGroups(riskItems), [riskItems]);
  const reminderItems = useMemo(
    () => reminderGroups.flatMap(group => group.items.map(item => ({ ...item, reminderGroup: group }))),
    [reminderGroups]
  );
  const firstReminderItemKey = reminderItems[0]?.riskId;

  useEffect(() => {
    if (!riskCard) return;
    setActiveReminderItemKeys(firstReminderItemKey ? [firstReminderItemKey] : []);
  }, [riskCard, firstReminderItemKey]);

  useEffect(() => {
    if (!riskCard) return;
    const match = /^#risk-item-(.+)$/.exec(location.hash || '');
    if (!match) return;
    const riskId = decodeURIComponent(match[1]);
    if (!reminderItems.some(item => item.riskId === riskId)) return;
    setActiveReminderItemKeys(current => current.includes(riskId) ? current : [...current, riskId]);
    window.setTimeout(() => {
      document.getElementById(`risk-item-${riskId}`)?.scrollIntoView({ behavior: 'smooth', block: 'center' });
    }, 180);
  }, [location.hash, riskCard, reminderItems]);

  if (!riskCard) return <Empty description="暂无提醒卡片" />;

  return (
    <Space direction="vertical" size="large" className="full-width">
      <Card title="提醒项">
        {reminderItems.length === 0 ? (
          <Empty description="暂无提醒项" />
        ) : <Collapse
          className="reminder-item-list"
          key={riskCard.cardId || firstReminderItemKey || 'reminder-items'}
          activeKey={activeReminderItemKeys}
          onChange={keys => setActiveReminderItemKeys(Array.isArray(keys) ? keys : [keys].filter(Boolean))}
          items={reminderItems.map(item => ({
            key: item.riskId,
            label: (
              <Space className="risk-item-heading" wrap>
                <Text strong style={{ color: item.reminderGroup?.titleColor || '#595959' }}>
                  {item.reminderGroup?.label || changeTypeLabel(item.category)}
                </Text>
              </Space>
            ),
            children: (
              <div id={`risk-item-${item.riskId}`} className="reminder-item-content">
                <MaintenanceArtifacts artifacts={item.maintenanceArtifacts} />
                {(!Array.isArray(item.maintenanceArtifacts) || item.maintenanceArtifacts.filter(artifact => artifact?.content).length === 0) && (
                  <Empty image={Empty.PRESENTED_IMAGE_SIMPLE} description="暂无可维护内容" />
                )}
                {item.feedback && (
                  <Space wrap>
                    <Tag>历史反馈 · {reviewFeedbackTypeLabel(item.feedback.feedbackType)}</Tag>
                    <Text>{item.feedback.reasonText}</Text>
                  </Space>
                )}
              </div>
            )
          }))}
        />}
      </Card>
    </Space>
  );
}

function formatDuration(seconds) {
  if (seconds == null) return null;
  if (seconds < 1) return '<1 秒';
  if (seconds < 10) return `${seconds.toFixed(1)} 秒`;
  return `${Math.round(seconds)} 秒`;
}

function parseProgressDetailJson(detail) {
  if (!detail) return null;
  if (typeof detail === 'object') return detail;
  try {
    return JSON.parse(detail);
  } catch {
    return null;
  }
}

function latestProgressEvent(events, phases) {
  const phaseSet = new Set(Array.isArray(phases) ? phases : [phases]);
  for (let index = events.length - 1; index >= 0; index -= 1) {
    if (phaseSet.has(events[index]?.phase)) return events[index];
  }
  return null;
}

function agentReviewCoverage(progress, agentRunSummary) {
  const events = Array.isArray(progress) ? progress : [];
  const event = latestProgressEvent(events, [
    'AGENT_ALL_PATHS_EXCLUDED',
    'AGENT_SENSITIVE_PATHS_EXCLUDED',
    'AGENT_QUEUED'
  ]);
  const detail = parseProgressDetailJson(event?.detail) || agentRunSummary || {};
  const excludedFileCount = Number(detail.excludedFileCount || 0);
  if (!Number.isFinite(excludedFileCount) || excludedFileCount <= 0) return null;
  return {
    totalChangedFileCount: Number(detail.totalChangedFileCount || 0),
    includedFileCount: Number(detail.includedFileCount || 0),
    excludedFileCount,
    excludedPaths: Array.isArray(detail.excludedPaths) ? detail.excludedPaths : []
  };
}

function countValue(value) {
  const parsed = Number(value);
  if (!Number.isFinite(parsed) || parsed < 0) return 0;
  return Math.floor(parsed);
}

function countText(value) {
  return value == null ? '-' : String(countValue(value));
}

function safeArray(value) {
  return Array.isArray(value) ? value : [];
}

function FindingContext({ finding }) {
  const evidences = normalizeTextList(finding?.evidence);
  const missingContext = normalizeTextList(finding?.missingContext);
  if (!finding?.contextSummary && evidences.length === 0 && missingContext.length === 0) return null;

  return (
    <div className="finding-context-content">
      {missingContext.length > 0 && (
        <Space wrap>
          {missingContext.map(item => (
            <Tag key={item} color="orange">{missingContextLabel(item)}</Tag>
          ))}
        </Space>
      )}
      {finding.contextSummary && (
        <Text className="review-finding-copy">{cleanAiMarkdown(finding.contextSummary)}</Text>
      )}
      {evidences.length > 0 && (
        <div className="finding-context-evidence">
          <Text type="secondary">判断依据</Text>
          <ul>
            {evidences.map((item, index) => (
              <li key={`${item}-${index}`}>{cleanAiMarkdown(item)}</li>
            ))}
          </ul>
        </div>
      )}
    </div>
  );
}

function RefinementStatDescriptions({ title, value, fields }) {
  const data = value && typeof value === 'object' ? value : {};
  const visibleFields = fields.filter(field => data[field] !== undefined && data[field] !== null && data[field] !== '');
  if (visibleFields.length === 0) return null;
  return (
    <div className="refinement-stat-block">
      <Text type="secondary">{title}</Text>
      <Descriptions size="small" column={{ xs: 1, md: 3 }}>
        {visibleFields.map(field => (
          <Descriptions.Item key={field} label={field}>
            {sanitizeRefinementText(data[field])}
          </Descriptions.Item>
        ))}
      </Descriptions>
    </div>
  );
}

const FACT_CHECK_STATUS_LABELS = {
  KEEP: '未发现明确反证',
  CONTRADICTED: '有明确反证',
  NEEDS_CONTEXT: '需要更多上下文',
  SKIPPED: '已跳过',
  FAILED: '复核失败',
};

const FACT_CHECK_REASON_LABELS = {
  MISSING_DIFF: '可用变更材料不足',
  TOKEN_BUDGET: '已达到任务 Token 上限',
  TIME_BUDGET: '组内复核时间不足',
  PROVIDER_ERROR: '模型服务请求失败',
  TIMEOUT: '模型复核超时',
  INVALID_RESPONSE: '模型返回无法解析',
  MISSING_VERDICT: '模型未返回该问题的复核结论',
  DUPLICATE_VERDICT: '模型返回了重复结论',
  UNKNOWN_FINDING: '模型返回的问题标识无法对应',
  INVALID_EVIDENCE: '反证无法与本次 diff 对应',
};

const FINDING_ANCHOR_LABELS = {
  MATCHED: '已核验',
  AMBIGUOUS: '位置有歧义',
  UNMATCHED: '未匹配',
  UNAVAILABLE: '无法核验',
};

const FINDING_ANCHOR_REASONS = {
  MISSING_DIFF: '缺少可用的 diff',
  INVALID_QUOTE: '引文格式无效',
  INVALID_CANDIDATE: '候选引用无效',
  QUEUE_FULL: '定位队列已满',
  TIME_BUDGET: '定位等待超时',
  CANCELLED: '定位已取消',
  LOCATION_FAILED: '定位执行失败',
};

function FindingAnchor({ anchor, showHeading = false }) {
  const label = FINDING_ANCHOR_LABELS[anchor?.status];
  if (typeof label !== 'string') return null;
  const location = anchor.location;
  return (
    <Space size={6} wrap>
      {showHeading && <Text strong>原文定位</Text>}
      <Tag color={anchor.status === 'MATCHED' ? 'green' : 'default'}>
        {location ? (anchor.method === 'MODEL_RELOCATED' ? '重定位后已核验' : '已核验位置') : label}
      </Tag>
      {location && (
        <Text type="secondary">
          {location.side === 'OLD' ? '变更前' : '变更后'}
          {location.source === 'FIXED_COMMIT' ? ' · 固定提交原文' : ''} · {codeLocationText(
            location.filePath, location.startLine, location.endLine,
          )}
        </Text>
      )}
      {!location && FINDING_ANCHOR_REASONS[anchor.reasonCode] && (
        <Text type="secondary">{FINDING_ANCHOR_REASONS[anchor.reasonCode]}</Text>
      )}
    </Space>
  );
}

function FindingFactCheck({ check }) {
  if (!check) return null;
  const label = FACT_CHECK_STATUS_LABELS[check.verdict || check.status];
  if (!label) return null;
  const evidence = check.evidence;
  const reason = check.reason || FACT_CHECK_REASON_LABELS[check.reasonCode];
  return (
    <Space direction="vertical" size={4}>
      <Space size={6} wrap>
        <Text strong>事实复核</Text>
        <Tag color={check.verdict === 'CONTRADICTED' ? 'orange' : 'default'}>{label}</Tag>
      </Space>
      {reason && <Text>{reason}</Text>}
      {evidence && (
        <Text type="secondary">
          反证位置 {evidence.filePath} · {evidence.side === 'OLD' ? '旧侧' : '新侧'} · 第
          {evidence.startLine === evidence.endLine
            ? evidence.startLine
            : evidence.startLine + '–' + evidence.endLine}行
        </Text>
      )}
    </Space>
  );
}

function FindingRefinementPanel({ overlay }) {
  if (!overlay) return null;
  const retrievalPlan = overlay.retrievalPlan || {};
  const evidenceSummary = overlay.evidenceSummary || {};
  const triggerConditions = overlay.triggerConditions || {};
  const missingContext = safeArray(overlay.missingContext);
  const searches = safeArray(evidenceSummary.searches);
  const completed = String(overlay.status || '').toUpperCase() === 'COMPLETED';
  const failed = String(overlay.status || '').toUpperCase() === 'FAILED';
  const searchColumns = [
    {
      title: 'Signal',
      dataIndex: 'signalTypes',
      width: 220,
      ellipsis: true,
      render: value => safeArray(value).join('、') || '-',
    },
    { title: '查询数', dataIndex: 'queryCount', width: 90, render: value => countText(value) },
    { title: '命中文件', dataIndex: 'matchedFileCount', width: 100, render: value => countText(value) },
    { title: '注入 Snippet', dataIndex: 'includedSnippetCount', width: 120, render: value => countText(value) },
    {
      title: '相对路径摘要',
      dataIndex: 'topMatchedPaths',
      ellipsis: true,
      render: (value, row) => {
        const paths = safeArray(value?.length ? value : row.topRelativePaths);
        return paths.length ? paths.map(sanitizeRefinementText).join('、') : '-';
      },
    },
  ];

  return (
    <div className="finding-refinement-panel">
      <Space direction="vertical" size="middle" className="full-width">
        <Alert
          type={failed ? 'error' : completed ? 'success' : 'info'}
          showIcon
          message={(
            <Space wrap>
              <span>二次补证据覆盖层</span>
              <Tag color={refinementStatusColor(overlay.status)}>{refinementStatusLabel(overlay.status)}</Tag>
            </Space>
          )}
          description="该结果只作为显式覆盖层展示，不会覆盖原 finding 的等级、上下文状态、置信度或原始证据。"
        />
        <Descriptions size="small" column={{ xs: 1, md: 2, xl: 4 }}>
          <Descriptions.Item label="触发原因">{refinementTriggerReasonLabel(overlay.triggerReason)}</Descriptions.Item>
          <Descriptions.Item label="触发等级">{severityLabel(triggerConditions.severity)}</Descriptions.Item>
          <Descriptions.Item label="触发上下文">{contextStatusLabel(triggerConditions.contextStatus)}</Descriptions.Item>
          <Descriptions.Item label="Context Pack">{sanitizeRefinementText(retrievalPlan.contextPackVersion || '-')}</Descriptions.Item>
          <Descriptions.Item label="Planner Signal">{countText(retrievalPlan.plannerSignalCount)}</Descriptions.Item>
          <Descriptions.Item label="Requested Context">{countText(retrievalPlan.requestedContextCount)}</Descriptions.Item>
          <Descriptions.Item label="开始时间">{formatDateTime(overlay.startedAt)}</Descriptions.Item>
          <Descriptions.Item label="结束时间">{formatDateTime(overlay.finishedAt)}</Descriptions.Item>
        </Descriptions>
        <RefinementStatDescriptions
          title="本地仓库摘要"
          value={evidenceSummary.localRepository}
          fields={['status', 'enabled', 'failurePhase', 'durationMs', 'sourceIncluded']}
        />
        <RefinementStatDescriptions
          title="引用检索摘要"
          value={evidenceSummary.localReferenceSearch}
          fields={['status', 'queryCount', 'matchedFileCount', 'includedSnippetCount', 'truncated']}
        />
        {searches.length > 0 && (
          <Table
            size="small"
            rowKey={(row, index) => `${safeArray(row.signalTypes).join('-') || 'search'}-${index}`}
            columns={searchColumns}
            dataSource={searches}
            pagination={false}
            scroll={{ x: 760 }}
          />
        )}
        {missingContext.length > 0 && (
          <div>
            <Text type="secondary">仍缺失上下文</Text>
            <div className="refinement-missing-context">
              {missingContext.map((item, index) => {
                const type = item && typeof item === 'object' ? item.type : item;
                const reason = item && typeof item === 'object' ? item.reason : '';
                return (
                  <Tag key={`${type || 'missing'}-${index}`} color="orange">
                    {missingContextLabel(sanitizeRefinementText(type))}
                    {reason ? `：${sanitizeRefinementText(reason)}` : ''}
                  </Tag>
                );
              })}
            </div>
          </div>
        )}
        {overlay.failureReason && (
          <Alert
            type="warning"
            showIcon
            message="补证据失败原因"
            description={sanitizeRefinementText(overlay.failureReason)}
          />
        )}
      </Space>
    </div>
  );
}

function FindingRefinementControl({ taskId, review, finding, findingIndex, onRefresh }) {
  const [loading, setLoading] = useState(false);
  if (!isRefinementCandidate(finding)) return null;
  const overlay = finding?.refinementOverlay;
  const disabled = !taskId || review?.status === 'RUNNING' || (!finding?.fingerprint && findingIndex == null);
  const run = async () => {
    setLoading(true);
    try {
      await fetchApi(`/api/review-tasks/${taskId}/code-quality-refinements`, {
        method: 'POST',
        body: JSON.stringify({
          reviewKey: review?.reviewKey,
          findingIndex,
          fingerprint: finding?.fingerprint,
          forceRegenerate: Boolean(overlay)
        })
      });
      message.success(overlay ? '已重新补证据' : '已完成补证据');
      await onRefresh?.();
    } catch (err) {
      message.error(err.message);
    } finally {
      setLoading(false);
    }
  };

  return (
    <Tooltip title={disabled ? '该 finding 暂不能触发补证据' : '只对当前 finding 做定向补证据，不重跑 Review'}>
      <span>
        <Button
          size="small"
          icon={<FileSearchOutlined />}
          className={`finding-action-button refinement-action ${overlay ? 'refinement-action-regenerate' : ''}`}
          loading={loading}
          disabled={disabled}
          onClick={run}
        >
          {overlay ? '重新补证据' : '补证据'}
        </Button>
      </span>
    </Tooltip>
  );
}

function gateDecisionColor(value) {
  if (value === 'ALLOWED') return 'green';
  if (value === 'REJECTED') return 'red';
  return 'default';
}

function gateDecisionLabel(value) {
  switch (value) {
    case 'ALLOWED':
      return '已放行';
    case 'REJECTED':
      return '已拦截';
    case 'NOT_EVALUATED':
      return '未审核';
    default:
      return value || '-';
  }
}

function gateReasonLabel(value) {
  const labels = {
    RISK_MATCHED: '命中重点风险',
    LARGE_CHANGE: '达到变更规模条件',
    BRANCH_NOT_MATCHED: '分支不匹配',
    DEBOUNCED: '频率保护',
    DIFF_TOO_LARGE: '超过硬上限',
    NO_DIFF_TEXT: '无可审查 diff',
    PROFILE_DISABLED: 'Profile 未开启',
    GLOBAL_DISABLED: '全局未开启',
    NOT_SIGNIFICANT: '未达到变更规模条件',
    NOT_EVALUATED: '未审核'
  };
  return labels[value] || value || '-';
}

function pushLargeChangeMessage(gate, matchedRules) {
  const metrics = gate?.metrics || {};
  const largeChangeRule = matchedRules.find(rule => rule.code === 'largeChange');
  const detail = largeChangeRule?.detail || '';
  const threshold = key => {
    const match = detail.match(new RegExp(`${key}>=(\\d+)`));
    return match ? Number(match[1]) : null;
  };
  const checks = [
    { label: '文件数', value: metrics.changedFileCount, threshold: threshold('files') },
    { label: 'Diff 字节数', value: metrics.diffBytes, threshold: threshold('diffBytes') },
    { label: 'Commit 数', value: metrics.commitCount, threshold: threshold('commits') }
  ];
  const matched = checks
    .filter(item => item.threshold !== null && Number(item.value || 0) >= item.threshold)
    .map(item => `${item.label} ${item.value ?? 0} >= ${item.threshold}`);

  if (matched.length === 0) {
    return gate?.reasonSummary || gateReasonLabel(gate?.reasonCode);
  }
  const allMatched = checks.every(item => item.threshold !== null && Number(item.value || 0) >= item.threshold);
  if (!allMatched) {
    return '命中 Push 策略指标，满足 Review 条件。';
  }
  return `Push 审核策略已满足，允许进入 AI Review：${matched.join('、')}。`;
}

function gateAlertMessage(gate, matchedRules) {
  if (gate?.reasonCode === 'LARGE_CHANGE' && (!gate.reasonSummary || gate.reasonSummary.includes('大变更阈值'))) {
    return pushLargeChangeMessage(gate, matchedRules);
  }
  return gate?.reasonSummary || gateReasonLabel(gate?.reasonCode);
}

function CodeQualityGateView({ gate, detail }) {
  const metrics = gate?.metrics || {};
  const matchedRules = Array.isArray(gate?.matchedRules) ? gate.matchedRules : [];
  if (!gate || gate.decision === 'NOT_EVALUATED') {
    return (
      <Card>
        <Empty description={detail?.triggerType === 'GITLAB_PUSH_WEBHOOK' ? '暂无 Push 审核记录' : '该任务未进入 Push 审核'} />
      </Card>
    );
  }
  const ruleColumns = [
    { title: '规则', dataIndex: 'label', ellipsis: true },
    {
      title: '结果',
      dataIndex: 'matched',
      width: 110,
      render: value => <Tag color={value ? 'green' : 'default'}>{value ? '通过/命中' : '未通过'}</Tag>
    },
    { title: '详情', dataIndex: 'detail', ellipsis: true, render: value => value || '-' }
  ];
  const alertMessage = gateAlertMessage(gate, matchedRules);
  return (
    <Space direction="vertical" size="large" className="full-width">
      <Card>
        <Space direction="vertical" size="middle" className="full-width">
          <Space wrap>
            <Tag color={gateDecisionColor(gate.decision)}>{gateDecisionLabel(gate.decision)}</Tag>
            <Tag>{gateReasonLabel(gate.reasonCode)}</Tag>
            {gate.aiReviewScheduled ? <Tag color="green">已进入 AI Review</Tag> : <Tag>未进入 AI Review</Tag>}
          </Space>
          <Alert
            type={gate.decision === 'ALLOWED' ? 'success' : 'warning'}
            showIcon
            message={alertMessage}
          />
          <Descriptions size="small" column={{ xs: 1, md: 2, xl: 3 }}>
            <Descriptions.Item label="Profile">{gate.profileCode || '-'}</Descriptions.Item>
            <Descriptions.Item label="Provider">{gate.provider || '-'}</Descriptions.Item>
            <Descriptions.Item label="推送分支">{gate.branchName || '-'}</Descriptions.Item>
            <Descriptions.Item label="审核时间">{formatDateTime(gate.createdAt)}</Descriptions.Item>
          </Descriptions>
        </Space>
      </Card>
      <Card title="审核指标">
        <Descriptions size="small" column={{ xs: 1, md: 2, xl: 3 }}>
          <Descriptions.Item label="文件数">{metrics.changedFileCount ?? '-'}</Descriptions.Item>
          <Descriptions.Item label="Diff 字节">{metrics.diffBytes ?? '-'}</Descriptions.Item>
          <Descriptions.Item label="Commit 数">{metrics.commitCount ?? '-'}</Descriptions.Item>
          <Descriptions.Item label="提醒风险">{metrics.riskLevel || '-'}</Descriptions.Item>
          <Descriptions.Item label="重点提醒数">{metrics.focusRiskItemCount ?? '-'}</Descriptions.Item>
          <Descriptions.Item label="Diff 来源">{metrics.compareSource || '-'}</Descriptions.Item>
          <Descriptions.Item label="新远程分支首次 Push">{metrics.newBranchPush ? '是' : '否'}</Descriptions.Item>
          <Descriptions.Item label="命中类型" span={3}>
            <Space wrap>
              {(metrics.matchedChangeTypes || []).length > 0
                ? metrics.matchedChangeTypes.map(type => <Tag key={type}>{changeTypeLabel(type)}</Tag>)
                : <Text type="secondary">-</Text>}
            </Space>
          </Descriptions.Item>
        </Descriptions>
      </Card>
      <Card title="判定规则">
        <Table
          rowKey={(row, index) => `${row.code}-${index}`}
          size="small"
          columns={ruleColumns}
          dataSource={matchedRules}
          pagination={false}
        />
      </Card>
    </Space>
  );
}

function DiffCodeCell({ className, language, rowType, text, children }) {
  const shouldHighlight = !['hunk', 'meta'].includes(rowType);
  return (
    <pre className={className}>
      {shouldHighlight ? <SyntaxHighlightedCode text={text} language={language} /> : text}
      {children}
    </pre>
  );
}

function DiffGapRow({ row, onExpand }) {
  return (
    <div className="diff-viewer-row diff-row-gap">
      <div className="diff-context-gap">
        <span>隐藏 {row.hiddenCount} 行上下文</span>
        <div className="diff-context-actions">
          <button type="button" onClick={() => onExpand(row.gap, 'up')}>向上展开 20 行</button>
          <button type="button" onClick={() => onExpand(row.gap, 'down')}>向下展开 20 行</button>
          <button type="button" onClick={() => onExpand(row.gap, 'all')}>展开全部</button>
        </div>
      </div>
    </div>
  );
}

function ExpandableDiffTable({
  taskId,
  filePath,
  diffText,
  viewType = 'DIFF',
  canExpand = false,
  targetStartLine,
  targetEndLine,
  targetSide,
  unified = false,
  ariaLabel
}) {
  const parsedDiff = useMemo(() => parseUnifiedDiff(diffText), [diffText]);
  const compactRows = useMemo(
    () => buildSideBySideRows(parsedDiff, targetStartLine, targetEndLine, targetSide),
    [parsedDiff, targetStartLine, targetEndLine, targetSide]
  );
  const [sourceContext, setSourceContext] = useState(null);
  const [contextError, setContextError] = useState(null);
  const [loadingContext, setLoadingContext] = useState(false);
  const [gapExpansions, setGapExpansions] = useState({});
  const [theme, setTheme] = useState('light');

  useEffect(() => {
    setSourceContext(null);
    setContextError(null);
    setLoadingContext(false);
    setGapExpansions({});
  }, [taskId, filePath, diffText, viewType]);

  const expandedResult = useMemo(() => (
    sourceContext
      ? buildExpandedRows(parsedDiff, sourceContext, viewType, gapExpansions, targetStartLine, targetEndLine, targetSide)
      : null
  ), [parsedDiff, sourceContext, viewType, gapExpansions, targetStartLine, targetEndLine, targetSide]);
  const rows = expandedResult?.rows || compactRows;
  const language = sourceContext?.language || diffLanguageForPath(filePath);
  const fallbackMessage = contextError || expandedResult?.error;

  const loadContext = async () => {
    if (!canExpand || !taskId || !filePath || loadingContext || sourceContext) return;
    setLoadingContext(true);
    setContextError(null);
    try {
      const context = await fetchApi(
        `/api/review-tasks/${taskId}/diff-context?filePath=${encodeURIComponent(filePath)}&viewType=${viewType}`
      );
      setSourceContext(context);
    } catch (err) {
      setContextError(err.message);
    } finally {
      setLoadingContext(false);
    }
  };

  const expandGap = (gap, direction) => {
    setGapExpansions(current => {
      const previous = current[gap.id] || {};
      const top = previous.top || 0;
      const bottom = previous.bottom || 0;
      const hidden = Math.max(0, gap.count - top - bottom);
      if (direction === 'all') return { ...current, [gap.id]: { top: gap.count, bottom: 0 } };
      if (direction === 'up') {
        return { ...current, [gap.id]: { top, bottom: bottom + Math.min(20, hidden) } };
      }
      return { ...current, [gap.id]: { top: top + Math.min(20, hidden), bottom } };
    });
  };

  return (
    <Space direction="vertical" size="small" className="full-width">
      {fallbackMessage && (
        <Alert
          type="warning"
          showIcon
          message="完整上下文暂不可用，已保留紧凑 Diff"
          description={fallbackMessage}
        />
      )}
      <div className="diff-viewer-toolbar">
        {canExpand && !sourceContext && (
          <button
            type="button"
            className="diff-context-load"
            disabled={loadingContext}
            onClick={loadContext}
          >
            {loadingContext ? '读取上下文中...' : '展开上下文'}
          </button>
        )}
        <Tooltip title={theme === 'dark' ? '切换为明亮主题' : '切换为暗黑主题'}>
          <button
            type="button"
            className="diff-theme-toggle"
            aria-label={theme === 'dark' ? '切换为明亮主题' : '切换为暗黑主题'}
            onClick={() => setTheme(current => (current === 'dark' ? 'light' : 'dark'))}
          >
            {theme === 'dark' ? <SunOutlined /> : <MoonOutlined />}
          </button>
        </Tooltip>
      </div>
      <div className={`diff-viewer-table diff-theme-${theme}`} role="table" aria-label={ariaLabel}>
        {rows.map(row => (
          row.type === 'gap' ? (
            <DiffGapRow key={row.id} row={row} onExpand={expandGap} />
          ) : (
            <div
              key={row.id}
              className={[
                'diff-viewer-row',
                `diff-row-${row.type}`,
                row.highlight ? 'diff-row-highlight' : ''
              ].filter(Boolean).join(' ')}
            >
              <div className="diff-line-number" title="旧行号">{row.oldLine}</div>
              {!unified && <DiffCodeCell className="diff-code-cell diff-code-old" language={language} rowType={row.type} text={row.oldText} />}
              <div className="diff-line-number" title="新行号">{row.newLine}</div>
              {unified && <span className="diff-line-marker">{row.type === 'add' ? '+' : row.type === 'delete' ? '−' : ' '}</span>}
              <DiffCodeCell className={`diff-code-cell ${unified && row.type === 'delete' ? 'diff-code-old' : 'diff-code-new'}`}
                language={language} rowType={row.type} text={unified && row.type === 'delete' ? row.oldText : row.newText} />
            </div>
          )
        ))}
      </div>
    </Space>
  );
}

function findingDiffLocation(finding, changedFile) {
  const anchor = finding?.anchor;
  if (anchor?.status === 'MATCHED' && anchor.location && !anchor.location.source) return anchor.location;
  return {
    filePath: finding?.filePath,
    startLine: finding?.startLine,
    endLine: finding?.endLine ?? finding?.startLine,
    side: changedFile?.deletedFile || changedFile?.changeType === 'DELETED' ? 'OLD' : 'NEW'
  };
}

function excerptRows(hunks, hasLocation, inRange) {
  let contextMatch;
  for (const hunk of hunks) {
    if (hunk.oldStart == null || hunk.newStart == null) continue;
    const index = hunk.lines.findIndex(line =>
      (line.type === 'add' || line.type === 'delete') && (!hasLocation || inRange(line))
    );
    if (index >= 0) return hunk.lines.slice(Math.max(0, index - 2), index + 6);
    if (hasLocation && !contextMatch) {
      const contextIndex = hunk.lines.findIndex(inRange);
      if (contextIndex >= 0) contextMatch = hunk.lines.slice(Math.max(0, contextIndex - 2), contextIndex + 6);
    }
  }
  return contextMatch || [];
}

function FindingDiffExcerpt({ finding, changedFile, taskId, canExpand }) {
  const location = findingDiffLocation(finding, changedFile);
  const verified = location === finding.anchor?.location;
  const { startLine, endLine, side } = location;
  const [selectedLine, setSelectedLine] = useState(null);
  const [sourceLines, setSourceLines] = useState(null);
  const [sourceError, setSourceError] = useState('');
  const [sourceAttempt, setSourceAttempt] = useState(0);
  const path = changedFile?.path || changedFile?.newPath || changedFile?.oldPath;
  const diffText = changedFile?.diffText;
  const hunks = useMemo(() => parseUnifiedDiff(diffText), [diffText]);
  const lineKey = side === 'OLD' ? 'oldLine' : 'newLine';
  const first = selectedLine ?? startLine;
  const last = selectedLine ?? endLine;
  const inRange = line => first > 0 && line[lineKey] != null
    && line[lineKey] >= first && line[lineKey] <= last;
  let rows = excerptRows(hunks, first > 0, inRange);
  const showSource = rows.length === 0 && first > 0 && (selectedLine !== null || (canExpand && path));
  const loadSource = showSource && canExpand && path && !sourceLines;
  useEffect(() => {
    if (!loadSource) return;
    const controller = new AbortController();
    setSourceError('');
    fetchApi(`/api/review-tasks/${taskId}/diff-context?filePath=${encodeURIComponent(path)}&viewType=DIFF`, { signal: controller.signal })
      .then(context => {
        if (!controller.signal.aborted) setSourceLines((side === 'OLD' ? context?.left : context?.right)?.lines || []);
      })
      .catch(error => { if (!controller.signal.aborted) setSourceError(error.message); });
    return () => controller.abort();
  }, [loadSource, path, side, taskId, sourceAttempt]);
  if (showSource && sourceLines && first <= sourceLines.length) {
    const offset = Math.max(0, first - 3);
    const end = Math.min(last || first, first + 11);
    rows = sourceLines.slice(offset, end + 2).map((text, i) => ({
      type: 'context', text, [lineKey]: offset + i + 1
    }));
  }
  const label = codeLocationText(location.filePath, startLine, endLine);
  const language = diffLanguageForPath(location.filePath);
  const description = cleanAiMarkdown(finding.body);
  const riskCopy = changedFile && description.split(/(第\s*\d+(?:\s*[-–—至、，,]\s*\d+)*\s*行)/g).map((part, i) =>
    i % 2 === 0 ? part : <span key={i}>{part.split(/(\d+)/g).map((token, j) =>
      j % 2 === 0 || Number(token) < 1 ? token : (
        <button type="button" key={j} className="finding-line-link" title={`在当前文件查看第 ${token} 行`}
          aria-pressed={selectedLine === Number(token)} onClick={() => setSelectedLine(Number(token))}>{token}</button>
      )
    )}</span>
  );
  let emptyText = '已保存的 Diff 未包含可定位的代码片段。';
  if (!changedFile) emptyText = '未匹配到唯一的变更文件。';
  else if (showSource) {
    emptyText = sourceError || (loadSource ? '正在读取文件上下文…' : '当前可用代码未包含该行。');
  } else if (!diffText) emptyText = '当前任务未保存该文件的 Diff。';
  return (
    <div className="finding-inspection">
      <section className="finding-inspection-panel">
        <h4>{showSource ? '关联上下文' : '变更片段'}
          {selectedLine !== null && <button type="button" className="finding-line-link" onClick={() => setSelectedLine(null)}>返回问题位置</button>}
        </h4>
        {rows.length > 0 ? (
          <>
            <div className="finding-excerpt-scroll diff-theme-light" role="region" aria-label="变更片段，旧行号与新行号" tabIndex={0}>
              <div className="finding-excerpt-lines">
                {rows.map((line, index) => (
                  <div key={index} className={`finding-excerpt-row is-${line.type}${inRange(line) ? ' is-target' : ''}`}>
                    <span title="旧行号">{line.oldLine}</span><span title="新行号">{line.newLine}</span>
                    <span>{line.type === 'add' ? '+' : line.type === 'delete' ? '−' : ' '}</span>
                    <code><SyntaxHighlightedCode text={line.text} language={language} /></code>
                  </div>
                ))}
              </div>
            </div>
            <div className="finding-excerpt-key">{showSource
              ? `同文件上下文 · ${side === 'OLD' ? '变更前' : '变更后'}第 ${first}${last > first ? `–${last}` : ''} 行`
              : '旧行号 / 新行号 · − 删除　+ 新增'}</div>
          </>
        ) : <div className="finding-excerpt-empty">{emptyText}
          {showSource && sourceError && (
            <button type="button" className="finding-line-link" onClick={() => setSourceAttempt(n => n + 1)}>重新读取上下文</button>
          )}
        </div>}
      </section>
      <section className="finding-inspection-panel">
        <h4>问题定位与风险说明</h4>
        <div className="finding-risk-description">
          {startLine > 0 && <strong title={label}>
            {verified ? '已核验位置' : '参考位置'} · {side === 'OLD' ? '变更前' : '变更后'}第 {startLine}{endLine > startLine && `–${endLine}`} 行
          </strong>}
          <Paragraph className="review-finding-copy">{description ? riskCopy || description : '本条审查结果未记录风险描述。'}</Paragraph>
        </div>
      </section>
    </div>
  );
}

function DiffViewerModal({ open, taskId, finding, changedFile, canExpand, referenceLocation, onClose }) {
  const unified = useAppShellViewport() === 'mobile';
  const metaRef = useRef(null);
  const diffText = changedFile?.diffText;
  const location = findingDiffLocation(finding, changedFile);
  const verified = location === finding?.anchor?.location ? location : null;
  const matchedPath = changedFile?.path || changedFile?.newPath || changedFile?.oldPath || finding?.filePath;

  return (
    <Modal
      title="完整 Diff"
      open={open}
      onCancel={onClose}
      footer={null}
      width="min(1180px, calc(100vw - 32px))"
      className={`diff-viewer-modal${unified ? ' diff-unified-modal' : ''}`}
      afterOpenChange={visible => {
        if (!visible || (!unified && !verified)) return;
        const body = metaRef.current?.closest('.ant-modal-body');
        const line = body?.querySelector('.diff-row-highlight');
        if (line) body.scrollTop += line.getBoundingClientRect().top - body.getBoundingClientRect().top - body.clientHeight / 2;
      }}
      destroyOnHidden
    >
      <Space direction="vertical" size="middle" className="full-width">
        <div className="diff-viewer-meta" ref={metaRef}>
          <Text strong>{verified?.filePath || matchedPath || '-'}</Text>
          <Space wrap>
            {changedFile?.changeType && <Tag>{changedFile.changeType}</Tag>}
            {changedFile?.source && <Tag color="blue">{changedFile.source}</Tag>}
            {verified ? <Tag color="green">{verified.side === 'OLD' ? '变更前' : '变更后'} · {codeLocationText(
              verified.filePath, verified.startLine, verified.endLine)}</Tag> : finding?.startLine != null && (
              <Tag color="gold">{referenceLocation ? '参考位置' : '定位'} {codeLocationText(finding.filePath, finding.startLine, finding.endLine)}</Tag>
            )}
          </Space>
        </div>
        {!changedFile ? (
          <Empty description="没有找到与该问题匹配的变更文件" />
        ) : !diffText ? (
          <Empty description="当前任务未保存该文件 diff" />
        ) : (
          <ExpandableDiffTable
            taskId={taskId}
            filePath={matchedPath}
            diffText={diffText}
            canExpand={canExpand}
            targetStartLine={location.startLine}
            targetEndLine={location.endLine}
            targetSide={location.side}
            unified={unified}
            ariaLabel={unified ? '统一 Diff，旧行号与新行号' : 'Side by side diff'}
          />
        )}
      </Space>
    </Modal>
  );
}

function PatchPreviewTable({ filePath, patchText }) {
  return (
    <ExpandableDiffTable
      filePath={filePath}
      diffText={patchText}
      viewType="FIX_PREVIEW"
      ariaLabel="Fix preview patch"
    />
  );
}

function FixPreviewModal({ open, preview, onClose }) {
  return (
    <Modal
      title="AI 修复 Patch 预览"
      open={open}
      onCancel={onClose}
      footer={null}
      width="min(1180px, calc(100vw - 32px))"
      className="diff-viewer-modal"
      destroyOnHidden
    >
      <Space direction="vertical" size="middle" className="full-width">
        <div className="diff-viewer-meta">
          <Text strong>{preview?.filePath || '-'}</Text>
          <Space wrap>
            {preview?.provider && <Tag color="blue">{preview.provider}</Tag>}
            {preview?.model && <Tag>{preview.model}</Tag>}
            {preview?.status && <Tag color={statusColor(preview.status)}>{preview.status}</Tag>}
          </Space>
        </div>
        {preview?.status === 'FAILED' ? (
          <Alert
            type="error"
            showIcon
            message="修复预览生成失败"
            description={preview.errorMessage || '模型没有返回可展示的 unified diff patch。'}
          />
        ) : preview?.patchText ? (
          <>
            {preview.summary && <Alert type="info" showIcon message={preview.summary} />}
            <PatchPreviewTable
              filePath={preview.filePath}
              patchText={preview.patchText}
            />
          </>
        ) : (
          <Empty description="暂无修复预览" />
        )}
      </Space>
    </Modal>
  );
}

function fixPreviewActionText(status) {
  if (status === 'SUCCESS') return '查看修复预览';
  if (status === 'RUNNING') return '修复预览生成中';
  if (status === 'QUEUED') return '修复预览排队中';
  if (status === 'FAILED' || status === 'SKIPPED') return '重新生成修复预览';
  return '生成修复预览';
}

const agentReviewAnimationRegistry = Object.freeze({
  BRAIN: BrainReviewAnimation
});

function usePrefersReducedMotion() {
  const [reducedMotion, setReducedMotion] = useState(() => (
    typeof window !== 'undefined'
    && typeof window.matchMedia === 'function'
    && window.matchMedia('(prefers-reduced-motion: reduce)').matches
  ));
  useEffect(() => {
    if (typeof window === 'undefined' || typeof window.matchMedia !== 'function') {
      return undefined;
    }
    const media = window.matchMedia('(prefers-reduced-motion: reduce)');
    const update = () => setReducedMotion(media.matches);
    update();
    media.addEventListener?.('change', update);
    return () => media.removeEventListener?.('change', update);
  }, []);
  return reducedMotion;
}

function reviewHeroStateMark(state) {
  if (state === 'SUCCESS') return '✓';
  if (state === 'FALLBACK') return '→';
  if (state === 'FAILED') return '!';
  if (state === 'CANCELLED') return '×';
  if (state === 'SKIPPED') return '–';
  return '•';
}

function BrainReviewAnimation({ state, reducedMotion, ariaLabel }) {
  const animated = shouldAnimateReview({ state, reducedMotion });
  return (
    <div
      className={`review-animation review-brain-animation review-animation-${String(state || 'history').toLowerCase()}${animated ? ' is-animated' : ' is-static'}`}
      role="img"
      aria-label={ariaLabel}
    >
      <svg viewBox="0 0 220 160" aria-hidden="true" focusable="false">
        <circle className="review-brain-orbit" cx="100" cy="80" r="66" />
        <path
          className="review-brain-outline"
          d="M99 41c-9-11-28-8-32 6-12-2-23 9-20 22-10 7-9 25 2 31-2 14 12 26 25 21 7 11 24 9 29-2"
        />
        <path
          className="review-brain-outline"
          d="M101 41c9-11 28-8 32 6 12-2 23 9 20 22 10 7 9 25-2 31 2 14-12 26-25 21-7 11-24 9-29-2"
        />
        <path className="review-brain-link" d="M64 66 88 78 67 97M136 63l-23 18 23 18M88 78l26 3M82 112l18-16 19 18" />
        <circle className="review-brain-node node-one" cx="64" cy="66" r="4" />
        <circle className="review-brain-node node-two" cx="88" cy="78" r="4" />
        <circle className="review-brain-node node-three" cx="67" cy="97" r="4" />
        <circle className="review-brain-node node-four" cx="114" cy="81" r="4" />
        <circle className="review-brain-node node-five" cx="136" cy="63" r="4" />
        <circle className="review-brain-node node-six" cx="136" cy="99" r="4" />
        <circle className="review-brain-node node-seven" cx="82" cy="112" r="4" />
        <circle className="review-brain-node node-eight" cx="119" cy="114" r="4" />
        <path className="review-brain-transfer" d="M158 80h34m-10-10 10 10-10 10" />
      </svg>
      <span className="review-animation-state-mark" aria-hidden="true">
        {reviewHeroStateMark(state)}
      </span>
    </div>
  );
}

function AgentReviewAnimation({
  style = 'BRAIN',
  state,
  subStage,
  reducedMotion,
  ariaLabel
}) {
  const Animation = agentReviewAnimationRegistry[style] || agentReviewAnimationRegistry.BRAIN;
  return (
    <Animation
      state={state}
      subStage={subStage}
      reducedMotion={reducedMotion}
      ariaLabel={ariaLabel}
    />
  );
}

function StandardReviewAnimation({ state, reducedMotion, ariaLabel }) {
  const animated = shouldAnimateReview({ state, reducedMotion });
  return (
    <div
      className={`review-animation review-provider-animation review-animation-${String(state || 'history').toLowerCase()}${animated ? ' is-animated' : ' is-static'}`}
      role="img"
      aria-label={ariaLabel}
    >
      <div className="review-provider-node" aria-hidden="true">P</div>
      <div className="review-provider-flow" aria-hidden="true">
        <i />
        <i />
        <i />
      </div>
      <div className="review-provider-result" aria-hidden="true">
        {reviewHeroStateMark(state)}
      </div>
    </div>
  );
}

function ReviewStatusHero({ journey, actions }) {
  const reducedMotion = usePrefersReducedMotion();
  const hero = buildReviewHeroModel(journey);
  const stages = visibleReviewJourneyStages(journey);
  const currentIndex = stages.findIndex(stage => stage.id === journey?.currentStageId);
  const currentStage = stages[currentIndex];
  return (
    <section
      className={`review-status-hero review-status-hero-${hero.kind.toLowerCase()} review-status-${hero.state.toLowerCase()}${journey?.running ? ' review-status-live' : ''}`}
      aria-labelledby={`review-hero-title-${journey?.selectorKey || 'history'}`}
    >
      <div className="review-status-visual">
        {hero.kind === 'BRAIN' ? (
          <AgentReviewAnimation
            style={hero.style}
            state={hero.state}
            subStage={journey?.agentSummary?.phase || null}
            reducedMotion={reducedMotion}
            ariaLabel={hero.ariaLabel}
          />
        ) : (
          <StandardReviewAnimation
            state={hero.state}
            reducedMotion={reducedMotion}
            ariaLabel={hero.ariaLabel}
          />
        )}
      </div>
      <div className="review-status-copy">
        {!journey?.running && <div className="review-status-kicker">
          <Tag color={reviewJourneyEngineColor(journey?.engineKind)}>{hero.identity}</Tag>
          <Tag color={reviewJourneyStatusColor(journey?.status)}>{journey?.statusLabel}</Tag>
          {currentStage && <Tag>{currentStage.title}</Tag>}
        </div>}
        <Title level={3} id={`review-hero-title-${journey?.selectorKey || 'history'}`}>
          {hero.title}
        </Title>
        <Paragraph>{hero.description}</Paragraph>
        {!journey?.running && (
          <Tooltip title={hero.provider}>
            <Text type="secondary" className="review-status-provider">{hero.provider}</Text>
          </Tooltip>
        )}
        {!journey?.running && journey?.agentSummary?.lastHeartbeatAt && (
          <Text type="secondary">
            最近心跳：{formatDateTime(journey.agentSummary.lastHeartbeatAt)}
          </Text>
        )}
        {journey?.agentSummary?.progressMayBeDelayed && (
          <Alert
            type="warning"
            showIcon
            message="Agent 进度数据可能延迟"
            description="超过 45 秒未收到安全心跳；这不等同于 Agent 卡死。"
          />
        )}
      </div>
      {journey?.running && (
        <div className="review-status-facts">
          <dl>
            <dt>当前阶段</dt>
            <dd>{currentStage ? `${currentStage.title}（${currentIndex + 1}/${stages.length}）` : '等待阶段记录'}</dd>
            <dt>引擎模型</dt><dd>{hero.provider}</dd>
            <dt>最近心跳</dt><dd><ReviewClock value={journey.agentSummary?.lastHeartbeatAt} /></dd>
          </dl>
          {actions}
        </div>
      )}
    </section>
  );
}

function reviewJourneyStageStatusLabel(status) {
  const labels = {
    WAITING: '等待中',
    ACTIVE: '执行中',
    SUCCESS: '已完成',
    WARNING: '有警告',
    FAILED: '失败',
    SKIPPED: '已跳过',
    CANCELLED: '已取消'
  };
  return labels[status] || '历史任务未记录';
}

function reviewJourneyStageStatusColor(status) {
  if (status === 'ACTIVE') return 'processing';
  if (status === 'SUCCESS') return 'green';
  if (status === 'WARNING') return 'orange';
  if (status === 'FAILED') return 'red';
  if (status === 'SKIPPED') return 'gold';
  return 'default';
}

function formatJourneyDuration(durationMs) {
  if (durationMs === null || durationMs === undefined || durationMs === '') return '-';
  const value = Number(durationMs);
  return Number.isFinite(value) && value >= 0 ? formatDuration(value / 1000) : '-';
}

function safeProgressLevelLabel(level) {
  if (level === 'ERROR') return '错误';
  if (level === 'WARN' || level === 'WARNING') return '警告';
  if (level === 'DEBUG') return '调试';
  return '记录';
}

function safeReviewErrorCode(value) {
  const code = String(value || '').trim().toUpperCase();
  return /^[A-Z][A-Z0-9_]{0,79}$/.test(code) ? code : null;
}

function agentFallbackDiagnostic(agentRunSummary, agentTraceSummary) {
  const trace = agentTraceSummary && typeof agentTraceSummary === 'object'
    ? agentTraceSummary
    : {};
  const chain = formatAgentFailureChain(trace.failureChain);
  const attempt = Number(trace.submitAttemptCount || 0);
  const maxAttempts = Number(trace.maxSubmitAttempts || 0);
  const failureCode = safeReviewErrorCode(
    trace.failureCode || agentRunSummary?.failureCode
  );
  return [
    failureCode ? `错误码：${failureCode}` : null,
    attempt > 0
      ? `提交尝试：${attempt}${maxAttempts > 0 ? ` / ${maxAttempts}` : ''}`
      : null,
    chain ? `失败链：${chain}` : null,
    !failureCode && !chain
      ? agentRunSummary?.failureMessage || 'Agent Worker 或执行链路不可用'
      : null
  ].filter(Boolean).join('；');
}

function StageAlertPopoverContent({ stage }) {
  const alert = buildStageAlertModel(stage);
  if (!alert) return null;
  return (
    <div className="review-stage-alert-content">
      <Text strong>{alert.title}</Text>
      <Text>{alert.reason}</Text>
      <Text type="secondary">建议：{alert.action}</Text>
    </div>
  );
}

function safeCountTags(items, emptyText = '历史任务未记录') {
  const source = Array.isArray(items) ? items : [];
  if (source.length === 0) return <Text type="secondary">{emptyText}</Text>;
  return (
    <Space size={4} wrap>
      {source.map(item => (
        <Tag key={item.type}>{item.type} · {item.count}</Tag>
      ))}
    </Space>
  );
}

function ContextStageDrawerDetails({ details, modular = false }) {
  if (!details?.hasReliableRecord) return null;
  const fileRules = details.fileRules;
  const repositoryUnavailable = ['FAILED', 'UNAVAILABLE', 'WORKTREE_MISSING'].includes(details.repository?.status);
  if (!fileRules && !repositoryUnavailable && details.detailState === 'AVAILABLE') return null;
  return (
    <Space orientation="vertical" size="large" className="full-width review-stage-domain-details">
      {details.detailState !== 'AVAILABLE' && (
        <Alert
          type="warning"
          showIcon
          title={details.detailState === 'PARTIAL' ? '部分详情不可用' : '详情不可用'}
          description="仅保留可由阶段事件可靠确认的固定状态；未补造上下文、时间或执行结果。"
        />
      )}
      {repositoryUnavailable && (
        <Alert type="warning" showIcon title={details.repository.status === 'WORKTREE_MISSING'
          ? '本地仓库工作区缺失' : '本地仓库不可用'} />
      )}
      {fileRules && (
        <section className={modular ? 'review-inline-rules' : undefined}>
          <Title level={5}>
            {fileRules.defaultFallback ? '回退默认文件规则'
              : fileRules.groupFallback ? '入队备用文件规则' : '文件审查规则'}
          </Title>
          <Descriptions size="small" column={modular ? { xs: 1, md: 3 } : { xs: 1, md: 2 }}>
            <Descriptions.Item label="规则版本">
              <Text title={fileRules.catalogVersion} code>{fileRules.catalogVersion.slice(0, 12)}</Text>
            </Descriptions.Item>
            {fileRules.defaultFallback ? (
              <Descriptions.Item label="默认规则">{fileRules.defaultRuleKey || '不可用'}</Descriptions.Item>
            ) : (
              <>
                <Descriptions.Item label="命中">{countText(fileRules.matchedCount)}</Descriptions.Item>
                <Descriptions.Item label="通用回退">{countText(fileRules.fallbackCount)}</Descriptions.Item>
                <Descriptions.Item label="解析错误">{countText(fileRules.errorCount)}</Descriptions.Item>
                <Descriptions.Item label=".m 内容不可用">{countText(fileRules.contentUnavailableCount)}</Descriptions.Item>
              </>
            )}
            <Descriptions.Item label={fileRules.groupFallback || fileRules.defaultFallback
              ? '备用规则字节' : '注入字节'}>
              <Space>
                {countText(fileRules.promptBytes)}
                {fileRules.promptTruncated && <Tag color="orange">发生裁剪</Tag>}
              </Space>
            </Descriptions.Item>
          </Descriptions>
        </section>
      )}
    </Space>
  );
}

const preflightDetailColumns = { xs: 1, sm: 2, md: 2, lg: 2, xl: 2, xxl: 2 };

function PreflightStageDrawerDetails({ details, running, onRun, taskOnly = false }) {
  const auto = details?.auto || null;
  const taskLatest = details?.taskLatest || null;
  const AutoSection = auto ? 'section' : 'details';
  const taskCheck = (
    <section>
      <div className="review-stage-section-heading">
        <div className="review-preflight-heading">
          <Title level={5}>任务级最新确定性检查</Title>
          {taskLatest && (
            <Tag color={deterministicCheckStatusColor(taskLatest.status)}>
              {deterministicCheckStatusText(taskLatest.status)}
            </Tag>
          )}
        </div>
        {onRun && (
          <Button icon={<ReloadOutlined />} loading={running} onClick={onRun}>
            {taskLatest ? '重新运行敏感信息扫描' : '运行敏感信息扫描'}
          </Button>
        )}
      </div>
      {!taskLatest ? (
        <Empty image={Empty.PRESENTED_IMAGE_SIMPLE} description="当前任务暂无手动或自动检查记录" />
      ) : (
        <>
          <dl className="review-preflight-scan-metrics">
            <div><dt>扫描文件</dt><dd>{countText(taskLatest.scannedFileCount)}</dd></div>
            <div><dt>新增行</dt><dd>{countText(taskLatest.addedLineCount)}</dd></div>
            <div><dt>命中</dt><dd>{countText(taskLatest.findingCount)}</dd></div>
            <div><dt>耗时</dt><dd>{formatJourneyDuration(taskLatest.durationMs)}</dd></div>
          </dl>
          <Descriptions size="small" column={taskOnly ? { xs: 1, md: 2, xl: 4 } : preflightDetailColumns}>
            <Descriptions.Item label="检查类型">{taskLatest.checkType || '历史任务未记录'}</Descriptions.Item>
            <Descriptions.Item label="记录来源">{taskLatest.trigger || '历史任务未记录'}</Descriptions.Item>
            <Descriptions.Item label="输入新鲜度">{taskLatest.freshness || '历史任务未记录'}</Descriptions.Item>
            <Descriptions.Item label="扫描范围">{taskLatest.scope || '历史任务未记录'}</Descriptions.Item>
            <Descriptions.Item label="完成时间" span="filled">{taskOnly ? <ReviewClock value={taskLatest.finishedAt} /> : formatDateTime(taskLatest.finishedAt)}</Descriptions.Item>
            <Descriptions.Item label="规则命中摘要" span="filled">
              {safeCountTags(taskLatest.ruleTypeCounts, '无命中或历史任务未记录')}
            </Descriptions.Item>
          </Descriptions>
        </>
      )}
      {onRun && <Text type="secondary">手动运行仅更新任务级记录。</Text>}
    </section>
  );
  const autoCheck = (
    <AutoSection className={auto ? undefined : 'review-execution-disclosure'}>
      {!auto && <summary>未记录字段 · 当前 Review 自动预检</summary>}
      <div className="review-preflight-heading">
        <Title level={5}>当前 Review 自动预检</Title>
        {auto && (
          <>
            <Tag color={deterministicCheckStatusColor(auto.status)}>
              {deterministicCheckStatusText(auto.status)}
            </Tag>
            {auto.shared && <Tag color="blue">本次调度共享</Tag>}
            {auto.reused && <Tag color="geekblue">当前 reviewKey 复用</Tag>}
            {auto.failOpen && <Tag color="orange">fail-open</Tag>}
          </>
        )}
      </div>
      {!auto ? (
        <Alert
          type="info"
          showIcon
          title="当前 Review 未记录 AUTO_PREFLIGHT"
          description="不会使用任务级手动记录补造当前 Review 的阶段、时间、耗时或执行结果。"
        />
      ) : (
        <Space orientation="vertical" size="middle" className="full-width">
          <Descriptions size="small" column={preflightDetailColumns}>
            <Descriptions.Item label="检查类型">{auto.checkType || '历史任务未记录'}</Descriptions.Item>
            <Descriptions.Item label="触发方式">{auto.trigger || '历史任务未记录'}</Descriptions.Item>
            <Descriptions.Item label="输入新鲜度">{auto.freshness || '历史任务未记录'}</Descriptions.Item>
            <Descriptions.Item label="Run">{auto.runId == null ? '历史任务未记录' : `#${auto.runId}`}</Descriptions.Item>
            <Descriptions.Item label="扫描文件">{countText(auto.scannedFileCount)}</Descriptions.Item>
            <Descriptions.Item label="新增行">{countText(auto.addedLineCount)}</Descriptions.Item>
            <Descriptions.Item label="命中">{countText(auto.findingCount)}</Descriptions.Item>
            <Descriptions.Item label="耗时">{formatJourneyDuration(auto.durationMs)}</Descriptions.Item>
          </Descriptions>
          {auto.detailState !== 'AVAILABLE' && (
            <Text type="secondary">{auto.detailState === 'PARTIAL' ? '部分详情不可用' : '详情不可用'}</Text>
          )}
          {auto.failOpen && (
            <Alert
              type="warning"
              showIcon
              title="确定性预检不可用，Review 已按 fail-open 继续"
              description="该记录不会改写 Review 主状态，也不会被解释为未发现风险。"
            />
          )}
        </Space>
      )}
    </AutoSection>
  );
  return (
    <div className="review-preflight-details">
      {taskOnly ? taskCheck : auto && !taskLatest ? <>{autoCheck}{taskCheck}</> : <>{taskCheck}{autoCheck}</>}
    </div>
  );
}

const safeTraceJourneyPhases = new Set([
  'AGENT_RECLAIMED',
  'AGENT_ANALYZING',
  'AGENT_TOOL_ACTIVITY',
  'AGENT_CONVERGING',
  'AGENT_SUBMITTING',
  'AGENT_SUBMIT_VALIDATION_FAILED',
  'AGENT_REVIEW_SUBMITTED',
  'AGENT_OUTPUT_CONVERGENCE_FAILED',
  'AGENT_FINISHED',
  'AGENT_FALLBACK',
  'AGENT_CANCELLED'
]);

function safeTraceActivityLabel(activityType) {
  return {
    ANALYZING: '开始分析变更',
    LIST_FILES: '列出安全文件',
    SEARCH_CODE: '搜索代码',
    READ_FILE_RANGE: '读取源码片段',
    READ_DIFF_RANGE: '读取 Diff 片段',
    SUBMIT_REVIEW: '提交 Review Card',
    RECLAIMED: '任务重新领取',
    FINISHED: '正式结果已保存',
    FALLBACK: '转交 Standard Review',
    CANCELLED: 'Agent Review 已取消'
  }[activityType] || '未识别的安全活动';
}

function safeTraceStatusLabel(status) {
  return {
    STARTED: '已开始',
    RUNNING: '执行中',
    SUCCESS: '成功',
    FAILED: '失败',
    WARNING: '有警告',
    CANCELLED: '已取消',
    UNKNOWN: '状态未记录'
  }[status] || '状态未记录';
}

function safeTraceStatusColor(status) {
  if (status === 'SUCCESS') return 'green';
  if (status === 'FAILED') return 'red';
  if (status === 'WARNING') return 'orange';
  if (status === 'RUNNING' || status === 'STARTED') return 'processing';
  return 'default';
}

function safeTraceSequenceLabel(event) {
  return event.sequenceEnd === undefined
    ? `#${event.sequence}`
    : `#${event.sequence}–${event.sequenceEnd}`;
}

const retrievalReasonLabels = {
  DIFF_CONTENT_UNAVAILABLE: 'Diff 无可读内容',
  DIFF_LINE_TOO_LARGE: '单行 Diff 超过分页字节上限',
  INVALID_REQUEST: '参数无效',
  ACCESS_DENIED: '工具拒绝读取',
  BUDGET_EXHAUSTED: '取证预算已用完',
  IO_ERROR: '读取失败',
  UNKNOWN_EMPTY: '空结果，原因未记录',
  FAILED: '工具执行失败'
};

function retrievalReasonLabel(reason, activity) {
  if (reason === 'TIMED_OUT') return '搜索超时，尚未搜完';
  if (reason === 'TRUNCATED') return activity === 'LIST_FILES' ? '文件列表已截断' : '搜索已截断，尚未搜完';
  if (reason === 'NO_MATCH') return activity === 'LIST_FILES' ? '没有匹配文件' : '搜索已完成，零命中';
  if (reason === 'RANGE_OUT_OF_BOUNDS') return activity === 'READ_FILE_RANGE' ? '源码范围越界' : 'Diff 范围越界';
  return retrievalReasonLabels[reason] || null;
}

function SafeTraceEventList({ events }) {
  const source = Array.isArray(events) ? events : [];
  return (
    <div className="safe-trace-event-list" aria-label="Agent 安全运行记录">
      {source.map((event, index) => {
        const reason = retrievalReasonLabel(traceRetrievalReason(event), event.activityType);
        const detail = event.retrievalDetail;
        return (
          <article
            className={`safe-trace-event is-${String(event.status || 'unknown').toLowerCase()}`}
            key={`${event.sequence}-${event.sequenceEnd ?? event.sequence}-${event.activityType}-${index}`}
          >
            <span className="safe-trace-event-marker" aria-hidden="true" />
            <div className="safe-trace-event-body">
              <div className="safe-trace-event-heading">
                <Space size={6} wrap>
                  <Text code>{safeTraceSequenceLabel(event)}</Text>
                  <Text strong>{safeTraceActivityLabel(event.activityType)}</Text>
                  <Tag color={safeTraceStatusColor(event.status)}>
                    {safeTraceStatusLabel(event.status)}
                  </Tag>
                </Space>
              </div>
              <Space size={[6, 6]} wrap className="safe-trace-event-metrics">
                {event.groupCount > 1 && <Tag>合并活动 {event.groupCount} 次</Tag>}
                {event.durationMs !== undefined && <Tag>耗时 {formatJourneyDuration(event.durationMs)}</Tag>}
                {event.itemCount !== undefined && <Tag>返回条目 {event.itemCount}</Tag>}
                {event.sourceBytes !== undefined && <Tag>返回 {event.sourceBytes} bytes</Tag>}
                {detail?.requestedStartLine !== undefined && (
                  <Tag>请求 {detail.coordinateSpace === 'DIFF' ? 'Diff' : '源码'} 行 {detail.requestedStartLine}–{detail.requestedEndLine}</Tag>
                )}
                {detail?.totalLines !== undefined && <Tag>共 {detail.totalLines} 行</Tag>}
                {detail?.returnedStartLine !== undefined && (
                  <Tag>实际返回 {detail.returnedStartLine}–{detail.returnedEndLine}</Tag>
                )}
                {detail?.searchId !== undefined && <Tag>搜索 #{detail.searchId}</Tag>}
                {reason && <Tag color="orange">{reason}</Tag>}
                {event.errorCode && <Tag color="red">错误码：{event.errorCode}</Tag>}
              </Space>
            </div>
          </article>
        );
      })}
    </div>
  );
}

function SafeTraceQuota({ summary, withHeading = false }) {
  const source = summary || {};
  const rows = [
    ['工具调用', source.toolCallsUsed, source.toolCallsLimit],
    ['证据调用累计', source.evidenceCallsUsed, source.evidenceCallsLimit],
    ['模型回合', source.modelTurnsUsed, source.modelTurnsLimit],
    ['源码返回', source.sourceBytesUsed, source.sourceBytesLimit, ' bytes'],
    ['提交尝试', source.submitAttempts, source.submitAttemptLimit]
  ].filter(([, used, limit]) => used !== undefined || limit !== undefined);
  if (!rows.length) {
    return withHeading ? null : <Empty image={Empty.PRESENTED_IMAGE_SIMPLE} description="没有可可靠展示的运行配额" />;
  }
  return (
    <>
      {withHeading && <Text strong>运行配额</Text>}
      <dl className="safe-trace-quota-grid">
        {rows.map(([label, used, limit, suffix = '']) => (
          <div key={label}>
            <dt>{label}</dt>
            <dd>
              {used === undefined ? '已用未记录' : `${groupCountText(used)}${suffix}`}
              {limit === undefined ? '' : ` / ${groupCountText(limit)}${suffix}`}
            </dd>
          </div>
        ))}
      </dl>
    </>
  );
}

function AgentSafeTraceDetails({ safeTrace }) {
  if (!safeTrace) return null;
  const summary = safeTrace.summary || {};
  return (
    <Space orientation="vertical" size="large" className="full-width safe-trace-details">
      <section>
        <Title level={5}>运行概览</Title>
        <Descriptions size="small" column={{ xs: 1, md: 2 }}>
          {summary.runId !== undefined && (
            <Descriptions.Item label="Agent Run">#{summary.runId}</Descriptions.Item>
          )}
          {summary.claimAttempt !== undefined && (
            <Descriptions.Item label="领取尝试">第 {summary.claimAttempt} 次</Descriptions.Item>
          )}
        </Descriptions>
      </section>
      {safeTrace.state === 'PARTIAL' && (
        <Alert
          type="warning"
          showIcon
          title="仅展示现有可靠活动记录"
          description="部分记录缺少可验证的序号或活动类型，未补造执行顺序。"
        />
      )}
      <section>
        <Title level={5}>运行记录</Title>
        {safeTrace.state === 'UNAVAILABLE' ? (
          <Empty
            image={Empty.PRESENTED_IMAGE_SIMPLE}
            description="当前 Review 没有可安全展示的 Agent 活动记录"
          />
        ) : (
          <SafeTraceEventList events={safeTrace.events} />
        )}
      </section>
      <Collapse
        className="safe-trace-quota-collapse"
        items={[{
          key: 'quota',
          label: '运行配额',
          children: <SafeTraceQuota summary={summary} />
        }]}
      />
    </Space>
  );
}

function ReviewClock({ value, withDate = false }) {
  const full = formatDateTime(value);
  if (full === '-') return '—';
  return <time dateTime={value} title={full} aria-label={full}>{withDate ? full.slice(5, 19) : full.split(' ')[1]}</time>;
}

function ReviewExecutionEvents({ events, timeline = false }) {
  return (
    <ul className={timeline ? "review-record-timeline" : "review-execution-events"}>
      {events.map(event => (
        <li key={event.id ?? [event.phase, event.createdAt, event.level].join(':')}>
          <Text>{event.safeLabel}</Text>
          {event.createdAt && (timeline ? <ReviewClock value={event.createdAt} />
            : <Text type="secondary">{formatDateTime(event.createdAt)}</Text>)}
          {['ERROR', 'WARN', 'WARNING'].includes(event.level) && (
            <Tag color={event.level === 'ERROR' ? 'red' : 'orange'}>
              {safeProgressLevelLabel(event.level)}
            </Tag>
          )}
        </li>
      ))}
    </ul>
  );
}

const agentRequestProtocolLabels = {
  OPENAI_RESPONSES: 'OpenAI Responses',
  OPENAI_CHAT_COMPLETIONS: 'OpenAI Chat Completions',
  ANTHROPIC_MESSAGES: 'Anthropic Messages',
  ANTHROPIC_COMPATIBLE: 'Anthropic 兼容协议'
};

const agentRequestSourceLabels = {
  PLATFORM_INSTRUCTIONS: '平台指令',
  PROFILE: '审查重点',
  PROJECT_POLICY: '项目策略',
  PREFLIGHT: '确定性预检',
  MEMORY: '规范记忆',
  BASELINE_CONTEXT: '基础上下文合计',
  CHANGED_FILES: '变更文件清单',
  DIFF: 'Diff',
  CONTEXT_PACK: 'Context Pack'
};

const agentTurnUsageLabels = {
  input_tokens: '输入 Token',
  output_tokens: '输出 Token',
  prompt_tokens: 'Prompt Token',
  completion_tokens: 'Completion Token',
  total_tokens: '总 Token',
  cache_creation_input_tokens: '缓存写入 Token',
  cache_read_input_tokens: '缓存读取 Token'
};

function ReviewInputSources({ sources, paged = false }) {
  if (sources.length === 0) return null;
  return (
    <details className="review-execution-disclosure">
      <summary>请求来源</summary>
      <ul className="review-execution-events">
        {sources.map(source => (
          <li key={source.source}>
            <Text>{agentRequestSourceLabels[source.source]}</Text>
            {source.count !== null && <Text type="secondary">{source.count} 条</Text>}
            {source.source === 'DIFF' && paged
              ? <Text type="secondary">待按需读取</Text>
              : source.bytes !== null && <Text type="secondary">{source.bytes} bytes</Text>}
            {source.truncated && <Tag color="orange">已裁剪</Tag>}
          </li>
        ))}
      </ul>
    </details>
  );
}

function ReviewInputProfile({ profile }) {
  if (!profile) return null;
  return <Space wrap size={[6, 6]}>
    <Tag>Profile {profile.code}</Tag>
    {profile.bytes != null && <Tag>审查重点 {profile.bytes} bytes</Tag>}
    {profile.sha256 && <Tag title={profile.sha256}>SHA-256 {profile.sha256.slice(0, 12)}</Tag>}
  </Space>;
}

function AgentInitialRequest({ input, prepared, review, templateId, severityVersion }) {
  const paged = input.diffMode === 'TOOL_PAGED';
  const sources = [...input.sourceSummaries];
  const policyPrepared = !sources.some(item => item.source === 'PROJECT_POLICY') ? prepared?.policyCount : null;
  const memoryPrepared = !sources.some(item => item.source === 'MEMORY') ? prepared?.memoryCount : null;
  return (
    <div className="review-execution-summary">
      <Text strong>Agent 首轮请求</Text>
      <Text type="secondary">{input.protocol === 'ANTHROPIC_COMPATIBLE' ? '输入已交给 Claude CLI' : '首轮请求已交给传输层'}</Text>
      <Space wrap size={[6, 6]}>
        <Tag>{agentRequestProtocolLabels[input.protocol]}</Tag>
        {review?.model && review.effectiveEngine === 'AGENT' && <Tag>{review.model}</Tag>}
        {templateId && <Tag>{templateId}</Tag>}
        {severityVersion && <Tag>评级规则 v{severityVersion}</Tag>}
        {input.changedFileCount !== null && <Tag>变更文件 {input.changedFileCount}</Tag>}
        {input.requestBytes !== null && <Tag>请求体 {input.requestBytes} bytes</Tag>}
        <Tag>{paged ? 'Diff 待按需读取' : 'Diff 已内联'}</Tag>
        {!paged && input.diffBytes !== null && <Tag>Diff {input.diffBytes} bytes</Tag>}
        {input.truncated && <Tag color="orange">已裁剪</Tag>}
      </Space>
      <ReviewInputProfile profile={input.profile || (review?.effectiveEngine === 'AGENT' && review.profileCode ? { code: review.profileCode } : null)} />
      <ReviewInputSources sources={sources} paged={paged} />
      {(policyPrepared != null || memoryPrepared != null) && <Space wrap size={[6, 6]}>
        {policyPrepared != null && <Tag>已准备项目策略 {policyPrepared} 条</Tag>}
        {memoryPrepared != null && <Tag>已准备规范记忆 {memoryPrepared} 条{prepared.memoryBytes == null ? '' : ` / ${prepared.memoryBytes} bytes`}</Tag>}
      </Space>}
    </div>
  );
}

function ReviewInitialInstructions({ instructions, title }) {
  return (
    <details className="review-execution-disclosure">
      <summary>{title}</summary>
      <div className="review-execution-summary">
        <Text type="secondary">{instructions.sourceLabel}</Text>
        <pre className="review-execution-instructions">{instructions.text}</pre>
      </div>
    </details>
  );
}

function AgentModelTurn({ turn }) {
  const reasons = new Set((turn.retrievalReasons || []).map(({ reason, activity }) => (
    retrievalReasonLabel(reason, activity)
  )));
  return (
    <details className="review-execution-disclosure">
      <summary>{[
        `第 ${turn.turn} 轮`,
        turn.newEvidenceCount === 0 ? '无新增证据' : turn.newEvidenceCount === null ? '证据状态未记录' : null,
        ...reasons
      ].filter(Boolean).join(' · ')}</summary>
      <div className="review-execution-summary">
        <Space wrap size={[6, 6]}>
          {turn.modelRequestMs !== null && <Tag>模型请求耗时 {formatJourneyDuration(turn.modelRequestMs)}</Tag>}
          {Object.entries(turn.usage).map(([key, count]) => (
            <Tag key={key}>{agentTurnUsageLabels[key]} {count}</Tag>
          ))}
          {turn.newEvidenceCount !== null && <Tag>新增证据 {turn.newEvidenceCount}</Tag>}
          {turn.consecutiveNoNewEvidenceTurns !== null && <Tag>连续无新增 {turn.consecutiveNoNewEvidenceTurns} 轮</Tag>}
          {turn.converging && <Tag color="gold">按预算收敛</Tag>}
          {turn.truncated && <Tag color="orange">已裁剪</Tag>}
        </Space>
        {turn.modelNote && (
          <div className="review-execution-summary">
            <Text strong>模型说明</Text>
            <Text>{turn.modelNote}</Text>
            <Text type="secondary">来自 OpenAI Responses 对外摘要</Text>
          </div>
        )}
        {turn.tools.length > 0 && <SafeTraceEventList events={turn.tools} />}
        {turn.missingToolCount > 0 && (
          <Text type="secondary">{turn.missingToolCount} 条工具活动暂未记录</Text>
        )}
        {turn.toolSequences.length === 0 && <Text type="secondary">本轮暂无关联的工具活动</Text>}
      </div>
    </details>
  );
}

const groupStageStatus = {
  RUNNING: '进行中', QUEUED: '等待中', COMPLETED: '已完成', PARTIAL: '部分完成', FAILED: '失败',
  SKIPPED: '跳过', CANCELLED: '已取消', PENDING: '待复核'
};

function groupPassLabel(passNo, factCheck = false) {
  if (factCheck) return ['首次复核', '二次复核', '三次复核'][passNo - 1] || `第 ${passNo} 遍复核`;
  return ['首审', '次审', '三审'][passNo - 1] || `第 ${passNo} 遍审查`;
}

function groupStageLabel(status, groupStatus) {
  if (status === 'RUNNING' && !['QUEUED', 'RUNNING'].includes(groupStatus)) {
    return groupStatus === 'CANCELLED' ? '已取消' : '未完成';
  }
  return groupStageStatus[status] || '—';
}

const groupReviewReasons = {
  AGENT_CUSTOM_NETWORK_ERROR: '模型请求网络异常', AGENT_CUSTOM_RATE_LIMITED: '模型请求限流',
  AGENT_MAX_TURNS_EXCEEDED: '达到最大轮次', AGENT_SUBMIT_DEADLINE_EXCEEDED: '未在规定轮次提交',
  AGENT_REVIEW_NOT_SUBMITTED: '未提交审查卡片', AGENT_REVIEW_SCHEMA_RETRY_EXHAUSTED: '卡片格式修正次数耗尽',
  AGENT_CUSTOM_TOOL_CALL_INVALID: '模型工具调用无效', AGENT_GROUP_CARD_INVALID: '分组卡片校验失败',
  AGENT_RESPONSES_PROTOCOL_INVALID: '模型响应格式错误', AGENT_CHAT_COMPLETIONS_PROTOCOL_INVALID: '模型响应格式错误',
  AGENT_GROUP_EXECUTION_ERROR: '分组执行异常',
  AGENT_CUSTOM_AUTH_FAILED: '模型认证失败', AGENT_CUSTOM_MODEL_UNAVAILABLE: '模型不可用',
  AGENT_CUSTOM_CONFIG_INCOMPLETE: '模型连接配置不完整',
  AGENT_RESPONSES_UNSUPPORTED: '模型端不支持 Responses', AGENT_CHAT_COMPLETIONS_UNSUPPORTED: '模型端不支持 Chat Completions',
  EFFORT_LIMIT: '达到遍次上限', NO_NEW_FINDINGS: '本遍无新增问题',
  TOKEN_BUDGET: '达到任务 Token 上限', AGENT_TIMEOUT: '审查超时', AGENT_CANCELLED: '任务已取消',
  AGENT_CONTEXT_LIMIT_EXCEEDED: '超过上下文预算', AGENT_MR_DIFF_UNAVAILABLE: '历史 Diff 不可用',
  AGENT_MR_DIFF_TOO_LARGE: '历史 Diff 超过材料上限', AGENT_MR_WORKTREE_MISMATCH: '工作树与历史提交不一致'
};

function groupCountText(value) {
  return Number.isSafeInteger(value) ? value.toLocaleString('en-US') : '—';
}

function GroupRequestNotes({ item }) {
  const reason = { FINAL_TURN: '收尾轮', INPUT_LIMIT: '摘要输入超限', NO_READS: '无可引用的读取记录',
    INTERRUPTED: '时间不足或已取消', PROVIDER_ERROR: '摘要请求失败', INVALID_SUMMARY: '摘要或引用无效',
    CONTEXT_LIMIT: '重建后超限' }[item.compressionReason];
  return <>
    {Number.isSafeInteger(item.compressionBeforeTokens) && (
      <Tag color="purple">压缩 {item.compressionBeforeTokens} → {item.compressionAfterTokens} Token</Tag>
    )}
    {item.compressionMethod && <span>
      {item.compressionMethod === 'MODEL' ? '模型摘要' : '本地摘录'}{reason && `（${reason}）`}
      {Number.isSafeInteger(item.summaryDurationMs) && ` · 摘要耗时 ${formatJourneyDuration(item.summaryDurationMs)}`}
      {Number.isSafeInteger(item.summaryInputTokens) && ` · 入 ${groupCountText(item.summaryInputTokens)}`}
      {Number.isSafeInteger(item.summaryOutputTokens) && ` · 出 ${groupCountText(item.summaryOutputTokens)}`}
    </span>}
    {item.finalSubmission && <Tag color="gold">收尾提交</Tag>}
  </>;
}

function GroupPassStep({ title, status, started, duration, request, reason, children }) {
  return (
    <section className="review-pass-step" data-skipped={status === '跳过'}>
      <div className="review-pass-heading">
        <Text strong>{title}</Text><Tag>{status}</Tag>
        {Number.isSafeInteger(started) && <ReviewClock value={new Date(started).toISOString()} />}
        <div className="review-pass-values">
          {duration != null && <Text>{duration}</Text>}
          {request?.turn != null && <span>第 {request.turn} 轮</span>}
          {Number.isSafeInteger(request?.contextTokens) && <span>估算 {groupCountText(request.contextTokens)}</span>}
          {Number.isSafeInteger(request?.inputTokens) && <span>入 {groupCountText(request.inputTokens)}</span>}
          {Number.isSafeInteger(request?.outputTokens) && <span>出 {groupCountText(request.outputTokens)}</span>}
          {request && <GroupRequestNotes item={request} />}
          {reason && <span>{reason}</span>}
        </div>
      </div>
      {children}
    </section>
  );
}

function AgentGroupPassProgress({ pass, groupStatus }) {
  const turns = safeArray(pass.turns);
  const plan = pass.passNo === 1 && pass.groupPlan;
  const planReasons = { TIME_LIMIT: '规划时间不足', CONTEXT_LIMIT: '超过上下文预算',
    INVALID_RESPONSE: '规划输出无效', PROVIDER_ERROR: '规划请求失败' };
  const check = pass.factCheck;
  const anchor = pass.anchorProgress;
  const stageLabel = status => groupStageLabel(status, groupStatus);
  const findings = safeArray(pass.findings).map(finding => (
    <article className="review-pass-finding" key={finding.findingNo}>
      <Space wrap size={6}>
        {pass.reviewStatus === 'FAILED' && <Tag>中断前的候选</Tag>}
        {finding.severity && <Tag color={severityColor(finding.severity)}>{severityLabel(finding.severity)}</Tag>}
        <Text strong>{finding.title || `Finding ${finding.findingNo}`}</Text>
        <FindingAnchor anchor={finding.anchor} />
        <Tag>{FACT_CHECK_STATUS_LABELS[finding.verdict || finding.status]
          || (finding.status === 'PENDING' && groupStatus === 'CANCELLED' ? '复核已取消' : stageLabel(finding.status))}</Tag>
      </Space>
      {finding.filePath && <code>{finding.filePath}{finding.startLine ? `:${finding.startLine}` : ''}</code>}
      {finding.reason && <Text type="secondary">{finding.reason === 'TOKEN_BUDGET'
        ? '复核上下文超过阈值' : FACT_CHECK_REASON_LABELS[finding.reason] || finding.reason}</Text>}
    </article>
  ));
  return (
    <div className="review-pass-timeline">
      {plan && <GroupPassStep title="组前审查计划"
        status={({ APPLIED: '已注入首审', FALLBACK: pass.reviewReason === 'AGENT_TIMEOUT'
          && pass.reviewStartedAtMs == null ? '已超时' : '回退直接主审' })[plan.status] || stageLabel(plan.status)}
        started={plan.startedAtMs} duration={plan.durationMs == null ? null : formatJourneyDuration(plan.durationMs)}
        request={plan} reason={planReasons[plan.reason]}>
        {plan.status === 'APPLIED' && safeArray(plan.items).length > 0 && (
          <ul>{plan.items.map((item, index) => <li key={index}>{item}</li>)}</ul>
        )}
      </GroupPassStep>}
      <GroupPassStep title={groupPassLabel(pass.passNo)} status={stageLabel(pass.reviewStatus)}
        started={pass.reviewStartedAtMs} duration={pass.reviewDurationMs == null ? null : formatJourneyDuration(pass.reviewDurationMs)}
        request={turns.at(-1)} reason={groupReviewReasons[pass.reviewReason] || pass.reviewReason}>
        {turns.length > 0 && (
          <details className="review-turns" open={pass.passNo === 1}>
            <summary>模型轮次记录（{turns.length}）</summary>
            <div className="review-turns-scroll">
              <table aria-label={groupPassLabel(pass.passNo) + '模型轮次'}>
                <thead><tr>{['轮次', '状态', '上下文估算', '输入', '输出', '耗时'].map(label => <th scope="col" key={label}>{label}</th>)}</tr></thead>
                <tbody>{turns.map(turn => (
                  <tr key={turn.turn}>
                    <th scope="row">第 {turn.turn} 轮</th>
                    <td>{stageLabel(turn.status)} <GroupRequestNotes item={turn} /></td>
                    <td>{groupCountText(turn.contextTokens)}</td><td>{groupCountText(turn.inputTokens)}</td>
                    <td>{groupCountText(turn.outputTokens)}</td><td>{formatJourneyDuration(turn.requestMs)}</td>
                  </tr>
                ))}</tbody>
              </table>
            </div>
          </details>
        )}
        {!check && findings}
      </GroupPassStep>
      {anchor && <GroupPassStep title="原文定位" status={stageLabel(anchor.status)}
        reason={anchor.relocationAttempts > 0 && `重定位尝试 ${anchor.relocationAttempts} 次${anchor.relocationUnconfirmedUsage
          ? ` · ${anchor.relocationUnconfirmedUsage} 次用量未确认` : ''}`}
        duration={anchor.durationMs == null ? null : `等待 ${anchor.durationMs} ms`} />}
      {check && <GroupPassStep title={groupPassLabel(pass.passNo, true)} status={stageLabel(check.status)}
        started={check.startedAtMs} duration={check.durationMs == null ? null : formatJourneyDuration(check.durationMs)}
        request={check} reason={check.reason === 'NO_SUBMITTED_CANDIDATES'
          ? '本遍中断前未提交候选问题' : groupReviewReasons[check.reason] || check.reason}>
        {findings}
      </GroupPassStep>}
    </div>
  );
}

function AgentGroupPassDetails({ taskId, reviewKey, runId, claimAttempt, groupId, groupStatus }) {
  const [passes, setPasses] = useState(null);
  const [error, setError] = useState(false);
  const running = ['QUEUED', 'RUNNING'].includes(groupStatus);
  useEffect(() => {
    const controller = new AbortController();
    let timer;
    const params = new URLSearchParams({ view: 'groupPasses', reviewKey, runId, claimAttempt, groupId });
    const refresh = async () => {
      try {
        const rows = await fetchApi(`/api/review-tasks/${taskId}/code-quality-progress?${params}`, {
          signal: controller.signal
        });
        if (controller.signal.aborted) return;
        const records = safeArray(rows).filter(row => row.phase === 'AGENT_GROUP_PASS_PROGRESS'
          && row.reviewKey === reviewKey).flatMap(row => {
          try {
            const pass = JSON.parse(row.detail);
            return pass?.runId === runId && pass.claimAttempt === claimAttempt && pass.groupId === groupId ? [pass] : [];
          } catch {
            return [];
          }
        });
        setPasses(records.sort((left, right) => left.passNo - right.passNo));
        setError(false);
      } catch {
        if (!controller.signal.aborted) setError(true);
      } finally {
        if (running && !controller.signal.aborted) timer = window.setTimeout(refresh, 5000);
      }
    };
    refresh();
    return () => {
      controller.abort();
      window.clearTimeout(timer);
    };
  }, [taskId, reviewKey, runId, claimAttempt, groupId, running]);
  return (
    <>
      {error && <Text type="secondary">遍次详情暂不可用，可重新展开重试。</Text>}
      {!error && passes === null && <Spin size="small" />}
      {!error && passes?.length === 0 && <Text type="secondary">暂无遍次详情</Text>}
      {passes?.map(pass => <AgentGroupPassProgress key={pass.passNo} pass={pass} groupStatus={groupStatus} />)}
    </>
  );
}

const groupModeLabels = {
  SINGLE_GROUP: '单组审查',
  SMALL_CHANGE: '小变更合组',
  SEMANTIC: '语义拆分',
  PER_FILE: '按文件拆分',
  PER_FILE_FALLBACK: '按文件回退',
  WHOLE_TASK: '材料回退'
};

function AgentGroupedProgress({ progress, review, expandSingle }) {
  const compact = useAppShellViewport() === 'mobile';
  const statusLabels = {
    QUEUED: '排队', RUNNING: '审查中', SUCCESS: '已完成',
    FAILED: '失败', PARTIAL: '部分完成', SKIPPED: '跳过', CANCELLED: '已取消'
  };
  const passesByGroup = progress.passesByGroup || {};
  const hasPasses = Object.keys(passesByGroup).length > 0;
  const canLoadPasses = Boolean(review?.taskId && review?.reviewKey && progress.runId > 0 && progress.claimAttempt > 0);
  const hasPassDetails = row => passesByGroup[row.groupId]?.length || (canLoadPasses && row.passNo > 0);
  const hasPlanningDetails = row => row.fileRuleSummary || Number.isSafeInteger(row.initialContextTokens);
  const hasExpandableGroups = progress.groups.some(row => hasPlanningDetails(row) || hasPassDetails(row));
  const endReason = row => [groupReviewReasons[row.reason] || row.reason, row.filePath].filter(Boolean).join(' · ') || '—';
  const fileTags = row => (
    <>
      {row.diffMode === 'TOOL_PAGED' && <Tag>Diff 分页</Tag>}
      {row.splitFromFileCount > 1 && <Tag>预算拆分 · 原 {row.splitFromFileCount} 个文件</Tag>}
      {row.fileRulesTruncated && <Tag color="orange">文件规则已裁剪</Tag>}
    </>
  );
  return (
    <div className="review-execution-summary">
      <Space wrap className="review-plan-meta">
        <Text strong>审查组</Text>
        <Tag>{progress.groups.length + (progress.omittedCount || 0)} 组</Tag>
        {groupModeLabels[progress.mode] && <Tag>{groupModeLabels[progress.mode]}</Tag>}
        {progress.concurrency != null && <Tag>并发槽位 {progress.concurrency}</Tag>}
        {progress.maxPasses != null && <Tag>每组最多 {progress.maxPasses} 遍</Tag>}
        {Number.isSafeInteger(progress.maxTurns) && <Tag>每遍最多 {progress.maxTurns} 回合</Tag>}
        {progress.localGitFileCount != null && <Tag>本地 Git 读取 {progress.localGitFileCount} 个文件</Tag>}
        {progress.restoredFileCount > 0 && <Tag>补取 Diff {progress.restoredFileCount} 个文件</Tag>}
        {progress.missingFileCount > 0 && <Tag>缺少 Diff {progress.missingFileCount} 个文件</Tag>}
      </Space>
      <Table
        key={`${progress.runId}:${progress.claimAttempt}`}
        size="small"
        rowKey="groupId"
        dataSource={progress.groups}
        pagination={progress.groups.length > 8 ? { pageSize: 8, showSizeChanger: false } : false}
        showHeader={!compact}
        expandable={compact || hasExpandableGroups ? {
          defaultExpandedRowKeys: expandSingle && progress.groups.length === 1 && !progress.omittedCount
            && (compact || hasExpandableGroups) ? [progress.groups[0].groupId] : [],
          expandRowByClick: compact,
          rowExpandable: row => compact || Boolean(hasPlanningDetails(row) || hasPassDetails(row)),
          expandedRowRender: (row, _index, _indent, expanded) => (
            <div className="review-group-expanded">
              {compact && (
                <div className="review-group-details">
                  <Space wrap>
                    <Tag>遍次 {row.passNo ?? '—'}</Tag>
                    <Tag>本遍新增 {row.lastPassFindingCount ?? '—'}</Tag>
                    <Tag>Token {row.tokens ?? '—'}</Tag>
                    {fileTags(row)}
                  </Space>
                  <Text type="secondary">结束原因 · {endReason(row)}</Text>
                </div>
              )}
              {hasPlanningDetails(row) && (
                <Space wrap className="review-plan-meta" aria-label="组预算与规则">
                  {Number.isSafeInteger(row.initialContextTokens) && (
                    <Tag>首轮估算 {groupCountText(row.initialContextTokens)} Token</Tag>
                  )}
                  {row.fileRuleSummary && (
                    <>
                      <Tag>
                        {row.fileRuleSummary.defaultFallback ? '回退默认规则' : '完整规则'}{' '}
                        {groupCountText(row.fileRuleSummary.promptBytes)} 字节
                      </Tag>
                      {Object.entries(row.fileRuleSummary.rules).map(([key, count]) => (
                        <Tag key={key}>{key} · {count} 个文件</Tag>
                      ))}
                    </>
                  )}
                </Space>
              )}
              {passesByGroup[row.groupId]?.map(pass => (
                <AgentGroupPassProgress key={pass.passNo} pass={pass} groupStatus={row.status} />
              ))}
              {expanded && canLoadPasses && row.passNo > 0 && !passesByGroup[row.groupId]?.length && (
                <AgentGroupPassDetails
                  taskId={review.taskId}
                  reviewKey={review.reviewKey}
                  runId={progress.runId}
                  claimAttempt={progress.claimAttempt}
                  groupId={row.groupId}
                  groupStatus={row.status}
                />
              )}
            </div>
          )
        } : undefined}
        columns={compact ? [{
          key: 'summary', render: (_, row) => (
            <div className="review-group-row">
              <div><Text strong>第 {row.groupId} 组</Text><Tag color={reviewJourneyStatusColor(row.status)}>{statusLabels[row.status] || '—'}</Tag></div>
              <Text type="secondary">{row.fileCount ?? '—'} 个文件 · 累计 {row.findingCount ?? '—'} 个问题 · {formatJourneyDuration(row.durationMs)}</Text>
            </div>
          )
        }] : [
          { title: '组', dataIndex: 'groupId' },
          { title: '文件数', dataIndex: 'fileCount', render: (count, row) => (
            <Space wrap size={4}>
              {count}
              {fileTags(row)}
            </Space>
          ) },
          { title: '状态', dataIndex: 'status', render: status => statusLabels[status] || '—' },
          { title: '遍次', dataIndex: 'passNo', render: pass => pass || '—' },
          ...(hasPasses ? [{
            title: '组内阶段', key: 'currentPhase', render: (_, row) => {
              const pass = passesByGroup[row.groupId]?.at(-1);
              if (!pass) return '—';
              if (pass.anchorProgress?.status === 'RUNNING' && !pass.factCheck) {
                return `${groupPassLabel(pass.passNo)} · 原文定位 · ${groupStageLabel('RUNNING', row.status)}`;
              }
              return `${groupPassLabel(pass.passNo, Boolean(pass.factCheck))} · ${
                groupStageLabel(pass.factCheck?.status || pass.reviewStatus, row.status)}`;
            }
          }] : []),
          { title: '累计问题', dataIndex: 'findingCount' },
          { title: '本遍新增', dataIndex: 'lastPassFindingCount', render: value => value ?? '—' },
          { title: 'Token', dataIndex: 'tokens', render: groupCountText },
          { title: '耗时', dataIndex: 'durationMs', render: ms => ms == null ? '—' : formatJourneyDuration(ms) },
          { title: '结束原因', dataIndex: 'reason', render: (_, row) => endReason(row) }
        ]}
      />
      {progress.omittedCount > 0 && (
        <Text type="secondary">还有 {progress.omittedCount} 组超出进度展示上限</Text>
      )}
      {progress.diagnosticsOmittedCount > 0 && (
        <Text type="secondary">另有 {progress.diagnosticsOmittedCount} 组的预算和规则明细超出进度展示上限</Text>
      )}
    </div>
  );
}

function ReviewRiskDistribution({ counts }) {
  if (!counts?.total) return null;
  return (
    <Space wrap size={[6, 6]} aria-label="风险分布">
      <Tag>紧急 {counts.critical}</Tag>
      <Tag>高风险 {counts.high}</Tag>
      <Tag>中风险 {counts.medium}</Tag>
      <Tag>低风险 {counts.low}</Tag>
      {counts.unknown > 0 && <Tag>未分类 {counts.unknown}</Tag>}
    </Space>
  );
}

function ReviewExecutionProcess({ journey, stage, review, onViewFormalResult }) {
  const process = buildReviewExecutionPresentation(journey, review);
  const { agentConversation, agentInput, agentInstructions, standardInput, standardInstructions, final } = process;
  const memoryRunId = journey?.agentScope?.runId;
  const retrieval = process.agentRetrievalSummary;
  const conversationKey = agentConversation
    ? `${journey.selectorKey}:${agentConversation.scope.runId}:${agentConversation.scope.claimAttempt}`
    : null;
  const standardMetrics = [
    ['变更文件', standardInput?.changedFileCount],
    ['变更信号', standardInput?.signalCount],
    ['纳入片段', standardInput?.includedSnippetCount],
    ['缺失上下文', standardInput?.unavailableContextCount],
    ['未注入证据', standardInput?.notInjectedEvidenceCount]
  ];
  const agentMetrics = [
    ['变更文件', agentInput?.changedFileCount],
    ['纳入文件', agentInput?.includedFileCount],
    ['Diff', agentInput?.diffBytes == null ? null : agentInput.diffBytes + ' bytes'],
    ['规范记忆', agentInput?.memoryCount == null ? null : `${agentInput.memoryCount} 条`],
    ['项目策略', agentInput?.policyCount == null ? null : `${agentInput.policyCount} 条`]
  ];
  const showsAgent = ['AGENT', 'FALLBACK'].includes(journey?.engineKind);
  let missingFinal = '暂无可核验的最终响应';
  if (journey?.running) missingFinal = '等待正式结果保存';
  else if (isTerminalReviewStatus(final.status)) {
    missingFinal = reviewJourneyStatusLabel(final.status) + '，暂无已保存的模型响应';
  }
  const hasGroups = journey?.groupProgress?.groups.length > 0;
  const groupedStage = journey.groupedAgent;
  const inlineInput = groupedStage || hasGroups;
  const runSummary = stage.details?.safeTrace?.summary;
  const initialInput = (
    <>
        {process.input.length > 0
          ? <ReviewExecutionEvents events={process.input} timeline={groupedStage} />
          : <Text type="secondary">暂无可核验的输入准备记录</Text>}
        {agentConversation?.input && (
          <AgentInitialRequest key={conversationKey} input={agentConversation.input} prepared={agentInput}
            review={review} templateId={agentInstructions?.templateId} severityVersion={agentInstructions?.severityVersion} />
        )}
        {agentInput && !agentConversation?.input && (
          <div className="review-execution-summary">
            <Text strong>Agent 输入已准备</Text>
            <Space wrap size={[6, 6]}>
              {agentMetrics.filter(([, value]) => value != null).map(([label, value]) => (
                <Tag key={label}>{label} {value}</Tag>
              ))}
              {agentInput.diffMode && (
                <Tag>{{ LOCAL_GIT: 'Worker 从本地 Git 读取', TOOL_PAGED: 'Diff 待按需读取', INLINE: 'Diff 准备内联' }[agentInput.diffMode]}</Tag>
              )}
            </Space>
          </div>
        )}
        {agentInstructions && (
          <ReviewInitialInstructions
            key={agentInstructions.key}
            instructions={agentInstructions}
            title="平台固定指令（Agent）"
          />
        )}
        {memoryRunId && review?.projectId && (
          <ReviewMemorySummary key={memoryRunId} projectId={review.projectId} runId={memoryRunId}
            reviewStatus={review.status} effectiveEngine={review.effectiveEngine}
            requestRecorded={agentConversation?.input?.sourceSummaries.some(item => item.source === 'MEMORY' && item.count > 0) === true} />
        )}
        {standardInput && (
          <div className="review-execution-summary">
            <Text strong>Standard Context Pack</Text>
            <Space wrap size={[6, 6]}>
              {standardMetrics.filter(([, value]) => value != null).map(([label, value]) => (
                <Tag key={label}>{label} {value}</Tag>
              ))}
              {standardInput.truncated && (
                <Tag color="orange">已裁剪</Tag>
              )}
            </Space>
          </div>
        )}
        {standardInstructions && (
          <div className="review-execution-summary" key={standardInstructions.key}>
            <Space wrap size={[6, 6]}>
              <Tag>{agentRequestProtocolLabels[standardInstructions.protocol]}</Tag>
              {review?.model && journey.engineKind !== 'AGENT' && <Tag>{review.model}</Tag>}
              <Tag>{standardInstructions.templateId}</Tag>
              {standardInstructions.severityVersion && <Tag>评级规则 v{standardInstructions.severityVersion}</Tag>}
              {standardInstructions.requestBytes !== null && <Tag>请求体 {standardInstructions.requestBytes} bytes</Tag>}
            </Space>
            <ReviewInputProfile profile={standardInstructions.profile || (journey.engineKind !== 'AGENT' && review?.profileCode ? { code: review.profileCode } : null)} />
            <ReviewInputSources sources={standardInstructions.sourceSummaries} />
            <ReviewInitialInstructions instructions={standardInstructions} title="平台固定指令（Standard）" />
          </div>
        )}
    </>
  );
  return (
    <div className="review-execution-process" aria-label="Review 执行过程">
      {!inlineInput && <section className="review-execution-bubble"><Title level={5}>初始输入</Title>{initialInput}</section>}
      <section className="review-execution-bubble">
        {inlineInput ? (
          <div className="review-group-heading">
            <Space wrap>
              {groupedStage && <Title level={5}>Agent 活动</Title>}
              <Tag color={reviewJourneyStageStatusColor(stage.status)}>{reviewJourneyStageStatusLabel(stage.status)}</Tag>
            </Space>
            <Text type="secondary">阶段耗时 {formatJourneyDuration(stage.durationMs)}</Text>
            {!groupedStage && final.hasSavedResult && onViewFormalResult && <Button size="small" onClick={onViewFormalResult}>查看正式结果</Button>}
          </div>
        ) : <Title level={5}>执行过程</Title>}
        {hasGroups && <AgentGroupedProgress progress={journey.groupProgress} review={review} expandSingle={groupedStage} />}
        {inlineInput && <details className="review-execution-disclosure" open={groupedStage}>
          <summary>初始输入</summary>
          <div className="review-execution-summary">{initialInput}</div>
        </details>}
        {retrieval && (
          <Space size={[6, 6]} wrap aria-label="取证摘要">
            <Tag>有效 {retrieval.returned}</Tag>
            <Tag>空结果 {retrieval.empty}</Tag>
            <Tag>失败 {retrieval.failed}</Tag>
            <Tag>部分返回 {retrieval.partial}</Tag>
            <Tag>最长连续无新增证据 {retrieval.longestNoNewEvidenceTurns === null ? '未记录' : `${retrieval.longestNoNewEvidenceTurns} 轮`}</Tag>
          </Space>
        )}
        {agentConversation?.turns.length > 0 ? (
          <div className="review-execution-summary" key={conversationKey}>
            {process.agentStartActivities.length > 0 && (
              <SafeTraceEventList events={process.agentStartActivities} />
            )}
            <Text strong>Agent 模型轮次</Text>
            {agentConversation.turns.map(turn => <AgentModelTurn key={turn.turn} turn={turn} />)}
            {process.agentOtherActivities.length > 0 && (
              <details className="review-execution-disclosure">
                <summary>其他 Agent 活动</summary>
                <SafeTraceEventList events={process.agentOtherActivities} />
              </details>
            )}
            {process.agentTracePartial && <Text type="secondary">仅展示可核验的 Agent 活动</Text>}
          </div>
        ) : !groupedStage && showsAgent && (!hasGroups || process.agentEvents.length > 0) && (
          <div className="review-execution-summary">
            <Text strong>Agent 工具活动</Text>
            {process.agentEvents.length > 0 ? (
              <SafeTraceEventList events={process.agentEvents} />
            ) : (
              <Text type="secondary">暂无可核验的 Agent 工具活动</Text>
            )}
            {process.agentTracePartial && <Text type="secondary">仅展示可核验的 Agent 活动</Text>}
          </div>
        )}
        {process.transfer && (
          <div className="review-execution-transfer">
            <Text strong>Agent → Standard 降级</Text>
            <Text type="secondary">
              {process.transfer.event?.safeLabel || '已记录降级，转交时间未记录'}
            </Text>
            {process.transfer.event && (
              <Text type="secondary">
                {process.transfer.event.createdAt
                  ? formatDateTime(process.transfer.event.createdAt)
                  : '转交时间未记录'}
              </Text>
            )}
            {process.transfer.errorCode && <Tag color="orange">错误码 {process.transfer.errorCode}</Tag>}
          </div>
        )}
        {process.transfer && process.standard.length > 0 && (
          <Text strong>{process.transfer.event ? 'Standard 接续阶段' : 'Standard 已记录的阶段'}</Text>
        )}
        {process.standard.map(section => (
          <div className="review-execution-summary" key={section.id}>
            <Text strong>{section.title}</Text>
            <ReviewExecutionEvents events={section.events} />
          </div>
        ))}
        {process.standard.length === 0 && !showsAgent && (
          <Text type="secondary">暂无可核验的模型执行过程记录</Text>
        )}
        {process.transfer && process.standard.length === 0 && (
          <Text type="secondary">暂无可核验的 Standard 接续记录</Text>
        )}
      </section>
      <section className="review-execution-bubble is-response">
        <div className="review-group-heading">
          <Space wrap>
            <Title level={5}>最终响应</Title>
            {final.hasSavedResult && <>
              <Tag color={reviewJourneyStatusColor(final.status)}>
                {reviewJourneyStatusLabel(final.status)}
              </Tag>
              {final.issueCount !== null && <Tag>质量问题 {final.issueCount}</Tag>}
              {final.missingContextCount > 0 && <Tag>缺少上下文 {final.missingContextCount}</Tag>}
            </>}
          </Space>
          {groupedStage && runSummary?.agentDurationMs != null && (
            <Text type="secondary">Agent 总耗时 {formatJourneyDuration(runSummary.agentDurationMs)}</Text>
          )}
        </div>
        {final.hasSavedResult ? (
          <div className="review-execution-summary">
            <ReviewRiskDistribution counts={final.riskCounts} />
            {!groupedStage && final.status === 'SUCCESS' && onViewFormalResult && (
              <Button type="link" onClick={onViewFormalResult}>查看正式结果</Button>
            )}
          </div>
        ) : <Text type="secondary">{missingFinal}</Text>}
        {groupedStage && <SafeTraceQuota summary={runSummary} withHeading />}
      </section>
    </div>
  );
}

function GroupedStageDrawer({ stage, journey, review }) {
  const events = stage.events.filter(event => !event.auxiliary);
  let title;
  let content;
  let supplement;
  let statusLabel = reviewJourneyStageStatusLabel(stage.status);
  if (stage.id === 'context') {
    title = '准备概览';
    const auto = stage.details?.preflight?.auto;
    content = (
      <>
        {auto ? <Space wrap>
          <Text strong>本次 Review 自动预检</Text>
          <Tag color={deterministicCheckStatusColor(auto.status)}>{deterministicCheckStatusText(auto.status)}</Tag>
          {auto.shared && <Tag>本次调度共享</Tag>}
          {auto.reused && <Tag>复用预检</Tag>}
          {auto.findingCount != null && <Text strong>{auto.findingCount} 命中</Text>}
          {auto.scannedFileCount != null && <Text>扫描 {auto.scannedFileCount} 个文件</Text>}
          {auto.addedLineCount != null && <Text>{auto.addedLineCount} 个新增行</Text>}
        </Space> : <Text type="secondary">本次 Review 未记录自动预检</Text>}
        {auto?.failOpen && <Alert type="warning" showIcon title="预检失败，Review 已继续执行" />}
      </>
    );
    supplement = <ContextStageDrawerDetails details={stage.details?.context} modular />;
  } else if (stage.id === 'scheduling') {
    title = '调度记录';
    const queued = events.findLast(event => ['AGENT_QUEUED', 'QUEUED'].includes(event.phase));
    const claimed = events.findLast(event => event.phase === 'AGENT_JOB_CLAIMED');
    const attempt = stage.details?.claimAttempt;
    content = (
      <>
        <Space wrap>
          {queued && <Text>已入队 {queued.createdAt && <ReviewClock value={queued.createdAt} />}</Text>}
          {claimed && <Text>Worker 已领取 {claimed.createdAt && <ReviewClock value={claimed.createdAt} />}</Text>}
          {attempt && <Tag>第 {attempt} 次领取</Tag>}
          {!claimed && journey.status === 'QUEUED' && <Text>等待 Worker 领取</Text>}
        </Space>
        {journey.providerModelLabel && <Text type="secondary">{journey.providerModelLabel}</Text>}
      </>
    );
  } else if (stage.id === 'group-plan') {
    title = '分组方案';
    const plan = journey.groupProgress;
    content = plan ? (
      <Space wrap className="review-plan-meta">
        {groupModeLabels[plan.mode] && <Text strong>{groupModeLabels[plan.mode]}</Text>}
        <Tag>{plan.groups.length + (plan.omittedCount || 0)} 组</Tag>
        {plan.concurrency != null && <Tag>并发槽位 {plan.concurrency}</Tag>}
        {plan.maxPasses != null && <Tag>每组最多 {plan.maxPasses} 遍</Tag>}
      </Space>
    ) : <Text type="secondary">{journey.running ? '等待分组方案' : '本次 Review 未记录分组方案'}</Text>;
    if (plan?.localGitFileCount != null || plan?.restoredFileCount > 0 || plan?.missingFileCount > 0) {
      supplement = (
        <section className="review-inline-rules">
          <Title level={5}>{plan.localGitFileCount != null ? '本地 Git 取材' : 'Diff 补取'}</Title>
          <Space wrap>
            {plan.localGitFileCount != null && <Text>从本地 Git 读取 {plan.localGitFileCount} 个文件</Text>}
            {plan.restoredFileCount != null && <Text>已补取 {plan.restoredFileCount} 个文件</Text>}
            {plan.missingFileCount != null && <Tag color={plan.missingFileCount > 0 ? 'orange' : undefined}>
              缺少 Diff {plan.missingFileCount} 个文件
            </Tag>}
          </Space>
        </section>
      );
    }
  } else {
    title = '保存结果';
    const final = buildFinalResponse(review, journey);
    const coverage = final.status === 'PARTIAL' ? review?.agentRunSummary?.coverage : null;
    const failureCode = final.status === 'FAILED' ? safeReviewErrorCode(review?.agentRunSummary?.failureCode) : null;
    if (final.hasSavedResult) statusLabel = reviewJourneyStatusLabel(final.status);
    content = (
      <>
        <Space wrap>
          <Text strong>{final.hasSavedResult ? '已保存审查结果' : journey.running ? '等待结果保存' : '未找到已保存的审查结果'}</Text>
          {final.hasSavedResult && review.finishedAt && <Text type="secondary">完成时间 <ReviewClock value={review.finishedAt} /></Text>}
          {final.issueCount != null && <Tag>质量问题 {final.issueCount}</Tag>}
          {final.missingContextCount > 0 && <Tag>缺少上下文 {final.missingContextCount}</Tag>}
          {coverage?.missingFileCount != null && <Tag color="orange">未覆盖 {coverage.missingFileCount} 个文件</Tag>}
          {failureCode && <Tag color="red">{failureCode}</Tag>}
        </Space>
        <ReviewRiskDistribution counts={final.riskCounts} />
      </>
    );
  }
  return (
    <div className="review-execution-process">
      {stage.id === 'context' && (
        <PreflightStageDrawerDetails taskOnly details={stage.details?.preflight} />
      )}
      <section className={stage.id === 'terminal' ? 'review-execution-bubble is-response' : 'review-execution-bubble'}>
        <div className="review-stage-module-heading">
          <Title level={5}>{title}</Title>
          <Space wrap size={4}>
            <Tag color={reviewJourneyStageStatusColor(stage.status)}>{statusLabel}</Tag>
            {stage.durationMs != null && <Text type="secondary">阶段耗时 {formatJourneyDuration(stage.durationMs)}</Text>}
          </Space>
        </div>
        {content}
        {stage.warningSummary && stage.id !== 'group-plan' && (
          <Alert type={stage.status === 'FAILED' ? 'error' : 'warning'} showIcon title={stage.warningSummary} />
        )}
        {supplement}
        {events.length > 0 && (
          <details className="review-execution-disclosure" open key={stage.id}>
            <summary>执行记录（{events.length}）</summary>
            <ReviewExecutionEvents events={events} timeline />
          </details>
        )}
      </section>
    </div>
  );
}

function ReviewStageDrawerContent({
  journey,
  stage,
  taskCheckRunning,
  onRunTaskCheck
}) {
  const safeTrace = stage?.id === 'model-review' ? stage.details?.safeTrace : null;
  const advancedEvents = (Array.isArray(stage?.events) ? stage.events : [])
    .filter(event => (
      !event.auxiliary
      && !(safeTrace && safeTraceJourneyPhases.has(event.phase))
    ));
  const hasReviewStageRecord = stage.visible !== false;
  const isPreflight = stage.id === 'preflight';
  const preflight = stage.details?.preflight;
  const hasCheck = Boolean(preflight?.taskLatest || preflight?.auto);
  const checkDetails = isPreflight && (
    <PreflightStageDrawerDetails details={preflight} running={taskCheckRunning} onRun={onRunTaskCheck} />
  );
  const stageStatus = (
    <Tag color={hasReviewStageRecord ? reviewJourneyStageStatusColor(stage.status) : 'default'}>
      {hasReviewStageRecord ? reviewJourneyStageStatusLabel(stage.status) : '历史任务未记录'}
    </Tag>
  );
  return (
    <Space orientation="vertical" size={isPreflight ? 16 : 'large'} className="full-width review-stage-drawer-content">
      {hasCheck && checkDetails}
      {isPreflight ? (
        <section className="review-preflight-overview" aria-label="预检概览">
          <Space wrap size={[8, 4]}>
            {stageStatus}
            {stage.safeMetrics.map(metric => (
              <Tag key={metric.label}>{metric.label} <strong>{metric.value}</strong></Tag>
            ))}
          </Space>
          <dl className="review-preflight-overview-fields">
            <div><dt>Review</dt><dd>{journey?.engineLabel || '历史任务未记录'}</dd></div>
            <div><dt>开始时间</dt><dd>{formatDateTime(stage.startedAt)}</dd></div>
            <div><dt>结束时间</dt><dd>{formatDateTime(stage.finishedAt)}</dd></div>
            <div><dt>真实耗时</dt><dd>{formatJourneyDuration(stage.durationMs)}</dd></div>
          </dl>
        </section>
      ) : (
        <Descriptions size="small" column={{ xs: 1, md: 2 }}>
          <Descriptions.Item label="阶段状态">{stageStatus}</Descriptions.Item>
          <Descriptions.Item label="Review">{journey?.engineLabel || '历史任务未记录'}</Descriptions.Item>
          <Descriptions.Item label="开始时间">{formatDateTime(stage.startedAt)}</Descriptions.Item>
          <Descriptions.Item label="结束时间">{formatDateTime(stage.finishedAt)}</Descriptions.Item>
          <Descriptions.Item label="真实耗时">{formatJourneyDuration(stage.durationMs)}</Descriptions.Item>
          {safeTrace?.summary?.agentDurationMs !== undefined && (
            <Descriptions.Item label="Agent 总耗时">
              {formatJourneyDuration(safeTrace.summary.agentDurationMs)}
            </Descriptions.Item>
          )}
        </Descriptions>
      )}
      {(!isPreflight || !hasReviewStageRecord || stage.status !== 'SUCCESS') && (
        <Alert
          type={hasReviewStageRecord && stage.status === 'FAILED' ? 'error' : hasReviewStageRecord && stage.status === 'WARNING' ? 'warning' : 'info'}
          showIcon
          message={hasReviewStageRecord ? stage.summary : '当前 Review 未记录确定性预检阶段'}
          description={
            !hasReviewStageRecord
              ? '任务级检查操作独立保留，不会补造当前 Review 的阶段、时间、耗时或执行结果。'
              : stage.status === 'FAILED' || stage.status === 'WARNING'
              ? stage.warningSummary
              : '仅展示当前接口中可可靠验证的安全阶段记录。'
          }
        />
      )}
      {journey?.engineKind === 'FALLBACK' && stage.id === 'terminal' && (
        <div className="review-fallback-transfer" aria-label="Agent 向 Standard fallback 显式转交">
          <span>Agent</span>
          <strong aria-hidden="true">→</strong>
          <span>Standard fallback</span>
        </div>
      )}
      {stage.subStages.length > 0 && (
        <section>
          <Title level={5}>Agent 子阶段</Title>
          <div className="review-agent-substages">
            {stage.subStages.map(item => (
              <div className={`review-agent-substage is-${item.status.toLowerCase()}`} key={item.id}>
                <span>{item.title}</span>
                <Tag color={reviewJourneyStageStatusColor(item.status)}>
                  {reviewJourneyStageStatusLabel(item.status)}
                </Tag>
              </div>
            ))}
          </div>
        </section>
      )}
      {safeTrace && <AgentSafeTraceDetails safeTrace={safeTrace} />}
      {!isPreflight && !safeTrace && stage.safeMetrics.length > 0 && (
        <section>
          <Title level={5}>安全摘要</Title>
          <div className="review-stage-metrics">
            {stage.safeMetrics.map(metric => (
              <div className="review-stage-metric" key={metric.label}>
                <Text type="secondary">{metric.label}</Text>
                <Text strong>{metric.label === '最近心跳' ? formatDateTime(metric.value) : metric.value}</Text>
              </div>
            ))}
          </div>
        </section>
      )}
      {stage.id === 'context' && (
        <ContextStageDrawerDetails details={stage.details?.context} />
      )}
      {!hasCheck && checkDetails}
      <Collapse
        className="review-stage-advanced"
        items={[{
          key: 'advanced',
          label: `高级执行记录 (${advancedEvents.length})`,
          children: advancedEvents.length === 0 ? (
            <Empty image={Empty.PRESENTED_IMAGE_SIMPLE} description="没有可安全展示的高级执行记录" />
          ) : (
            <div className="review-stage-event-list">
              {advancedEvents.map((event, index) => (
                <div className="review-stage-event" key={`${event.id ?? 'event'}-${index}`}>
                  <div>
                    <Text strong>{event.safeLabel}</Text>
                    <Space size={4} wrap>
                      <Tag>{safeProgressLevelLabel(event.level)}</Tag>
                      {event.shared && <Tag color="blue">本次调度共享</Tag>}
                    </Space>
                  </div>
                  <Text type="secondary">{formatDateTime(event.createdAt)}</Text>
                  <Text>{event.detailAvailable ? event.safeSummary : '详情不可用'}</Text>
                </div>
              ))}
            </div>
          )
        }]}
      />
    </Space>
  );
}

function OtherReviewJourneyEvents({ events }) {
  return (
    <div className="review-stage-event-list">
      {events.map((event, index) => (
        <div className="review-stage-event" key={`${event.id ?? 'other'}-${index}`}>
          <div>
            <Text strong>{event.safeLabel}</Text>
            <Tag>{safeProgressLevelLabel(event.level)}</Tag>
          </div>
          <Text type="secondary">{formatDateTime(event.createdAt)}</Text>
          <Text>{event.safeSummary}</Text>
        </div>
      ))}
    </div>
  );
}

function ReviewJourneyTimeline({
  journey,
  review,
  formalResultId,
  taskCheckRunning,
  onRunTaskCheck,
  variant = 'default'
}) {
  const mode = reviewTimelineMode(journey);
  const stages = visibleReviewJourneyStages(journey);
  const otherEvents = safeArray(journey?.otherEvents);
  const [openStageId, setOpenStageId] = useState(null);
  const [modelView, setModelView] = useState('details');
  const [allowHiddenPreflight, setAllowHiddenPreflight] = useState(false);
  const [openAlertStageId, setOpenAlertStageId] = useState(null);
  const stageButtonRefs = useRef(new Map());
  const focusReturnStageIdRef = useRef(null);
  const journeyKeyRef = useRef(journey?.selectorKey);
  const showOtherEvents = openStageId === 'other-events' && otherEvents.length > 0;
  const taskCheckInModelStage = !journey?.groupedAgent && mode === 'COMPACT'
    && stages.some(stage => stage.id === 'model-review');
  const openStage = allowHiddenPreflight && openStageId === 'preflight'
    ? journey?.stages?.find(stage => stage.id === 'preflight') || null
    : resolveOpenReviewJourneyStage(journey, openStageId);
  const referenceLayout = journey?.groupedAgent && ['context', 'scheduling', 'group-plan', 'model-review', 'terminal'].includes(openStage?.id);
  const showExecution = openStage?.id === 'model-review' && (journey.groupedAgent || modelView === 'execution');
  const stageSignature = stages.map(stage => stage.id).join('\u001f');

  const closeDrawer = () => {
    setOpenStageId(null);
    setAllowHiddenPreflight(false);
  };
  const openDrawer = stageId => {
    setOpenAlertStageId(null);
    setAllowHiddenPreflight(false);
    setModelView('details');
    focusReturnStageIdRef.current = stageId;
    setOpenStageId(stageId);
  };
  const openTaskPreflightDrawer = focusTarget => {
    setOpenAlertStageId(null);
    setAllowHiddenPreflight(true);
    focusReturnStageIdRef.current = focusTarget;
    setOpenStageId('preflight');
  };
  useEffect(() => {
    if (journeyKeyRef.current !== journey?.selectorKey) {
      journeyKeyRef.current = journey?.selectorKey;
      setOpenStageId(null);
      setAllowHiddenPreflight(false);
      setOpenAlertStageId(null);
      focusReturnStageIdRef.current = null;
      return;
    }
    if (
      openStageId
      && !allowHiddenPreflight
      && !showOtherEvents
      && !resolveOpenReviewJourneyStage(journey, openStageId)
    ) {
      setOpenStageId(null);
      focusReturnStageIdRef.current = null;
    }
    if (
      openAlertStageId
      && !stages.some(stage => stage.id === openAlertStageId)
    ) {
      setOpenAlertStageId(null);
    }
  }, [
    journey?.selectorKey,
    openStageId,
    allowHiddenPreflight,
    showOtherEvents,
    openAlertStageId,
    stageSignature
  ]);
  useEffect(() => {
    if (!openStageId && !openAlertStageId) return undefined;
    const dismiss = event => {
      if (!isReviewJourneyDismissKey(event.key)) return;
      if (openAlertStageId) {
        setOpenAlertStageId(null);
        return;
      }
      closeDrawer();
    };
    window.addEventListener('keydown', dismiss);
    return () => window.removeEventListener('keydown', dismiss);
  }, [openStageId, openAlertStageId]);

  return (
    <section
      className={`review-journey-timeline review-journey-${mode.toLowerCase()} review-journey-${variant}`}
    >
      <div className="review-journey-heading">
        <div>
          <Text strong>{mode === 'FULL' ? '统一 Review 进度' : 'Review 流程'}</Text>
          {stages.length === 0 && <Text type="secondary">历史任务未记录可可靠回看的阶段</Text>}
          {stages.length > 0 && mode === 'FULL' && <Text type="secondary">点击阶段查看当前安全详情</Text>}
        </div>
        <div className="review-journey-heading-actions">
          {otherEvents.length > 0 && (
            <Button
              type="link"
              size="small"
              ref={node => {
                if (node) stageButtonRefs.current.set('other-events', node);
                else stageButtonRefs.current.delete('other-events');
              }}
              onClick={() => openDrawer('other-events')}
            >
              其它执行记录（{otherEvents.length}）
            </Button>
          )}
        </div>
      </div>
      {stages.length > 0 && (
        <ol className="review-journey-stages" aria-label="Review 阶段进度">
          {stages.map((stage, index) => {
            const alert = buildStageAlertModel(stage);
            const title = !journey?.groupedAgent && mode === 'COMPACT' && stage.id === 'terminal'
              ? '审查结果' : stage.title;
            const statusLabel = reviewJourneyStageStatusLabel(stage.status);
            const duration = formatJourneyDuration(stage.durationMs);
            return (
              <li className={`review-journey-stage is-${stage.status.toLowerCase()}`} key={stage.id}>
                <button
                  type="button"
                  className="review-journey-stage-trigger"
                  ref={node => {
                    if (node) stageButtonRefs.current.set(stage.id, node);
                    else stageButtonRefs.current.delete(stage.id);
                  }}
                  aria-current={stage.status === 'ACTIVE' ? 'step' : undefined}
                  aria-label={`${title}，${statusLabel}`}
                  onClick={() => openDrawer(stage.id)}
                  onKeyDown={event => {
                    if (!isReviewStageActivationKey(event.key)) return;
                    event.preventDefault();
                    openDrawer(stage.id);
                  }}
                >
                  <span className="review-journey-stage-index" aria-hidden="true">{index + 1}</span>
                  <span className="review-journey-stage-copy">
                    <strong>{title}</strong>
                    <small>
                      {statusLabel}{duration !== '-' && ` · ${duration}`}
                    </small>
                  </span>
                </button>
                {alert && (
                  <Popover
                    trigger="click"
                    open={openAlertStageId === stage.id}
                    onOpenChange={open => setOpenAlertStageId(open ? stage.id : null)}
                    content={<StageAlertPopoverContent stage={stage} />}
                    placement="bottom"
                  >
                    <button
                      type="button"
                      className="review-stage-alert-trigger"
                      aria-label={`查看${stage.title}告警摘要`}
                      aria-expanded={openAlertStageId === stage.id}
                      onClick={event => event.stopPropagation()}
                    >
                      !
                    </button>
                  </Popover>
                )}
              </li>
            );
          })}
        </ol>
      )}
      <Drawer
        className="review-stage-drawer"
        rootClassName={referenceLayout ? "review-stage-drawer-root review-reference-drawer" : "review-stage-drawer-root"}
        title={showOtherEvents ? '其它执行记录' : openStage?.title || '阶段详情'}
        size={referenceLayout ? "min(1100px, 100vw)" : "min(880px, 100vw)"}
        open={showOtherEvents || Boolean(openStage)}
        keyboard
        onClose={closeDrawer}
        afterOpenChange={open => {
          if (open) return;
          const stageId = focusReturnStageIdRef.current;
          focusReturnStageIdRef.current = null;
          window.requestAnimationFrame(() => {
            if (stageId === 'formal-result') {
              const target = document.getElementById(formalResultId);
              target?.focus({ preventScroll: true });
              target?.scrollIntoView({
                behavior: window.matchMedia?.('(prefers-reduced-motion: reduce)').matches ? 'auto' : 'smooth',
                block: 'start'
              });
              return;
            }
            stageButtonRefs.current.get(stageId)?.focus();
          });
        }}
      >
        {showOtherEvents && <OtherReviewJourneyEvents events={otherEvents} />}
        {openStage && (
          <>
            {openStage.id === 'model-review' && !journey.groupedAgent && (
              <div className="review-stage-model-view" role="group" aria-label={`${openStage.title}显示方式`}>
                <Button
                  type={showExecution ? 'primary' : 'default'}
                  aria-pressed={showExecution}
                  onClick={() => setModelView('execution')}
                >
                  执行过程
                </Button>
                <Button
                  type={showExecution ? 'default' : 'primary'}
                  aria-pressed={!showExecution}
                  onClick={() => setModelView('details')}
                >
                  阶段详情
                </Button>
                {taskCheckInModelStage && (
                  <Button type="text" onClick={() => openTaskPreflightDrawer(focusReturnStageIdRef.current)}>
                    任务级确定性检查
                  </Button>
                )}
              </div>
            )}
            {showExecution ? (
              <ReviewExecutionProcess
                journey={journey}
                stage={openStage}
                review={review}
                onViewFormalResult={formalResultId ? () => {
                  focusReturnStageIdRef.current = 'formal-result';
                  closeDrawer();
                } : undefined}
              />
            ) : journey.groupedAgent && openStage.id !== 'preflight' ? (
              <GroupedStageDrawer journey={journey} stage={openStage} review={review} />
            ) : (
              <ReviewStageDrawerContent
                journey={journey}
                stage={openStage}
                taskCheckRunning={taskCheckRunning}
                onRunTaskCheck={onRunTaskCheck}
              />
            )}
          </>
        )}
      </Drawer>
    </section>
  );
}

function ReviewImmersiveMetricList({ metrics, emptyText }) {
  const items = Array.isArray(metrics) ? metrics : [];
  if (items.length === 0) {
    return <Text className="review-immersive-empty">{emptyText}</Text>;
  }
  return (
    <dl className="review-immersive-metrics">
      {items.map(item => (
        <div key={item.id}>
          <dt>{item.label}</dt>
          <dd>{item.value}</dd>
        </div>
      ))}
    </dl>
  );
}

function ReviewImmersiveWorkspace({
  presentation,
  journey,
  review,
  journeys,
  activeReviewKey,
  onSelectReview,
  onBack,
  onCancelReview,
  taskCheckRunning,
  onRunTaskCheck
}) {
  const reducedMotion = usePrefersReducedMotion();
  const [taskInfoOpen, setTaskInfoOpen] = useState(false);
  const [canceling, setCanceling] = useState(false);
  const taskInfoTriggerRef = useRef(null);
  const task = presentation.taskSummary;
  const reviewOptions = (Array.isArray(journeys) ? journeys : []).map(item => ({
    value: item.selectorKey,
    label: `${item.engineLabel} · ${item.providerModelLabel}`
  }));

  const cancelCurrentReview = async () => {
    if (!journey?.running || canceling) return;
    setCanceling(true);
    try {
      await onCancelReview?.({
        jobType: journey.requestedEngine === 'AGENT' ? 'AGENT_REVIEW' : 'AI_REVIEW',
        reviewKey: review?.reviewKey
      });
      message.success('AI Review 已中断');
    } catch (err) {
      message.error(err.message);
    } finally {
      setCanceling(false);
    }
  };

  return (
    <div className="review-immersive-workspace">
      <header className="review-immersive-header">
        <Button
          className="review-immersive-back"
          type="text"
          icon={<ArrowLeftOutlined />}
          onClick={onBack}
        >
          返回上一层
        </Button>
        <div className="review-immersive-task">
          <strong>{task?.title || `Review 任务 #${task?.id ?? '-'}`}</strong>
          <span>任务 #{task?.id ?? '-'}</span>
        </div>
        <div className="review-immersive-identity" aria-label="当前 Review 身份与状态">
          <Tag color={reviewJourneyEngineColor(journey?.engineKind)}>
            {presentation.identityLabel}
          </Tag>
          <Tooltip title={presentation.providerModelLabel}>
            <span>{presentation.providerModelLabel}</span>
          </Tooltip>
          <Tag color={reviewJourneyStatusColor(presentation.status)}>
            {presentation.statusLabel}
          </Tag>
        </div>
        {reviewOptions.length > 1 && (
          <Select
            className="review-immersive-selector"
            aria-label="选择当前 Review"
            value={activeReviewKey}
            options={reviewOptions}
            onChange={onSelectReview}
          />
        )}
        <div className="review-immersive-actions">
          {journey?.running && onCancelReview && (
            <Button
              danger
              ghost
              icon={<CloseOutlined />}
              loading={canceling}
              onClick={cancelCurrentReview}
            >
              中断当前 Review
            </Button>
          )}
          <Button
            ref={taskInfoTriggerRef}
            ghost
            icon={<FileSearchOutlined />}
            onClick={() => setTaskInfoOpen(true)}
          >
            任务信息
          </Button>
        </div>
      </header>

      <main className="review-immersive-main">
        <section
          className={`review-immersive-stage review-immersive-stage-${presentation.engineVisual.toLowerCase()}`}
          aria-labelledby={`review-immersive-title-${presentation.selectedReviewKey || 'history'}`}
        >
          <div className="review-immersive-stage-glow" aria-hidden="true" />
          <div className="review-immersive-visual">
            <ReviewImmersiveCanvas
              key={`${presentation.selectedReviewKey || 'history'}:${presentation.engineVisual}`}
              presentation={presentation}
              reducedMotion={reducedMotion}
              fallback={presentation.engineVisual === 'STANDARD_FLOW' ? (
                <StandardReviewAnimation
                  state={presentation.heroState}
                  reducedMotion
                  ariaLabel={presentation.ariaLabel}
                />
              ) : (
                <AgentReviewAnimation
                  style="BRAIN"
                  state={presentation.heroState}
                  subStage={null}
                  reducedMotion
                  ariaLabel={presentation.ariaLabel}
                />
              )}
            />
          </div>
          <div className="review-immersive-current-stage">
            <span>当前阶段</span>
            <h1 id={`review-immersive-title-${presentation.selectedReviewKey || 'history'}`}>
              {presentation.currentStageTitle}
            </h1>
            <h2>{presentation.headline}</h2>
            <p>{presentation.description}</p>
          </div>
          {presentation.fallbackTransfer && (
            <div className="review-immersive-transfer" role="status">
              <strong>{presentation.fallbackTransfer.title}</strong>
              <span>{presentation.fallbackTransfer.description}</span>
            </div>
          )}
        </section>

        <nav className="review-immersive-timeline" aria-label="Review 阶段导航">
          <ReviewJourneyTimeline
            journey={journey}
            review={review}
            taskCheckRunning={taskCheckRunning}
            onRunTaskCheck={onRunTaskCheck}
            variant="immersive"
          />
        </nav>

        <aside className="review-immersive-aside" aria-label="Review 安全摘要">
          <section>
            <div className="review-immersive-panel-title">
              <span>上下文概览</span>
              <Tag>安全摘要</Tag>
            </div>
            <ReviewImmersiveMetricList
              metrics={presentation.contextMetrics}
              emptyText="暂无可靠上下文记录"
            />
          </section>
          <section>
            <div className="review-immersive-panel-title">
              <span>安全活动摘要</span>
              <Tag color="blue">{presentation.currentStageTitle}</Tag>
            </div>
            <ReviewImmersiveMetricList
              metrics={presentation.activityMetrics}
              emptyText="等待可靠活动记录"
            />
            {presentation.heartbeat.delayed && (
              <div className="review-immersive-delay">
                进度数据可能延迟；这不等同于 Review 已停止。
              </div>
            )}
          </section>
        </aside>
      </main>

      <footer className="review-immersive-footer">
        <span>
          真实开始时间：
          <strong>{presentation.startedAt ? formatDateTime(presentation.startedAt) : '历史任务未记录'}</strong>
        </span>
        <span>
          已运行时长：
          <strong>{presentation.elapsedMs === null ? '历史任务未记录' : formatJourneyDuration(presentation.elapsedMs)}</strong>
        </span>
        <span>
          心跳状态：
          <strong>
            {presentation.heartbeat.lastHeartbeatAt
              ? `${formatDateTime(presentation.heartbeat.lastHeartbeatAt)}${presentation.heartbeat.delayed ? ' · 可能延迟' : ''}`
              : presentation.engineVisual === 'STANDARD_FLOW'
                ? '通过任务轮询同步'
                : '历史任务未记录'}
          </strong>
        </span>
      </footer>

      <Drawer
        className="review-immersive-task-drawer"
        rootClassName="review-immersive-task-drawer-root"
        title="任务信息"
        size="min(480px, 100vw)"
        open={taskInfoOpen}
        keyboard
        onClose={() => setTaskInfoOpen(false)}
        afterOpenChange={open => {
          if (!open) {
            window.requestAnimationFrame(() => taskInfoTriggerRef.current?.focus());
          }
        }}
      >
        {task ? (
          <Descriptions column={1} size="small">
            <Descriptions.Item label="任务 ID">{task.id ?? '历史任务未记录'}</Descriptions.Item>
            <Descriptions.Item label="任务标题">{task.title}</Descriptions.Item>
            <Descriptions.Item label="触发类型">{task.triggerLabel}</Descriptions.Item>
            {task.targetLabel && <Descriptions.Item label="历史端类型">{task.targetLabel}</Descriptions.Item>}
            <Descriptions.Item label="任务状态">{task.taskStatusLabel}</Descriptions.Item>
            <Descriptions.Item label="事件时间">
              {task.eventAt ? formatDateTime(task.eventAt) : '历史任务未记录'}
            </Descriptions.Item>
            <Descriptions.Item label="变更文件">
              {task.changedFileCount ?? '历史任务未记录'}
            </Descriptions.Item>
          </Descriptions>
        ) : (
          <Empty description="历史任务未记录安全概要" />
        )}
      </Drawer>
    </div>
  );
}

function ReviewSummaryText({ id, text, expanded, onToggle }) {
  const contentRef = useRef(null);
  const [overflowing, setOverflowing] = useState(false);

  useEffect(() => {
    if (expanded) return undefined;
    const content = contentRef.current;
    if (!content) return undefined;
    const measure = () => setOverflowing(content.scrollHeight > content.clientHeight + 1);
    const frame = window.requestAnimationFrame(measure);
    const observer = typeof ResizeObserver === 'function' ? new ResizeObserver(measure) : null;
    observer?.observe(content);
    window.addEventListener('resize', measure);
    return () => {
      window.cancelAnimationFrame(frame);
      observer?.disconnect();
      window.removeEventListener('resize', measure);
    };
  }, [expanded, text]);

  return (
    <div className="review-result-summary-copy">
      <Paragraph
        ref={contentRef}
        id={id}
        className={`review-result-summary-text${expanded ? ' is-expanded' : ''}`}
      >
        {text}
      </Paragraph>
      {(overflowing || expanded) && (
        <Button
          type="link"
          size="small"
          className="review-result-summary-toggle"
          aria-expanded={expanded}
          aria-controls={id}
          onClick={onToggle}
          onKeyDown={event => {
            if (!isReviewStageActivationKey(event.key)) return;
            event.preventDefault();
            onToggle();
          }}
        >
          {expanded ? '收起' : '展开全文'}
        </Button>
      )}
    </div>
  );
}

function ReviewResultSummary({
  presentation,
  summaryId,
  summaryExpanded,
  onToggleSummary,
  leadingFinding,
  onViewFinding,
  groupedSummary,
  actions,
  children
}) {
  const riskItems = [
    ['CRITICAL', presentation.riskCounts.critical],
    ['HIGH', presentation.riskCounts.high],
    ['MEDIUM', presentation.riskCounts.medium],
    ['LOW', presentation.riskCounts.low]
  ];
  const reasonType = presentation.status === 'FAILED'
    ? 'error'
    : presentation.fallback || presentation.status === 'SKIPPED'
      ? 'warning'
      : 'info';
  return (
    <section
      id={`${summaryId}-result`}
      tabIndex={-1}
      className={`review-result-summary review-result-summary-${presentation.status.toLowerCase()}`}
      aria-labelledby={`${summaryId}-title`}
    >
      <div className="review-result-summary-grid">
        <div className="review-result-overview">
          <div className="review-result-title-row">
            <span className="review-result-status-icon" aria-hidden="true">
              {presentation.status === 'SUCCESS' ? <CheckCircleOutlined /> : '!'}
            </span>
            <Title level={3} id={`${summaryId}-title`}>{presentation.title}</Title>
          </div>
          {(presentation.status === 'SUCCESS' || presentation.issueCount > 0) && (
            <Text strong className="review-result-count">
              {['SUCCESS', 'PARTIAL'].includes(presentation.status)
                ? `发现 ${presentation.issueCount} 个代码质量问题`
                : `已有 ${presentation.issueCount} 个正式代码质量问题`}
            </Text>
          )}
          {presentation.issueCount > 0 && (
            <div className="review-result-risk-counts" aria-label="风险分布">
              {riskItems.filter(([, count]) => count > 0).map(([severity, count]) => (
                <Tag key={severity} color={severityColor(severity)} className="review-risk-count">
                  {severityLabel(severity)} {count}
                </Tag>
              ))}
              {presentation.riskCounts.unknown > 0 && (
                <Tag color="purple" className="review-risk-count">未分类 {presentation.riskCounts.unknown}</Tag>
              )}
            </div>
          )}
        </div>

        <div className="review-result-narrative">
          {leadingFinding && (
            <div className="review-leading-finding">
              <Text type="secondary">{severityWeight(leadingFinding.severity) ? '最高风险问题' : '未分级问题'}</Text>
              <button type="button" onClick={onViewFinding}>{cleanAiMarkdown(leadingFinding.title) || '未命名问题'}</button>
            </div>
          )}
          {groupedSummary ? (
            <details className="review-execution-disclosure" key={summaryId}>
              <summary>查看审查摘要原文</summary>
              <Paragraph className="review-finding-copy">{presentation.summary}</Paragraph>
            </details>
          ) : <ReviewSummaryText
            id={summaryId}
            text={presentation.summary}
            expanded={summaryExpanded}
            onToggle={onToggleSummary}
          />}
          {presentation.reason && presentation.reason !== presentation.summary && (
            <Alert type={reasonType} showIcon title={presentation.reason} />
          )}
        </div>

        <div className="review-result-facts">
          <dl>
            <div><dt>引擎</dt><dd>{presentation.engineLabel}</dd></div>
            <div>
              <dt>模型</dt>
              <dd>
                <Tooltip title={presentation.providerModelLabel} trigger={['hover', 'focus']}>
                  <span tabIndex={0}>{presentation.modelLabel}</span>
                </Tooltip>
              </dd>
            </div>
            {presentation.durationMs !== null && <div><dt>总耗时</dt><dd>{formatJourneyDuration(presentation.durationMs)}</dd></div>}
          </dl>
        </div>
      </div>
      {actions && <div className="review-result-fact-controls">{actions}</div>}
      {children && (
        <div className="review-result-supporting">
          {children}
        </div>
      )}
    </section>
  );
}

function CodeQualityReviewView({
  assessmentTask,
  taskId,
  projectId,
  targetType,
  review,
  journey,
  progress,
  changedFilesSummary,
  diffContextCapabilities,
  initialFixPreviews,
  triggerType,
  active = true,
  onRefresh,
  onCancelReview,
  onCancelFixPreview,
  taskCheckRunning,
  onRunTaskCheck
}) {
  const location = useLocation();
  const [diffTarget, setDiffTarget] = useState(null);
  const [fixPreviewTarget, setFixPreviewTarget] = useState(null);
  const [fixPreviewByIndex, setFixPreviewByIndex] = useState({});
  const [fixPreviewLoadingIndex, setFixPreviewLoadingIndex] = useState(null);
  const [cancelingAction, setCancelingAction] = useState(null);
  const [findingExpansionByReview, setFindingExpansionByReview] = useState({});
  const [assessmentSelection, setAssessmentSelection] = useState(null);
  const [summaryExpansionByReview, setSummaryExpansionByReview] = useState({});
  const initializedFindingReviewsRef = useRef(new Set());
  const findingsCardRef = useRef(null);
  const findings = Array.isArray(review?.findings) ? review.findings : [];
  const reviewStateKey = resolveReviewPresentationKey(review, journey);
  const summaryId = `review-summary-${reviewStateKey.replace(/[^a-zA-Z0-9_-]/g, '-')}`;
  const activeFindingIndexes = findingExpansionByReview[reviewStateKey] || [];
  const activeFindingKeys = activeFindingIndexes.map(index => `finding-${index}`);
  const summaryExpanded = Boolean(summaryExpansionByReview[reviewStateKey]);
  useEffect(() => {
    const previews = Array.isArray(initialFixPreviews) ? initialFixPreviews : [];
    setFixPreviewByIndex(Object.fromEntries(previews.map(item => [item.findingIndex, item])));
  }, [initialFixPreviews]);
  useEffect(() => {
    if (!findings.length || initializedFindingReviewsRef.current.has(reviewStateKey)) return;
    initializedFindingReviewsRef.current.add(reviewStateKey);
    setFindingExpansionByReview(current => initializeFindingExpansionRegistry(
      current,
      reviewStateKey,
      findings,
      location.hash
    ));
  }, [reviewStateKey, findings.length]);
  useEffect(() => {
    if (!review || !active) return;
    const deepLink = resolveFindingDeepLink(location.hash, findings.length);
    if (!deepLink) return;
    setFindingExpansionByReview(current => ({
      ...current,
      [reviewStateKey]: mergeDeepLinkedFinding(current[reviewStateKey], location.hash, findings.length)
    }));
    const timer = window.setTimeout(() => {
      const reducedMotion = window.matchMedia?.('(prefers-reduced-motion: reduce)').matches;
      findingsCardRef.current?.querySelector(`#${deepLink.targetId}`)?.scrollIntoView({
        behavior: reducedMotion ? 'auto' : 'smooth',
        block: 'center'
      });
    }, 180);
    return () => window.clearTimeout(timer);
  }, [active, location.hash, reviewStateKey, findings.length]);
  if (!review) {
    if (isTerminalReviewStatus(journey?.status)) {
      const missingReviewPresentation = buildTerminalReviewResultPresentation({}, journey);
      return (
        <Space orientation="vertical" size="large" className="full-width review-result-first">
          <ReviewResultSummary
            presentation={missingReviewPresentation}
            summaryId={summaryId}
            summaryExpanded={summaryExpanded}
            onToggleSummary={() => setSummaryExpansionByReview(current => ({
              ...current,
              [reviewStateKey]: !current[reviewStateKey]
            }))}
          />
          <ReviewJourneyTimeline
            journey={journey}
            taskCheckRunning={taskCheckRunning}
            onRunTaskCheck={onRunTaskCheck}
          />
        </Space>
      );
    }
    return (
      <Space orientation="vertical" size="large" className="full-width">
        <Card>
          <Empty description="暂无代码质量 Review 结果" />
        </Card>
        {journey && (
          <ReviewJourneyTimeline
            journey={journey}
            taskCheckRunning={taskCheckRunning}
            onRunTaskCheck={onRunTaskCheck}
          />
        )}
      </Space>
    );
  }

  const requestedEngine = String(review.requestedEngine || 'UNKNOWN').toUpperCase();
  const effectiveEngine = String(review.effectiveEngine || requestedEngine).toUpperCase();
  const agentRunSummary = review.agentRunSummary || null;
  const reviewCoverage = agentReviewCoverage(progress, agentRunSummary);
  const summaryText = codeQualitySummary(review, findings);
  const activeChangedFile = diffTarget?.changedFile || null;
  const generateFixPreview = async index => {
    const cached = fixPreviewByIndex[index];
    if (cached?.status === 'SUCCESS') {
      setFixPreviewTarget(cached);
      return;
    }
    setFixPreviewLoadingIndex(index);
    try {
      const preview = await fetchApi(`/api/review-tasks/${taskId}/code-quality-fix-preview`, {
        method: 'POST',
        body: JSON.stringify({
          findingIndex: index,
          reviewKey: review?.reviewKey,
          forceRegenerate: cached?.status === 'FAILED' || cached?.status === 'SKIPPED'
        })
      });
      setFixPreviewByIndex(current => ({ ...current, [index]: preview }));
      if (preview?.status === 'SUCCESS') {
        setFixPreviewTarget(preview);
      } else if (preview?.status === 'QUEUED') {
        requestJobQueueRefresh();
        message.info('修复预览已进入队列');
      }
    } catch (err) {
      message.error(err.message);
    } finally {
      setFixPreviewLoadingIndex(null);
    }
  };
  const cancelReview = async () => {
    const key = `review-${review?.reviewKey || 'default'}`;
    setCancelingAction(key);
    try {
      await onCancelReview?.({
        jobType: requestedEngine === 'AGENT' ? 'AGENT_REVIEW' : 'AI_REVIEW',
        reviewKey: review?.reviewKey
      });
      message.success('AI Review 已中断');
    } catch (err) {
      message.error(err.message);
    } finally {
      setCancelingAction(null);
    }
  };
  const cancelFixPreview = async index => {
    const key = `fix-${index}`;
    setCancelingAction(key);
    try {
      await onCancelFixPreview?.({ jobType: 'FIX_PREVIEW', reviewKey: review?.reviewKey, findingIndex: index });
      message.success('修复预览已中断');
    } catch (err) {
      message.error(err.message);
    } finally {
      setCancelingAction(null);
    }
  };
  const terminalResult = isTerminalReviewStatus(journey?.status || review.status);
  const autoFixChild = triggerType === 'AUTO_FIX_REVIEW';
  const resultPresentation = buildTerminalReviewResultPresentation(review, journey);
  const orderedFindings = findings.map((finding, index) => ({ finding, index }))
    .sort((a, b) => severityWeight(b.finding.severity) - severityWeight(a.finding.severity));
  const leading = orderedFindings[0];
  const showAssessment = !autoFixChild && Boolean(assessmentTask?.localAssessment);
  const eligible = showAssessment ? eligibleAssessmentItems(assessmentTask, review, orderedFindings) : [];
  const eligibleKeys = new Set(eligible.map(({ finding }) => finding.fingerprint));
  const selectionKey = JSON.stringify([taskId, review.reviewKey, review.reviewSnapshot?.executionId, review.reviewSnapshot?.headSha]);
  const omitted = assessmentSelection?.key === selectionKey ? assessmentSelection.omitted : new Set();
  const selected = eligible.filter(({ finding }) => !omitted.has(finding.fingerprint));
  const allSelected = selected.length > 0 && selected.length === eligible.length;
  const showBatch = showAssessment && findings.length > 1;
  const viewFinding = index => {
    const hash = `#finding-${index}`;
    setFindingExpansionByReview(current => ({
      ...current,
      [reviewStateKey]: mergeDeepLinkedFinding(current[reviewStateKey], hash, findings.length)
    }));
    window.requestAnimationFrame(() => {
      const target = findingsCardRef.current?.querySelector(hash);
      target?.closest('[role="button"]')?.focus({ preventScroll: true });
      target?.scrollIntoView({ block: 'center' });
    });
  };
  const fallbackDiagnosticText = effectiveEngine === 'STANDARD_FALLBACK'
    ? agentFallbackDiagnostic(agentRunSummary, journey?.agentSummary)
    : null;
  const reviewRunning = review.status === 'RUNNING';
  const reviewActionButtons = !autoFixChild && reviewRunning ? (
    <Button
      danger
      size="small"
      icon={<CloseOutlined />}
      loading={cancelingAction === `review-${review?.reviewKey || 'default'}`}
      onClick={cancelReview}
    >
      中断 AI Review
    </Button>
  ) : null;
  const partialCoverage = resultPresentation.status === 'PARTIAL' ? agentRunSummary?.coverage : null;
  const reviewSupportingAlerts = (
    <Space orientation="vertical" size="small" className="full-width">
      {partialCoverage && (
        <Alert
          type="warning"
          showIcon
          title={`审查覆盖不完整 · 已审查 ${partialCoverage.reviewedFileCount}/${partialCoverage.requiredFileCount} 个文件`}
          description={
            <>
              <div>还有 {partialCoverage.missingFileCount} 个必审文件未完成审查。本结果仅适用于已完成审查的文件。</div>
              {partialCoverage.missingFiles?.length > 0 && (
                <ul>
                  {partialCoverage.missingFiles.map(({ filePath, reason }) => (
                    <li key={filePath}>
                      {filePath} · {groupReviewReasons[reason] || reason}
                    </li>
                  ))}
                </ul>
              )}
              {partialCoverage.missingFilesOmittedCount > 0 && (
                <div>另有 {partialCoverage.missingFilesOmittedCount} 个文件路径未展示。</div>
              )}
            </>
          }
        />
      )}
      {reviewCoverage && (
        <Alert
          type="warning"
          showIcon
          message={reviewCoverage.includedFileCount > 0 ? '部分敏感文件已隔离，其余文件继续 Agent Review' : '全部变更文件已按敏感路径策略安全跳过'}
          description={`总文件 ${reviewCoverage.totalChangedFileCount}，Agent 审查 ${reviewCoverage.includedFileCount}，排除 ${reviewCoverage.excludedFileCount}`}
        />
      )}
      {fallbackDiagnosticText && (
        <Alert type="warning" showIcon title="Agent 安全执行摘要" description={fallbackDiagnosticText} />
      )}
    </Space>
  );
  const hasSupportingAlerts = Boolean(partialCoverage || reviewCoverage || fallbackDiagnosticText);
  const findingsSection = (terminalResult && (['SUCCESS', 'PARTIAL'].includes(resultPresentation.status)
    || findings.length > 0)) ? (
    <Card ref={findingsCardRef} className="review-findings-card" title={`质量问题（${findings.length}）`}
      extra={showBatch && <Space className="assessment-batch">
        <Checkbox checked={allSelected} disabled={!eligible.length} indeterminate={selected.length > 0 && !allSelected}
          onChange={event => setAssessmentSelection({ key: selectionKey, omitted: event.target.checked ? new Set() : eligibleKeys })}>全选</Checkbox>
        <LocalAssessmentAction task={assessmentTask} review={review} selected={selected}
          allSelected={allSelected && eligible.length === findings.length} available={selected.length > 0} />
      </Space>}>
        {findings.length === 0 ? (
          <Empty description={partialCoverage ? '已审查文件中未发现需要报告的代码质量问题' : '本次 Review 未发现需要报告的代码质量问题'} />
        ) : (
          <Collapse
            className="review-finding-list"
            bordered={false}
            expandIconPlacement="end"
            activeKey={activeFindingKeys}
            onChange={keys => {
              const sourceKeys = Array.isArray(keys) ? keys : [keys];
              const indexes = sourceKeys
                .map(key => /^finding-(\d+)$/.exec(String(key))?.[1])
                .filter(value => value !== undefined)
                .map(Number)
                .filter(index => Number.isSafeInteger(index) && index >= 0 && index < findings.length);
              setFindingExpansionByReview(current => setReviewExpandedFindingIndexes(
                current,
                reviewStateKey,
                indexes,
                findings.length
              ));
            }}
            items={orderedFindings.map(({ finding, index }) => {
              const fixPreviewStatus = fixPreviewByIndex[index]?.status;
              const fixPreviewBusy = fixPreviewStatus === 'RUNNING' || fixPreviewStatus === 'QUEUED';
              const fixPreviewLoading = fixPreviewLoadingIndex === index || fixPreviewStatus === 'RUNNING';
              const filePath = finding.filePath || '';
              const changedFile = findChangedFileForFinding(finding, changedFilesSummary);
              const fileNameStart = Math.max(filePath.lastIndexOf('/'), filePath.lastIndexOf('\\')) + 1;
              const findingLocation = codeLocationText(filePath, finding.startLine, finding.endLine);
              const referenceLabel = review.requestedEngine === 'AGENT' && review.effectiveEngine === 'AGENT'
                ? '参考位置'
                : null;
              const contextIncomplete = ['PARTIAL', 'INSUFFICIENT'].includes(finding.contextStatus)
                || normalizeTextList(finding.missingContext).length > 0;
              const available = eligibleKeys.has(finding.fingerprint) && !finding.localAssessmentUnavailable;
              const feedback = !autoFixChild && finding.feedback;
              return {
                key: `finding-${index}`,
                className: `review-finding-item${showAssessment ? ' with-assessment' : ''}${showBatch ? ' with-assessment-pick' : ''}`,
                collapsible: showAssessment ? 'header' : undefined,
                extra: showAssessment && <>
                  {showBatch && <Checkbox className="assessment-pick" aria-label={`选择：${finding.title || '未命名问题'}`}
                    disabled={!available} checked={available && !omitted.has(finding.fingerprint)}
                    onChange={event => {
                      const next = new Set(omitted);
                      if (event.target.checked) next.delete(finding.fingerprint);
                      else next.add(finding.fingerprint);
                      setAssessmentSelection({ key: selectionKey, omitted: next });
                    }} />}
                  <span className="assessment-single"><LocalAssessmentAction task={assessmentTask} review={review} finding={finding} available={available} /></span>
                </>,
                label: (
                  <span className="review-finding-heading" id={`finding-${index}`}>
                    <span className="review-finding-title">
                      <Tag color={severityColor(finding.severity)}>{severityLabel(finding.severity)}</Tag>
                      {showAssessment && finding.category && <Text type="secondary">{categoryLabel(finding.category)}</Text>}
                      <Text className="review-finding-subject" strong>{cleanAiMarkdown(finding.title) || '未命名问题'}</Text>
                    </span>
                    {filePath && (
                      <Text
                        type="secondary"
                        className="review-finding-location"
                        title={referenceLabel ? `${referenceLabel} · ${findingLocation}` : findingLocation}
                      >
                        {referenceLabel && <span>{referenceLabel} · </span>}
                        {fileNameStart > 0 && (
                          <span className="review-finding-directory">{filePath.slice(0, fileNameStart)}</span>
                        )}
                        <span className="review-finding-file-reference">
                          <span className="review-finding-filename">{filePath.slice(fileNameStart)}</span>
                          <span className="review-finding-line-range">{findingLocation.slice(filePath.length)}</span>
                        </span>
                      </Text>
                    )}
                  </span>
                ),
                children: (
                  <div className="review-finding-content" id={`fix-preview-${index}`}>
                    {feedback && <section className="finding-feedback-result" aria-label="反馈结果">
                      <div><Space wrap><Text strong>反馈结果</Text><Tag>{reviewFeedbackTypeLabel(feedback.feedbackType)}</Tag>
                        {feedback.status && <Text type="secondary">{FEEDBACK_STATUS_OPTIONS.find(item => item.value === feedback.status)?.label || feedback.status}</Text>}</Space>
                        <Text type="secondary">反馈 #{feedback.id}</Text>
                      </div>
                      {feedback.reasonText && <p>{feedback.reasonText}</p>}
                    </section>}
                    {filePath ? <FindingDiffExcerpt key={`${taskId}:${filePath}:${finding.anchor?.location?.side || ''}`}
                      finding={finding} changedFile={changedFile} taskId={taskId} canExpand={diffContextCapabilities?.diff} />
                      : finding.body && <Paragraph className="review-finding-copy">{cleanAiMarkdown(finding.body)}</Paragraph>}
                    {finding.suggestion && (
                      <div className="review-finding-suggestion">
                        <Text strong>修复建议</Text>
                        <Paragraph className="review-finding-copy">{finding.suggestion}</Paragraph>
                      </div>
                    )}
                    <details className="review-finding-disclosure review-finding-context">
                      <summary>
                        上下文与判断依据
                        {(finding.contextStatus || contextIncomplete) && (
                          <Text
                            type={contextIncomplete ? 'warning' : 'secondary'}
                            className="review-finding-disclosure-note"
                          >
                            {contextIncomplete && (!finding.contextStatus || finding.contextStatus === 'SUFFICIENT')
                              ? '缺少部分上下文'
                              : `上下文${contextStatusLabel(finding.contextStatus)}`}
                          </Text>
                        )}
                      </summary>
                      <div className="review-finding-disclosure-content">
                        <div className="review-finding-facts">
                          <Text type="secondary">来源 {sourceLabel(finding.source || review.provider)}</Text>
                          <Text type="secondary">分类 {categoryLabel(finding.category)}</Text>
                          {finding.confidence && (
                            <Text type="secondary">置信度 {confidenceLabel(finding.confidence)}</Text>
                          )}
                        </div>
                        <FindingContext finding={finding} />
                        <FindingAnchor anchor={finding.anchor} showHeading />
                        <FindingFactCheck check={finding.factCheck} />
                        <FindingRefinementPanel overlay={finding.refinementOverlay} />
                        {!autoFixChild && FINDING_REFINEMENT_ACTION_VISIBLE && (
                          <FindingRefinementControl
                            taskId={taskId}
                            review={review}
                            finding={finding}
                            findingIndex={index}
                            onRefresh={onRefresh}
                          />
                        )}
                      </div>
                    </details>
                    {!autoFixChild && !feedback && REVIEW_LEARNING_UI_ENABLED && (
                      <details className="review-finding-disclosure">
                        <summary>更多操作</summary>
                        <div className="review-finding-disclosure-content">
                          <ReviewFeedbackControl
                            taskId={taskId}
                            sourceType="AI_FINDING"
                            itemFingerprint={finding.fingerprint}
                            feedback={finding.feedback}
                            compact
                            payload={{
                              reviewKey: review?.reviewKey,
                              executionId: review.reviewSnapshot?.executionId,
                              headSha: review.reviewSnapshot?.headSha,
                              findingIndex: index,
                              riskType: finding.category,
                              riskTitle: finding.title,
                              originalRiskLevel: finding.severity
                            }}
                          />
                        </div>
                      </details>
                    )}
                    <div className="review-finding-actions">
                      {filePath && (
                        <Button
                          size="small"
                          onClick={() => setDiffTarget({ finding, changedFile })}
                        >
                          完整 Diff
                        </Button>
                      )}
                      {!autoFixChild && (
                        <>
                          <Button
                            size="small"
                            loading={fixPreviewLoading}
                            disabled={!taskId || review.status === 'RUNNING' || !filePath || fixPreviewBusy}
                            onClick={() => generateFixPreview(index)}
                          >
                            {fixPreviewActionText(fixPreviewStatus)}
                          </Button>
                          <FalsePositiveControl
                            key={`${review.reviewSnapshot?.executionId || review.reviewKey}-${finding.fingerprint || index}`}
                            projectId={projectId}
                            taskId={taskId}
                            review={{ ...review, targetType }}
                            finding={finding}
                            findingTitle={cleanAiMarkdown(finding.title) || '未命名问题'}
                            findingLocation={filePath ? [referenceLabel, findingLocation].filter(Boolean).join(' · ') : ''}
                            findingIndex={index}
                            onRefresh={onRefresh}
                          />
                          {fixPreviewBusy && (
                            <Button
                              danger
                              size="small"
                              icon={<CloseOutlined />}
                              loading={cancelingAction === `fix-${index}`}
                              onClick={() => cancelFixPreview(index)}
                            >
                              中断
                            </Button>
                          )}
                        </>
                      )}
                    </div>
                  </div>
                )
              };
            })}
          />
        )}
      </Card>
  ) : null;
  const memoryRunId = agentRunSummary?.runId ?? review.agentRunId;
  const memorySummary = requestedEngine === 'AGENT' || memoryRunId ? (
    <ReviewMemorySummary key={`${projectId}-${memoryRunId || reviewStateKey}`}
      projectId={projectId} runId={memoryRunId}
      reviewStatus={agentRunSummary?.status || review.status} effectiveEngine={effectiveEngine} />
  ) : null;
  const formalResultId = `${summaryId}-result`;
  const terminalContent = terminalResult ? (
    <>
      <ReviewResultSummary
        presentation={resultPresentation}
        leadingFinding={leading?.finding}
        onViewFinding={() => viewFinding(leading.index)}
        groupedSummary={journey?.groupedAgent && !review.excludedFindings?.length && Boolean(review.summary) && ['SUCCESS', 'PARTIAL'].includes(resultPresentation.status)}
        summaryId={summaryId}
        summaryExpanded={summaryExpanded}
        onToggleSummary={() => setSummaryExpansionByReview(current => ({
          ...current,
          [reviewStateKey]: !current[reviewStateKey]
        }))}
        actions={reviewActionButtons}
      >
        {hasSupportingAlerts ? reviewSupportingAlerts : null}
      </ReviewResultSummary>
      {(review.ruleConflicts?.length > 0 || review.ruleConflictsOmittedCount > 0) && (
        <Collapse items={[{
          key: 'rule-conflicts',
          label: `规则冲突说明（${review.ruleConflicts?.length || 0}）`,
          children: <Space orientation="vertical" className="full-width" style={{ overflowWrap: 'anywhere' }}>
            {review.ruleConflicts?.map((note, i) => (
              <Card size="small" key={i}>
                <Space orientation="vertical" size={4}>
                  <Text strong>{note.subject} · {note.decision === 'REPORT' ? '报告' : '略过'}</Text>
                  <Text>{note.filePath}</Text>
                  <Text>Profile（{note.profileCode}）：{note.profileRequirement}</Text>
                  <Text>文件清单（{note.ruleKey}）：{note.checklistRequirement}</Text>
                  <Text>采用依据：{note.reason}</Text>
                  <Text type="secondary">主审模型报告 · 执行 {note.runId} · 第 {note.groupId} 组 · 第 {note.passNos.join('、')} 遍</Text>
                  {Number.isInteger(note.findingIndex) && findings[note.findingIndex] && (
                    <Button type="link" size="small" onClick={() => viewFinding(note.findingIndex)}>查看关联问题</Button>
                  )}
                </Space>
              </Card>
            ))}
            {review.ruleConflictsOmittedCount > 0 && <Text type="secondary">结果容量限制，省略 {review.ruleConflictsOmittedCount} 条说明。</Text>}
          </Space>
        }]} />
      )}
      {active && triggerType === 'GITLAB_MR_WEBHOOK' && review.reviewKey && (
        <AutoFixProgress key={`${taskId}:${review.reviewKey}`} taskId={taskId} reviewKey={review.reviewKey} />
      )}
      {memorySummary}
      {findingsSection}
      {review.excludedFindings?.length > 0 && (
        <Collapse items={[{
          key: 'excluded-findings',
          label: `事实复核已排除（${review.excludedFindings.length}）`,
          children: review.excludedFindings.map(finding => (
            <Card key={finding.originalIndex} size="small" title={finding.title}>
              <Space direction="vertical" size={4}>
                <Text type="secondary">{finding.severity} · {finding.filePath} · 第 {finding.startLine} 行</Text>
                <Text>{finding.body}</Text>
                <FindingFactCheck check={finding.factCheck} />
              </Space>
            </Card>
          ))
        }]} />
      )}
    </>
  ) : null;
  const reviewProcess = (
    <div key="review-process" className="review-journey-experience">
      {!terminalResult && <ReviewStatusHero journey={journey} actions={reviewActionButtons} />}
      <ReviewJourneyTimeline
        journey={journey}
        review={review}
        formalResultId={formalResultId}
        taskCheckRunning={taskCheckRunning}
        onRunTaskCheck={onRunTaskCheck}
      />
    </div>
  );
  const activeContent = terminalResult ? null : (
    <>
      {journey?.running ? (hasSupportingAlerts && reviewSupportingAlerts) : (
        <Card>
          <Space direction="vertical" size="small" className="full-width">
            <div className="quality-result-head">
              <Space wrap>
                <Tag color={reviewJourneyStatusColor(journey?.status)}>{journey?.statusLabel || '历史任务未记录'}</Tag>
                <Tag color="blue">{review.provider || '-'}</Tag>
                {review.model && <Tag>{review.model}</Tag>}
                <Tag color={reviewJourneyEngineColor(journey?.engineKind)}>{journey?.engineLabel || '历史任务未记录'}</Tag>
              </Space>
              {reviewActionButtons}
            </div>
            <Alert type="info" showIcon message={summaryText} />
            {reviewSupportingAlerts}
          </Space>
        </Card>
      )}
      {memorySummary}
    </>
  );

  return (
    <Space direction="vertical" size="large" className="full-width">
      <Space orientation="vertical" size="large" className="full-width review-result-first">
        {terminalContent}
        {reviewProcess}
        {activeContent}
      </Space>
      <DiffViewerModal
        referenceLocation={requestedEngine === 'AGENT' && effectiveEngine === 'AGENT'}
        open={Boolean(diffTarget)}
        taskId={taskId}
        finding={diffTarget?.finding}
        changedFile={activeChangedFile}
        canExpand={diffContextCapabilities?.diff}
        onClose={() => setDiffTarget(null)}
      />
      <FixPreviewModal
        open={Boolean(fixPreviewTarget)}
        preview={fixPreviewTarget}
        onClose={() => setFixPreviewTarget(null)}
      />
    </Space>
  );
}

function reviewJourneyStatusColor(status) {
  if (status === 'QUEUED') return 'blue';
  if (status === 'RUNNING') return 'processing';
  if (status === 'SUCCESS') return 'green';
  if (status === 'PARTIAL') return 'gold';
  if (status === 'FAILED') return 'red';
  if (status === 'CANCELLED') return 'default';
  if (status === 'SKIPPED') return 'gold';
  return 'default';
}

function reviewJourneyEngineColor(engineKind) {
  if (engineKind === 'AGENT') return 'purple';
  if (engineKind === 'FALLBACK') return 'orange';
  if (engineKind === 'STANDARD') return 'blue';
  return 'default';
}

function ReviewSelectorIdentity({ journey, compact = false }) {
  if (!journey) return null;
  return (
    <div className={`review-selector-identity${compact ? ' review-selector-identity-compact' : ''}`}>
      <div className="review-selector-identity-main">
        <Tag color={reviewJourneyEngineColor(journey.engineKind)}>{journey.engineLabel}</Tag>
        <Tag color={reviewJourneyStatusColor(journey.status)}>{journey.statusLabel}</Tag>
      </div>
      <Tooltip title={journey.providerModelLabel}>
        <span className="review-selector-provider-model">{journey.providerModelLabel}</span>
      </Tooltip>
    </div>
  );
}

function CodeQualityReviewsPanel({
  assessmentTask,
  taskId,
  projectId,
  targetType,
  reviews,
  journeys: providedJourneys,
  progress,
  changedFilesSummary,
  diffContextCapabilities,
  fixPreviews,
  triggerType,
  activeReviewKey,
  onActiveReviewKeyChange,
  onRefresh,
  onCancelReview,
  onCancelFixPreview,
  fallbackJourney,
  deterministicChecks,
  runningDeterministicCheck,
  onRunDeterministicCheck
}) {
  const reviewItems = Array.isArray(reviews) ? reviews : [];
  const previewsForReview = review => {
    const reviewStarted = parseEventTime(review?.startedAt);
    return (fixPreviews || []).filter(item =>
      (!review?.reviewKey || item.reviewKey === review.reviewKey)
      && (!reviewStarted || !item.createdAt || parseEventTime(item.createdAt) >= reviewStarted)
    );
  };
  const journeys = Array.isArray(providedJourneys)
    ? providedJourneys
    : buildReviewJourneys(reviewItems, progress, { deterministicChecks });
  const displayedActiveReviewKey = journeys.some(item => item.selectorKey === activeReviewKey)
    ? activeReviewKey
    : journeys[0]?.selectorKey;
  if (reviewItems.length <= 1) {
    const review = reviewItems[0] || null;
    const journey = journeys[0] || fallbackJourney;
    const scopedProgress = review
      ? selectReviewJourneyEvents(review, progress)
      : progress;
    return (
      <CodeQualityReviewView
        assessmentTask={assessmentTask}
        key={resolveReviewPresentationKey(review, journey)}
        taskId={taskId}
        projectId={projectId}
        targetType={targetType}
        review={review}
        journey={journey}
        progress={scopedProgress}
        changedFilesSummary={changedFilesSummary}
        diffContextCapabilities={diffContextCapabilities}
        initialFixPreviews={previewsForReview(review)}
        triggerType={triggerType}
        onRefresh={onRefresh}
        onCancelReview={onCancelReview}
        onCancelFixPreview={onCancelFixPreview}
        taskCheckRunning={runningDeterministicCheck}
        onRunTaskCheck={onRunDeterministicCheck}
      />
    );
  }
  return (
    <Space direction="vertical" size="small" className="full-width">
      <div className="review-selector-heading">
        <Tag color="geekblue">多模型 Review</Tag>
        <Text type="secondary">{reviewItems.length} 个独立结果，按 Review Key 隔离</Text>
      </div>
      <Tabs
        className="review-selector-tabs"
        activeKey={displayedActiveReviewKey}
        onChange={onActiveReviewKeyChange}
        items={reviewItems.map((review, index) => {
          const journey = journeys[index];
          return {
            key: journey.selectorKey,
            label: <ReviewSelectorIdentity journey={journey} compact />,
            children: (
              <CodeQualityReviewView
                assessmentTask={assessmentTask}
                key={resolveReviewPresentationKey(review, journey)}
                taskId={taskId}
                projectId={projectId}
                targetType={targetType}
                review={review}
                journey={journey}
                progress={selectReviewJourneyEvents(review, progress, {
                  allowUnscopedCompatibility: false
                })}
                changedFilesSummary={changedFilesSummary}
                diffContextCapabilities={diffContextCapabilities}
                initialFixPreviews={review.reviewKey ? previewsForReview(review) : []}
                triggerType={triggerType}
                active={journey.selectorKey === displayedActiveReviewKey}
                onRefresh={onRefresh}
                onCancelReview={onCancelReview}
                onCancelFixPreview={onCancelFixPreview}
                taskCheckRunning={runningDeterministicCheck}
                onRunTaskCheck={onRunDeterministicCheck}
              />
            )
          };
        })}
      />
    </Space>
  );
}

function deterministicCheckStatusColor(status) {
  const normalized = String(status || '').toUpperCase();
  if (normalized === 'COMPLETED') return 'green';
  if (normalized === 'FAILED') return 'red';
  if (normalized === 'NOT_APPLICABLE') return 'default';
  if (normalized === 'RUNNING') return 'blue';
  return 'default';
}

function deterministicCheckStatusText(status) {
  const normalized = String(status || '').toUpperCase();
  return {
    COMPLETED: '已完成',
    FAILED: '失败',
    NOT_APPLICABLE: '不适用',
    NOT_RUN: '未运行',
    RUNNING: '运行中',
    REUSED: '已复用',
  }[normalized] || (status || '历史任务未记录');
}

function TaskDetail({ taskId, onBack, onOpen }) {
  const location = useLocation();
  const navigate = useNavigate();
  const { reportMode } = useReviewWorkspaceMode();
  const selectedReviewKey = new URLSearchParams(location.search).get('reviewKey');
  const [detail, setDetail] = useState(null);
  const [taskDetailsOpen, setTaskDetailsOpen] = useState(false);
  const [codeQualityResult, setCodeQualityResult] = useState(null);
  const [codeQualityResults, setCodeQualityResults] = useState([]);
  const [codeQualityProgress, setCodeQualityProgress] = useState([]);
  const [codeQualityGate, setCodeQualityGate] = useState(null);
  const [fixPreviews, setFixPreviews] = useState([]);
  const [deterministicChecks, setDeterministicChecks] = useState(null);
  const [loading, setLoading] = useState(false);
  const [detailLoaded, setDetailLoaded] = useState(false);
  const [retrying, setRetrying] = useState(false);
  const [rerunning, setRerunning] = useState(false);
  const [runningDeterministicCheck, setRunningDeterministicCheck] = useState(false);
  const [error, setError] = useState(null);
  const [activeReviewKey, setActiveReviewKey] = useState(null);
  const [presentationNow, setPresentationNow] = useState(() => Date.now());
  const loadGeneration = useRef(0);
  const loadOrder = useRef({ requested: 0, applied: 0 });
  const pendingLoad = useRef(null);
  const reviewSelectionTaskRef = useRef(taskId);
  const journeys = useMemo(() => buildReviewJourneys(
    codeQualityResults,
    codeQualityProgress,
    { deterministicChecks }
  ), [codeQualityResults, codeQualityProgress, deterministicChecks]);
  const selectionKeys = journeys.map(item => item.selectorKey).join('\u001f');
  const urlSelectionKey = journeys
    .find(item => item.reviewKey === selectedReviewKey)
    ?.selectorKey || null;
  const displayedActiveReviewKey = journeys.some(item => item.selectorKey === activeReviewKey)
    ? activeReviewKey
    : resolveReviewSelectionKey(journeys, {
        requestedReviewKey: selectedReviewKey,
        currentSelectionKey: activeReviewKey,
        preferRequested: Boolean(urlSelectionKey)
      });
  const activeReviewIndex = journeys.findIndex(
    item => item.selectorKey === displayedActiveReviewKey
  );
  const activeJourney = activeReviewIndex >= 0 ? journeys[activeReviewIndex] : null;
  const activeReview = activeReviewIndex >= 0 ? codeQualityResults[activeReviewIndex] : null;
  const autoFixChild = detail?.triggerType === 'AUTO_FIX_REVIEW';
  const changedFileCount = Array.isArray(detail?.changedFilesSummary?.files)
    ? detail.changedFilesSummary.files.length
    : Number.isFinite(Number(detail?.changedFilesSummary?.count))
      ? Number(detail.changedFilesSummary.count)
      : null;
  const taskSafeSummary = detail ? {
    id: detail.id,
    title: `${detail.projectName || '代码审查'} · ${taskTypeLabel(detail.triggerType)}`,
    triggerLabel: taskTypeLabel(detail.triggerType),
    targetLabel: [...new Set([detail.targetType, ...(detail.targetTypes || [])].filter(Boolean))]
      .map(targetTypeLabel).join('、'),
    taskStatusLabel: taskReviewStatusLabel(detail.reviewStatus),
    eventAt: detail.eventTime,
    changedFileCount
  } : null;
  const immersivePresentation = useMemo(() => buildReviewImmersivePresentation({
    loaded: detailLoaded,
    journey: activeJourney,
    taskSummary: taskSafeSummary,
    changedFilesSummary: { changedFileCount },
    now: presentationNow,
    safeFallback: Boolean(error)
  }), [
    detailLoaded,
    activeJourney,
    taskSafeSummary?.id,
    taskSafeSummary?.title,
    taskSafeSummary?.triggerLabel,
    taskSafeSummary?.targetLabel,
    taskSafeSummary?.taskStatusLabel,
    taskSafeSummary?.eventAt,
    changedFileCount,
    presentationNow,
    error
  ]);
  const taskDetailWorkspaceMode = TASK_DETAIL_AUTO_IMMERSIVE_ENTRY_ENABLED
    ? immersivePresentation.mode
    : 'RESULT';

  useEffect(() => {
    const taskChanged = reviewSelectionTaskRef.current !== taskId;
    reviewSelectionTaskRef.current = taskId;
    setActiveReviewKey(current => resolveReviewSelectionKey(journeys, {
      requestedReviewKey: selectedReviewKey,
      currentSelectionKey: taskChanged ? null : current,
      preferRequested: Boolean(urlSelectionKey)
    }));
  }, [taskId, selectedReviewKey, urlSelectionKey]);

  useEffect(() => {
    setActiveReviewKey(current => resolveReviewSelectionKey(journeys, {
      currentSelectionKey: current,
      preferRequested: false
    }));
  }, [selectionKeys]);

  useEffect(() => {
    reportMode(taskDetailWorkspaceMode);
    return () => reportMode('RESULT');
  }, [taskDetailWorkspaceMode, reportMode]);

  useEffect(() => {
    if (taskDetailWorkspaceMode !== 'IMMERSIVE' || !immersivePresentation.startedAt) {
      return undefined;
    }
    setPresentationNow(Date.now());
    const timer = window.setInterval(() => setPresentationNow(Date.now()), 1000);
    return () => window.clearInterval(timer);
  }, [
    taskDetailWorkspaceMode,
    immersivePresentation.selectedReviewKey,
    immersivePresentation.startedAt
  ]);

  const selectActiveReview = useCallback(nextSelectionKey => {
    const nextJourney = journeys.find(item => item.selectorKey === nextSelectionKey);
    if (!nextJourney) return;
    setActiveReviewKey(nextSelectionKey);
    const search = new URLSearchParams(location.search);
    if (nextJourney.reviewKey) {
      search.set('reviewKey', nextJourney.reviewKey);
    } else {
      search.delete('reviewKey');
    }
    const query = search.toString();
    navigate({
      pathname: location.pathname,
      search: query ? `?${query}` : '',
      hash: location.hash
    }, {
      replace: true,
      state: location.state
    });
  }, [journeys, location.pathname, location.search, location.hash, location.state, navigate]);

  const load = ({ silent = false, reusePending = false } = {}) => {
    const generation = loadGeneration.current;
    const current = pendingLoad.current;
    if (reusePending && current?.generation === generation) return current.promise;
    const order = ++loadOrder.current.requested;
    const canApply = () => generation === loadGeneration.current && order >= loadOrder.current.applied;
    const apiRoot = `/api/review-tasks/${taskId}`;
    if (!silent) {
      setLoading(true);
      setError(null);
    }
    const promise = (async () => {
      const progress = fetchApi(`${apiRoot}/code-quality-progress?view=latest`).catch(() => null);
      const auxiliary = Promise.all([
        fetchApi(`${apiRoot}/code-quality-gate`).catch(() => null),
        fetchApi(`${apiRoot}/code-quality-fix-previews`).catch(() => null),
        fetchApi(`${apiRoot}/deterministic-checks`).catch(() => null)
      ]);
      const results = fetchApi(`${apiRoot}/code-quality-results`).catch(() => (
        fetchApi(`${apiRoot}/code-quality-result`).then(result => result ? [result] : []).catch(() => [])
      ));
      try {
        const [taskDetail, qualityResults] = await Promise.all([fetchApi(apiRoot), results]);
        if (!canApply()) return;
        loadOrder.current.applied = order;
        const normalizedResults = Array.isArray(qualityResults) ? qualityResults : [];
        setDetail(taskDetail);
        setCodeQualityResults(normalizedResults);
        setCodeQualityResult(normalizedResults[0] || null);
        setError(null);
      } catch (err) {
        if (canApply()) {
          loadOrder.current.applied = order;
          setError(err.message);
        }
        return;
      } finally {
        if (!silent && generation === loadGeneration.current) {
          setLoading(false);
          setDetailLoaded(true);
        }
      }
      await Promise.all([
        progress.then(rows => {
          if (canApply() && Array.isArray(rows)) setCodeQualityProgress(rows);
        }),
        auxiliary.then(([gate, previews, checks]) => {
          if (!canApply()) return;
          setCodeQualityGate(gate);
          if (Array.isArray(previews)) setFixPreviews(previews);
          setDeterministicChecks(checks);
        })
      ]);
    })().finally(() => {
      if (pendingLoad.current?.promise === promise) pendingLoad.current = null;
    });
    pendingLoad.current = { generation, promise };
    return promise;
  };

  useEffect(() => {
    setDetailLoaded(false);
    setCodeQualityProgress([]);
    setFixPreviews([]);
    load();
    return () => { loadGeneration.current += 1; };
  }, [taskId]);

  const shouldPoll = detail?.reviewStatus === 'REVIEWING'
    || [codeQualityResult, ...codeQualityResults, ...fixPreviews]
      .some(item => ['PENDING', 'QUEUED', 'RUNNING'].includes(item?.status));

  useEffect(() => {
    if (!shouldPoll) return undefined;
    let stopped = false;
    let timer;
    const poll = async () => {
      await load({ silent: true, reusePending: true });
      if (!stopped) timer = window.setTimeout(poll, 5000);
    };
    timer = window.setTimeout(poll, 5000);
    return () => {
      stopped = true;
      window.clearTimeout(timer);
    };
  }, [taskId, shouldPoll]);

  const retryCodeQualityReview = async () => {
    const generation = loadGeneration.current;
    setRetrying(true);
    setError(null);
    try {
      const retryResult = await fetchApi(`/api/code-quality-reviews/tasks/${taskId}/retry`, {
        method: 'POST',
        body: JSON.stringify({ reviewEngine: 'AGENT' })
      });
      if (generation !== loadGeneration.current) return;
      const targets = (retryResult.reviews || [retryResult]).filter(item => item.reviewKey === retryResult.reviewKey);
      const pending = new Set(['PENDING', 'QUEUED', 'RUNNING']);
      const optimisticReviews = targets.map(item => ({
        ...item,
        taskId: item.taskId ?? retryResult.taskId,
        projectId: item.projectId ?? retryResult.projectId ?? detail?.projectId,
        profileCode: item.profileCode || retryResult.profileCode,
        provider: item.provider || retryResult.provider,
        requestedEngine: item.requestedEngine || retryResult.requestedEngine || 'AGENT',
        effectiveEngine: item.effectiveEngine || retryResult.effectiveEngine || 'AGENT',
        agentRunId: item.agentRunId ?? retryResult.agentRunId,
        status: item.status || retryResult.status,
        findingCount: item.findingCount ?? retryResult.findingCount,
        findings: item.findings || []
      }));
      loadGeneration.current += 1;
      const byKey = new Map(optimisticReviews.map(item => [item.reviewKey, item]));
      setCodeQualityResults(current => {
        const merged = current.map(item => byKey.get(item.reviewKey) || item);
        const knownKeys = new Set(current.map(item => item.reviewKey));
        return [...merged, ...optimisticReviews.filter(item => !knownKeys.has(item.reviewKey))];
      });
      setCodeQualityResult(current => byKey.get(current?.reviewKey) || current || optimisticReviews[0] || null);
      const queuedAt = new Date().toISOString();
      const localQueue = optimisticReviews.filter(item => pending.has(item.status)).map(item => ({
        id: `local-queued-${item.reviewKey}`,
        taskId,
        reviewKey: item.reviewKey,
        phase: item.agentRunId ? 'AGENT_QUEUED' : 'QUEUED',
        level: 'INFO',
        message: 'AI Review 已重新进入执行队列',
        detail: JSON.stringify(item.agentRunId ? { runId: item.agentRunId } : { retry: true }),
        createdAt: queuedAt
      }));
      setCodeQualityProgress(current => [...current.filter(item => !byKey.has(item.reviewKey)), ...localQueue]);
      setFixPreviews(current => current.filter(item => !byKey.has(item.reviewKey)));
      const nextReview = optimisticReviews[0];
      if (nextReview) {
        if (localQueue.length) setDetail(current => current && { ...current, reviewStatus: 'REVIEWING' });
        const search = new URLSearchParams(location.search);
        if (nextReview.reviewKey) {
          setActiveReviewKey(nextReview.reviewKey);
          search.set('reviewKey', nextReview.reviewKey);
        }
        navigate({ pathname: location.pathname, search: search.toString(), hash: '' }, {
          replace: true,
          state: location.state
        });
      }
      requestJobQueueRefresh();
      await load({ silent: true });
    } catch (err) {
      if (generation === loadGeneration.current) setError(err.message);
    } finally {
      setRetrying(false);
    }
  };

  const cancelCodeQualityJob = async request => {
    setError(null);
    try {
      await fetchApi(`/api/code-quality-reviews/tasks/${taskId}/cancel`, {
        method: 'POST',
        body: JSON.stringify(request || {})
      });
      requestJobQueueRefresh();
      await load({ silent: true });
    } catch (err) {
      setError(err.message);
      throw err;
    }
  };

  const runDeterministicCheck = async () => {
    setRunningDeterministicCheck(true);
    setError(null);
    try {
      const run = await fetchApi(`/api/review-tasks/${taskId}/deterministic-checks/run`, {
        method: 'POST',
        body: JSON.stringify({ checkType: 'SECRET_SCAN' })
      });
      setDeterministicChecks(current => ({
        taskId,
        status: run.status,
        latestRun: run,
        runs: [run, ...safeArray(current?.runs).filter(item => item.id !== run.id)].slice(0, 10),
        explanation: null,
      }));
      message.success('敏感信息扫描已完成');
    } catch {
      setError('确定性检查暂不可用，请稍后重试。');
      message.error('确定性检查暂不可用');
    } finally {
      setRunningDeterministicCheck(false);
    }
  };

  const rerunReviewTask = async () => {
    setRerunning(true);
    setError(null);
    try {
      const rerunResult = await fetchApi(`/api/review-tasks/${taskId}/rerun-in-place`, { method: 'POST' });
      requestJobQueueRefresh();
      await load();
      if (rerunResult?.status === 'SUCCESS' || rerunResult?.status === 'RUNNING') {
        message.success('已在当前任务重新执行审阅');
      }
    } catch (err) {
      setError(err.message);
    } finally {
      setRerunning(false);
    }
  };

  const cloneAndRerunReviewTask = async (revision = null) => {
    setRerunning(true);
    setError(null);
    try {
      const rerunResult = await fetchApi(`/api/review-tasks/${taskId}/rerun`, {
        method: 'POST',
        ...(revision && { body: JSON.stringify(revision) })
      });
      requestJobQueueRefresh();
      if (rerunResult?.taskId) {
        onOpen(rerunResult.taskId);
      } else {
        await load();
      }
    } catch (err) {
      setError(err.message);
    } finally {
      setRerunning(false);
    }
  };

  const confirmHistoricalRerun = async version => {
    setError(null);
    try {
      const revision = await fetchApi(`/api/review-tasks/${taskId}/rerun-source?version=${version}`);
      Modal.confirm({
        title: '以此版本创建独立 Agent 审查？',
        content: <div>起始提交 <code>{revision.baseSha}</code><br />目标提交 <code>{revision.headSha}</code></div>,
        okText: '创建新任务',
        cancelText: '取消',
        onOk: () => cloneAndRerunReviewTask(revision)
      });
    } catch (err) {
      setError(err.message);
    }
  };

  const terminalFallbackStatus = terminalReviewStatusFromTask(detail?.reviewStatus);
  const fallbackJourney = codeQualityResults.length === 0
    ? buildReviewJourney(terminalFallbackStatus ? { status: terminalFallbackStatus } : {}, codeQualityProgress, {
        deterministicChecks,
        allowUnscopedCompatibility: true
      })
    : null;
  const qualityReviewContent = (
    <CodeQualityReviewsPanel
      assessmentTask={detail}
      taskId={taskId}
      projectId={detail?.projectId}
      targetType={detail?.targetType}
      reviews={codeQualityResults}
      journeys={journeys}
      progress={codeQualityProgress}
      changedFilesSummary={detail?.changedFilesSummary}
      diffContextCapabilities={detail?.diffContextCapabilities}
      fixPreviews={fixPreviews}
      triggerType={detail?.triggerType}
      activeReviewKey={displayedActiveReviewKey}
      onActiveReviewKeyChange={selectActiveReview}
      onRefresh={() => load({ silent: true })}
      onCancelReview={cancelCodeQualityJob}
      onCancelFixPreview={cancelCodeQualityJob}
      fallbackJourney={fallbackJourney}
      deterministicChecks={deterministicChecks}
      runningDeterministicCheck={runningDeterministicCheck}
      onRunDeterministicCheck={autoFixChild ? undefined : runDeterministicCheck}
    />
  );

  if (
    TASK_DETAIL_AUTO_IMMERSIVE_ENTRY_ENABLED
    && immersivePresentation.mode === 'IMMERSIVE'
    && detail
    && activeJourney
  ) {
    return (
      <ReviewImmersiveWorkspace
        presentation={immersivePresentation}
        journey={activeJourney}
        review={activeReview}
        journeys={journeys}
        activeReviewKey={displayedActiveReviewKey}
        onSelectReview={selectActiveReview}
        onBack={onBack}
        onCancelReview={autoFixChild ? undefined : cancelCodeQualityJob}
        taskCheckRunning={runningDeterministicCheck}
        onRunTaskCheck={autoFixChild ? undefined : runDeterministicCheck}
      />
    );
  }

  const canRerunTask = Boolean(detail && ['GITLAB_MR_WEBHOOK', 'GITLAB_PUSH_WEBHOOK'].includes(detail.triggerType));
  const detailActionItems = [];
  const historical = codeQualityResults.some(item => !['AGENT', 'NONE'].includes(item.effectiveEngine));
  if (!historical && canRerunTask && (activeReview || !isTerminalReviewStatus(fallbackJourney?.status))) {
    detailActionItems.push({
      key: 'retry-review',
      label: '重试 AI Review',
      disabled: loading || retrying || activeReview?.status === 'RUNNING',
      onClick: retryCodeQualityReview
    });
  }
  if (canRerunTask && historical) {
    detailActionItems.push({ key: 'clone', label: '按原提交新建 Agent 审查', disabled: rerunning, onClick: () => confirmHistoricalRerun('original') });
    if (detail.triggerType === 'GITLAB_MR_WEBHOOK') {
      detailActionItems.push({ key: 'clone-current', label: '按当前 MR 提交新建 Agent 审查', disabled: rerunning, onClick: () => confirmHistoricalRerun('current') });
    }
  } else if (canRerunTask) {
    if (!detail.targetType && !detail.targetTypes?.length) {
      detailActionItems.push({ key: 'rerun', label: '重新执行审阅', disabled: rerunning, onClick: rerunReviewTask });
    }
    detailActionItems.push({ key: 'clone', label: '复制为新任务重跑', disabled: rerunning, onClick: () => cloneAndRerunReviewTask() });
  }
  const taskHeaderTitle = detail ? taskTitle(detail) : `任务 #${taskId}`;
  const taskHeaderDescription = detail
    ? branchSummary(detail)
    : '查看统一 Review 进度、结果和阶段详情。';
  const taskHeaderMeta = detail ? (
    <Space wrap size={[8, 8]} className="task-detail-header-meta">
      <Tag>#{detail.id}</Tag>
      <Tag>{taskTypeLabel(detail.triggerType)}</Tag>
      {taskSafeSummary.targetLabel && <Tag>历史端类型：{taskSafeSummary.targetLabel}</Tag>}
      <Text>{detail.authorName || detail.authorUsername || '-'}</Text>
      <Text type="secondary"><ClockCircleOutlined /> {activeJourney?.running
        ? <ReviewClock value={detail.eventTime} withDate />
        : formatDateTime(detail.eventTime)}</Text>
      {detail.reviewStatus === 'REVIEWING' || activeJourney?.running
        ? <Tag color="processing">{activeJourney?.status === 'QUEUED' ? activeJourney.statusLabel : '进行中'}</Tag>
        : <Tag color={taskExecutionStatusColor(detail.status)}>任务状态：{taskExecutionStatusLabel(detail.status)}</Tag>}
      {detail.externalUrl && (
        <Button
          type="link"
          size="small"
          icon={<ExportOutlined />}
          href={detail.externalUrl}
          target="_blank"
          rel="noreferrer"
        >
          GitLab
        </Button>
      )}
    </Space>
  ) : null;
  const detailActions = detail ? (
    <>
      <Button type={activeJourney?.running ? 'default' : 'text'} onClick={() => setTaskDetailsOpen(true)}>任务元信息</Button>
      {detailActionItems.length > 0 && (
        <Dropdown
          trigger={['click']}
          menu={{ items: detailActionItems }}
        >
          <Button type={activeJourney?.running ? 'default' : 'text'} icon={<DownOutlined />} iconPlacement="end" loading={rerunning || retrying} aria-haspopup="menu">
            {rerunning || retrying ? '执行中' : '更多操作'}
          </Button>
        </Dropdown>
      )}
    </>
  ) : null;

  return (
    <TaskWorkspaceShell
      title={taskHeaderTitle}
      description={taskHeaderDescription}
      leading={(
        <Button type="text" icon={<ArrowLeftOutlined />} onClick={onBack} className="task-detail-back-action">
          返回上一层
        </Button>
      )}
      meta={taskHeaderMeta}
      actions={detailActions}
    >
      {error && <Alert className="section-gap" type="error" showIcon message={error} />}
      <Spin spinning={loading}>
        {detail ? (
          <Space direction="vertical" size="large" className="full-width">
            {detail.errorMessage && detail.reviewStatus !== 'REVIEWING' && !activeJourney?.running && (
              <Alert type="error" showIcon message="任务执行失败" description={detail.errorMessage} />
            )}
            <Paper variant="outlined" sx={activeJourney?.running
              ? { border: 0, backgroundColor: 'transparent' }
              : { p: { xs: 1.25, md: 2 }, borderRadius: 1, backgroundColor: '#ffffff' }}>
              <Space direction="vertical" size="large" className="full-width">
                {qualityReviewContent}
                {detail.triggerType === 'GITLAB_PUSH_WEBHOOK' && (
                  <Collapse
                    className="task-push-gate-collapse"
                    items={[{
                      key: 'push-gate',
                      label: 'Push 审核',
                      children: <CodeQualityGateView gate={codeQualityGate} detail={detail} />
                    }]}
                  />
                )}
              </Space>
            </Paper>
          </Space>
        ) : !loading ? <Empty description="任务不存在" /> : null}
      </Spin>
      {detail && (
        <Drawer title="任务元信息" size="min(480px, 100vw)" open={taskDetailsOpen} onClose={() => setTaskDetailsOpen(false)}>
          <Descriptions column={1} size="small">
            <Descriptions.Item label="GitLab 项目 ID">{detail.gitProjectId}</Descriptions.Item>
            <Descriptions.Item label="模板">{detail.templateCode}</Descriptions.Item>
            <Descriptions.Item label="Profile">{detail.codeQualityProfileCode || '-'}</Descriptions.Item>
            <Descriptions.Item label="底层任务状态">{detail.status || '-'}</Descriptions.Item>
          </Descriptions>
          {taskDetailsOpen && <TaskRuleResult key={taskId} taskId={taskId} updatedAt={detail.updatedAt} />}
        </Drawer>
      )}
    </TaskWorkspaceShell>
  );
}


function SettingsCardHeader({ icon, title, description, tags, extra, compact = false }) {
  return (
    <div className={`settings-card-header${compact ? ' settings-card-header-compact' : ''}`}>
      <div className="settings-card-heading">
        {icon && <span className="settings-card-icon" aria-hidden="true">{icon}</span>}
        <div className="settings-card-title-copy">
          <Space wrap size={[8, 6]} className="settings-card-title-row">
            <Title level={compact ? 5 : 4} className="settings-card-title">{title}</Title>
            {tags && <Space wrap size={[4, 4]}>{tags}</Space>}
          </Space>
          {description && <Text type="secondary" className="settings-card-description">{description}</Text>}
        </div>
      </div>
      {extra && <div className="settings-card-extra">{extra}</div>}
    </div>
  );
}

function ProfileReviewInstructions({ value, onChange, disabled }) {
  const [editing, setEditing] = useState(false);
  const id = useId();
  return (
    <>
      <SettingsCardHeader title="审查重点" extra={
        <Button size="small" aria-controls={id} aria-expanded={editing} disabled={disabled}
          onClick={() => setEditing(!editing)}>{editing ? '完成编辑' : '编辑审查重点'}</Button>
      } />
      {editing ? <Input.TextArea id={id} aria-label="审查重点" className="review-profile-prompt-input"
        autoFocus value={value} onChange={event => onChange(event.target.value)} rows={20} disabled={disabled} />
        : <div id={id} className="review-profile-document">
          {value ? value.split(/\r?\n\s*\r?\n/).map((block, index) => {
            const [first, ...lines] = block.split(/\r?\n/);
            if (lines.length && ['审查原则：', '重点检查：'].includes(first)) {
              return <section key={index}><h5>{first.slice(0, -1)}</h5>
                {lines.map((line, i) => {
                  const topic = line.match(/^- ([^：]+：)(.*)$/);
                  return <p key={i}>{topic ? <>• <strong>{topic[1]}</strong>{topic[2]}</> : line}</p>;
                })}
              </section>;
            }
            return <p key={index}>{block}</p>;
          }) : <Text type="secondary">暂无审查重点</Text>}
        </div>}
    </>
  );
}

function AgentBudgetRow({ label, description, children }) {
  const id = useId();
  return (
    <div className="agent-budget-row">
      <span className="agent-budget-label" id={id}>{label}</span>
      {children(id, description ? `${id}-description` : undefined)}
      {description && <span id={`${id}-description`} className="agent-budget-description">{description}</span>}
    </div>
  );
}

function AgentBudgetField({
  field,
  value,
  defaultValue,
  limits,
  onChange
}) {
  const toDisplayValue = rawValue => (
    rawValue == null ? null : field.bytes ? bytesToKilobytes(rawValue) : rawValue
  );
  const displayDefault = toDisplayValue(defaultValue) ?? '-';
  const displayMinimum = toDisplayValue(limits.min);
  const displayMaximum = toDisplayValue(limits.max);
  const formatKilobytes = (number, { userTyping, input }) => {
    if (userTyping || number == null || number === '') return input;
    return String(Number(number));
  };

  return (
    <AgentBudgetRow
      label={field.label}
      description={`默认 ${displayDefault} · 范围 ${displayMinimum}–${displayMaximum} ${field.unit}`}
    >
      {(labelId, descriptionId) => (
        <InputNumber
          aria-labelledby={labelId}
          aria-describedby={descriptionId}
          className="agent-budget-input"
          value={toDisplayValue(value)}
          min={displayMinimum}
          max={displayMaximum}
          step={field.bytes ? 0.001 : 1}
          precision={field.bytes ? 3 : 0}
          formatter={field.bytes ? formatKilobytes : undefined}
          suffix={field.unit}
          controls={false}
          onChange={nextValue => onChange(
            field.key, nextValue != null && field.bytes ? kilobytesToBytes(nextValue) : nextValue
          )}
        />
      )}
    </AgentBudgetRow>
  );
}

function TemplateConfig() {
  const location = useLocation();
  const navigate = useNavigate();
  const activeSettingsSection = resolveSettingsSection(location.pathname);
  const [profiles, setProfiles] = useState([]);
  const [providers, setProviders] = useState([]);
  const [selectedReviewConnectionId, setSelectedReviewConnectionId] = useState(null);
  const [dirtyReviewConnectionId, setDirtyReviewConnectionId] = useState(null);
  const [dirtySettingsDraftTokens, setDirtySettingsDraftTokens] = useState(() => new Set());
  const [selectedProfileCode, setSelectedProfileCode] = useState(null);
  const [profileDraft, setProfileDraft] = useState(null);
  const [profileCreateOpen, setProfileCreateOpen] = useState(false);
  const [profileCreateDraft, setProfileCreateDraft] = useState({ profileCode: '', profileName: '' });
  const [profileCreateError, setProfileCreateError] = useState(null);
  const [profileCreating, setProfileCreating] = useState(false);
  const [aiSettings, setAiSettings] = useState(null);
  const [settingsDraft, setSettingsDraft] = useState(null);
  const [agentSettings, setAgentSettings] = useState(null);
  const [agentRuntimes, setAgentRuntimes] = useState([]);
  const [agentRuntimeDraft, setAgentRuntimeDraft] = useState(createAgentRuntimeDraft);
  const [agentSettingsDraft, setAgentSettingsDraft] = useState({
    ...normalizeAgentRuntimeDraft(null),
    budgets: normalizeAgentBudgets(null),
    groupedReview: normalizeGroupedReview(null)
  });
  const [agentSettingsSaving, setAgentSettingsSaving] = useState(false);
  const [agentSettingsTesting, setAgentSettingsTesting] = useState(false);
  const [agentSettingsTestResult, setAgentSettingsTestResult] = useState(null);
  const [connectionCreateModalOpen, setConnectionCreateModalOpen] = useState(false);
  const [reviewModelPresets, setReviewModelPresets] = useState([]);
  const [connectionCreateDraft, setConnectionCreateDraft] = useState(
    () => createReviewModelConnectionDraft(agentReviewConnection, [])
  );
  const [connectionCreateError, setConnectionCreateError] = useState(null);
  const [connectionCreating, setConnectionCreating] = useState(false);
  const [agentRuntimeDeleteTarget, setAgentRuntimeDeleteTarget] = useState(null);
  const [agentRuntimeDeleteConfirmation, setAgentRuntimeDeleteConfirmation] = useState('');
  const [agentRuntimeDeleteError, setAgentRuntimeDeleteError] = useState(null);
  const [agentRuntimeDeleting, setAgentRuntimeDeleting] = useState(false);
  const [loading, setLoading] = useState(false);
  const [settingsSaving, setSettingsSaving] = useState(false);
  const [profileSaving, setProfileSaving] = useState(false);
  const [error, setError] = useState(null);
  const [messageApi, contextHolder] = message.useMessage();
  const dirtySettingsRef = useRef(false);
  const loadSettingsRef = useRef(null);
  const currentSettingsUrlRef = useRef(`${location.pathname}${location.search}${location.hash}`);

  const markSettingsDraftDirty = useCallback(token => {
    setDirtySettingsDraftTokens(current => {
      const next = new Set(current);
      next.add(token);
      return next;
    });
  }, []);

  const clearSettingsDraftDirty = useCallback(token => {
    setDirtySettingsDraftTokens(current => {
      if (!current.has(token)) return current;
      const next = new Set(current);
      next.delete(token);
      return next;
    });
  }, []);

  const handleProjectCenterDirtyChange = useCallback(dirty => {
    if (dirty) markSettingsDraftDirty('project-target-configs:project-center');
    else clearSettingsDraftDirty('project-target-configs:project-center');
  }, [clearSettingsDraftDirty, markSettingsDraftDirty]);

  const load = async () => {
    setLoading(true);
    setError(null);
    try {
      const [settingsData, agentSettingsData, agentRuntimeData, profileData, providerData, agentPresetData] = await Promise.all([
        fetchApi('/api/code-quality-reviews/settings'),
        fetchApi('/api/code-quality-reviews/agent-settings'),
        fetchApi('/api/code-quality-agent-runtimes'),
        fetchApi('/api/code-quality-review-profiles'),
        fetchApi('/api/code-quality-review-providers'),
        fetchApi('/api/review-model-presets?reviewType=AGENT')
      ]);
      const profileItems = Array.isArray(profileData) ? profileData : (profileData.items || []);
      const providerItems = Array.isArray(providerData) ? providerData : (providerData.items || []);
      const runtimeItems = Array.isArray(agentRuntimeData) ? agentRuntimeData : (agentRuntimeData.items || []);
      const agentPresetItems = normalizeReviewModelPresets(agentPresetData, agentReviewConnection);
      const nextSelectedProfileCode = (
        selectedProfileCode && profileItems.some(profile => profile.profileCode === selectedProfileCode)
      )
        ? selectedProfileCode
        : profileItems[0]?.profileCode || null;
      setAiSettings(settingsData);
      setAgentSettings(agentSettingsData);
      setAgentRuntimes(runtimeItems);
      setAgentSettingsDraft({
        ...normalizeAgentRuntimeDraft(agentSettingsData),
        budgets: normalizeAgentBudgets(agentSettingsData),
        groupedReview: normalizeGroupedReview(agentSettingsData)
      });
      setAgentSettingsTestResult(agentSettingsData?.configurationTest || null);
      setAgentSettingsTesting(['QUEUED', 'RUNNING'].includes(agentSettingsData?.configurationTest?.status));
      setSettingsDraft({
        dingtalkNotificationEnabled: settingsData?.dingtalkNotificationEnabled ?? true
      });
      setProviders(providerItems);
      setReviewModelPresets(agentPresetItems);
      setConnectionCreateDraft(createReviewModelConnectionDraft(
        agentReviewConnection,
        agentPresetItems
      ));
      setDirtyReviewConnectionId(null);
      setDirtySettingsDraftTokens(new Set());
      setProfiles(profileItems);
      setSelectedProfileCode(nextSelectedProfileCode);
      setProfileDraft(profileItems.find(item => item.profileCode === nextSelectedProfileCode) || profileItems[0] || null);
    } catch (err) {
      setError(err.message);
    } finally {
      setLoading(false);
    }
  };

  loadSettingsRef.current = load;
  currentSettingsUrlRef.current = `${location.pathname}${location.search}${location.hash}`;
  const currentSettingsSectionKey = activeSettingsSection?.contentKey || activeSettingsSection?.key;
  const isAiReviewSettingsSection = activeSettingsSection?.key === 'ai-review-settings';
  dirtySettingsRef.current = settingsSectionHasDirtyDraft(
    dirtySettingsDraftTokens,
    currentSettingsSectionKey,
    dirtyReviewConnectionId
  );

  const discardCurrentSettingsDrafts = useCallback(async () => {
    dirtySettingsRef.current = false;
    setDirtyReviewConnectionId(null);
    setDirtySettingsDraftTokens(new Set());
    setProfileCreateOpen(false);
    setConnectionCreateModalOpen(false);
    setConnectionCreateDraft(createReviewModelConnectionDraft(
      agentReviewConnection,
      reviewModelPresets
    ));
    setConnectionCreateError(null);
    setAgentRuntimeDeleteTarget(null);
    setAgentRuntimeDeleteConfirmation('');
    setAgentRuntimeDeleteError(null);
    await loadSettingsRef.current?.();
  }, [reviewModelPresets]);

  useEffect(() => registerSettingsNavigationGuard({
    isDirty: () => dirtySettingsRef.current,
    shouldConfirmNavigation: () => !isAiReviewSettingsSection,
    currentUrl: () => currentSettingsUrlRef.current,
    discard: discardCurrentSettingsDrafts,
    requestNavigation: next => {
      if (isAiReviewSettingsSection) {
        if (!dirtySettingsRef.current) {
          next();
          return;
        }
        void discardCurrentSettingsDrafts().then(next);
        return;
      }
      if (!dirtySettingsRef.current) {
        next();
        return;
      }
      const focusTarget = document.activeElement;
      Modal.confirm({
        title: '放弃当前设置模块的未保存修改？',
        content: '离开后将恢复最近一次服务端配置，未保存字段和 Key 草稿不会保留。',
        okText: '放弃并离开',
        cancelText: '继续编辑',
        okButtonProps: { danger: true },
        onOk: async () => {
          await discardCurrentSettingsDrafts();
          next();
        },
        onCancel: () => window.setTimeout(() => focusTarget?.focus?.(), 0)
      });
    }
  }), [discardCurrentSettingsDrafts, isAiReviewSettingsSection]);

  useEffect(() => {
    const onBeforeUnload = event => {
      if (isAiReviewSettingsSection || !dirtySettingsRef.current) return;
      event.preventDefault();
      event.returnValue = '';
    };
    window.addEventListener('beforeunload', onBeforeUnload);
    return () => window.removeEventListener('beforeunload', onBeforeUnload);
  }, [isAiReviewSettingsSection]);

  useEffect(() => {
    load();
  }, []);

  useEffect(() => {
    const requestId = agentSettingsTestResult?.requestId;
    const initialStatus = agentSettingsTestResult?.status;
    if (!requestId || !['QUEUED', 'RUNNING'].includes(initialStatus)) return undefined;

    let cancelled = false;
    let timer = null;
    const deadline = Date.now() + agentConfigurationTestPollTimeoutMs;
    const poll = async () => {
      if (cancelled) return;
      if (Date.now() >= deadline) {
        setAgentSettingsTesting(false);
        setAgentSettingsTestResult(current => ({
          ...(current || {}),
          status: 'POLL_TIMEOUT',
          message: '等待配置测试结果超时，请稍后刷新设置页查看最终状态。'
        }));
        return;
      }
      try {
        const runtimeCode = agentSettingsTestResult?.runtimeCode;
        const response = await fetchApi(runtimeCode
          ? '/api/code-quality-agent-runtimes'
          : '/api/code-quality-reviews/agent-settings');
        if (cancelled) return;
        const runtimeItems = runtimeCode
          ? (Array.isArray(response) ? response : (response.items || []))
          : null;
        const nextTest = runtimeCode
          ? runtimeItems.find(item => item.runtimeCode === runtimeCode)?.configurationTest || null
          : response?.configurationTest || null;
        if (runtimeItems) setAgentRuntimes(runtimeItems);
        else setAgentSettings(response);
        setAgentSettingsTestResult(nextTest);
        if (['QUEUED', 'RUNNING'].includes(nextTest?.status)) {
          timer = window.setTimeout(poll, 2000);
          return;
        }
        setAgentSettingsTesting(false);
        if (nextTest?.status === 'SUCCESS') {
          messageApi.success('Agent 配置测试成功');
        } else {
          messageApi.error(nextTest?.message || 'Agent 配置测试失败');
        }
      } catch (err) {
        if (cancelled) return;
        setAgentSettingsTesting(false);
        setAgentSettingsTestResult(current => ({
          ...(current || {}),
          status: 'POLL_FAILED',
          message: err.message
        }));
        messageApi.error(err.message);
      }
    };

    timer = window.setTimeout(poll, 1500);
    return () => {
      cancelled = true;
      if (timer) window.clearTimeout(timer);
    };
  }, [agentSettingsTestResult?.requestId]);

  const commitSettingsChange = async (field, value, successText) => {
    if (!settingsDraft || settingsSaving) return;
    setSettingsSaving(true);
    try {
      const settings = await fetchApi('/api/code-quality-reviews/settings', {
        method: 'PUT',
        body: JSON.stringify({ [field]: value })
      });
      setAiSettings(current => ({
        ...settings,
        autoFixAvailable: settings?.autoFixAvailable ?? current?.autoFixAvailable,
        autoFixEnabled: settings?.autoFixEnabled ?? current?.autoFixEnabled
      }));
      setSettingsDraft({
        dingtalkNotificationEnabled: settings?.dingtalkNotificationEnabled ?? true
      });
      messageApi.success(successText);
    } catch (err) {
      messageApi.error(err.message);
    } finally {
      setSettingsSaving(false);
    }
  };

  const saveAutoFixSetting = async enabled => {
    if (settingsSaving || aiSettings?.autoFixAvailable !== true) return;
    setSettingsSaving(true);
    try {
      const settings = await fetchApi('/api/code-quality-reviews/auto-fix-settings', {
        method: 'PUT',
        body: JSON.stringify({ enabled })
      });
      setAiSettings(current => ({ ...current, autoFixEnabled: settings?.autoFixEnabled === true }));
      messageApi.success('自动修复设置已保存');
    } catch (err) {
      messageApi.error(err.message);
    } finally {
      setSettingsSaving(false);
    }
  };

  const saveAgentRuntimeSelection = async () => {
    if (agentSettingsSaving || dirtyReviewConnectionId) return null;
    const runtimeType = agentSettingsDraft.selectedRuntime;
    const persistedRuntime = selectedRuntimeSettings(agentSettings, runtimeType);
    if (agentSettingsDraft.enabled && !persistedRuntime?.apiKeyConfigured) {
      setSelectedReviewConnectionId(`AGENT:${runtimeType}`);
      messageApi.warning('请先在连接详情中保存当前 Agent Runtime 的独立 Key');
      return null;
    }
    if (runtimeType === customAgentRuntime && !persistedRuntime?.configurationComplete) {
      setSelectedReviewConnectionId(`AGENT:${runtimeType}`);
      messageApi.warning('请先补齐并保存自定义 Agent Runtime 配置');
      return null;
    }
    if (
      agentSettingsDraft.enabled
      && runtimeType === customAgentRuntime
      && !persistedRuntime?.workerSupported
    ) {
      setSelectedReviewConnectionId(`AGENT:${runtimeType}`);
      messageApi.warning('当前没有支持 OpenAI Responses 的在线 Worker');
      return null;
    }
    setAgentSettingsSaving(true);
    try {
      const settings = await fetchApi('/api/code-quality-reviews/agent-settings', {
        method: 'PUT',
        body: JSON.stringify({
          enabled: Boolean(agentSettingsDraft.enabled),
          selectedRuntime: runtimeType
        })
      });
      setAgentSettings(settings);
      setAgentSettingsDraft(current => ({
        ...normalizeAgentRuntimeDraft(settings),
        budgets: current.budgets
      }));
      setAgentSettingsTestResult(settings?.configurationTest || null);
      clearSettingsDraftDirty('review-model-settings:runtime-selection');
      messageApi.success('Agent Review 运行配置已保存');
      return settings;
    } catch (err) {
      messageApi.error(err.message);
      return null;
    } finally {
      setAgentSettingsSaving(false);
    }
  };

  const validateAgentRuntimeDetail = runtimeType => {
    if (runtimeType === defaultAgentRuntime) {
      const hasKey = Boolean(
        String(agentSettingsDraft.apiKey || '').trim()
        || agentSettings?.defaultRuntime?.apiKeyConfigured
      );
      return hasKey ? null : '请填写 Agent 专用 DeepSeek API Key';
    }
    const settingsForValidation = {
      ...agentSettings,
      customRuntime: {
        ...(agentSettings?.customRuntime || {}),
        apiKeyConfigured: Boolean(
          String(agentSettingsDraft.customRuntime?.apiKey || '').trim()
          || agentSettings?.customRuntime?.apiKeyConfigured
        )
      }
    };
    return validateAgentRuntimeDraft({
      ...agentSettingsDraft,
      enabled: true,
      selectedRuntime: customAgentRuntime
    }, settingsForValidation);
  };

  const saveAgentRuntimeDetail = async (runtimeType, { showSuccess = true } = {}) => {
    if (agentSettingsSaving) return null;
    const runtimeError = validateAgentRuntimeDetail(runtimeType);
    if (runtimeError) {
      messageApi.error(runtimeError);
      return null;
    }
    const body = {};
    if (runtimeType === customAgentRuntime) {
      const custom = agentSettingsDraft.customRuntime || {};
      body.customRuntime = {
        displayName: String(custom.displayName || '').trim(),
        baseUrl: String(custom.baseUrl || '').trim(),
        model: String(custom.model || '').trim(),
        reasoningEffort: custom.reasoningEffort || 'high',
        tlsVerify: custom.tlsVerify !== false
      };
      const apiKey = String(custom.apiKey || '').trim();
      if (apiKey) body.customRuntime.apiKey = apiKey;
    } else {
      const apiKey = String(agentSettingsDraft.apiKey || '').trim();
      if (apiKey) body.apiKey = apiKey;
    }
    setAgentSettingsSaving(true);
    try {
      const settings = await fetchApi('/api/code-quality-reviews/agent-settings', {
        method: 'PUT',
        body: JSON.stringify(body)
      });
      setAgentSettings(settings);
      setAgentSettingsDraft(current => {
        const normalized = normalizeAgentRuntimeDraft(settings);
        return {
          ...current,
          enabled: settings?.enabled ?? current.enabled,
          apiKey: runtimeType === defaultAgentRuntime ? '' : current.apiKey,
          customRuntime: runtimeType === customAgentRuntime
            ? normalized.customRuntime
            : current.customRuntime,
          budgets: current.budgets
        };
      });
      setAgentSettingsTestResult(settings?.configurationTest || null);
      setDirtyReviewConnectionId(current => (
        current === `AGENT:${runtimeType}` ? null : current
      ));
      if (showSuccess) messageApi.success('Agent Runtime 配置已保存');
      return settings;
    } catch (err) {
      messageApi.error(err.message);
      return null;
    } finally {
      setAgentSettingsSaving(false);
    }
  };

  const clearAgentRuntimeKey = async runtimeType => {
    if (agentSettingsSaving) return;
    const body = runtimeType === customAgentRuntime
      ? { customRuntime: { clearApiKey: true } }
      : { clearApiKey: true };
    setAgentSettingsSaving(true);
    try {
      const settings = await fetchApi('/api/code-quality-reviews/agent-settings', {
        method: 'PUT',
        body: JSON.stringify(body)
      });
      setAgentSettings(settings);
      setAgentSettingsDraft(current => ({
        ...current,
        enabled: settings?.enabled ?? current.enabled,
        apiKey: runtimeType === defaultAgentRuntime ? '' : current.apiKey,
        customRuntime: runtimeType === customAgentRuntime
          ? normalizeAgentRuntimeDraft(settings).customRuntime
          : current.customRuntime,
        budgets: current.budgets
      }));
      setAgentSettingsTestResult(settings?.configurationTest || null);
      setDirtyReviewConnectionId(current => (
        current === `AGENT:${runtimeType}` ? null : current
      ));
      messageApi.success('Agent Runtime Key 已清除');
    } catch (err) {
      messageApi.error(err.message);
    } finally {
      setAgentSettingsSaving(false);
    }
  };

  const saveAgentBudgets = async () => {
    if (agentSettingsSaving) return;
    if (agentBudgetError) {
      messageApi.error(agentBudgetError);
      return;
    }
    setAgentSettingsSaving(true);
    try {
      const settings = await fetchApi('/api/code-quality-reviews/agent-settings', {
        method: 'PUT',
        body: JSON.stringify(unifiedAgentBudget
          ? { groupedReview }
          : { budgets: agentSettingsDraft.budgets })
      });
      setAgentSettings(settings);
      setAgentSettingsDraft(current => ({
        ...current,
        budgets: normalizeAgentBudgets(settings),
        groupedReview: normalizeGroupedReview(settings)
      }));
      clearSettingsDraftDirty('agent-budget-settings:budgets');
      messageApi.success('Agent 执行预算已保存');
    } catch (err) {
      messageApi.error(err.message);
    } finally {
      setAgentSettingsSaving(false);
    }
  };

  const resetAgentBudgets = async () => {
    if (agentSettingsSaving) return;
    setAgentSettingsSaving(true);
    try {
      const settings = await fetchApi('/api/code-quality-reviews/agent-settings', {
        method: 'PUT',
        body: JSON.stringify(unifiedAgentBudget
          ? { resetGroupedReview: true }
          : { resetBudgets: true })
      });
      setAgentSettings(settings);
      setAgentSettingsDraft(current => ({
        ...current,
        budgets: normalizeAgentBudgets(settings),
        groupedReview: normalizeGroupedReview(settings)
      }));
      clearSettingsDraftDirty('agent-budget-settings:budgets');
      messageApi.success('Agent Review 运行参数已恢复默认');
    } catch (err) {
      messageApi.error(err.message);
    } finally {
      setAgentSettingsSaving(false);
    }
  };

  const updateAgentBudget = (field, value) => {
    setAgentSettingsDraft(current => ({
      ...current,
      budgets: {
        ...current.budgets,
        [field]: value
      }
    }));
    markSettingsDraftDirty('agent-budget-settings:budgets');
  };

  const updateGroupedReview = (field, value) => {
    setAgentSettingsDraft(current => ({
      ...current,
      groupedReview: { ...current.groupedReview, [field]: value }
    }));
    markSettingsDraftDirty('agent-budget-settings:budgets');
  };

  const testAgentSettings = async runtimeType => {
    if (agentSettingsTesting || agentSettingsSaving) return;
    if (agentSettings?.selectedRuntime !== runtimeType) {
      messageApi.warning('请先在 Agent Review 运行配置中保存该 Runtime 为当前连接');
      return;
    }
    const savedSettings = await saveAgentRuntimeDetail(runtimeType, { showSuccess: false });
    if (!savedSettings) return;
    const selectedRuntime = selectedRuntimeSettings(
      savedSettings,
      savedSettings?.selectedRuntime
    );
    if (!savedSettings?.enabled || !selectedRuntime?.apiKeyConfigured) {
      messageApi.warning('请先保存并启用 Agent Review 配置');
      return;
    }
    if (savedSettings?.selectedRuntime === customAgentRuntime && !selectedRuntime?.configurationComplete) {
      messageApi.warning('自定义 Agent 配置不完整或 Base URL 未通过安全校验');
      return;
    }
    if (savedSettings?.selectedRuntime === customAgentRuntime && !selectedRuntime?.workerSupported) {
      messageApi.warning('当前没有支持 OpenAI Responses 的在线 Worker');
      return;
    }
    if (savedSettings?.workerStatus !== 'ONLINE') {
      messageApi.warning('Agent Worker 当前离线，无法执行配置测试');
      return;
    }
    setAgentSettingsTesting(true);
    setAgentSettingsTestResult(null);
    try {
      const result = await fetchApi('/api/code-quality-reviews/agent-settings/test', { method: 'POST' });
      setAgentSettingsTestResult(result);
      setAgentSettings(current => current ? { ...current, configurationTest: result } : current);
      if (['QUEUED', 'RUNNING'].includes(result?.status)) {
        messageApi.info('Agent 配置测试已提交，正在等待 Worker 完成');
      } else {
        setAgentSettingsTesting(false);
      }
    } catch (err) {
      setAgentSettingsTesting(false);
      setAgentSettingsTestResult({ status: 'FAILED', message: err.message });
      messageApi.error(err.message);
    }
  };

  const selectProfile = (profileCode) => {
    if (dirtySettingsDraftTokens.has('profile-settings:profile')) {
      messageApi.warning('请先保存当前 Profile 的修改，再切换 Profile');
      return;
    }
    setSelectedProfileCode(profileCode);
    setProfileDraft(profiles.find(profile => profile.profileCode === profileCode) || null);
  };

  const updateProfileDraft = (field, value) => {
    setProfileDraft(current => current ? { ...current, [field]: value } : current);
    markSettingsDraftDirty('profile-settings:profile');
  };

  const saveProfilePrompt = async () => {
    if (!profileDraft) return;
    setProfileSaving(true);
    try {
      const updated = await fetchApi(`/api/code-quality-review-profiles/${profileDraft.profileCode}`, {
        method: 'PUT',
        body: JSON.stringify({
          profileName: profileDraft.profileName,
          providerCode: profileDraft.providerCode || null,
          reviewInstructions: profileDraft.reviewInstructions,
          model: profileDraft.model
        })
      });
      setProfiles(current => current.map(item => item.profileCode === updated.profileCode ? updated : item));
      setProfileDraft(updated);
      clearSettingsDraftDirty('profile-settings:profile');
      messageApi.success('AI Review 配置已保存');
    } catch (err) {
      messageApi.error(err.message);
    } finally {
      setProfileSaving(false);
    }
  };

  const openCreateProfile = () => {
    if (dirtySettingsDraftTokens.has('profile-settings:profile')) {
      messageApi.warning('请先保存当前 Profile 的修改，再复制');
      return;
    }
    setProfileCreateDraft({ profileCode: '', profileName: '' });
    setProfileCreateError(null);
    setProfileCreateOpen(true);
  };

  const createProfile = async () => {
    const profileCode = profileCreateDraft.profileCode.trim();
    const profileName = profileCreateDraft.profileName.trim();
    if (!/^[A-Za-z][A-Za-z0-9_-]{0,63}$/.test(profileCode) || !profileName) {
      setProfileCreateError('请填写名称；编码须以字母开头，仅含字母、数字、短横线或下划线，最多 64 字符');
      return;
    }
    setProfileCreating(true);
    setProfileCreateError(null);
    try {
      const created = await fetchApi('/api/code-quality-review-profiles', {
        method: 'POST',
        body: JSON.stringify({ sourceProfileCode: profileDraft.profileCode, profileCode, profileName })
      });
      setProfiles(current => [...current, created]);
      setSelectedProfileCode(created.profileCode);
      setProfileDraft(created);
      setProfileCreateOpen(false);
      messageApi.success('Profile 已创建，可编辑指令并在项目配置中选择');
    } catch (err) {
      setProfileCreateError(err.message);
    } finally {
      setProfileCreating(false);
    }
  };

  const resetProfilePrompt = async () => {
    if (!profileDraft) return;
    const profileCode = selectedProfileCode || profileDraft.profileCode;
    setProfileSaving(true);
    try {
      const updated = await fetchApi(`/api/code-quality-review-profiles/${profileCode}/reset-default-prompt`, {
        method: 'POST'
      });
      setProfiles(current => current.map(item => item.profileCode === updated.profileCode ? updated : item));
      setSelectedProfileCode(updated.profileCode);
      setProfileDraft(updated);
      clearSettingsDraftDirty('profile-settings:profile');
      messageApi.success(`${updated.profileName || updated.profileCode} 已恢复默认 Prompt`);
    } catch (err) {
      messageApi.error(err.message);
    } finally {
      setProfileSaving(false);
    }
  };

  const profileOptions = profiles.map(profile => ({
    label: `${profileLabel(profile)} (${profile.profileCode})`,
    value: profile.profileCode
  }));
  const providerOptions = providers.map(provider => ({
    label: provider.providerName || sourceLabel(provider.providerCode),
    value: provider.providerCode
  }));
  const profileProviderOptions = [{ label: '使用全局 Provider', value: '' }, ...providerOptions];
  const reviewConnectionRows = useMemo(
    () => buildReviewModelConnectionCatalog({
      agentSettings,
      agentRuntimes
    }),
    [agentSettings, agentRuntimes]
  );
  const activeReviewConnection = reviewConnectionRows.find(
    item => item.id === selectedReviewConnectionId
  ) || null;
  const hasUnsavedConnectionChanges = Boolean(dirtyReviewConnectionId)
    && dirtyReviewConnectionId === selectedReviewConnectionId;

  useEffect(() => {
    if (!agentSettings || !aiSettings) return;
    const nextSelection = resolveReviewModelConnectionSelection(
      reviewConnectionRows,
      selectedReviewConnectionId
    );
    if (nextSelection !== selectedReviewConnectionId) {
      setSelectedReviewConnectionId(nextSelection);
    }
  }, [agentSettings, aiSettings, reviewConnectionRows, selectedReviewConnectionId]);

  useEffect(() => {
    if (!selectedReviewConnectionId?.startsWith('AGENT:')) return;
    if (dirtyReviewConnectionId === selectedReviewConnectionId) return;
    const runtimeCode = selectedReviewConnectionId.slice('AGENT:'.length);
    const runtime = agentRuntimes.find(item => item.runtimeCode === runtimeCode) || null;
    setAgentRuntimeDraft(createAgentRuntimeDraft(runtime));
    setAgentSettingsTestResult(runtime?.configurationTest || null);
  }, [agentRuntimes, dirtyReviewConnectionId, selectedReviewConnectionId]);

  const restoreReviewConnectionDraft = connectionId => {
    if (connectionId?.startsWith('AGENT:')) {
      const runtimeCode = connectionId.slice('AGENT:'.length);
      setAgentRuntimeDraft(createAgentRuntimeDraft(
        agentRuntimes.find(item => item.runtimeCode === runtimeCode)
      ));
    }
  };

  const selectReviewConnection = connectionId => {
    if (!connectionId || connectionId === selectedReviewConnectionId) return;
    if (hasUnsavedConnectionChanges) {
      Modal.confirm({
        title: '放弃未保存的连接修改？',
        content: '切换后将恢复当前连接最近一次服务端配置，未保存的字段和 Key 草稿不会保留。',
        okText: '放弃并切换',
        cancelText: '继续编辑',
        okButtonProps: { danger: true },
        onOk: () => {
          restoreReviewConnectionDraft(selectedReviewConnectionId);
          setDirtyReviewConnectionId(null);
          setSelectedReviewConnectionId(connectionId);
        }
      });
      return;
    }
    setSelectedReviewConnectionId(connectionId);
  };

  const runAfterDiscardingConnectionDraft = action => {
    if (!hasUnsavedConnectionChanges) {
      action();
      return;
    }
    Modal.confirm({
      title: '放弃未保存的连接修改？',
      content: '继续后将恢复当前连接最近一次服务端配置，未保存的字段和 Key 草稿不会保留。',
      okText: '放弃并继续',
      cancelText: '继续编辑',
      okButtonProps: { danger: true },
      onOk: () => {
        restoreReviewConnectionDraft(selectedReviewConnectionId);
        setDirtyReviewConnectionId(null);
        action();
      }
    });
  };

  const closeCreateConnectionModal = () => {
    if (connectionCreating) return;
    setConnectionCreateModalOpen(false);
    setConnectionCreateDraft(createReviewModelConnectionDraft(
      agentReviewConnection,
      reviewModelPresets
    ));
    setConnectionCreateError(null);
    clearSettingsDraftDirty('review-model-settings:connection-create');
  };

  const openCreateConnectionModal = () => {
    runAfterDiscardingConnectionDraft(() => {
      setConnectionCreateDraft(createReviewModelConnectionDraft(
        agentReviewConnection,
        reviewModelPresets
      ));
      setConnectionCreateError(null);
      clearSettingsDraftDirty('review-model-settings:connection-create');
      setConnectionCreateModalOpen(true);
    });
  };

  const updateConnectionCreateDraft = (field, value) => {
    setConnectionCreateDraft(current => ({ ...current, [field]: value }));
    setConnectionCreateError(null);
    markSettingsDraftDirty('review-model-settings:connection-create');
  };

  const selectConnectionCreatePreset = presetCode => {
    setConnectionCreateDraft(current => applyReviewModelPreset(
      current,
      reviewModelPresets,
      presetCode
    ));
    setConnectionCreateError(null);
    markSettingsDraftDirty('review-model-settings:connection-create');
  };

  const selectConnectionCreateProtocol = protocol => {
    const preset = presetForDraft(
      reviewModelPresets,
      connectionCreateDraft
    );
    setConnectionCreateDraft(current => applyReviewModelVariant(current, preset, protocol));
    setConnectionCreateError(null);
    markSettingsDraftDirty('review-model-settings:connection-create');
  };

  const createReviewConnection = async () => {
    const validationError = validateReviewModelConnectionDraft(
      connectionCreateDraft,
      reviewModelPresets
    );
    if (validationError) {
      setConnectionCreateError(validationError);
      return;
    }
    setConnectionCreating(true);
    setConnectionCreateError(null);
    try {
      const draft = buildReviewModelConnectionRequest(connectionCreateDraft);
      const created = await fetchApi('/api/review-model-connections', {
        method: 'POST',
        body: JSON.stringify(draft)
      });
      let runtimeItems;
      try {
        const refreshed = await fetchApi('/api/code-quality-agent-runtimes');
        runtimeItems = Array.isArray(refreshed) ? refreshed : (refreshed.items || []);
      } catch {
        runtimeItems = [
          ...agentRuntimes.filter(item => item.runtimeCode !== created.runtimeCode),
          created
        ];
        messageApi.warning('Runtime 已创建，但目录刷新失败；当前页面已使用创建响应更新');
      }
      setAgentRuntimes(runtimeItems);
      setSelectedReviewConnectionId(`AGENT:${created.runtimeCode}`);
      setAgentRuntimeDraft(createAgentRuntimeDraft(created));
      setAgentSettingsTestResult(created.configurationTest || null);
      messageApi.success(`${created.displayName || created.runtimeCode} 已创建；当前连接和配置测试未改变`);
      setDirtyReviewConnectionId(null);
      setConnectionCreateModalOpen(false);
      setConnectionCreateDraft(createReviewModelConnectionDraft(
        agentReviewConnection,
        reviewModelPresets
      ));
      clearSettingsDraftDirty('review-model-settings:connection-create');
    } catch (err) {
      setConnectionCreateError(err.message);
    } finally {
      setConnectionCreating(false);
    }
  };

  const refreshAgentRuntimeCatalog = async () => {
    const refreshed = await fetchApi('/api/code-quality-agent-runtimes');
    const runtimeItems = Array.isArray(refreshed) ? refreshed : (refreshed.items || []);
    setAgentRuntimes(runtimeItems);
    return runtimeItems;
  };

  const updateDynamicAgentRuntimeDraft = (field, value) => {
    setAgentRuntimeDraft(current => ({ ...current, [field]: value }));
    setAgentSettingsTestResult(null);
    setDirtyReviewConnectionId(selectedReviewConnectionId);
  };

  const saveDynamicAgentRuntimeDetail = async runtime => {
    if (!runtime || agentSettingsSaving) return;
    const validationError = runtime.builtIn
      ? (!String(agentRuntimeDraft.apiKey || '').trim() && !runtime.apiKeyConfigured
        ? '请填写 Agent Runtime API Key'
        : null)
      : validateDynamicAgentRuntimeDraft(agentRuntimeDraft, {
        apiKeyConfigured: runtime.apiKeyConfigured
      });
    if (validationError) {
      messageApi.error(validationError);
      return;
    }
    setAgentSettingsSaving(true);
    try {
      const body = runtime.builtIn
        ? {
          enabled: true,
          ...(String(agentRuntimeDraft.apiKey || '').trim()
            ? { apiKey: String(agentRuntimeDraft.apiKey).trim() }
            : {})
        }
        : buildUpdateAgentRuntimeRequest(agentRuntimeDraft);
      const updated = await fetchApi(`/api/code-quality-agent-runtimes/${runtime.runtimeCode}`, {
        method: 'PUT',
        body: JSON.stringify(body)
      });
      const runtimeItems = await refreshAgentRuntimeCatalog();
      setAgentRuntimeDraft(createAgentRuntimeDraft(
        runtimeItems.find(item => item.runtimeCode === runtime.runtimeCode) || updated
      ));
      setDirtyReviewConnectionId(null);
      messageApi.success('Agent Runtime 连接已保存');
    } catch (err) {
      messageApi.error(err.message);
    } finally {
      setAgentSettingsSaving(false);
    }
  };

  const clearDynamicAgentRuntimeKey = async runtime => {
    if (!runtime?.apiKeyConfigured || agentSettingsSaving) return;
    setAgentSettingsSaving(true);
    try {
      const updated = await fetchApi(`/api/code-quality-agent-runtimes/${runtime.runtimeCode}`, {
        method: 'PUT',
        body: JSON.stringify({ clearApiKey: true })
      });
      const runtimeItems = await refreshAgentRuntimeCatalog();
      setAgentRuntimeDraft(createAgentRuntimeDraft(
        runtimeItems.find(item => item.runtimeCode === runtime.runtimeCode) || updated
      ));
      setDirtyReviewConnectionId(null);
      messageApi.success('Agent Runtime Key 已清除');
    } catch (err) {
      messageApi.error(err.message);
    } finally {
      setAgentSettingsSaving(false);
    }
  };

  const testDynamicAgentRuntime = async runtime => {
    if (!runtime || agentSettingsTesting || agentSettingsSaving) return;
    const validationError = runtime.builtIn
      ? (!String(agentRuntimeDraft.apiKey || '').trim() && !runtime.apiKeyConfigured
        ? '请填写 Agent Runtime API Key'
        : null)
      : validateDynamicAgentRuntimeDraft(agentRuntimeDraft, {
        apiKeyConfigured: runtime.apiKeyConfigured
      });
    if (validationError) {
      messageApi.error(validationError);
      return;
    }
    setAgentSettingsTesting(true);
    try {
      const result = await fetchApi(`/api/code-quality-agent-runtimes/${runtime.runtimeCode}/test`, {
        method: 'POST',
        body: JSON.stringify(runtime.builtIn
          ? (String(agentRuntimeDraft.apiKey || '').trim()
            ? { apiKey: String(agentRuntimeDraft.apiKey).trim() }
            : {})
          : buildTestAgentRuntimeRequest(agentRuntimeDraft))
      });
      setAgentSettingsTestResult(result);
      setAgentRuntimes(current => current.map(item => (
        item.runtimeCode === runtime.runtimeCode
          ? { ...item, configurationTest: result }
          : item
      )));
      messageApi.info('当前表单配置已进入测试队列，不会保存连接');
    } catch (err) {
      setAgentSettingsTesting(false);
      setAgentSettingsTestResult({
        runtimeCode: runtime.runtimeCode,
        status: 'FAILED',
        message: err.message
      });
      messageApi.error(err.message);
    }
  };

  const setCurrentDynamicAgentRuntime = async runtime => {
    if (!runtime || runtime.selected || agentSettingsSaving || dirtyReviewConnectionId) return;
    setAgentSettingsSaving(true);
    try {
      await fetchApi(`/api/code-quality-agent-runtimes/${runtime.runtimeCode}/set-current`, {
        method: 'POST'
      });
      const [, settings] = await Promise.all([
        refreshAgentRuntimeCatalog(),
        fetchApi('/api/code-quality-reviews/agent-settings')
      ]);
      setAgentSettings(settings);
      setAgentSettingsDraft(current => ({
        ...current,
        enabled: settings?.enabled ?? current.enabled
      }));
      messageApi.success(`${runtime.displayName || runtime.runtimeCode} 已设为 Agent 当前连接`);
    } catch (err) {
      messageApi.error(err.message);
    } finally {
      setAgentSettingsSaving(false);
    }
  };

  const updateAgentReviewEnabled = async enabled => {
    if (agentSettingsSaving || dirtyReviewConnectionId) return;
    setAgentSettingsSaving(true);
    try {
      const settings = await fetchApi('/api/code-quality-reviews/agent-settings', {
        method: 'PUT',
        body: JSON.stringify({ enabled: Boolean(enabled) })
      });
      setAgentSettings(settings);
      setAgentSettingsDraft(current => ({ ...current, enabled: settings?.enabled ?? current.enabled }));
      messageApi.success(`Agent Review 已${settings?.enabled ? '启用' : '停用'}`);
    } catch (err) {
      messageApi.error(err.message);
    } finally {
      setAgentSettingsSaving(false);
    }
  };

  const requestDeleteAgentRuntime = (runtime, event) => {
    event?.stopPropagation?.();
    const availability = agentRuntimeDeleteAvailability(runtime);
    if (!availability.visible || availability.disabled) return;
    runAfterDiscardingConnectionDraft(() => {
      setAgentRuntimeDeleteTarget(runtime);
      setAgentRuntimeDeleteConfirmation('');
      setAgentRuntimeDeleteError(null);
    });
  };

  const deleteCustomAgentRuntime = async () => {
    if (!agentRuntimeDeleteTarget || !matchesAgentRuntimeDeleteConfirmation(
      agentRuntimeDeleteTarget.runtimeCode,
      agentRuntimeDeleteConfirmation
    )) return;
    setAgentRuntimeDeleting(true);
    setAgentRuntimeDeleteError(null);
    try {
      await fetchApi(`/api/code-quality-agent-runtimes/${agentRuntimeDeleteTarget.runtimeCode}`, {
        method: 'DELETE'
      });
      const runtimeItems = await refreshAgentRuntimeCatalog();
      const nextRows = buildReviewModelConnectionCatalog({
        agentRuntimes: runtimeItems
      });
      const nextSelection = resolveReviewModelConnectionSelection(nextRows, null);
      setSelectedReviewConnectionId(nextSelection);
      setDirtyReviewConnectionId(null);
      messageApi.success(`${agentRuntimeDeleteTarget.runtimeCode} 已永久删除`);
      setAgentRuntimeDeleteTarget(null);
      setAgentRuntimeDeleteConfirmation('');
    } catch (err) {
      setAgentRuntimeDeleteError(err.message);
    } finally {
      setAgentRuntimeDeleting(false);
    }
  };

  const updateAgentDefaultKeyDraft = value => {
    setAgentSettingsDraft(current => ({ ...current, apiKey: value }));
    setDirtyReviewConnectionId(selectedReviewConnectionId);
  };

  const updateAgentCustomRuntimeDraft = (field, value) => {
    setAgentSettingsDraft(current => ({
      ...current,
      customRuntime: { ...current.customRuntime, [field]: value }
    }));
    setDirtyReviewConnectionId(selectedReviewConnectionId);
  };

  const agentTestStatus = String(agentSettingsTestResult?.status || 'NOT_RUN').toUpperCase();
  const agentTestPending = ['QUEUED', 'RUNNING'].includes(agentTestStatus);
  const agentTestAlertType = agentTestPending
    ? 'info'
    : agentTestStatus === 'POLL_TIMEOUT'
      ? 'warning'
      : 'error';
  const agentTestMessage = agentTestPending
    ? 'Agent 配置测试进行中'
    : 'Agent 配置不可用';
  const currentAgentRuntime = agentRuntimes.find(item => item.selected) || null;
  const unifiedAgentBudget = ['OPENAI_CHAT_COMPLETIONS', 'OPENAI_RESPONSES'].includes(currentAgentRuntime?.protocol);
  const agentSaveRequiresEncryption = Boolean(
    agentSettingsDraft.enabled
    || String(agentRuntimeDraft.apiKey || '').trim()
  );
  const currentAgentBudgetLimits = agentBudgetLimits(agentSettings);
  const groupedReview = agentSettingsDraft.groupedReview;
  const agentBudgetError = unifiedAgentBudget
    ? validateGroupedReview(groupedReview)
    : validateAgentBudgets(agentSettingsDraft.budgets, agentSettings);
  const agentWorkerPool = useMemo(
    () => normalizeAgentWorkerPool(agentSettings),
    [agentSettings]
  );
  const agentBudgetFields = [
    { key: 'maxTurns', label: '整任务模型决策回合', unit: '回合' },
    { key: 'maxToolCalls', label: 'MCP 工具调用', unit: '次' },
    { key: 'maxSourceBytes', label: '源码返回', unit: 'KB', bytes: true },
    { key: 'timeoutSeconds', label: '整体超时', unit: '秒' },
    { key: 'inlineDiffBytes', label: '内联 Diff', unit: 'KB', bytes: true },
    { key: 'maxEvidenceCalls', label: '证据调用', unit: '次' },
    { key: 'convergeAtCalls', label: '收敛起点', unit: '次' },
    { key: 'submitByTurn', label: '整任务最迟提交回合', unit: '回合' }
  ];
  const groupedBudgetPanels = [
    {
      title: '并发与循环控制',
      fields: [
        { key: 'concurrency', label: '并发组数', unit: '组', min: 1, max: Number.MAX_SAFE_INTEGER,
          description: '同时并行审查的变更分组数量。' },
        { key: 'maxPasses', label: '每组最多遍数', unit: '遍', min: 1, max: 3,
          description: '单组尚未收敛时，最多执行的审查遍数。' },
        { key: 'maxRetries', label: '单次请求最大重试次数', unit: '次', min: 0, max: 5,
          description: '每个模型请求失败后最多额外尝试的次数。' },
        { key: 'retryWaitSeconds', label: '请求重试等待时间', unit: '秒', min: 0, max: 60,
          description: '模型请求失败后，每次重试前等待的时间。' }
      ]
    },
    {
      title: '单遍资源与上下文限额',
      fields: [
        { key: 'maxTurns', label: '每遍模型回合', unit: '回合', min: 6, max: 100,
          description: '单组单遍最多执行的模型推理回合数。' },
        { key: 'contextSoftLimit', label: '上下文 Token 软上限', unit: 'Token', min: -1, max: 199999,
          description: '−1 关闭软上限。硬上限为 200,000 Token，达到 80% 时尝试自动压缩。' },
        { key: 'timeoutMinutesPerPass', label: '审查组每遍时间上限', unit: '分钟', min: -1, max: 1440,
          description: '用于计算整组期限。−1 关闭时间限制。' }
      ]
    }
  ];

  const reviewConnectionColumns = [
    {
      title: '连接名称',
      dataIndex: 'name',
      render: name => <Text strong>{name}</Text>
    },
    {
      title: '协议',
      dataIndex: 'protocol',
      width: '24%',
      render: reviewConnectionProtocolLabel
    },
    {
      title: '模型',
      dataIndex: 'model',
      width: '23%',
      render: value => value || '-'
    },
    {
      title: '状态',
      dataIndex: 'configurationStatus',
      width: 87,
      render: (_, row) => (
        <Space size={4} wrap>
          <Tag color={reviewConnectionStatusColor(row.configurationStatus)}>
            {reviewConnectionStatusLabel(row.configurationStatus)}
          </Tag>
          {row.isCurrent && <Tag color="blue">当前</Tag>}
        </Space>
      )
    },
    {
      title: '操作',
      key: 'actions',
      width: 50,
      render: (_, row) => {
        const runtime = agentRuntimes.find(item => item.runtimeCode === row.runtimeCode);
        const availability = agentRuntimeDeleteAvailability(runtime);
        if (!availability.visible) return null;
        const button = (
          <Button
            danger
            type="text"
            size="small"
            aria-label={`删除 ${row.runtimeCode}`}
            disabled={availability.disabled}
            icon={<DeleteOutlined />}
            onClick={event => requestDeleteAgentRuntime(runtime, event)}
          />
        );
        return availability.reason
          ? <Tooltip title={availability.reason}><span>{button}</span></Tooltip>
          : button;
      }
    }
  ];

  const activeRuntimeCode = activeReviewConnection?.runtimeCode;
  const activeRuntimeSettings = activeRuntimeCode
    ? agentRuntimes.find(item => item.runtimeCode === activeRuntimeCode) || null
    : null;
  const activeRuntimeError = activeRuntimeSettings
    ? (activeRuntimeSettings.builtIn
      ? (!String(agentRuntimeDraft.apiKey || '').trim() && !activeRuntimeSettings.apiKeyConfigured
        ? '请填写 Agent Runtime API Key'
        : null)
      : validateDynamicAgentRuntimeDraft(agentRuntimeDraft, {
        apiKeyConfigured: activeRuntimeSettings.apiKeyConfigured
      }))
    : null;

  const reviewConnectionDetail = !activeReviewConnection ? (
    <Empty description="暂无模型连接" />
  ) : (
    <>
      <header className="review-connection-detail-head">
        <Title level={5}>{activeReviewConnection.name}</Title>
        <Text type="secondary">
          {activeReviewConnection.isCurrent ? '当前 Runtime' : '可选 Runtime'} · API Key {activeRuntimeSettings?.apiKeyConfigured ? '已配置' : '未配置'} · Runner {activeRuntimeSettings?.protocolAvailable ? '可用' : '不可用'}
        </Text>
        {activeReviewConnection.updatedAt && (
          <Text type="secondary">更新于 {formatDateTime(activeReviewConnection.updatedAt)}</Text>
        )}
      </header>
      <div className="review-connection-fields">
        <div>
          <label htmlFor="runtime-display-name">配置名称</label>
          <Input
            id="runtime-display-name"
            value={agentRuntimeDraft.displayName}
            disabled={activeRuntimeSettings?.builtIn || agentSettingsSaving}
            onChange={event => updateDynamicAgentRuntimeDraft('displayName', event.target.value)}
          />
        </div>
        <div>
          <label htmlFor="runtime-protocol">协议</label>
          <Input id="runtime-protocol" value={reviewConnectionProtocolLabel(activeRuntimeSettings?.protocol)} disabled />
        </div>
        <div>
          <label htmlFor="runtime-url">{activeRuntimeSettings?.builtIn ? '固定 Endpoint' : 'Base URL'}</label>
          <Input
            id="runtime-url"
            value={agentRuntimeDraft.baseUrl}
            disabled={activeRuntimeSettings?.builtIn || agentSettingsSaving}
            placeholder="https://api.example.com/v1"
            onChange={event => updateDynamicAgentRuntimeDraft('baseUrl', event.target.value)}
          />
        </div>
        <div>
          <label htmlFor="runtime-model">{activeRuntimeSettings?.builtIn ? '固定模型' : '模型'}</label>
          <Input
            id="runtime-model"
            value={agentRuntimeDraft.model}
            disabled={activeRuntimeSettings?.builtIn || agentSettingsSaving}
            onChange={event => updateDynamicAgentRuntimeDraft('model', event.target.value)}
          />
        </div>
        {activeRuntimeSettings?.protocol === 'OPENAI_RESPONSES' && (
          <div>
            <label htmlFor="runtime-effort">推理强度</label>
            <Select
              className="full-width"
              id="runtime-effort"
              value={agentRuntimeDraft.reasoningEffort}
              disabled={activeRuntimeSettings?.builtIn || agentSettingsSaving}
              options={['low', 'medium', 'high'].map(value => ({ value, label: value }))}
              onChange={value => updateDynamicAgentRuntimeDraft('reasoningEffort', value)}
            />
          </div>
        )}
        <div>
          <label htmlFor="runtime-key">API Key</label>
          <Input.Password
            id="runtime-key"
            value={agentRuntimeDraft.apiKey}
            disabled={agentSettingsSaving}
            placeholder={activeRuntimeSettings?.apiKeyConfigured
              ? `${activeRuntimeSettings.apiKeyMasked || '已配置'}；留空保持原值`
              : '请输入 API Key'}
            onChange={event => updateDynamicAgentRuntimeDraft('apiKey', event.target.value)}
          />
        </div>
        {!activeRuntimeSettings?.builtIn && (
          <div>
            <label htmlFor="runtime-tls">安全校验</label>
            <Space>
              <Switch
                id="runtime-tls"
                aria-label="跳过 TLS 证书校验（高风险）"
                checked={agentRuntimeDraft.tlsVerify === false}
                disabled={agentSettingsSaving}
                onChange={checked => updateDynamicAgentRuntimeDraft('tlsVerify', !checked)}
              />
              <Text type={agentRuntimeDraft.tlsVerify === false ? 'danger' : undefined}>
                跳过 TLS 证书校验（高风险）
              </Text>
            </Space>
          </div>
        )}
      </div>
      {activeRuntimeError && (
        <Alert type="warning" showIcon title="Runtime 配置未完成" description={activeRuntimeError} />
      )}
      {agentSettingsTestResult && !['NOT_RUN', 'SUCCESS'].includes(agentTestStatus) && (
        <Alert
          showIcon
          type={agentTestAlertType}
          title={agentTestMessage}
          description={agentSettingsTestResult.message || (agentTestPending
            ? 'Worker 正在执行当前 Agent 运行时的 synthetic 最小连通性测试。'
            : undefined)}
        />
      )}
      <div className="review-connection-actions">
        <Button
          danger
          loading={agentSettingsSaving}
          disabled={!activeRuntimeSettings?.apiKeyConfigured}
          onClick={() => clearDynamicAgentRuntimeKey(activeRuntimeSettings)}
        >
          清除 API Key
        </Button>
        {!activeReviewConnection.isCurrent && (
          <Button
            disabled={
              Boolean(dirtyReviewConnectionId)
              || !activeRuntimeSettings?.enabled
              || !activeRuntimeSettings?.configurationComplete
              || !activeRuntimeSettings?.protocolAvailable
            }
            loading={agentSettingsSaving}
            onClick={() => setCurrentDynamicAgentRuntime(activeRuntimeSettings)}
          >
            设为 Agent 当前连接
          </Button>
        )}
        <Button
          loading={agentSettingsTesting}
          disabled={Boolean(activeRuntimeError) || !activeRuntimeSettings?.protocolAvailable || agentSettingsSaving}
          onClick={() => testDynamicAgentRuntime(activeRuntimeSettings)}
        >
          测试连接
        </Button>
        <Button
          type="primary"
          loading={agentSettingsSaving}
          disabled={Boolean(activeRuntimeError) || (!agentSettings?.encryptionAvailable && agentSaveRequiresEncryption)}
          onClick={() => saveDynamicAgentRuntimeDetail(activeRuntimeSettings)}
        >
          保存
        </Button>
      </div>
    </>
  );

  const collapseItems = [
    {
      key: 'global-settings',
      label: <Text strong>全局设置</Text>,
      children: (
        <div className="settings-content">
          <div className="settings-subsection">
            <Space direction="vertical" size="middle" className="global-settings-stack">
            <div className="global-setting-field">
              <div className="settings-inline-head">
                <Text strong>Agent Review</Text>
                <Switch
                  aria-label="Agent Review"
                  checked={agentSettings?.enabled === true}
                  loading={agentSettingsSaving}
                  disabled={
                    agentSettingsSaving
                    || Boolean(dirtyReviewConnectionId)
                    || (!agentSettings?.encryptionAvailable && agentSettings?.enabled !== true)
                  }
                  checkedChildren="启用"
                  unCheckedChildren="停用"
                  onChange={updateAgentReviewEnabled}
                />
              </div>
              <Text type="secondary" className="settings-description">
                符合项目触发策略的任务使用 Agent；Worker 离线时保留规则审查结果。
              </Text>
              {agentSettings && !agentSettings.encryptionAvailable && (
                <Text type="danger" className="settings-description">Agent 加密主密钥不可用</Text>
              )}
            </div>
            <div className="global-setting-field">
              <div className="settings-inline-head">
                <Text strong>自动修复紧急风险</Text>
                <Switch
                  aria-label="自动修复紧急风险"
                  checked={aiSettings?.autoFixEnabled === true}
                  loading={settingsSaving}
                  disabled={aiSettings?.autoFixAvailable !== true || (!aiSettings.reviewEnabled && !aiSettings.autoFixEnabled)}
                  checkedChildren="开启"
                  unCheckedChildren="关闭"
                  onChange={saveAutoFixSetting}
                />
              </div>
              <Text type="secondary" className="settings-description">
                全局与项目开关均开启后，对符合条件的新 MR Review 自动修复紧急风险，最多 3 轮，完成后等待人工合并。
              </Text>
              {aiSettings?.autoFixAvailable === false && (
                <Text type="warning" className="settings-description">当前不可用。请核对 GitLab 集成配置和数据库迁移。</Text>
              )}
              {aiSettings?.autoFixAvailable === true && !aiSettings.reviewEnabled && (
                <Text type="warning" className="settings-description">AI Review 全局能力关闭，自动修复已暂停。</Text>
              )}
            </div>
            <div className="global-setting-field">
              <div className="settings-inline-head">
                <Text strong>钉钉推送</Text>
                <Switch
                  checked={settingsDraft?.dingtalkNotificationEnabled ?? true}
                  loading={settingsSaving}
                  checkedChildren="开启"
                  unCheckedChildren="关闭"
                  onChange={checked => commitSettingsChange('dingtalkNotificationEnabled', checked, '钉钉推送设置已保存')}
                />
              </div>
              <Text type="secondary" className="settings-description">
                关闭后，规则审查和 AI Review 仍会正常执行与落库，但不会向钉钉发送消息。
              </Text>
            </div>
            </Space>
          </div>
        </div>
      )
    },
    {
      key: 'project-target-configs',
      label: (
        <Space wrap>
          <Text strong>项目配置</Text>
        </Space>
      ),
      children: <ProjectConfigurationPage onDirtyChange={handleProjectCenterDirtyChange} />,
    },
    {
      key: 'review-model-settings',
      label: (
        <Space wrap>
          <Text strong>AI Review 配置</Text>
          <Tag color="purple">Agent {agentSettings?.enabled ? '已启用' : '未启用'}</Tag>
        </Space>
      ),
      children: (
        <div className="settings-content">
          <Space orientation="vertical" size="middle" className="full-width">
            <section className="settings-subsection review-runtime-overview" aria-label="运行状态概览">
              <span className="review-runtime-icon" aria-hidden="true"><RobotOutlined /></span>
              <Text strong>Agent Review 运行配置</Text>
              <Tag color={agentSettings?.enabled ? 'green' : 'default'}>
                {agentSettings?.enabled ? '已启用' : '已停用'}
              </Tag>
              <Badge status={agentWorkerPool.status === 'ONLINE' ? 'success' : 'error'} text={`Worker Pool ${agentWorkerPool.status}`} />
              <div className="review-runtime-current">
                <Text type="secondary">当前连接</Text>
                <Text strong>{currentAgentRuntime?.displayName || '-'}</Text>
                {currentAgentRuntime && <Tag color="blue">当前</Tag>}
                <Text type="secondary">{reviewConnectionProtocolLabel(currentAgentRuntime?.protocol)} / {currentAgentRuntime?.model || '-'}</Text>
              </div>
              {!agentSettings?.encryptionAvailable && <Text type="danger">Agent 加密主密钥不可用</Text>}
            </section>
            <div className="review-connection-workbench">
              <section className="settings-subsection review-connection-directory" aria-label="模型连接目录">
                <SettingsCardHeader
                  compact
                  title="模型连接目录"
                  tags={<Text type="secondary">共 {reviewConnectionRows.length} 条</Text>}
                  extra={(
                    <Button icon={<PlusOutlined />} onClick={openCreateConnectionModal}>
                      新增连接
                    </Button>
                  )}
                />
                <Table
                  className="review-connection-table"
                  rowKey="id"
                  size="small"
                  pagination={false}
                  dataSource={reviewConnectionRows}
                  columns={reviewConnectionColumns}
                  tableLayout="fixed"
                  scroll={{ x: 505 }}
                  rowClassName={row => row.id === selectedReviewConnectionId ? 'is-selected' : ''}
                  onRow={row => ({
                    tabIndex: 0,
                    'aria-selected': row.id === selectedReviewConnectionId,
                    onClick: () => selectReviewConnection(row.id),
                    onKeyDown: event => {
                      if (event.target === event.currentTarget && (event.key === 'Enter' || event.key === ' ')) {
                        event.preventDefault();
                        selectReviewConnection(row.id);
                      }
                    }
                  })}
                />
              </section>
              <section className="settings-subsection review-connection-detail" aria-label="连接详情">
                {reviewConnectionDetail}
              </section>
            </div>
          </Space>
        </div>
      )
    },
    {
      key: 'agent-budget-settings',
      children: (
        <div className="settings-content">
          <section className="settings-subsection review-agent-budget-section">
            <SettingsCardHeader
              icon={<ControlOutlined />}
              title="Agent 执行预算"
              description="保存后应用于新建 Agent Review 任务。"
              extra={(
                <Space wrap>
                  <Button loading={agentSettingsSaving} onClick={resetAgentBudgets}>恢复默认运行参数</Button>
                  <Button type="primary" loading={agentSettingsSaving} disabled={Boolean(agentBudgetError)} onClick={saveAgentBudgets}>
                    保存执行预算
                  </Button>
                </Space>
              )}
            />
            <div className="agent-budget-panels">
              {unifiedAgentBudget && groupedBudgetPanels.map(({ title, fields }) => (
                <section key={title} className="agent-budget-panel" aria-label={title}>
                  <h3 className="agent-budget-panel-heading">{title}</h3>
                  {fields.map(({ key, label, description, unit, min, max }) => (
                    <AgentBudgetRow key={key} label={label} description={description}>
                      {(labelId, descriptionId) => (
                        <InputNumber
                          aria-labelledby={labelId}
                          aria-describedby={descriptionId}
                          className="agent-budget-input"
                          value={groupedReview[key]}
                          min={min}
                          max={max}
                          precision={0}
                          suffix={unit}
                          controls={false}
                          onChange={value => updateGroupedReview(key, value)}
                        />
                      )}
                    </AgentBudgetRow>
                  ))}
                </section>
              ))}
              {!unifiedAgentBudget && <section className="agent-budget-panel" aria-labelledby="agent-runtime-budget-title">
                <h3 id="agent-runtime-budget-title" className="agent-budget-panel-heading">运行限制</h3>
                {agentBudgetFields.map(item => (
                  <AgentBudgetField
                    key={item.key}
                    field={item}
                    value={agentSettingsDraft.budgets?.[item.key]}
                    defaultValue={agentSettings?.budgetDefaults?.[item.key]}
                    limits={currentAgentBudgetLimits[item.key]}
                    onChange={updateAgentBudget}
                  />
                ))}
              </section>}
            </div>
            {agentBudgetError && <Alert type="error" showIcon title="运行参数无效" description={agentBudgetError} />}
            {unifiedAgentBudget && (
              <footer className="agent-budget-summary">
                <strong>当前预算边界</strong>
                <output>
                  {agentBudgetError ? '请补全有效预算参数' : (
                    <>最多 <b>{groupedReview.concurrency}</b> 组并行 · 单组累计上限 <b>{groupedReview.maxPasses * groupedReview.maxTurns}</b> 回合 / <b>{groupedReview.timeoutMinutesPerPass === -1
                      ? '不限时'
                      : `${groupedReview.maxPasses * groupedReview.timeoutMinutesPerPass} 分钟`}</b></>
                  )}
                </output>
                {dirtySettingsDraftTokens.has('agent-budget-settings:budgets') && <Text type="secondary">有未保存的修改</Text>}
              </footer>
            )}
          </section>
        </div>
      )
    },
    {
      key: 'severity-settings',
      children: <SeverityPolicySettings onDirty={markSettingsDraftDirty} onClean={clearSettingsDraftDirty} />,
    },
    {
      key: 'profile-settings',
      label: (
        <Space wrap>
          <Text strong>AI Review 配置</Text>
          <Tag>Profile</Tag>
        </Space>
      ),
      children: (
        <div className="settings-content">
          {profileDraft ? (
            <div className="review-profile-layout">
              <div className="review-profile-toolbar">
                <div className="review-profile-selector">
                  <Text strong>当前 Profile 模板</Text>
                  <Select
                    className="full-width"
                    aria-label="当前 Profile 模板"
                    value={selectedProfileCode}
                    options={profileOptions}
                    onChange={selectProfile}
                    showSearch
                    optionFilterProp="label"
                    disabled={profileSaving || profileCreating || profileCreateOpen}
                  />
                </div>
                <Button
                  icon={<CopyOutlined />}
                  onClick={openCreateProfile}
                  disabled={profileSaving || profileCreating}
                >
                  复制为新 Profile
                </Button>
              </div>
              <div className="review-profile-workspace">
                <section className="settings-subsection review-profile-config-card">
                  <SettingsCardHeader
                    title="基本信息与配置"
                    tags={<Tag color="blue">{profileDraft.builtIn ? '内置 Profile' : '自定义 Profile'}</Tag>}
                  />
                  <Alert type="warning" showIcon title="保存会影响所有引用该 Profile 的项目的新 Review。如需项目专用指令，请先复制为新 Profile。" />
                  <div className="review-profile-config-fields">
                    <label>
                      <Text strong>Profile 名称</Text>
                      <Input
                        className="prompt-field"
                        value={profileDraft.profileName || ''}
                        maxLength={128}
                        onChange={event => updateProfileDraft('profileName', event.target.value)}
                        disabled={profileSaving || profileCreating}
                      />
                    </label>
                    <label>
                      <Text strong>Profile 编码（创建后不可修改）</Text>
                      <Input className="prompt-field" value={profileDraft.profileCode} readOnly />
                    </label>
                    <label>
                      <Text strong>Provider 覆盖</Text>
                      <Select
                        className="full-width prompt-field"
                        value={profileDraft.providerCode || ''}
                        options={profileProviderOptions}
                        onChange={value => updateProfileDraft('providerCode', value || null)}
                        disabled={profileSaving || profileCreating}
                      />
                    </label>
                    <label>
                      <Text strong>模型覆盖</Text>
                      <Input
                        className="prompt-field"
                        placeholder="留空使用后端默认模型"
                        value={profileDraft.model || ''}
                        onChange={event => updateProfileDraft('model', event.target.value)}
                        maxLength={128}
                        disabled={profileSaving || profileCreating}
                      />
                    </label>
                  </div>
                </section>
                <section className="settings-subsection review-profile-prompt-card">
                  <ProfileReviewInstructions key={profileDraft.profileCode}
                    value={profileDraft.reviewInstructions || ''}
                    onChange={value => updateProfileDraft('reviewInstructions', value)}
                    disabled={profileSaving || profileCreating}
                  />
                </section>
              </div>
              <div className="settings-action-row review-profile-action-row">
                <Space wrap>
                  {profileDraft.builtIn && (
                    <Button loading={profileSaving} onClick={resetProfilePrompt} disabled={profileCreating}>恢复默认审查重点</Button>
                  )}
                  <Button type="primary" loading={profileSaving} onClick={saveProfilePrompt} disabled={profileCreating}>保存 Profile</Button>
                </Space>
              </div>
            </div>
          ) : (
            <Empty description="暂无 AI Review 设置" />
          )}
        </div>
      )
    }
  ];

  const activeSettingsItem = collapseItems.find(
    item => item.key === (activeSettingsSection?.contentKey || activeSettingsSection?.key)
  ) || null;
  const aiReviewTabItems = AI_REVIEW_SETTINGS_TABS.map(tab => ({ key: tab.key, label: tab.label }));
  const changeAiReviewSettingsTab = tabKey => {
    const nextTab = AI_REVIEW_SETTINGS_TABS.find(tab => tab.key === tabKey);
    if (!nextTab || nextTab.route === location.pathname) return;
    requestSettingsNavigation(() => navigate(nextTab.route));
  };
  const connectionCreatePreset = presetForDraft(
    reviewModelPresets,
    connectionCreateDraft
  );
  const connectionCreateProtocolOptions = presetProtocolOptions(
    connectionCreatePreset,
    agentReviewConnection,
    agentWorkerPool
  ).map(item => ({
    value: item.value,
    label: item.reason ? `${item.label}（${item.reason}）` : item.label,
    disabled: item.disabled
  }));
  const connectionCreateReasoningEfforts = draftReasoningEfforts(
    connectionCreatePreset,
    connectionCreateDraft
  );

  return (
    <TaskWorkspaceShell>
      {contextHolder}
      {error && (
        <Alert
          className="section-gap"
          type="error"
          showIcon
          title={error}
          action={<Button size="small" loading={loading} onClick={load}>重试</Button>}
        />
      )}
      <Spin spinning={loading}>
        <section
          className="settings-route-panel"
          aria-label={activeSettingsSection?.label || '设置'}
          data-settings-section={activeSettingsSection?.key || ''}
        >
          {activeSettingsSection?.key === 'ai-review-settings' && (
            <Tabs
              aria-label="AI Review 配置页签"
              activeKey={activeSettingsSection.tabKey}
              items={aiReviewTabItems}
              onChange={changeAiReviewSettingsTab}
            />
          )}
          {activeSettingsItem?.children || <Empty description="设置模块不存在" />}
        </section>
      </Spin>
      <Modal
        title="复制为新 Profile"
        open={profileCreateOpen}
        okText="创建 Profile"
        cancelText="取消"
        confirmLoading={profileCreating}
        mask={{ closable: !profileCreating }}
        keyboard={!profileCreating}
        closable={!profileCreating}
        onOk={createProfile}
        onCancel={() => !profileCreating && setProfileCreateOpen(false)}
      >
        <Space orientation="vertical" size="middle" className="full-width">
          <Text>复制来源：{profileLabel(profileDraft)}（已保存配置）。创建后编辑新 Profile，再到项目配置中选择。</Text>
          <label className="full-width">
            <Text strong>新 Profile 编码</Text>
            <Input
              className="prompt-field"
              value={profileCreateDraft.profileCode}
              maxLength={64}
              placeholder="例如 project-a-review"
              disabled={profileCreating}
              onChange={event => setProfileCreateDraft(current => ({ ...current, profileCode: event.target.value }))}
            />
          </label>
          <label className="full-width">
            <Text strong>新 Profile 名称</Text>
            <Input
              className="prompt-field"
              value={profileCreateDraft.profileName}
              maxLength={128}
              placeholder="例如 项目 A 审查"
              disabled={profileCreating}
              onChange={event => setProfileCreateDraft(current => ({ ...current, profileName: event.target.value }))}
            />
          </label>
          {profileCreateError && <Alert type="error" showIcon title={profileCreateError} />}
        </Space>
      </Modal>
      <Modal
        title="新增 Agent Review 模型连接"
        open={connectionCreateModalOpen}
        okText="创建连接"
        cancelText="取消"
        confirmLoading={connectionCreating}
        mask={{ closable: !connectionCreating }}
        keyboard={!connectionCreating}
        onOk={createReviewConnection}
        onCancel={closeCreateConnectionModal}
        width={920}
        className="review-model-create-modal"
      >
        <Space orientation="vertical" size="middle" className="full-width">
          {connectionCreateError && <Alert type="error" showIcon title={connectionCreateError} />}
          <div>
            <Text strong>供应商</Text>
            <Select
              aria-label="供应商"
              className="full-width prompt-field"
              value={connectionCreateDraft.presetCode || undefined}
              placeholder="选择供应商"
              options={reviewModelPresets.map(item => ({
                value: item.presetCode,
                label: item.vendorName
              }))}
              onChange={selectConnectionCreatePreset}
            />
            <Text type="secondary" className="review-model-create-help">
              选择供应商后自动填充协议、Base URL、模型与推理强度；所有预填值均可修改。
            </Text>
          </div>
          <Divider className="review-model-create-divider" />
          <Row gutter={[24, 18]}>
            <Col xs={24} md={12}>
              <Text strong>协议</Text>
              <Select
                aria-label="协议"
                className="full-width"
                value={connectionCreateDraft.protocol || undefined}
                placeholder="选择协议"
                options={connectionCreateProtocolOptions}
                onChange={selectConnectionCreateProtocol}
              />
            </Col>
            <Col xs={24} md={12}>
              <Text strong>Base URL</Text>
              <Input
                aria-label="Base URL"
                value={connectionCreateDraft.baseUrl}
                maxLength={1024}
                placeholder="https://api.example.com/v1"
                onChange={event => updateConnectionCreateDraft('baseUrl', event.target.value)}
              />
            </Col>
            <Col xs={24} md={12}>
              <Text strong>模型</Text>
              <Select
                aria-label="模型"
                mode="tags"
                maxCount={1}
                showSearch
                className="full-width"
                value={connectionCreateDraft.model ? [connectionCreateDraft.model] : []}
                placeholder="搜索或输入模型名称"
                options={draftModelOptions(connectionCreatePreset, connectionCreateDraft)}
                onChange={values => updateConnectionCreateDraft(
                  'model',
                  values[values.length - 1] || ''
                )}
              />
            </Col>
            {connectionCreateReasoningEfforts.length > 0 && (
              <Col xs={24} md={12}>
                <Text strong>推理强度</Text>
                <Select
                  aria-label="推理强度"
                  className="full-width"
                  value={connectionCreateDraft.reasoningEffort || undefined}
                  placeholder="选择推理强度"
                  options={connectionCreateReasoningEfforts.map(value => ({ value, label: value }))}
                  onChange={value => updateConnectionCreateDraft('reasoningEffort', value)}
                />
              </Col>
            )}
            <Col xs={24}>
              <Text strong>
                API Key <Text type="danger">*</Text>
              </Text>
              <Input.Password
                aria-label="API Key"
                value={connectionCreateDraft.apiKey}
                maxLength={4096}
                placeholder="请输入 API Key"
                status={connectionCreateError?.includes('API Key') ? 'error' : undefined}
                onChange={event => updateConnectionCreateDraft('apiKey', event.target.value)}
              />
              {connectionCreateError?.includes('API Key') && (
                <Text type="danger" className="review-model-create-field-error">
                  API Key 为必填项，请输入有效的 Key 以完成创建。
                </Text>
              )}
            </Col>
            <Col xs={24}>
              <Space wrap className="review-model-create-tls">
                <Switch
                  aria-label="跳过 TLS 证书校验"
                  checked={connectionCreateDraft.tlsVerify === false}
                  onChange={checked => updateConnectionCreateDraft('tlsVerify', !checked)}
                />
                <Text type={connectionCreateDraft.tlsVerify === false ? 'danger' : 'secondary'}>
                  跳过 TLS 证书校验（高风险）
                </Text>
                <Tooltip title="仅用于受控自签名网关；关闭校验会降低传输安全性。">
                  <QuestionCircleOutlined />
                </Tooltip>
              </Space>
            </Col>
          </Row>
        </Space>
      </Modal>
      <Modal
        title="永久删除自定义 Agent Runtime"
        open={Boolean(agentRuntimeDeleteTarget)}
        okText="永久删除"
        cancelText="取消"
        okButtonProps={{
          danger: true,
          disabled: !matchesAgentRuntimeDeleteConfirmation(
            agentRuntimeDeleteTarget?.runtimeCode,
            agentRuntimeDeleteConfirmation
          )
        }}
        confirmLoading={agentRuntimeDeleting}
        mask={{ closable: !agentRuntimeDeleting }}
        keyboard={!agentRuntimeDeleting}
        onOk={deleteCustomAgentRuntime}
        onCancel={() => {
          if (agentRuntimeDeleting) return;
          setAgentRuntimeDeleteTarget(null);
          setAgentRuntimeDeleteConfirmation('');
          setAgentRuntimeDeleteError(null);
        }}
      >
        <Space orientation="vertical" size="middle" className="full-width">
          <Alert
            type="warning"
            showIcon
            title="删除不会修改历史任务快照"
            description="当前 Runtime、内置 Runtime、活动任务或配置测试引用的 Runtime 会被服务端拒绝删除。"
          />
          {agentRuntimeDeleteError && <Alert type="error" showIcon title={agentRuntimeDeleteError} />}
          <Text>
            输入 <Text code>{agentRuntimeDeleteTarget?.runtimeCode}</Text> 确认永久删除：
          </Text>
          <Input
            value={agentRuntimeDeleteConfirmation}
            autoComplete="off"
            onChange={event => setAgentRuntimeDeleteConfirmation(event.target.value)}
          />
        </Space>
      </Modal>
    </TaskWorkspaceShell>
  );
}
function TaskDetailPage() {
  const navigate = useNavigate();
  const location = useLocation();
  const { taskId } = useParams();
  const numericTaskId = Number(taskId);
  const backTarget = resolveBackTarget(location, TASK_LIST_ROUTE);

  if (!Number.isFinite(numericTaskId)) {
    return (
      <TaskWorkspaceShell
        title="任务详情"
        description="任务 ID 无效，无法加载任务详情。"
        actions={(
          <MuiButton variant="outlined" startIcon={<ArrowLeftOutlined />} onClick={() => navigate(backTarget)}>
            返回上一层
          </MuiButton>
        )}
      >
        <Alert type="error" showIcon message="任务 ID 无效" />
      </TaskWorkspaceShell>
    );
  }

  return (
    <TaskDetail
      key={numericTaskId}
      taskId={numericTaskId}
      onBack={() => navigate(backTarget)}
      onOpen={(nextTaskId) => navigate(`/tasks/${nextTaskId}`, { state: { from: backTarget } })}
    />
  );
}

function canConvertFeedbackToPolicy(row) {
  if (!row) return false;
  if (row.status === 'CONVERTED' || row.status === 'INSUFFICIENT' || row.status === 'IGNORED') return false;
  if (row.reasonType === 'CONTEXT_MISSING') return false;
  return row.status === 'VALID' || Boolean(row.suggestAsProjectRule);
}

function convertFeedbackToPolicyDisabledReason(row) {
  if (!row || canConvertFeedbackToPolicy(row)) return '';
  if (row.status === 'CONVERTED') return '该反馈已沉淀为项目策略。';
  if (row.status === 'INSUFFICIENT') return '信息不足的反馈不能生成项目策略。';
  if (row.status === 'IGNORED') return '已忽略的反馈不能生成项目策略。';
  if (row.reasonType === 'CONTEXT_MISSING') return '上下文不足反馈应进入后续上下文统计，不会沉淀为项目策略。';
  return '需先标记为有效反馈，或提交反馈时勾选“建议沉淀”。';
}

function policyDraftFromFeedback(row) {
  const riskLabel = row?.riskTitle || categoryLabel(row?.riskType);
  const reasonText = String(row?.reasonText || '').trim();
  const sourceLines = [
    reasonText,
    row?.reasonType ? `反馈原因：${reviewFeedbackReasonLabel(row.reasonType)}` : '',
    row?.riskTitle ? `来源风险：${row.riskTitle}` : ''
  ].filter(Boolean);
  return {
    policyType: row?.reasonType === 'HAS_EXTERNAL_GUARD' ? 'CONTEXT_FACT' : 'PROJECT_RULE',
    riskType: row?.riskType || '',
    title: `关于 ${riskLabel || '该反馈'} 的项目 Review 策略`,
    content: sourceLines.join('\n') || '该反馈已确认可作为本项目后续 Review 的项目事实或审查规则。',
    enabled: true
  };
}

function RiskFeedbackPage() {
  const navigate = useNavigate();
  const location = useLocation();
  const route = currentRoute(location);
  const [activeTabKey, setActiveTabKey] = useState('feedbacks');
  const [items, setItems] = useState([]);
  const [projects, setProjects] = useState([]);
  const [pagination, setPagination] = useState({ pageNo: 1, pageSize: 20, total: 0 });
  const [filters, setFilters] = useState({
    projectId: null,
    sourceType: null,
    feedbackType: null,
    reasonType: null,
    missingContextType: null,
    policyCandidate: false,
    status: null,
    keyword: ''
  });
  const [contextMissingStats, setContextMissingStats] = useState({ total: 0, byRiskType: [], byMissingContextType: [] });
  const [policies, setPolicies] = useState([]);
  const [policyProjectId, setPolicyProjectId] = useState(null);
  const [policyFilters, setPolicyFilters] = useState({
    enabled: null,
    policyType: null,
    riskType: ''
  });
  const [loading, setLoading] = useState(false);
  const [policyLoading, setPolicyLoading] = useState(false);
  const [updatingId, setUpdatingId] = useState(null);
  const [updatingPolicyId, setUpdatingPolicyId] = useState(null);
  const [error, setError] = useState(null);
  const [policyError, setPolicyError] = useState(null);
  const [policyModal, setPolicyModal] = useState({ open: false, mode: 'create', feedback: null, policy: null });
  const [policyDraft, setPolicyDraft] = useState({
    policyType: 'PROJECT_RULE',
    riskType: '',
    title: '',
    content: '',
    enabled: true
  });
  const [policySaving, setPolicySaving] = useState(false);

  const projectOptions = useMemo(
    () => projects.map(project => ({ label: project.name, value: project.id })),
    [projects]
  );

  const load = async ({ pageNo = pagination.pageNo, pageSize = pagination.pageSize, nextFilters = filters } = {}) => {
    setLoading(true);
    setError(null);
    try {
      const params = new URLSearchParams();
      params.set('pageNo', String(pageNo));
      params.set('pageSize', String(pageSize));
      if (nextFilters.projectId) params.set('projectId', String(nextFilters.projectId));
      if (nextFilters.sourceType) params.set('sourceType', nextFilters.sourceType);
      if (nextFilters.feedbackType) params.set('feedbackType', nextFilters.feedbackType);
      if (nextFilters.reasonType) params.set('reasonType', nextFilters.reasonType);
      if (nextFilters.missingContextType) params.set('missingContextType', nextFilters.missingContextType);
      if (nextFilters.policyCandidate) params.set('policyCandidate', 'true');
      if (nextFilters.status) params.set('status', nextFilters.status);
      if (nextFilters.keyword?.trim()) params.set('keyword', nextFilters.keyword.trim());
      const data = await fetchApi(`/api/risk-feedback?${params.toString()}`);
      setItems(data.items || []);
      setPagination({ pageNo: data.pageNo || pageNo, pageSize: data.pageSize || pageSize, total: data.total || 0 });
      setContextMissingStats(data.contextMissingStats || { total: 0, byRiskType: [], byMissingContextType: [] });
    } catch (err) {
      setError(err.message);
    } finally {
      setLoading(false);
    }
  };

  const loadProjects = async () => {
    try {
      const data = await fetchApi('/api/projects?includeDisabled=true');
      const nextProjects = data.items || [];
      setProjects(nextProjects);
      setPolicyProjectId(current => current || nextProjects[0]?.id || null);
    } catch {
      setProjects([]);
    }
  };

  const loadPolicies = async ({
    projectId = policyProjectId,
    nextFilters = policyFilters
  } = {}) => {
    if (!projectId) {
      setPolicies([]);
      return;
    }
    setPolicyLoading(true);
    setPolicyError(null);
    try {
      const params = new URLSearchParams();
      if (nextFilters.enabled !== null && nextFilters.enabled !== undefined) {
        params.set('enabled', String(nextFilters.enabled));
      }
      if (nextFilters.policyType) params.set('policyType', nextFilters.policyType);
      if (nextFilters.riskType?.trim()) params.set('riskType', nextFilters.riskType.trim());
      const suffix = params.toString() ? `?${params.toString()}` : '';
      const data = await fetchApi(`/api/projects/${projectId}/review-policies${suffix}`);
      setPolicies(Array.isArray(data) ? data : []);
    } catch (err) {
      setPolicyError(err.message);
    } finally {
      setPolicyLoading(false);
    }
  };

  useEffect(() => {
    loadProjects();
    load({ pageNo: 1 });
  }, []);

  useEffect(() => {
    if (activeTabKey === 'policies' && policyProjectId) {
      loadPolicies({ projectId: policyProjectId });
    }
  }, [activeTabKey, policyProjectId]);

  const updateFilter = (field, value) => {
    setFilters(current => ({
      ...current,
      [field]: field === 'policyCandidate' ? Boolean(value) : (value || null)
    }));
  };

  const updatePolicyFilter = (field, value) => {
    setPolicyFilters(current => ({
      ...current,
      [field]: value === undefined ? null : value
    }));
  };

  const updateStatus = async (feedbackId, status) => {
    setUpdatingId(feedbackId);
    try {
      await fetchApi(`/api/risk-feedback/${feedbackId}/status`, {
        method: 'PUT',
        body: JSON.stringify({ status })
      });
      message.success('反馈状态已更新');
      await load({ pageNo: pagination.pageNo });
    } catch (err) {
      message.error(err.message);
    } finally {
      setUpdatingId(null);
    }
  };

  const openGeneratePolicy = row => {
    setPolicyDraft(policyDraftFromFeedback(row));
    setPolicyModal({ open: true, mode: 'create', feedback: row, policy: null });
  };

  const openEditPolicy = row => {
    setPolicyDraft({
      policyType: row.policyType || 'PROJECT_RULE',
      riskType: row.riskType || '',
      title: row.title || '',
      content: row.content || '',
      enabled: Boolean(row.enabled)
    });
    setPolicyModal({ open: true, mode: 'edit', feedback: null, policy: row });
  };

  const closePolicyModal = () => {
    setPolicyModal({ open: false, mode: 'create', feedback: null, policy: null });
  };

  const savePolicy = async () => {
    setPolicySaving(true);
    try {
      const payload = {
        policyType: policyDraft.policyType,
        riskType: policyDraft.riskType || null,
        title: policyDraft.title,
        content: policyDraft.content,
        enabled: policyDraft.enabled
      };
      const saved = policyModal.mode === 'edit'
        ? await fetchApi(`/api/project-review-policies/${policyModal.policy.id}`, {
          method: 'PUT',
          body: JSON.stringify(payload)
        })
        : await fetchApi(`/api/risk-feedback/${policyModal.feedback.id}/convert-to-policy`, {
          method: 'POST',
          body: JSON.stringify(payload)
        });
      message.success(policyModal.mode === 'edit' ? '项目策略已更新' : '项目策略已生成');
      closePolicyModal();
      if (saved?.projectId) setPolicyProjectId(saved.projectId);
      await load({ pageNo: pagination.pageNo });
      await loadPolicies({ projectId: saved?.projectId || policyProjectId });
    } catch (err) {
      message.error(err.message);
    } finally {
      setPolicySaving(false);
    }
  };

  const updatePolicyEnabled = async (row, enabled) => {
    setUpdatingPolicyId(row.id);
    try {
      await fetchApi(`/api/project-review-policies/${row.id}/enabled`, {
        method: 'PUT',
        body: JSON.stringify({ enabled })
      });
      message.success(enabled ? '项目策略已启用' : '项目策略已停用');
      await loadPolicies({ projectId: row.projectId || policyProjectId });
    } catch (err) {
      message.error(err.message);
    } finally {
      setUpdatingPolicyId(null);
    }
  };

  const columns = [
    { title: '项目', dataIndex: 'projectName', width: 180, ellipsis: true, render: value => value || '-' },
    {
      title: '任务',
      dataIndex: 'taskId',
      width: 100,
      render: value => (
        <Button type="link" onClick={() => navigate(`/tasks/${value}`, { state: { from: route } })}>
          #{value}
        </Button>
      )
    },
    { title: '来源', dataIndex: 'sourceType', width: 110, render: value => <Tag>{reviewFeedbackSourceLabel(value)}</Tag> },
    { title: '风险类型', dataIndex: 'riskType', width: 130, ellipsis: true, render: value => value ? <Tag color="blue">{categoryLabel(value)}</Tag> : '-' },
    { title: '风险标题', dataIndex: 'riskTitle', ellipsis: true, render: value => value || '-' },
    { title: '反馈', dataIndex: 'feedbackType', width: 110, render: value => <Tag color={reviewFeedbackTypeColor(value)}>{reviewFeedbackTypeLabel(value)}</Tag> },
    { title: '原因', dataIndex: 'reasonType', width: 120, render: value => value ? reviewFeedbackReasonLabel(value) : '-' },
    {
      title: '缺失上下文',
      dataIndex: 'missingContextTypes',
      width: 170,
      render: value => {
        const items = Array.isArray(value) ? value : [];
        if (!items.length) return '-';
        return (
          <Space size={[0, 4]} wrap>
            {items.map(item => <Tag key={item} color="orange">{missingContextLabel(item)}</Tag>)}
          </Space>
        );
      }
    },
    PROJECT_REVIEW_POLICY_UI_ENABLED && {
      title: '沉淀',
      dataIndex: 'suggestAsProjectRule',
      width: 90,
      render: (value, row) => {
        if (row.status === 'CONVERTED') return <Tag color="purple">已沉淀</Tag>;
        if (value) return <Tag color="green">建议</Tag>;
        return '-';
      }
    },
    { title: '说明', dataIndex: 'reasonText', ellipsis: true, render: value => value || '-' },
    { title: '状态', dataIndex: 'status', width: 110, render: value => <Tag color={reviewFeedbackStatusColor(value)}>{reviewFeedbackStatusLabel(value)}</Tag> },
    { title: '创建时间', dataIndex: 'createdAt', width: 210, render: formatDateTime },
    {
      title: '操作',
      width: 320,
      fixed: 'right',
      render: (_, row) => {
        if (row.sourceType === 'RULE_REMINDER') return <Text type="secondary">历史反馈</Text>;
        const disabledReason = convertFeedbackToPolicyDisabledReason(row);
        return (
          <Space wrap>
            <Button size="small" loading={updatingId === row.id} disabled={row.status === 'VALID'} onClick={() => updateStatus(row.id, 'VALID')}>有效</Button>
            <Button size="small" loading={updatingId === row.id} disabled={row.status === 'INSUFFICIENT'} onClick={() => updateStatus(row.id, 'INSUFFICIENT')}>信息不足</Button>
            <Button size="small" loading={updatingId === row.id} disabled={row.status === 'IGNORED'} onClick={() => updateStatus(row.id, 'IGNORED')}>忽略</Button>
            {PROJECT_REVIEW_POLICY_UI_ENABLED && (
              <Tooltip title={disabledReason || '生成项目策略'}>
                <span>
                  <Button
                    size="small"
                    type="primary"
                    disabled={Boolean(disabledReason)}
                    onClick={() => openGeneratePolicy(row)}
                  >
                    生成策略
                  </Button>
                </span>
              </Tooltip>
            )}
          </Space>
        );
      }
    }
  ].filter(Boolean);

  const policyColumns = [
    { title: '项目', dataIndex: 'projectName', width: 180, ellipsis: true, render: value => value || '-' },
    {
      title: '类型',
      dataIndex: 'policyType',
      width: 120,
      render: value => <Tag color={projectReviewPolicyTypeColor(value)}>{projectReviewPolicyTypeLabel(value)}</Tag>
    },
    { title: '风险类型', dataIndex: 'riskType', width: 130, ellipsis: true, render: value => value ? <Tag color="blue">{categoryLabel(value)}</Tag> : '-' },
    { title: '标题', dataIndex: 'title', width: 260, ellipsis: true, render: value => value || '-' },
    {
      title: '内容',
      dataIndex: 'content',
      ellipsis: true,
      render: value => <Text className="policy-content-cell" title={value}>{value || '-'}</Text>
    },
    { title: '来源反馈', dataIndex: 'sourceFeedbackId', width: 100, render: value => value ? `#${value}` : '-' },
    { title: '状态', dataIndex: 'enabled', width: 90, render: value => <Tag color={value ? 'green' : 'default'}>{value ? '启用' : '停用'}</Tag> },
    { title: '版本', dataIndex: 'version', width: 70, render: value => value ?? '-' },
    { title: '更新时间', dataIndex: 'updatedAt', width: 210, render: formatDateTime },
    {
      title: '操作',
      width: 150,
      fixed: 'right',
      render: (_, row) => (
        <Space wrap>
          <Button size="small" onClick={() => openEditPolicy(row)}>编辑</Button>
          <Button
            size="small"
            loading={updatingPolicyId === row.id}
            onClick={() => updatePolicyEnabled(row, !row.enabled)}
          >
            {row.enabled ? '停用' : '启用'}
          </Button>
        </Space>
      )
    }
  ];

  const feedbackPanel = (
    <>
      <Card>
        <Space wrap className="task-filter-bar">
          <Select
            allowClear
            showSearch
            optionFilterProp="label"
            className="filter-select"
            placeholder="项目"
            value={filters.projectId || undefined}
            options={projectOptions}
            onChange={value => updateFilter('projectId', value)}
          />
          <Select
            allowClear
            className="filter-select"
            placeholder="来源"
            value={filters.sourceType || undefined}
            options={REVIEW_FEEDBACK_SOURCE_OPTIONS}
            onChange={value => updateFilter('sourceType', value)}
          />
          <Select
            allowClear
            className="filter-select"
            placeholder="反馈类型"
            value={filters.feedbackType || undefined}
            options={REVIEW_FEEDBACK_TYPE_OPTIONS}
            onChange={value => updateFilter('feedbackType', value)}
          />
          <Select
            allowClear
            className="filter-select"
            placeholder="反馈原因"
            value={filters.reasonType || undefined}
            options={REVIEW_FEEDBACK_REASON_OPTIONS}
            onChange={value => updateFilter('reasonType', value)}
          />
          <Select
            allowClear
            className="filter-select"
            placeholder="缺失上下文"
            value={filters.missingContextType || undefined}
            options={MISSING_CONTEXT_TYPE_OPTIONS}
            onChange={value => updateFilter('missingContextType', value)}
          />
          <Select
            allowClear
            className="filter-select"
            placeholder="状态"
            value={filters.status || undefined}
            options={REVIEW_FEEDBACK_STATUS_OPTIONS}
            onChange={value => updateFilter('status', value)}
          />
          <Switch
            checked={filters.policyCandidate}
            checkedChildren="建议沉淀"
            unCheckedChildren="全部"
            onChange={checked => updateFilter('policyCandidate', checked)}
          />
          <Input
            allowClear
            prefix={<SearchOutlined />}
            placeholder="项目、任务或说明"
            value={filters.keyword || ''}
            onChange={event => updateFilter('keyword', event.target.value)}
            onPressEnter={() => load({ pageNo: 1 })}
          />
          <Button type="primary" onClick={() => load({ pageNo: 1 })}>搜索</Button>
        </Space>
      </Card>
      <Alert
        className="section-gap"
        type="info"
        showIcon
        message={`上下文不足反馈：${contextMissingStats.total || 0} 条`}
        description={(
          <Space direction="vertical" size={4}>
            <Space wrap>
              {(contextMissingStats.byRiskType || []).slice(0, 6).map(item => (
                <Tag key={item.riskType} color="blue">
                  {categoryLabel(item.riskType)} {item.count}
                </Tag>
              ))}
              {!(contextMissingStats.byRiskType || []).length && <Text type="secondary">暂无风险类型分布</Text>}
            </Space>
            <Space wrap>
              {(contextMissingStats.byMissingContextType || []).slice(0, 8).map(item => (
                <Tag key={item.missingContextType} color="orange">
                  {missingContextLabel(item.missingContextType)} {item.count}
                </Tag>
              ))}
              {!(contextMissingStats.byMissingContextType || []).length && <Text type="secondary">暂无缺失上下文类型分布</Text>}
            </Space>
          </Space>
        )}
      />
      {error && <Alert className="section-gap" type="error" showIcon message={error} />}
      <Card className="section-gap">
        <Table
          rowKey="id"
          loading={loading}
          columns={columns}
          dataSource={items}
          tableLayout="fixed"
          scroll={{ x: 1870 }}
          pagination={{
            current: pagination.pageNo,
            pageSize: pagination.pageSize,
            total: pagination.total,
            showTotal: total => `共 ${total} 条`,
            onChange: (pageNo, pageSize) => load({ pageNo, pageSize })
          }}
        />
      </Card>
    </>
  );

  const policyPanel = (
    <>
      <Card>
        <Space wrap className="task-filter-bar">
          <Select
            showSearch
            optionFilterProp="label"
            className="filter-select"
            placeholder="项目"
            value={policyProjectId || undefined}
            options={projectOptions}
            onChange={value => setPolicyProjectId(value || null)}
          />
          <Select
            allowClear
            className="filter-select"
            placeholder="状态"
            value={policyFilters.enabled === null ? undefined : policyFilters.enabled}
            options={[
              { label: '启用', value: true },
              { label: '停用', value: false }
            ]}
            onChange={value => updatePolicyFilter('enabled', value ?? null)}
          />
          <Select
            allowClear
            className="filter-select"
            placeholder="策略类型"
            value={policyFilters.policyType || undefined}
            options={PROJECT_REVIEW_POLICY_TYPE_OPTIONS}
            onChange={value => updatePolicyFilter('policyType', value || null)}
          />
          <Input
            allowClear
            className="filter-select"
            placeholder="风险类型"
            value={policyFilters.riskType || ''}
            onChange={event => updatePolicyFilter('riskType', event.target.value)}
            onPressEnter={() => loadPolicies({ projectId: policyProjectId })}
          />
          <Button type="primary" onClick={() => loadPolicies({ projectId: policyProjectId })}>搜索</Button>
          <Button onClick={() => loadPolicies({ projectId: policyProjectId })} icon={<ReloadOutlined />}>刷新</Button>
        </Space>
      </Card>
      {policyError && <Alert className="section-gap" type="error" showIcon message={policyError} />}
      <Card className="section-gap">
        <Table
          rowKey="id"
          loading={policyLoading}
          columns={policyColumns}
          dataSource={policies}
          tableLayout="fixed"
          scroll={{ x: 1480 }}
          pagination={false}
          locale={{ emptyText: policyProjectId ? <Empty description="暂无项目策略" /> : <Empty description="请先选择项目" /> }}
        />
      </Card>
    </>
  );

  const feedbackTabItems = [
    { key: 'feedbacks', label: '反馈记录', children: feedbackPanel },
    PROJECT_REVIEW_POLICY_UI_ENABLED && { key: 'policies', label: '项目策略', children: policyPanel }
  ].filter(Boolean);
  const displayedFeedbackTabKey = feedbackTabItems.some(item => item.key === activeTabKey)
    ? activeTabKey
    : 'feedbacks';

  return (
    <div className="page-shell">
      <Tabs
        className="feedback-page-tabs"
        activeKey={displayedFeedbackTabKey}
        onChange={setActiveTabKey}
        items={feedbackTabItems}
      />
      <Modal
        title={policyModal.mode === 'edit' ? '编辑项目策略' : '生成项目策略'}
        open={policyModal.open}
        onCancel={closePolicyModal}
        onOk={savePolicy}
        confirmLoading={policySaving}
        okText={policyModal.mode === 'edit' ? '保存' : '生成'}
        cancelText="取消"
        width={720}
      >
        <Space direction="vertical" size="middle" className="full-width policy-modal-body">
          {policyModal.feedback && (
            <Descriptions size="small" column={1} bordered>
              <Descriptions.Item label="来源反馈">
                #{policyModal.feedback.id} {policyModal.feedback.riskTitle || '-'}
              </Descriptions.Item>
              <Descriptions.Item label="反馈原因">
                {policyModal.feedback.reasonType ? reviewFeedbackReasonLabel(policyModal.feedback.reasonType) : '-'}
              </Descriptions.Item>
            </Descriptions>
          )}
          <Space direction="vertical" size={6} className="full-width">
            <Text type="secondary">策略类型</Text>
            <Select
              className="full-width"
              value={policyDraft.policyType}
              options={PROJECT_REVIEW_POLICY_TYPE_OPTIONS}
              onChange={value => setPolicyDraft(current => ({ ...current, policyType: value }))}
            />
          </Space>
          <Space direction="vertical" size={6} className="full-width">
            <Text type="secondary">风险类型</Text>
            <Input
              value={policyDraft.riskType}
              placeholder="例如 TRANSACTION"
              onChange={event => setPolicyDraft(current => ({ ...current, riskType: event.target.value }))}
            />
          </Space>
          <Space direction="vertical" size={6} className="full-width">
            <Text type="secondary">标题</Text>
            <Input
              value={policyDraft.title}
              maxLength={255}
              onChange={event => setPolicyDraft(current => ({ ...current, title: event.target.value }))}
            />
          </Space>
          <Space direction="vertical" size={6} className="full-width">
            <Text type="secondary">内容</Text>
            <Input.TextArea
              rows={6}
              maxLength={8000}
              value={policyDraft.content}
              onChange={event => setPolicyDraft(current => ({ ...current, content: event.target.value }))}
            />
          </Space>
          <Switch
            checked={policyDraft.enabled}
            checkedChildren="启用"
            unCheckedChildren="停用"
            onChange={checked => setPolicyDraft(current => ({ ...current, enabled: checked }))}
          />
        </Space>
      </Modal>
    </div>
  );
}

function SettingsPage() {
  const location = useLocation();
  const redirectRoute = resolveSettingsRedirect(location.pathname, location.search, location.hash);
  if (redirectRoute) return <Navigate to={redirectRoute} replace />;
  if (!resolveSettingsSection(location.pathname)) {
    return <Navigate to={DEFAULT_SETTINGS_ROUTE} replace />;
  }
  if (resolveSettingsSection(location.pathname)?.contentKey === 'review-memory') {
    return <TaskWorkspaceShell><ReviewMemoryPage /></TaskWorkspaceShell>;
  }
  return <TemplateConfig />;
}

function ReleaseNotesPage() {
  const [activeReleaseId, setActiveReleaseId] = useState(releaseNotes[0]?.id || null);

  return (
    <TaskWorkspaceShell>
      <Paper variant="outlined" className="release-page-shell" sx={{ p: { xs: 1.5, md: 2.25 }, borderRadius: 1, backgroundColor: '#ffffff' }}>
        <div className="release-list">
          {releaseNotes.map((item, index) => {
            const isActive = activeReleaseId === item.id;
            const isLast = index === releaseNotes.length - 1;
            const visibleHighlights = (item.highlights || []).slice(0, 3);
            return (
              <article
                key={item.id}
                className={`release-entry ${isActive ? 'is-active' : ''}`}
                style={{ '--item-index': index }}
                onMouseEnter={() => setActiveReleaseId(item.id)}
                onFocus={() => setActiveReleaseId(item.id)}
              >
                <div className="release-track">
                  <Text className="release-date">{item.releaseDate}</Text>
                  <button
                    type="button"
                    className="release-marker"
                    aria-label={`${item.version} ${item.title}`}
                    onMouseEnter={() => setActiveReleaseId(item.id)}
                    onFocus={() => setActiveReleaseId(item.id)}
                    onClick={() => setActiveReleaseId(item.id)}
                  >
                    <span className="release-marker-core" />
                    <span className="release-marker-ripple" />
                  </button>
                  {!isLast && <span className="release-track-line" aria-hidden="true" />}
                </div>
                <div className="release-card">
                  <div className="release-card-head">
                    <div>
                      <Text className="release-version">{item.version}</Text>
                      <Title level={4}>{item.title}</Title>
                    </div>
                    <Space wrap>
                      {(item.tags || []).map(tag => (
                        <Tag key={tag} className="release-tag">
                          {tag}
                        </Tag>
                      ))}
                    </Space>
                  </div>
                  <Paragraph className="release-summary">{item.summary}</Paragraph>
                  <ul className="release-highlights">
                    {visibleHighlights.map(highlight => (
                      <li key={highlight}>{highlight}</li>
                    ))}
                  </ul>
                </div>
              </article>
            );
          })}
        </div>
      </Paper>
    </TaskWorkspaceShell>
  );
}

function HelpCodeBlock({ children }) {
  return <pre className="help-code-block">{children}</pre>;
}

function HelpPage() {
  return (
    <TaskWorkspaceShell>
      <Paper variant="outlined" className="help-page-shell" sx={{ p: { xs: 1.5, md: 2.25 }, borderRadius: 1, backgroundColor: '#ffffff', maxWidth: 1180, width: '100%', mx: 'auto' }}>
        <div className="help-section-list">
        <section className="help-section">
          <div className="help-section-number">一</div>
          <div className="help-section-content">
            <Title level={3}>配置 GitLab Webhook</Title>
            <Paragraph>进入需要接入的平台项目：</Paragraph>
            <HelpCodeBlock>GitLab 项目 -&gt; Settings -&gt; Webhooks</HelpCodeBlock>
            <Paragraph>将示例域名替换为你的平台域名：</Paragraph>
            <HelpCodeBlock>https://review.example.com/api/webhooks/gitlab/merge-request</HelpCodeBlock>
            <Paragraph>打勾：</Paragraph>
            <Space wrap>
              <Tag color="blue">Merge request events</Tag>
              <Tag color="cyan">Push events</Tag>
            </Space>
            <Paragraph className="help-paragraph-gap">Secret Token 保持为空即可。</Paragraph>
            <Paragraph>保存后可以点击 GitLab 的测试按钮确认平台是否能收到请求。</Paragraph>
          </div>
        </section>

        <section className="help-section">
          <div className="help-section-number">二</div>
          <div className="help-section-content">
            <Title level={3}>配置钉钉机器人</Title>
            <Paragraph>在用于接收审查结果的钉钉群中创建机器人：</Paragraph>
            <HelpCodeBlock>群设置 -&gt; 机器人 -&gt; 添加机器人 -&gt; 自定义机器人</HelpCodeBlock>
            <Paragraph>安全设置选择关键词，并填写：</Paragraph>
            <HelpCodeBlock>变更审查结果</HelpCodeBlock>
            <Alert
              className="help-alert"
              type="warning"
              showIcon
              title="公网 IP 白名单可作为备选，但平台出口 IP 可能随网络、部署或云资源调整而变化，后续维护成本更高。"
            />
            <Paragraph>
              创建完成后，钉钉会生成机器人 Webhook URL。拿到 URL 后，只在平台“设置”页中配置。
            </Paragraph>
          </div>
        </section>

        <section className="help-section">
          <div className="help-section-number">三</div>
          <div className="help-section-content">
            <Title level={3}>配置平台项目</Title>
            <Paragraph>进入平台：</Paragraph>
            <HelpCodeBlock>设置 -&gt; 项目配置</HelpCodeBlock>
            <Paragraph>
              在机器人库中保存上一步复制的 Webhook URL 并启用机器人，再为需要接收通知的项目选择对应机器人。
              平台只按项目配置发送通知；项目未关联可用机器人时，本次通知会记录为跳过。
            </Paragraph>
            <Paragraph>
              首次收到 GitLab Webhook 后，平台自动创建项目并绑定文件审查模板。可在项目配置中修改 AI Review Profile、触发策略和通知机器人。审查时按每个变更文件的路径选择检查清单。
            </Paragraph>
          </div>
        </section>
        </div>
      </Paper>
    </TaskWorkspaceShell>
  );
}

function HomePage() {
  const location = useLocation();
  const legacyTaskId = new URLSearchParams(location.search).get('taskId');

  if (legacyTaskId) {
    return <Navigate to={`/tasks/${legacyTaskId}`} replace />;
  }

  return new URLSearchParams(location.search).get('view') === 'diagnostics'
    ? <CommandCenterPage />
    : <AgentRuntimeDashboard />;
}

const APP_SHELL_NAV_ICONS = {
  overview: <DashboardOutlined />,
  tasks: <FileSearchOutlined />,
  settings: <SettingOutlined />
};

function appShellMenuItems(items) {
  return items.map(item => ({
    key: item.key,
    icon: APP_SHELL_NAV_ICONS[item.icon],
    label: item.label,
    title: item.label,
    children: item.children ? appShellMenuItems(item.children) : undefined
  }));
}

function AppShellBrand({ compact = false, onClick }) {
  return (
    <button
      aria-label="返回运行总览"
      className={`app-shell-brand${compact ? ' app-shell-brand-compact' : ''}`}
      type="button"
      onClick={onClick}
    >
      <img alt="" className="app-shell-brand-icon" src="/favicon.png" />
      {!compact && <span>AI代码质量审查平台</span>}
    </button>
  );
}

function AppShellMenu({
  collapsed = false,
  items,
  openKeys,
  selectedKey,
  onNavigate,
  onOpenChange
}) {
  return (
    <Menu
      className="app-shell-menu"
      inlineCollapsed={collapsed}
      items={appShellMenuItems(items)}
      mode="inline"
      selectedKeys={selectedKey ? [selectedKey] : []}
      openKeys={collapsed ? undefined : openKeys}
      onClick={({ key }) => onNavigate(key)}
      onOpenChange={collapsed ? undefined : onOpenChange}
    />
  );
}

function useAppShellViewport() {
  const [mode, setMode] = useState(() => (
    typeof window === 'undefined' ? 'desktop' : resolveAppShellViewport(window.innerWidth)
  ));

  useEffect(() => {
    const update = () => setMode(resolveAppShellViewport(window.innerWidth));
    update();
    window.addEventListener('resize', update);
    return () => window.removeEventListener('resize', update);
  }, []);

  return mode;
}

function appShellLocalStorage() {
  try {
    return typeof window === 'undefined' ? null : window.localStorage;
  } catch {
    return null;
  }
}

function AppFrame() {
  const location = useLocation();
  const navigate = useNavigate();
  const route = currentRoute(location);
  const isCommandCenterRoute = location.pathname === HOME_ROUTE;
  const isTaskDetailRoute = /^\/tasks\/[^/]+\/?$/.test(location.pathname);
  const isReleaseRoute = location.pathname.startsWith(RELEASES_ROUTE);
  const isHelpRoute = location.pathname.startsWith(HELP_ROUTE);
  const viewportMode = useAppShellViewport();
  const navigationTriggerRef = useRef(null);
  const [desktopSidebarCollapsed, setDesktopSidebarCollapsed] = useState(() => (
    readSidebarCollapsedPreference(appShellLocalStorage())
  ));
  const [temporaryNavigationOpen, setTemporaryNavigationOpen] = useState(false);
  const [jobQueue, setJobQueue] = useState({ activeCount: 0, groups: [] });
  const [jobQueueOpen, setJobQueueOpen] = useState(false);
  const [failureNotifications, setFailureNotifications] = useState({ failureCount: 0, items: [] });
  const [failureNotificationsOpen, setFailureNotificationsOpen] = useState(false);
  const frameDrawerOpenRef = useRef({ queue: false, failures: false });
  const frameRequestsRef = useRef({ queue: null, failures: null });
  const frameMountedRef = useRef(false);
  const [reviewWorkspaceMode, setReviewWorkspaceMode] = useState('RESULT');
  const reportReviewWorkspaceMode = useCallback(mode => {
    setReviewWorkspaceMode(normalizeReviewWorkspaceMode(mode));
  }, []);
  const reviewWorkspaceFrame = resolveReviewWorkspaceFrame(
    reviewWorkspaceMode,
    isTaskDetailRoute
  );
  const reviewWorkspaceContextValue = useMemo(() => ({
    mode: reviewWorkspaceFrame.mode,
    reportMode: reportReviewWorkspaceMode
  }), [reviewWorkspaceFrame.mode, reportReviewWorkspaceMode]);
  const navigationItems = useMemo(buildAppShellNavigation, []);
  const selectedNavigationKey = resolveAppShellSelectedKey(location.pathname, navigationItems);
  const [openNavigationKeys, setOpenNavigationKeys] = useState(['/settings']);

  useEffect(() => {
    const activeParentKeys = resolveAppShellOpenKeys(selectedNavigationKey, navigationItems);
    if (!activeParentKeys.length) return;
    setOpenNavigationKeys(current => {
      const missingKeys = activeParentKeys.filter(key => !current.includes(key));
      return missingKeys.length ? [...current, ...missingKeys] : current;
    });
  }, [navigationItems, selectedNavigationKey]);

  const loadFrameResource = useCallback(kind => {
    if (
      !frameMountedRef.current
      || document.hidden === true
      || document.visibilityState === 'hidden'
    ) return Promise.resolve(null);
    const existing = frameRequestsRef.current[kind];
    if (existing) return existing.promise;

    const controller = new AbortController();
    const request = { controller, promise: null };
    frameRequestsRef.current[kind] = request;
    request.promise = (async () => {
      try {
        const data = await fetchApi(
          kind === 'queue'
            ? '/api/code-quality-reviews/job-queue'
            : '/api/code-quality-reviews/failure-notifications',
          { signal: controller.signal }
        );
        if (!frameMountedRef.current || controller.signal.aborted) return null;
        if (kind === 'queue') {
          setJobQueue(data || { activeCount: 0, groups: [] });
        } else {
          setFailureNotifications(data || { failureCount: 0, items: [] });
        }
        return data;
      } catch {
        if (!frameMountedRef.current || controller.signal.aborted) return null;
        if (kind === 'queue') {
          setJobQueue({ activeCount: 0, groups: [] });
        } else {
          setFailureNotifications({ failureCount: 0, items: [] });
        }
        return null;
      } finally {
        if (frameRequestsRef.current[kind] === request) {
          frameRequestsRef.current[kind] = null;
        }
      }
    })();
    return request.promise;
  }, []);

  const abortFrameRequests = useCallback(() => {
    for (const kind of ['queue', 'failures']) {
      frameRequestsRef.current[kind]?.controller.abort();
      frameRequestsRef.current[kind] = null;
    }
  }, []);

  const loadJobQueue = useCallback(
    () => loadFrameResource('queue'),
    [loadFrameResource]
  );

  const loadFailureNotifications = useCallback(
    () => loadFrameResource('failures'),
    [loadFrameResource]
  );

  const openJobQueue = useCallback(() => {
    frameDrawerOpenRef.current.queue = true;
    setJobQueueOpen(true);
    loadJobQueue();
  }, [loadJobQueue]);

  const openFailureNotifications = useCallback(() => {
    frameDrawerOpenRef.current.failures = true;
    setFailureNotificationsOpen(true);
    loadFailureNotifications();
  }, [loadFailureNotifications]);

  const closeJobQueue = useCallback(() => {
    frameDrawerOpenRef.current.queue = false;
    setJobQueueOpen(false);
  }, []);

  const closeFailureNotifications = useCallback(() => {
    frameDrawerOpenRef.current.failures = false;
    setFailureNotificationsOpen(false);
  }, []);

  const openTaskFromQueue = (taskId) => {
    if (!taskId) return;
    frameDrawerOpenRef.current.queue = false;
    frameDrawerOpenRef.current.failures = false;
    setJobQueueOpen(false);
    setFailureNotificationsOpen(false);
    navigate(`/tasks/${taskId}`, { state: { from: route } });
  };

  const cancelJobFromQueue = async job => {
    if (!job?.id) return;
    try {
      await fetchApi(`/api/code-quality-reviews/job-queue/${job.id}/cancel`, { method: 'POST' });
      message.success('调度任务已中断');
      loadJobQueue();
    } catch (err) {
      message.error(err.message);
    }
  };

  useEffect(() => {
    if (!isTaskDetailRoute) {
      setReviewWorkspaceMode('RESULT');
    }
  }, [isTaskDetailRoute, location.pathname]);

  useEffect(() => {
    frameMountedRef.current = true;
    let timer = null;
    let disposed = false;
    const clearTimer = () => {
      if (timer !== null) {
        window.clearTimeout(timer);
        timer = null;
      }
    };
    const pause = () => {
      clearTimer();
      abortFrameRequests();
    };
    const refreshAndSchedule = async () => {
      clearTimer();
      if (
        disposed
        || document.hidden === true
        || document.visibilityState === 'hidden'
      ) return;
      if (isCommandCenterRoute) {
        const drawerRequests = [];
        if (frameDrawerOpenRef.current.queue) drawerRequests.push(loadJobQueue());
        if (frameDrawerOpenRef.current.failures) drawerRequests.push(loadFailureNotifications());
        await Promise.all(drawerRequests);
        return;
      }
      await Promise.all([loadJobQueue(), loadFailureNotifications()]);
      if (
        !disposed
        && !isCommandCenterRoute
        && document.hidden !== true
        && document.visibilityState !== 'hidden'
      ) {
        timer = window.setTimeout(refreshAndSchedule, 5000);
      }
    };
    const lifecycle = createVisibilityRefreshLifecycle({
      onPause: pause,
      onResume: refreshAndSchedule
    });
    lifecycle.start();

    return () => {
      disposed = true;
      frameMountedRef.current = false;
      lifecycle.dispose();
      pause();
    };
  }, [abortFrameRequests, isCommandCenterRoute, loadFailureNotifications, loadJobQueue]);

  useEffect(() => {
    window.addEventListener(JOB_QUEUE_REFRESH_EVENT, loadJobQueue);
    window.addEventListener(FAILURE_NOTIFICATION_REFRESH_EVENT, loadFailureNotifications);
    return () => {
      window.removeEventListener(JOB_QUEUE_REFRESH_EVENT, loadJobQueue);
      window.removeEventListener(FAILURE_NOTIFICATION_REFRESH_EVENT, loadFailureNotifications);
    };
  }, [loadFailureNotifications, loadJobQueue]);

  const appFrameOperationsValue = useMemo(() => ({
    jobQueue,
    failureNotifications,
    jobQueueOpen,
    failureNotificationsOpen,
    openJobQueue,
    openFailureNotifications
  }), [
    failureNotifications,
    failureNotificationsOpen,
    jobQueue,
    jobQueueOpen,
    openFailureNotifications,
    openJobQueue
  ]);

  const restoreNavigationTriggerFocus = useCallback(() => {
    window.setTimeout(() => navigationTriggerRef.current?.focus(), 0);
  }, []);

  const closeTemporaryNavigation = useCallback((restoreFocus = false) => {
    setTemporaryNavigationOpen(false);
    if (restoreFocus) restoreNavigationTriggerFocus();
  }, [restoreNavigationTriggerFocus]);

  const navigateFromShell = useCallback(key => {
    const performNavigation = () => {
      closeTemporaryNavigation(viewportMode !== 'desktop');
      navigate(key, { state: { from: route } });
    };
    requestSettingsNavigation(performNavigation);
  }, [closeTemporaryNavigation, navigate, route, viewportMode]);

  const toggleDesktopSidebar = useCallback(() => {
    setDesktopSidebarCollapsed(collapsed => {
      const next = !collapsed;
      writeSidebarCollapsedPreference(appShellLocalStorage(), next);
      return next;
    });
  }, []);

  useEffect(() => {
    setTemporaryNavigationOpen(false);
  }, [reviewWorkspaceFrame.immersive, viewportMode]);

  useEffect(() => {
    if (viewportMode !== 'tablet' || !temporaryNavigationOpen) return undefined;
    const onKeyDown = event => {
      if (event.key === 'Escape') closeTemporaryNavigation(true);
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [closeTemporaryNavigation, temporaryNavigationOpen, viewportMode]);

  return (
    <AppFrameOperationsContext.Provider value={appFrameOperationsValue}>
      <ReviewWorkspaceModeContext.Provider value={reviewWorkspaceContextValue}>
      <Layout
        className={`app-layout${reviewWorkspaceFrame.immersive ? ' app-layout-review-immersive' : ''}`}
        data-app-frame-background-polling={isCommandCenterRoute ? 'paused' : 'active'}
        data-app-frame-job-queue-open={jobQueueOpen ? 'true' : 'false'}
        data-app-frame-failure-open={failureNotificationsOpen ? 'true' : 'false'}
      >
        {!reviewWorkspaceFrame.immersive && viewportMode !== 'mobile' && (
          <Sider
            className="app-sidebar"
            collapsed={viewportMode === 'tablet' || desktopSidebarCollapsed}
            collapsedWidth={72}
            theme="light"
            width={224}
          >
            <AppShellBrand
              compact={viewportMode === 'tablet' || desktopSidebarCollapsed}
              onClick={() => navigateFromShell(HOME_ROUTE)}
            />
            <nav aria-label="主导航" className="app-sidebar-navigation">
              <AppShellMenu
                collapsed={viewportMode === 'tablet' || desktopSidebarCollapsed}
                items={navigationItems}
                openKeys={openNavigationKeys}
                selectedKey={selectedNavigationKey}
                onNavigate={navigateFromShell}
                onOpenChange={setOpenNavigationKeys}
              />
            </nav>
            <Tooltip
              placement="right"
              title={viewportMode === 'tablet'
                ? '展开菜单'
                : desktopSidebarCollapsed ? '展开菜单' : '收起菜单'}
            >
              <Button
                ref={viewportMode === 'tablet' ? navigationTriggerRef : undefined}
                aria-label={viewportMode === 'tablet'
                  ? '展开菜单'
                  : desktopSidebarCollapsed ? '展开菜单' : '收起菜单'}
                className="app-sidebar-toggle"
                icon={viewportMode === 'tablet'
                  ? <MenuUnfoldOutlined />
                  : desktopSidebarCollapsed ? <MenuUnfoldOutlined /> : <MenuFoldOutlined />}
                type="text"
                onClick={viewportMode === 'tablet'
                  ? () => setTemporaryNavigationOpen(true)
                  : toggleDesktopSidebar}
              />
            </Tooltip>
          </Sider>
        )}

        {!reviewWorkspaceFrame.immersive && viewportMode === 'tablet' && (
          <Drawer
            afterOpenChange={open => { if (!open) restoreNavigationTriggerFocus(); }}
            className="app-sidebar-tablet-drawer"
            closable={false}
            keyboard
            open={temporaryNavigationOpen}
            placement="left"
            rootStyle={{ left: 72 }}
            title={<AppShellBrand onClick={() => navigateFromShell(HOME_ROUTE)} />}
            width={224}
            onClose={() => closeTemporaryNavigation(false)}
          >
            <nav aria-label="展开的主导航">
              <AppShellMenu
                items={navigationItems}
                openKeys={openNavigationKeys}
                selectedKey={selectedNavigationKey}
                onNavigate={navigateFromShell}
                onOpenChange={setOpenNavigationKeys}
              />
            </nav>
          </Drawer>
        )}

        {!reviewWorkspaceFrame.immersive && viewportMode === 'mobile' && (
          <Drawer
            afterOpenChange={open => { if (!open) restoreNavigationTriggerFocus(); }}
            className="app-sidebar-mobile-drawer"
            closable
            keyboard
            open={temporaryNavigationOpen}
            placement="left"
            title={<AppShellBrand onClick={() => navigateFromShell(HOME_ROUTE)} />}
            size="min(280px, 88vw)"
            onClose={() => closeTemporaryNavigation(false)}
          >
            <nav aria-label="移动端主导航">
              <AppShellMenu
                items={navigationItems}
                openKeys={openNavigationKeys}
                selectedKey={selectedNavigationKey}
                onNavigate={navigateFromShell}
                onOpenChange={setOpenNavigationKeys}
              />
            </nav>
          </Drawer>
        )}

        <Layout className="app-main-layout">
          {!reviewWorkspaceFrame.immersive && (
            <Header className="app-header">
              <div className="app-global-header-leading">
                {viewportMode === 'mobile' && (
                  <>
                    <Button
                      ref={navigationTriggerRef}
                      aria-label="打开主菜单"
                      className="app-mobile-menu-trigger"
                      icon={<MenuOutlined />}
                      type="text"
                      onClick={() => setTemporaryNavigationOpen(true)}
                    />
                    <AppShellBrand compact onClick={() => navigateFromShell(HOME_ROUTE)} />
                  </>
                )}
              </div>
              <div className="header-actions">
                <Tooltip title="帮助">
                  <Button
                    aria-label="帮助"
                    icon={<QuestionCircleOutlined />}
                    type={isHelpRoute ? 'primary' : 'text'}
                    onClick={() => navigateFromShell(HELP_ROUTE)}
                  >
                    <span className="app-header-action-label">帮助</span>
                  </Button>
                </Tooltip>
                <Tooltip title="版本">
                  <Button
                    aria-label="版本"
                    icon={<ClockCircleOutlined />}
                    type={isReleaseRoute ? 'primary' : 'text'}
                    onClick={() => navigateFromShell(RELEASES_ROUTE)}
                  >
                    <span className="app-header-action-label">版本</span>
                  </Button>
                </Tooltip>
                <Tooltip title="AI Review 失败通知">
                  <Badge count={failureNotifications?.failureCount || 0} size="small">
                    <Button
                      aria-label="AI Review 失败通知"
                      danger={Boolean(failureNotifications?.failureCount)}
                      icon={<BellOutlined />}
                      type={failureNotifications?.failureCount ? 'primary' : 'text'}
                      onClick={openFailureNotifications}
                    />
                  </Badge>
                </Tooltip>
                <Tooltip title="AI Review 调度队列">
                  <Badge count={jobQueue?.activeCount || 0} size="small">
                    <Button
                      aria-label="AI Review 调度队列"
                      icon={<ClusterOutlined />}
                      type={jobQueue?.activeCount ? 'primary' : 'text'}
                      onClick={openJobQueue}
                    />
                  </Badge>
                </Tooltip>
              </div>
            </Header>
          )}
          <Content className={reviewWorkspaceFrame.immersive ? 'app-content-review-immersive' : 'app-content'}>
            <Routes>
              <Route path={HOME_ROUTE} element={<HomePage />} />
              <Route path={TASK_LIST_ROUTE} element={<TaskListPage />} />
              <Route path={`${TASK_LIST_ROUTE}/:taskId`} element={<TaskDetailPage />} />
              <Route
                path={FEEDBACK_ROUTE}
                element={REVIEW_LEARNING_UI_ENABLED ? <RiskFeedbackPage /> : <Navigate to={TASK_LIST_ROUTE} replace />}
              />
              <Route path={`${SETTINGS_ROUTE}/*`} element={<SettingsPage />} />
              <Route path={RELEASES_ROUTE} element={<ReleaseNotesPage />} />
              <Route path={HELP_ROUTE} element={<HelpPage />} />
              <Route path="*" element={<Navigate to={HOME_ROUTE} replace />} />
            </Routes>
          </Content>
        </Layout>
        <JobQueueModal
          open={jobQueueOpen}
          queue={jobQueue}
          onClose={closeJobQueue}
          onOpenTask={openTaskFromQueue}
          onCancelJob={cancelJobFromQueue}
        />
        <FailureNotificationsModal
          open={failureNotificationsOpen}
          notifications={failureNotifications}
          onClose={closeFailureNotifications}
          onOpenTask={openTaskFromQueue}
        />
      </Layout>
      </ReviewWorkspaceModeContext.Provider>
    </AppFrameOperationsContext.Provider>
  );
}

export default function App() {
  return <AppFrame />;
}
