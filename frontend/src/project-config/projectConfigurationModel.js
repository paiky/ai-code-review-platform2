export const TARGET_TYPE_OPTIONS = Object.freeze([
  { value: 'BACKEND', label: '后端', color: 'green' },
  { value: 'WEB_PC', label: 'PC Web', color: 'blue' },
  { value: 'APP_IOS', label: 'iOS', color: 'purple' },
  { value: 'APP_ANDROID', label: 'Android', color: 'magenta' },
  { value: 'APP_CROSS_PLATFORM', label: '跨端', color: 'cyan' },
  { value: 'GENERAL', label: '通用', color: 'default' }
]);

export const EMPTY_PROJECT_FILTERS = Object.freeze({
  keyword: '',
  notificationStatus: undefined,
  reviewStatus: undefined
});

export const EMPTY_WEBHOOK_FILTERS = Object.freeze({
  keyword: '',
  status: undefined,
  lastTestStatus: undefined
});

export function projectDisplayName(project) {
  const raw = String(project?.name || '').trim();
  if (!raw) return `项目 ${project?.id || '-'}`;
  const segments = raw.split('/').filter(Boolean);
  return segments.at(-1) || raw;
}

export function projectRepositoryUrl(project) {
  const repositoryUrl = String(project?.repositoryUrl || '').trim();
  if (!repositoryUrl) return null;
  try {
    const url = new URL(repositoryUrl);
    return ['http:', 'https:'].includes(url.protocol) ? repositoryUrl : null;
  } catch {
    return null;
  }
}

export function normalizePage(data, fallbackPageNo = 1, fallbackPageSize = 20) {
  return {
    items: Array.isArray(data?.items) ? data.items : [],
    total: Number(data?.total || 0),
    pageNo: Number(data?.pageNo || fallbackPageNo),
    pageSize: Number(data?.pageSize || fallbackPageSize)
  };
}

export function normalizeProjectConfiguration(configuration) {
  const targetConfig = configuration?.targetConfig || {};
  const reviewSettings = configuration?.reviewSettings || {};
  return {
    profileCode: configuration && 'profileCode' in configuration
      ? configuration.profileCode : targetConfig.codeQualityProfileCode || null,
    aiReviewModels: Array.isArray(configuration?.aiReviewModels)
      ? configuration.aiReviewModels.map((item, index) => ({
        reviewKey: item.reviewKey || `${String(item.providerCode || 'provider').toLowerCase()}-${index + 1}`,
        providerCode: item.providerCode,
        modelName: item.modelName || null,
        displayName: item.displayName || item.modelName || item.providerCode,
        enabled: item.enabled !== false,
        sortOrder: Number(item.sortOrder ?? ((index + 1) * 10))
      }))
      : [],
    autoFixEditable: configuration?.autoFixEditable === true,
    reviewSettings: {
      triggerOnMr: reviewSettings.triggerOnMr !== false,
      triggerOnPush: Boolean(reviewSettings.triggerOnPush),
      autoFixEnabled: reviewSettings.autoFixEnabled === true,
      pushBranchPatterns: Array.isArray(reviewSettings.pushBranchPatterns)
        ? reviewSettings.pushBranchPatterns
        : ['develop', 'feature/*', 'bugfix/*', 'hotfix/*'],
      pushMinChangedFiles: Number(reviewSettings.pushMinChangedFiles ?? 10),
      pushMinDiffBytes: Number(reviewSettings.pushMinDiffBytes ?? 30000),
      pushMinCommitCount: Number(reviewSettings.pushMinCommitCount ?? 3),
      pushMaxChangedFiles: Number(reviewSettings.pushMaxChangedFiles ?? -1),
      pushMaxDiffBytes: Number(reviewSettings.pushMaxDiffBytes ?? -1),
      pushDebounceSeconds: Number(reviewSettings.pushDebounceSeconds ?? 300)
    },
    memorySettings: configuration?.memorySettings ? {
      enabled: configuration.memorySettings.enabled === true,
      version: configuration.memorySettings.version,
      schemaReady: configuration.memorySettings.schemaReady === true
    } : null,
    webhookIds: Array.isArray(configuration?.webhookIds) ? configuration.webhookIds.map(Number) : []
  };
}

export function configurationFingerprint(value) {
  return JSON.stringify(value || null);
}

export function webhookTestMeta(status) {
  switch (String(status || 'UNTESTED').toUpperCase()) {
    case 'SUCCESS':
      return { label: '测试成功', color: 'success' };
    case 'FAILED':
      return { label: '测试失败', color: 'error' };
    case 'SKIPPED':
      return { label: '已跳过', color: 'warning' };
    default:
      return { label: '未测试', color: 'default' };
  }
}

export function formatDateTime(value) {
  if (!value) return '-';
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return value;
  return new Intl.DateTimeFormat('zh-CN', {
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit'
  }).format(date);
}
