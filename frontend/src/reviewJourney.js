import {
  collectAgentTraceEvents,
  getLatestAgentTraceScope,
  isAgentHeartbeatProgressEvent,
  isAgentTraceProgressEvent,
  isEventInAgentTraceScope,
  summarizeAgentTrace
} from './agentReviewTrace.js';
import {
  buildSafeTraceEvent,
  buildSafeTraceViewModel,
  groupSafeTraceEvents,
  summarizeTraceRetrieval,
  traceRetrievalReason
} from './safeTracePresentation.js';

export const REVIEW_JOURNEY_STAGE_STATUSES = Object.freeze([
  'WAITING',
  'ACTIVE',
  'SUCCESS',
  'WARNING',
  'FAILED',
  'SKIPPED',
  'CANCELLED'
]);

export const REVIEW_JOURNEY_STAGE_DEFINITIONS = Object.freeze([
  Object.freeze({
    id: 'scheduling',
    title: '排队与调度',
    detailKind: 'SCHEDULING',
    phases: Object.freeze([
      'QUEUED',
      'AGENT_QUEUED',
      'STARTED',
      'REQUEST_BUILT',
      'PROVIDER_SELECTED',
      'REQUEST_VALIDATED'
    ])
  }),
  Object.freeze({
    id: 'preflight',
    title: '确定性预检',
    detailKind: 'PREFLIGHT',
    phases: Object.freeze([
      'DETERMINISTIC_PRECHECK_STARTED',
      'DETERMINISTIC_PRECHECK_COMPLETED',
      'DETERMINISTIC_PRECHECK_FAILED',
      'DETERMINISTIC_PRECHECK_REUSED'
    ])
  }),
  Object.freeze({
    id: 'context',
    title: '上下文准备',
    detailKind: 'CONTEXT',
    phases: Object.freeze([
      'CONTEXT_PACK_BUILT',
      'FILE_RULES_RESOLVED',
      'LOCAL_REPO_PREPARE_STARTED',
      'LOCAL_REPO_PREPARED',
      'LOCAL_REPO_PREPARE_FAILED',
      'PROJECT_POLICY_BUILD_STARTED',
      'PROJECT_POLICY_BUILD_COMPLETED',
      'PROJECT_POLICY_BUILD_FAILED',
      'AGENT_INPUT_BUILD_STARTED',
      'AGENT_INPUT_BUILD_COMPLETED',
      'AGENT_INPUT_BUILD_FAILED',
      'AGENT_JOB_CREATE_STARTED',
      'AGENT_JOB_CREATE_COMPLETED',
      'AGENT_JOB_CREATE_FAILED',
      'LOCAL_CONTEXT_RETRIEVED',
      'LOCAL_CONTEXT_RETRIEVE_FAILED'
    ])
  }),
  Object.freeze({
    id: 'model-review',
    title: '模型 Review',
    detailKind: 'MODEL_REVIEW',
    phases: Object.freeze([
      'AGENT_RECLAIMED',
      'AGENT_ANALYZING',
      'AGENT_TOOL_ACTIVITY',
      'AGENT_CONVERGING',
      'AGENT_SUBMITTING',
      'AGENT_SUBMIT_VALIDATION_FAILED',
      'AGENT_REVIEW_SUBMITTED',
      'AGENT_OUTPUT_CONVERGENCE_FAILED',
      'AGENT_HEARTBEAT',
      'PROVIDER_START',
      'HTTP_REQUEST_START'
    ])
  }),
  Object.freeze({
    id: 'parse-save',
    title: '解析与保存',
    detailKind: 'PARSE_SAVE',
    phases: Object.freeze([
      'OUTPUT_EXTRACTED',
      'JSON_PARSE_START',
      'JSON_PARSE_FAILED',
      'SAVE_RESULT',
      'RESULT_SAVED',
      'SAVE_FAILED'
    ])
  }),
  Object.freeze({
    id: 'terminal',
    title: '审查终态',
    detailKind: 'TERMINAL',
    phases: Object.freeze([
      'AGENT_FINISHED',
      'AGENT_PARTIAL',
      'AGENT_FALLBACK',
      'AGENT_FALLBACK_QUEUED',
      'AGENT_CANCELLED',
      'FINISHED',
      'FAILED',
      'JOB_INTERRUPTED'
    ])
  })
]);

export const TASK_SHARED_PREFLIGHT_PHASES = Object.freeze([
  'DETERMINISTIC_PRECHECK_STARTED',
  'DETERMINISTIC_PRECHECK_COMPLETED',
  'DETERMINISTIC_PRECHECK_FAILED'
]);

const taskSharedPreflightPhases = new Set(TASK_SHARED_PREFLIGHT_PHASES);
const agentGroupedStages = [
  { id: 'context', title: '审查准备', detailKind: 'CONTEXT' },
  { id: 'scheduling', title: '排队与领取', detailKind: 'SCHEDULING' },
  { id: 'group-plan', title: 'Diff 补取与分组', detailKind: 'GROUP_PLAN' },
  { id: 'model-review', title: '分组审查', detailKind: 'MODEL_REVIEW' },
  { id: 'terminal', title: '汇总与保存', detailKind: 'TERMINAL' }
];
const stageByFixedPhase = new Map(
  REVIEW_JOURNEY_STAGE_DEFINITIONS.flatMap(stage => (
    stage.phases.map(phase => [phase, stage.id])
  ))
);
const providerPhasePattern = /^(OPENAI|ANTHROPIC|DEEPSEEK|XIAOMIMO|GLM|CUSTOM)_(REQUEST|RESPONSE|FAILED)$/;
const providerParsedPattern = /^(OPENAI|ANTHROPIC|DEEPSEEK|XIAOMIMO|GLM|CUSTOM)_PARSED$/;
const cancellationPhases = new Set(['AGENT_CANCELLED', 'JOB_INTERRUPTED']);
const warningPhases = new Set([
  'DETERMINISTIC_PRECHECK_FAILED',
  'LOCAL_REPO_PREPARE_FAILED',
  'PROJECT_POLICY_BUILD_FAILED',
  'AGENT_INPUT_BUILD_FAILED',
  'AGENT_JOB_CREATE_FAILED',
  'LOCAL_CONTEXT_RETRIEVE_FAILED',
  'AGENT_SUBMIT_VALIDATION_FAILED',
  'AGENT_OUTPUT_CONVERGENCE_FAILED',
  'AGENT_FALLBACK',
  'AGENT_FALLBACK_QUEUED'
]);
const terminalSuccessPhases = new Set(['AGENT_FINISHED', 'FINISHED']);
const runtimeQueuePhases = new Set(['QUEUED', 'AGENT_QUEUED']);
const dispatchInFlightPhases = new Set([
  'DETERMINISTIC_PRECHECK_STARTED',
  'DETERMINISTIC_PRECHECK_COMPLETED',
  'DETERMINISTIC_PRECHECK_FAILED',
  'LOCAL_REPO_PREPARE_STARTED',
  'LOCAL_REPO_PREPARED',
  'PROJECT_POLICY_BUILD_STARTED',
  'PROJECT_POLICY_BUILD_COMPLETED',
  'AGENT_INPUT_BUILD_STARTED',
  'AGENT_INPUT_BUILD_COMPLETED',
  'AGENT_JOB_CREATE_STARTED',
  'AGENT_JOB_CREATE_COMPLETED',
  'AGENT_PREFLIGHT_FAILED'
]);
const stageStatusPriority = Object.freeze({
  WAITING: 0,
  SKIPPED: 1,
  SUCCESS: 2,
  WARNING: 3,
  ACTIVE: 4,
  FAILED: 5,
  CANCELLED: 5
});

const reviewStatusLabels = Object.freeze({
  QUEUED: '排队中',
  RUNNING: '运行中',
  SUCCESS: '已完成',
  PARTIAL: '部分完成',
  FAILED: '失败',
  CANCELLED: '已取消',
  SKIPPED: '已跳过',
  UNKNOWN: '历史任务未记录'
});

const stageWarningSummaries = Object.freeze({
  preflight: '确定性预检存在 fail-open 警告，Review 主结果不由该警告决定。',
  context: '部分上下文能力不可用，本次 Review 继续使用已有证据。',
  'model-review': '模型 Review 存在降级或部分失败，请以最终 Review 状态为准。',
  'parse-save': '解析或保存阶段存在警告，请以最终 Review 状态为准。',
  terminal: 'Agent 已转交 Standard fallback，请以最终保存结果为准。'
});
const stageFailureSummaries = Object.freeze({
  scheduling: 'Review 未能完成调度或请求准备。',
  preflight: '确定性预检未能完成；该检查失败不会改写 Review 主状态。',
  context: '上下文准备未能完成，请以本次实际可用证据为准。',
  'model-review': '模型 Review 未能成功完成。',
  'parse-save': '结构化解析或结果保存未能成功完成。',
  terminal: '本次 Review 没有成功进入完成终态。'
});
const stageSuggestedActions = Object.freeze({
  scheduling: '等待页面轮询更新；若任务已终止，可使用现有重试入口。',
  preflight: '继续以最终 Review 状态为准；需要时在本阶段运行任务级确定性检查。',
  context: '继续以正式 Review 结果为准；需要时前往规则缺口诊断。',
  'model-review': '查看本阶段安全执行记录，并按现有操作决定是否重试。',
  'parse-save': '查看本阶段安全执行记录，并按现有操作决定是否重试。',
  terminal: '以正式结果和 Review 身份为准；需要时使用现有重试入口。'
});
const safePhaseLabels = Object.freeze({
  QUEUED: '已进入 Review 队列',
  AGENT_QUEUED: 'Agent Review 已进入队列',
  AGENT_JOB_CLAIMED: 'Agent Worker 已领取任务',
  AGENT_GROUP_PLAN_READY: 'Diff 补取与分组已完成',
  AGENT_GROUP_PASS_PROGRESS: '组内审查遍次进度',
  STARTED: 'Review 已启动',
  REQUEST_BUILT: 'Review 请求已准备',
  PROVIDER_SELECTED: 'Provider 已选择',
  REQUEST_VALIDATED: '请求已校验',
  DETERMINISTIC_PRECHECK_STARTED: '确定性预检已启动',
  DETERMINISTIC_PRECHECK_COMPLETED: '确定性预检已完成',
  DETERMINISTIC_PRECHECK_FAILED: '确定性预检不可用',
  DETERMINISTIC_PRECHECK_REUSED: '已复用本次调度的确定性预检',
  CONTEXT_PACK_BUILT: 'Context Pack 已构建',
  FILE_RULES_RESOLVED: '文件审查规则已匹配',
  LOCAL_REPO_PREPARE_STARTED: '本地仓库正在准备',
  LOCAL_REPO_PREPARED: '本地上下文已准备',
  LOCAL_REPO_PREPARE_FAILED: '本地上下文准备不可用',
  PROJECT_POLICY_BUILD_STARTED: '项目 Review 策略上下文正在构建',
  PROJECT_POLICY_BUILD_COMPLETED: '项目 Review 策略上下文已构建',
  PROJECT_POLICY_BUILD_FAILED: '项目 Review 策略上下文构建失败',
  AGENT_INPUT_BUILD_STARTED: 'Agent 安全输入正在组装',
  AGENT_INPUT_BUILD_COMPLETED: 'Agent 安全输入已组装',
  AGENT_INPUT_BUILD_FAILED: 'Agent 安全输入组装失败',
  AGENT_JOB_CREATE_STARTED: 'Agent 调度任务正在创建',
  AGENT_JOB_CREATE_COMPLETED: 'Agent 调度任务已持久化',
  AGENT_JOB_CREATE_FAILED: 'Agent 调度任务创建失败',
  LOCAL_CONTEXT_RETRIEVED: '受控上下文检索已完成',
  LOCAL_CONTEXT_RETRIEVE_FAILED: '受控上下文检索不可用',
  AGENT_RECLAIMED: '租约过期后重新领取',
  AGENT_ANALYZING: 'Agent 正在分析变更',
  AGENT_TOOL_ACTIVITY: 'Agent 正在受控只读取证',
  AGENT_CONVERGING: 'Agent 正在收敛结论',
  AGENT_SUBMITTING: 'Agent 正在提交 Review Card',
  AGENT_SUBMIT_VALIDATION_FAILED: 'Review Card 结构校验失败',
  AGENT_REVIEW_SUBMITTED: 'Agent 已提交 Review Card',
  AGENT_OUTPUT_CONVERGENCE_FAILED: 'Review Card 输出收敛失败',
  AGENT_HEARTBEAT: 'Agent 最新安全心跳',
  PROVIDER_START: 'Provider 调用已启动',
  PROVIDER_FAILED: 'Provider 调用失败',
  HTTP_REQUEST_START: 'Provider 请求已发起',
  OUTPUT_EXTRACTED: 'Provider 输出已提取',
  JSON_PARSE_START: '结构化解析已启动',
  JSON_PARSE_FAILED: '结构化解析失败',
  SAVE_RESULT: 'Review 结果正在保存',
  RESULT_SAVED: 'Review 结果已保存',
  SAVE_FAILED: 'Review 结果保存失败',
  AGENT_FINISHED: 'Agent Review 已完成',
  AGENT_PARTIAL: 'Agent Review 部分完成',
  AGENT_FALLBACK: 'Agent 已转交 Standard fallback',
  AGENT_FALLBACK_QUEUED: 'Standard fallback 已排队',
  AGENT_CANCELLED: 'Agent Review 已取消',
  FINISHED: 'Review 已完成',
  FAILED: 'Review 执行失败',
  JOB_INTERRUPTED: 'Review 已中断',
  AGENT_SENSITIVE_PATHS_EXCLUDED: 'Agent 已应用敏感路径隔离',
  AGENT_ALL_PATHS_EXCLUDED: 'Agent 已安全跳过全部敏感路径',
  AGENT_PREFLIGHT_FAILED: 'Agent 入队前检查未通过',
  HTTP_RESPONSE_HEADERS: 'Provider 响应已到达',
  HTTP_RESPONSE_BODY_PREVIEW: 'Provider 响应已进入安全解析',
  CODEX_REPOSITORY: '历史执行已完成仓库准备',
  CODEX_PROCESS_STARTED: '历史执行已启动',
  CODEX_PROCESS_EXIT: '历史执行已结束',
  CODEX_PARSED: '历史执行结果已解析',
  CODEX_TIMEOUT: '历史执行已超时',
  CODEX_FAILED: '历史执行失败',
  CODEX_IO_ERROR: '历史执行不可用',
  CODEX_INTERRUPTED: '历史执行已中断'
});
const otherSafePhaseSet = new Set([
  'AGENT_SENSITIVE_PATHS_EXCLUDED',
  'AGENT_ALL_PATHS_EXCLUDED',
  'AGENT_PREFLIGHT_FAILED',
  'PROVIDER_FAILED',
  'HTTP_RESPONSE_HEADERS',
  'HTTP_RESPONSE_BODY_PREVIEW',
  'CODEX_REPOSITORY',
  'CODEX_PROCESS_STARTED',
  'CODEX_PROCESS_EXIT',
  'CODEX_PARSED',
  'CODEX_TIMEOUT',
  'CODEX_FAILED',
  'CODEX_IO_ERROR',
  'CODEX_INTERRUPTED'
]);
const preflightEventPhases = new Set([
  'DETERMINISTIC_PRECHECK_STARTED',
  'DETERMINISTIC_PRECHECK_COMPLETED',
  'DETERMINISTIC_PRECHECK_FAILED',
  'DETERMINISTIC_PRECHECK_REUSED'
]);
const safeCheckStatuses = new Set([
  'COMPLETED',
  'FAILED',
  'NOT_APPLICABLE',
  'NOT_RUN',
  'RUNNING',
  'REUSED'
]);
const safeCheckTriggers = new Set(['AUTO_PREFLIGHT', 'MANUAL']);
const safeFreshnessValues = new Set(['CURRENT_TASK_INPUT', 'STALE', 'UNKNOWN']);
const agentSubStageDefinitions = Object.freeze([
  Object.freeze({ id: 'analyzing', title: '分析变更', phase: 'AGENT_ANALYZING' }),
  Object.freeze({ id: 'evidence', title: '受控只读取证', phase: 'AGENT_TOOL_ACTIVITY' }),
  Object.freeze({ id: 'converging', title: '收敛结论', phase: 'AGENT_CONVERGING' }),
  Object.freeze({ id: 'submitting', title: '提交 Review Card', phase: 'AGENT_SUBMITTING' })
]);
const agentEffectiveBudgetKeys = Object.freeze([
  'maxTurns',
  'maxToolCalls',
  'maxSourceBytes',
  'timeoutSeconds',
  'inlineDiffBytes',
  'maxEvidenceCalls',
  'convergeAtCalls',
  'submitByTurn'
]);

export function buildReviewJourneys(reviews, events, options = {}) {
  const source = Array.isArray(reviews) ? reviews : [];
  const allowUnscopedCompatibility = source.length <= 1;
  return source.map((review, index) => buildReviewJourney(review, events, {
    ...options,
    index,
    multiReview: source.length > 1,
    allowUnscopedCompatibility
  }));
}

export function buildReviewJourney(review, events, options = {}) {
  const sourceReview = review && typeof review === 'object' ? review : {};
  const nowMs = normalizeNow(options.now);
  const scopedEvents = selectReviewJourneyEvents(sourceReview, events, {
    allowUnscopedCompatibility: options.allowUnscopedCompatibility !== false
  });
  const identity = deriveReviewIdentity(sourceReview);
  const agentConversation = ['AGENT', 'FALLBACK'].includes(identity.engineKind)
    ? selectAgentConversation(sourceReview, scopedEvents)
    : null;
  const standardInstructions = selectStandardInstructions(sourceReview, scopedEvents, identity);
  const latestClaim = scopedEvents.findLast(event => event.phase === 'AGENT_JOB_CLAIMED');
  const claim = parseDetailObject(latestClaim?.detail);
  const traceScope = agentConversation?.scope || getLatestAgentTraceScope(scopedEvents);
  const claimScope = claim && claim.runId === (sourceReview.agentRunId ?? sourceReview.agentRunSummary?.runId)
    && claim.claimAttempt > (traceScope?.claimAttempt || 0) ? claim : traceScope;
  const attemptScopedEvents = selectLatestAgentAttempt(scopedEvents, claimScope, sourceReview.taskId);
  const runId = sourceReview.agentRunId ?? sourceReview.agentRunSummary?.runId;
  const deploymentCancellation = Number.isSafeInteger(runId) && attemptScopedEvents.some(event =>
    event.phase === 'AGENT_DEPLOY_CANCEL_REQUESTED' && parseDetailObject(event.detail)?.runId === runId
  );
  const status = deriveReviewStatus(sourceReview, attemptScopedEvents);
  const agentSummary = ['AGENT', 'FALLBACK'].includes(identity.engineKind)
    ? safeAgentSummary(summarizeAgentTrace(attemptScopedEvents, nowMs), nowMs)
    : null;
  const groupProgress = ['AGENT', 'FALLBACK'].includes(identity.engineKind)
    ? agentGroupProgress(attemptScopedEvents, sourceReview, nowMs, scopedEvents, claimScope)
    : null;
  const groupedAgent = identity.engineKind === 'AGENT' && (Boolean(groupProgress)
    || /^openai-unified(?:-mr-diff|-local-git)?-v\d+$/.test(sourceReview.agentRunSummary?.runnerVersion || ''));
  const timelineEvents = [...attemptScopedEvents];
  if (groupedAgent && groupProgress) {
    timelineEvents.push({
      phase: 'AGENT_GROUP_PLAN_READY',
      createdAt: Number.isSafeInteger(groupProgress.plannedAtMs) && groupProgress.plannedAtMs > 0
        && groupProgress.plannedAtMs <= nowMs
        ? toIsoString(groupProgress.plannedAtMs)
        : null,
      level: groupProgress.missingFileCount > 0 ? 'WARN' : 'INFO'
    });
  }
  const mappedEvents = timelineEvents
    .map(event => {
      const originalId = stageIdForPhase(event?.phase);
      let stageId = originalId;
      if (groupedAgent) {
        if (event.phase === 'AGENT_JOB_CLAIMED' || event.phase === 'AGENT_RECLAIMED'
          || event.phase?.startsWith('AGENT_JOB_CREATE_')) stageId = 'scheduling';
        if (originalId === 'preflight') stageId = 'context';
        // The worker emits ANALYZING on claim, before it restores diffs or plans any groups.
        if (event.phase === 'AGENT_ANALYZING' || event.phase === 'AGENT_GROUP_PLAN_READY') stageId = 'group-plan';
        if (originalId === 'parse-save') stageId = 'terminal';
        if (event.phase === 'AGENT_HEARTBEAT' && !parseDetailObject(event.detail)?.groupProgress) return null;
        if (event.phase === 'AGENT_GROUP_PASS_PROGRESS'
          && parseDetailObject(event.detail)?.claimAttempt === claimScope?.claimAttempt) stageId = 'model-review';
      }
      return stageId ? {
        event,
        stageId,
        timestamp: parseJourneyTimestamp(event?.createdAt, nowMs)
      } : null;
    })
    .filter(Boolean);
  const otherEvents = buildOtherReviewJourneyEvents(attemptScopedEvents, nowMs);
  let currentStageId = deriveCurrentStageId(status, mappedEvents, identity.historical);
  if (groupedAgent && status === 'RUNNING') {
    if (groupProgress?.groups.length) {
      const allGroupsFinished = !groupProgress.omittedCount
        && groupProgress.groups.every(row => ['SUCCESS', 'FAILED', 'SKIPPED', 'CANCELLED'].includes(row.status));
      currentStageId = allGroupsFinished ? 'terminal' : 'model-review';
    } else if (latestClaim && !mappedEvents.some(item => item.stageId === 'model-review')) {
      currentStageId = 'group-plan';
    }
  }
  const stages = (groupedAgent ? agentGroupedStages : REVIEW_JOURNEY_STAGE_DEFINITIONS).map(definition => {
    const stageEvents = mappedEvents.filter(item => item.stageId === definition.id);
    const statusCandidates = stageEvents.map(item => stageStatusForEvent(item.event));
    if (
      definition.id === 'scheduling'
      && status === 'QUEUED'
      && !identity.historical
    ) {
      statusCandidates.push('ACTIVE');
    }
    if (
      definition.id === currentStageId
      && ['QUEUED', 'RUNNING'].includes(status)
    ) {
      statusCandidates.push('ACTIVE');
    }
    const terminalStatus = (
      definition.id === 'terminal'
      && isTerminalReviewStatus(status)
      && !identity.historical
    ) ? terminalStageStatus(status, identity.effectiveEngine) : null;
    const stageStatus = terminalStatus ?? pickStageStatus(statusCandidates);
    const statusDerivedVisible = !identity.historical && (
      (definition.id === 'scheduling' && status === 'QUEUED')
      || terminalStatus !== null
    );
    return buildStage(
      definition,
      stageEvents,
      stageStatus,
      stageEvents.length > 0 || statusDerivedVisible || (groupedAgent && definition.id === currentStageId),
      {
        agentSummary,
        identity,
        review: sourceReview,
        reviewStatus: status,
        allEvents: attemptScopedEvents,
        groupedAgent,
        groupProgress,
        groupClaimAt: parseJourneyTimestamp(latestClaim?.createdAt, nowMs),
        deterministicChecks: options.deterministicChecks,
        nowMs
      }
    );
  });
  const reviewTimes = deriveReviewTimes(
    sourceReview,
    mappedEvents,
    status,
    nowMs
  );

  return {
    reviewKey: normalizeReviewKey(sourceReview.reviewKey),
    selectorKey: reviewSelectionKey(sourceReview, options.index || 0),
    requestedEngine: identity.requestedEngine,
    effectiveEngine: identity.effectiveEngine,
    engineLabel: identity.engineLabel,
    engineKind: identity.engineKind,
    historical: identity.historical,
    multiReview: Boolean(options.multiReview),
    groupLabel: options.multiReview ? '多模型 Review' : identity.engineLabel,
    providerLabel: providerLabel(sourceReview),
    modelLabel: cleanLabel(sourceReview.model),
    providerModelLabel: providerModelLabel(sourceReview),
    status,
    statusLabel: reviewJourneyStatusLabel(status),
    deploymentCancellation,
    running: status === 'QUEUED' || status === 'RUNNING',
    terminal: isTerminalReviewStatus(status),
    currentStageId,
    startedAt: reviewTimes.startedAt,
    finishedAt: reviewTimes.finishedAt,
    durationMs: reviewTimes.durationMs,
    agentSummary,
    groupProgress,
    groupedAgent,
    agentInput: agentInputSummary(events, sourceReview, agentConversation?.scope),
    agentScope: agentConversation?.scope ?? null,
    agentInstructions: agentConversation?.instructions || null,
    standardInstructions,
    agentConversation: agentConversation?.input || agentConversation?.turns.length > 0 ? {
      scope: agentConversation.scope,
      input: agentConversation.input,
      ...associateAgentConversationTools(
        agentConversation.turns,
        attemptScopedEvents.filter(event => event.taskId === sourceReview.taskId)
      )
    } : null,
    stages,
    otherEvents
  };
}

export function selectReviewJourneyEvents(review, events, options = {}) {
  const taskEvents = (Array.isArray(events) ? events : []).filter(event =>
    event && typeof event === 'object'
    && (review?.taskId == null || event.taskId == null || event.taskId === review.taskId)
  );
  const reviewKey = normalizeReviewKey(review?.reviewKey);
  const allowUnscopedCompatibility = options.allowUnscopedCompatibility !== false;
  let source = taskEvents;
  const runId = conversationInteger(review?.agentRunId ?? review?.agentRunSummary?.runId, undefined, 1);
  if (runId !== null && reviewKey) {
    const entries = taskEvents.map(event => ({ event, detail: parseDetailObject(event.detail) }));
    const isReviewQueue = ({ event }) => event.phase === 'AGENT_QUEUED'
      && normalizeReviewKey(event.reviewKey) === reviewKey;
    const queuedAt = entries.findIndex(entry => isReviewQueue(entry) && entry.detail?.runId === runId);
    if (queuedAt >= 0) {
      const dispatchId = entries[queuedAt].detail.dispatchAttemptId;
      const dispatchStart = dispatchId
        ? entries.findIndex(entry => entry.detail?.dispatchAttemptId === dispatchId)
        : queuedAt;
      let start = dispatchStart;
      while (dispatchId && start > 0 && taskSharedPreflightPhases.has(entries[start - 1].event.phase)
        && !entries[start - 1].event.reviewKey) {
        start -= 1;
      }
      source = entries.filter(({ event, detail }, index) => {
        if (taskSharedPreflightPhases.has(event.phase)) return index >= start && index < dispatchStart;
        if (Number.isSafeInteger(detail?.runId)) return detail.runId === runId;
        if (detail?.dispatchAttemptId) return detail.dispatchAttemptId === dispatchId;
        return index >= dispatchStart;
      }).map(({ event }) => event);
    } else if (entries.some(isReviewQueue)) {
      source = entries.filter(({ event, detail }) =>
        !taskSharedPreflightPhases.has(event.phase) && detail?.runId === runId
      ).map(({ event }) => event);
    }
  } else if (reviewKey) {
    const retryQueue = taskEvents.findLastIndex(event => event.phase === 'QUEUED'
      && normalizeReviewKey(event.reviewKey) === reviewKey
      && parseDetailObject(event.detail)?.retry === true);
    if (retryQueue >= 0) source = taskEvents.slice(retryQueue);
  }
  return source.flatMap(event => {
    const detail = runId !== null && !event.reviewKey ? parseDetailObject(event.detail) : null;
    const eventReviewKey = normalizeReviewKey(event.reviewKey || (detail?.dispatchAttemptId && detail.reviewKey) || null);
    const phase = normalizeEnum(event.phase);
    if (reviewKey) {
      if (eventReviewKey === reviewKey) {
        return [{ ...event, journeyShared: false }];
      }
      if (!eventReviewKey && taskSharedPreflightPhases.has(phase)) {
        return [{ ...event, journeyShared: true }];
      }
      return [];
    }
    if (!allowUnscopedCompatibility || eventReviewKey) return [];
    return [{
      ...event,
      journeyShared: taskSharedPreflightPhases.has(phase)
    }];
  });
}

export function reviewSelectionKey(review, index = 0) {
  const reviewKey = normalizeReviewKey(review?.reviewKey);
  if (reviewKey) return reviewKey;
  const id = cleanLabel(review?.id);
  return `legacy:${id || index}`;
}

export function resolveReviewSelectionKey(journeys, options = {}) {
  const source = Array.isArray(journeys) ? journeys : [];
  const availableKeys = new Set(source.map(item => item?.selectorKey).filter(Boolean));
  const requestedReviewKey = normalizeReviewKey(options.requestedReviewKey);
  if (options.preferRequested !== false && requestedReviewKey) {
    const requested = source.find(item => item?.reviewKey === requestedReviewKey);
    if (requested?.selectorKey) return requested.selectorKey;
  }
  if (options.currentSelectionKey && availableKeys.has(options.currentSelectionKey)) {
    return options.currentSelectionKey;
  }
  return source[0]?.selectorKey || null;
}

export function reviewJourneyStatusLabel(status) {
  return reviewStatusLabels[status] || reviewStatusLabels.UNKNOWN;
}

function deriveReviewIdentity(review) {
  const requestedEngine = normalizeEnum(review?.requestedEngine);
  const effectiveEngine = normalizeEnum(review?.effectiveEngine);
  if (requestedEngine === 'AGENT' && effectiveEngine === 'NONE') {
    return { requestedEngine, effectiveEngine, engineLabel: 'Agent Review 未执行', engineKind: 'AGENT', historical: false };
  }
  if (requestedEngine === 'AGENT' && effectiveEngine === 'AGENT') {
    return {
      requestedEngine,
      effectiveEngine,
      engineLabel: 'Agent Review',
      engineKind: 'AGENT',
      historical: false
    };
  }
  if (requestedEngine === 'AGENT' && effectiveEngine === 'STANDARD_FALLBACK') {
    return {
      requestedEngine,
      effectiveEngine,
      engineLabel: 'Agent -> Standard fallback',
      engineKind: 'FALLBACK',
      historical: false
    };
  }
  if (requestedEngine === 'STANDARD' && effectiveEngine === 'STANDARD') {
    return {
      requestedEngine,
      effectiveEngine,
      engineLabel: 'Standard Review',
      engineKind: 'STANDARD',
      historical: false
    };
  }
  return {
    requestedEngine: requestedEngine || null,
    effectiveEngine: effectiveEngine || null,
    engineLabel: '历史任务未记录',
    engineKind: 'HISTORICAL',
    historical: true
  };
}

function deriveReviewStatus(review, events) {
  const phases = new Set(events.map(event => normalizeEnum(event?.phase)));
  const rawStatus = normalizeEnum(review?.status);
  if (rawStatus === 'SUCCESS' || rawStatus === 'COMPLETED') return 'SUCCESS';
  if (rawStatus === 'PARTIAL') return 'PARTIAL';
  if (rawStatus === 'FAILED') return 'FAILED';
  if (
    phases.has('AGENT_CANCELLED')
    || (rawStatus === 'SKIPPED' && review?.agentRunSummary?.status === 'CANCELLED')
    || phases.has('JOB_INTERRUPTED')
    || ['CANCELLED', 'CANCELED'].includes(rawStatus)
  ) {
    return 'CANCELLED';
  }
  if (rawStatus === 'QUEUED') return 'QUEUED';
  if (rawStatus === 'RUNNING' || rawStatus === 'PENDING') {
    if (phases.has('AGENT_JOB_CLAIMED')) return 'RUNNING';
    if ((phases.has('AGENT_QUEUED') || review?.agentRunSummary?.status === 'PENDING') && !events.some(event =>
      isAgentTraceProgressEvent(event) || isAgentHeartbeatProgressEvent(event)
      || ['AGENT_GROUP_PASS_PROGRESS', 'AGENT_CONVERSATION_TURN'].includes(event.phase)
    )) return 'QUEUED';
    const runtimeEvents = events.filter(event => {
      const phase = normalizeEnum(event?.phase);
      return stageIdForPhase(phase) && !taskSharedPreflightPhases.has(phase);
    });
    if (
      runtimeEvents.length > 0
      && runtimeEvents.every(event => runtimeQueuePhases.has(normalizeEnum(event?.phase)))
    ) {
      return 'QUEUED';
    }
    return 'RUNNING';
  }
  if (rawStatus === 'SKIPPED') return 'SKIPPED';
  if (phases.has('AGENT_PARTIAL')) return 'PARTIAL';
  if ([...phases].some(phase => cancellationPhases.has(phase))) return 'CANCELLED';
  if ([...phases].some(phase => terminalSuccessPhases.has(phase))) return 'SUCCESS';
  if (phases.has('FAILED')) return 'FAILED';
  if ([...phases].some(phase => dispatchInFlightPhases.has(phase))) return 'RUNNING';
  return 'UNKNOWN';
}

function selectLatestAgentAttempt(events, conversationScope, taskId) {
  const belongsToTask = event => taskId == null || event.taskId == null || event.taskId === taskId;
  const scope = conversationScope || getLatestAgentTraceScope(events.filter(belongsToTask));
  if (!scope) return events;
  return events.filter(event => {
    if (event.phase === 'FAILED') {
      const detail = parseDetailObject(event.detail);
      if (Number.isSafeInteger(detail?.runId)) {
        return detail.runId === scope.runId
          && (detail.claimAttempt == null || detail.claimAttempt === scope.claimAttempt);
      }
    }
    if (event.phase === 'AGENT_JOB_CLAIMED') {
      const detail = parseDetailObject(event.detail);
      return detail?.runId === scope.runId && detail.claimAttempt === scope.claimAttempt;
    }
    if (!isAgentTraceProgressEvent(event) && !isAgentHeartbeatProgressEvent(event)) return true;
    return belongsToTask(event) && isEventInAgentTraceScope(event, scope);
  });
}

const conversationProtocols = new Set([
  'OPENAI_RESPONSES', 'OPENAI_CHAT_COMPLETIONS', 'ANTHROPIC_MESSAGES', 'ANTHROPIC_COMPATIBLE'
]);
const conversationPhases = new Set(['AGENT_CONVERSATION_INPUT', 'AGENT_CONVERSATION_TURN']);
const platformPromptPhase = 'REVIEW_PLATFORM_PROMPT';
const instructionSources = new Map([
  ['STANDARD_HTTP', { template: 'STANDARD_SYSTEM', label: '已交给 HTTP 传输层的平台系统指令片段' }],
  ['AGENT_HTTP', { template: 'AGENT_SYSTEM', label: '已交给 HTTP 传输层的平台系统指令片段' }],
  ['CLAUDE_CLI_APPEND', { template: 'AGENT_SYSTEM', label: '已交给 Claude CLI 的平台附加系统指令' }]
]);
const maxPlatformInstructionBytes = 40 * 1024;
const conversationSources = new Set([
  'PLATFORM_INSTRUCTIONS', 'PROFILE', 'PROJECT_POLICY', 'PREFLIGHT', 'MEMORY',
  'BASELINE_CONTEXT', 'CHANGED_FILES', 'DIFF', 'CONTEXT_PACK'
]);
const conversationToolTypes = new Set([
  'LIST_FILES', 'SEARCH_CODE', 'READ_FILE_RANGE', 'READ_DIFF_RANGE', 'SUBMIT_REVIEW'
]);
const conversationUsageFields = [
  'input_tokens', 'output_tokens', 'prompt_tokens', 'completion_tokens', 'total_tokens',
  'cache_creation_input_tokens', 'cache_read_input_tokens'
];
const conversationSummaryLabels = new Map([
  ['CHECK_CALL_SITES', '准备核对调用点'],
  ['READ_SOURCE', '准备读取源码'],
  ['INSPECT_DIFF', '准备查看变更'],
  ['PREPARE_SUBMISSION', '准备提交审查结果']
]);
const maxConversationBytes = 10 * 1024 * 1024;
const maxConversationTurns = 100;
const maxConversationToolSequences = 60;

function conversationInteger(value, max = Number.MAX_SAFE_INTEGER, min = 0) {
  return Number.isSafeInteger(value) && value >= min && value <= max ? value : null;
}

function selectAgentConversation(review, events) {
  const reviewKey = normalizeReviewKey(review.reviewKey);
  const taskId = conversationInteger(review.taskId, undefined, 1);
  if (!reviewKey || taskId === null) return null;
  const confirmedRunId = conversationInteger(review.agentRunId ?? review.agentRunSummary?.runId, undefined, 1);
  let scope = null;
  const conversation = [];
  for (const event of events) {
    if (event.taskId !== taskId || normalizeReviewKey(event.reviewKey) !== reviewKey) continue;
    const isTrace = isAgentTraceProgressEvent(event) || isAgentHeartbeatProgressEvent(event);
    const isPrompt = event.phase === platformPromptPhase;
    if (!isTrace && !isPrompt && !conversationPhases.has(event.phase)) continue;
    const detail = parseDetailObject(event.detail);
    const runId = conversationInteger(detail?.runId, undefined, 1);
    const claimAttempt = conversationInteger(detail?.claimAttempt, undefined, 1);
    if (runId === null || claimAttempt === null || (confirmedRunId !== null && runId !== confirmedRunId)) continue;
    const record = isTrace ? null : isPrompt
      ? projectPlatformInstructions(detail, 'AGENT_SYSTEM', `${taskId}:${reviewKey}:${runId}:${claimAttempt}`)
      : projectAgentConversationRecord(event.phase, detail);
    if (!isTrace && !record) continue;
    if (record) conversation.push({ runId, claimAttempt, record });
    if (!scope || runId > scope.runId || (runId === scope.runId && claimAttempt > scope.claimAttempt)) {
      scope = { runId, claimAttempt };
    }
  }
  if (!scope && confirmedRunId === null) return null;
  if (!scope) {
    scope = getLatestAgentTraceScope(events.filter(event => (
      (event.taskId == null || event.taskId === taskId)
      && (isAgentTraceProgressEvent(event) || isAgentHeartbeatProgressEvent(event))
      && parseDetailObject(event.detail)?.runId === confirmedRunId
    )));
  }
  // A result can confirm a run before progress for that run arrives.
  if (!scope) scope = { runId: confirmedRunId, claimAttempt: 0 };
  let input = null;
  let instructions = null;
  const turns = new Map();
  for (const item of conversation) {
    if (item.runId !== scope.runId || item.claimAttempt !== scope.claimAttempt) continue;
    const record = item.record;
    if (record.text !== undefined) instructions ??= record;
    else if (record.turn === undefined) input ??= record;
    else if (!turns.has(record.turn)) turns.set(record.turn, record);
  }
  return {
    scope,
    input,
    instructions,
    turns: [...turns.values()].sort((left, right) => left.turn - right.turn)
  };
}

function selectStandardInstructions(review, events, identity) {
  const confirmedRunId = conversationInteger(review.agentRunId ?? review.agentRunSummary?.runId, undefined, 1);
  // A fallback request can be in flight while the saved result still identifies the Agent run.
  const pendingFallback = identity.engineKind === 'AGENT' && confirmedRunId !== null;
  if (!pendingFallback && !['STANDARD', 'FALLBACK'].includes(identity.engineKind)) return null;
  const effectiveEngine = pendingFallback ? 'STANDARD_FALLBACK' : identity.effectiveEngine;
  const agentRunId = effectiveEngine === 'STANDARD_FALLBACK' ? confirmedRunId ?? undefined : undefined;
  const reviewKey = normalizeReviewKey(review.reviewKey);
  const taskId = conversationInteger(review.taskId, undefined, 1);
  if (!reviewKey || taskId === null) return null;
  for (const event of events) {
    if (event.phase !== platformPromptPhase || event.taskId !== taskId || normalizeReviewKey(event.reviewKey) !== reviewKey) {
      continue;
    }
    const detail = parseDetailObject(event.detail);
    if (detail?.effectiveEngine !== effectiveEngine || (detail.runId ?? undefined) !== agentRunId) continue;
    if (detail.claimAttempt != null || detail.submitByTurn != null) continue;
    const instructions = projectPlatformInstructions(detail, 'STANDARD_SYSTEM', `${taskId}:${reviewKey}:${effectiveEngine}:${agentRunId ?? ''}`);
    if (instructions) return instructions;
  }
  return null;
}

function projectPlatformInstructions(detail, template, key) {
  if (detail?.schemaVersion !== 1 || ![`${template}_V1`, `${template}_V2`, `${template}_V3`, `${template}_V4`].includes(detail.templateId)) return null;
  const source = instructionSources.get(detail.source);
  if (source?.template !== template || !conversationProtocols.has(detail.protocol)) return null;
  if ((detail.source === 'CLAUDE_CLI_APPEND') !== (detail.protocol === 'ANTHROPIC_COMPATIBLE')) return null;
  if (template === 'AGENT_SYSTEM' && (
    detail.effectiveEngine != null || conversationInteger(detail.submitByTurn, 97, 3) === null
  )) return null;
  const text = detail.platformInstructions;
  if (typeof text !== 'string' || !text.trim() || text.length > maxPlatformInstructionBytes
    || new TextEncoder().encode(text).length > maxPlatformInstructionBytes) {
    return null;
  }
  return {
    key, sourceLabel: source.label, text, severityVersion: detail.severityPolicy?.version, templateId: detail.templateId, protocol: detail.protocol,
    profile: projectReviewProfile(detail.profile),
    sourceSummaries: projectInputSources(detail.sourceSummaries),
    requestBytes: conversationInteger(detail.requestBytes, maxConversationBytes)
  };
}

function projectReviewProfile(profile) {
  if (!/^[a-zA-Z0-9][a-zA-Z0-9_.-]{0,63}$/.test(profile?.code || '')) return null;
  return {
    code: profile.code,
    sha256: /^[a-f0-9]{64}$/.test(profile.sha256 || '') ? profile.sha256 : null,
    bytes: conversationInteger(profile.bytes, maxConversationBytes)
  };
}

function projectInputSources(value) {
  const sources = Array.isArray(value) ? value.slice(0, 8) : [];
  const summaries = new Map();
  for (const source of sources) {
    if (!conversationSources.has(source?.source) || summaries.has(source.source)) continue;
    summaries.set(source.source, {
      source: source.source,
      count: conversationInteger(source.count, 10_000),
      bytes: conversationInteger(source.bytes, maxConversationBytes),
      truncated: source.truncated === true
    });
  }
  return [...summaries.values()];
}

function projectAgentConversationRecord(phase, detail) {
  if (detail.schemaVersion !== 1) return null;
  if (phase === 'AGENT_CONVERSATION_INPUT') {
    if (!conversationProtocols.has(detail.protocol) || !['INLINE', 'TOOL_PAGED'].includes(detail.diffMode)) {
      return null;
    }
    return {
      protocol: detail.protocol,
      diffMode: detail.diffMode,
      changedFileCount: conversationInteger(detail.changedFileCount, 10_000),
      requestBytes: conversationInteger(detail.requestBytes, maxConversationBytes),
      diffBytes: conversationInteger(detail.diffBytes, maxConversationBytes),
      profile: projectReviewProfile(detail.profile),
      sourceSummaries: projectInputSources(detail.sourceSummaries),
      truncated: detail.truncated === true
    };
  }
  if (phase !== 'AGENT_CONVERSATION_TURN') return null;
  const turn = conversationInteger(detail.turn, maxConversationTurns, 1);
  if (turn === null) return null;
  const sequences = Array.isArray(detail.toolSequences) ? detail.toolSequences.slice(0, maxConversationToolSequences) : [];
  const measured = detail.evidenceStatus === 'MEASURED';
  return {
    turn,
    toolSequences: [...new Set(sequences
      .map(value => conversationInteger(value, maxConversationToolSequences, 1))
      .filter(value => value !== null))],
    modelRequestMs: conversationInteger(detail.modelRequestMs, 900_000),
    usage: Object.fromEntries(conversationUsageFields
      .map(field => [field, conversationInteger(detail.usage?.[field], 10_000_000_000)])
      .filter(([, value]) => value !== null)),
    newEvidenceCount: measured ? conversationInteger(detail.newEvidenceCount, 1_000_000) : null,
    consecutiveNoNewEvidenceTurns: measured ? conversationInteger(detail.consecutiveNoNewEvidenceTurns, turn) : null,
    modelNote: detail.summarySource === 'OPENAI_RESPONSES_REASONING_SUMMARY'
      ? conversationSummaryLabels.get(detail.summaryKind) ?? null
      : null,
    truncated: detail.truncated === true
  };
}

function associateAgentConversationTools(turns, events) {
  const trace = [];
  const toolsBySequence = new Map();
  const convergingSequences = new Set();
  for (const event of collectAgentTraceEvents(events)) {
    const activity = buildSafeTraceEvent(event);
    if (!activity) continue;
    trace.push(activity);
    if (!conversationToolTypes.has(activity.activityType)) continue;
    if (event.phase === 'AGENT_CONVERGING') convergingSequences.add(activity.sequence);
    if (!toolsBySequence.has(activity.sequence)) toolsBySequence.set(activity.sequence, []);
    toolsBySequence.get(activity.sequence).push(activity);
  }
  const assigned = new Set();
  const associatedTurns = turns.map(turn => {
    const sequences = turn.toolSequences.filter(sequence => !assigned.has(sequence));
    sequences.forEach(sequence => assigned.add(sequence));
    const tools = sequences.flatMap(sequence => toolsBySequence.get(sequence) || []);
    return {
      ...turn,
      tools,
      retrievalReasons: tools.flatMap(tool => {
        const reason = traceRetrievalReason(tool);
        return reason && reason !== 'RETURNED' ? [{ reason, activity: tool.activityType }] : [];
      }),
      missingToolCount: sequences.filter(sequence => !toolsBySequence.has(sequence)).length,
      converging: sequences.some(sequence => convergingSequences.has(sequence))
    };
  });
  return {
    turns: associatedTurns,
    retrievalSummary: summarizeTraceRetrieval(trace, associatedTurns),
    otherActivities: groupSafeTraceEvents(trace.filter(activity => (
      !assigned.has(activity.sequence) || !conversationToolTypes.has(activity.activityType)
    )))
  };
}

function stageIdForPhase(value) {
  const phase = normalizeEnum(value);
  if (stageByFixedPhase.has(phase)) return stageByFixedPhase.get(phase);
  if (providerPhasePattern.test(phase)) return 'model-review';
  if (providerParsedPattern.test(phase)) return 'parse-save';
  return null;
}

function deriveCurrentStageId(status, mappedEvents, historical) {
  if (status === 'QUEUED' && !historical) return 'scheduling';
  if (status !== 'RUNNING') return null;
  const latest = [...mappedEvents].sort(compareMappedEventRecency).at(-1);
  return latest?.stageId || null;
}

function compareMappedEventRecency(left, right) {
  const leftHasTime = Number.isFinite(left?.timestamp);
  const rightHasTime = Number.isFinite(right?.timestamp);
  if (leftHasTime !== rightHasTime) return leftHasTime ? 1 : -1;
  if (leftHasTime && left.timestamp !== right.timestamp) {
    return left.timestamp - right.timestamp;
  }
  return stableEventId(left?.event) - stableEventId(right?.event);
}

function stableEventId(event) {
  const id = Number(event?.id);
  return Number.isFinite(id) ? id : 0;
}

function stageStatusForEvent(event) {
  const phase = normalizeEnum(event?.phase);
  const level = normalizeEnum(event?.level);
  if (cancellationPhases.has(phase)) return 'CANCELLED';
  if (warningPhases.has(phase)) return 'WARNING';
  if (
    phase === 'FAILED'
    || phase === 'SAVE_FAILED'
    || phase === 'JSON_PARSE_FAILED'
    || phase === 'PROVIDER_FAILED'
    || providerPhasePattern.test(phase) && phase.endsWith('_FAILED')
    || level === 'ERROR'
  ) {
    return 'FAILED';
  }
  if (level === 'WARN' || level === 'WARNING') return 'WARNING';
  return 'SUCCESS';
}

function pickStageStatus(statuses) {
  if (!Array.isArray(statuses) || statuses.length === 0) return 'WAITING';
  return statuses.reduce((selected, status) => (
    (stageStatusPriority[status] ?? -1) >= (stageStatusPriority[selected] ?? -1)
      ? status
      : selected
  ), 'WAITING');
}

function terminalStageStatus(status, effectiveEngine) {
  if (status === 'CANCELLED') return 'CANCELLED';
  if (status === 'FAILED') return 'FAILED';
  if (status === 'SKIPPED') return 'SKIPPED';
  if (status === 'PARTIAL') return 'WARNING';
  if (effectiveEngine === 'STANDARD_FALLBACK') return 'WARNING';
  return 'SUCCESS';
}

function buildStage(definition, mappedEvents, status, visible, context) {
  const timestamps = mappedEvents
    .map(item => item.timestamp)
    .filter(Number.isFinite)
    .sort((left, right) => left - right);
  const groupPlan = definition.id === 'group-plan';
  const startedTimestamp = groupPlan ? context.groupClaimAt : timestamps[0] ?? null;
  const canFinish = status !== 'ACTIVE' && timestamps.length >= (groupPlan ? 1 : 2);
  const finishedTimestamp = canFinish ? timestamps.at(-1) : null;
  const durationMs = (
    Number.isFinite(startedTimestamp)
    && Number.isFinite(finishedTimestamp)
    && finishedTimestamp >= startedTimestamp
  ) ? finishedTimestamp - startedTimestamp : null;
  const orderedEvents = [...mappedEvents].sort(compareMappedEventRecency);
  const safeEvents = orderedEvents
    .map(item => safeJourneyEvent(item.event, item.timestamp));
  const details = buildStageDetails(definition.id, orderedEvents.map(item => item.event), context);
  const fileRules = details?.context?.fileRules;
  const warning = definition.id === 'group-plan'
    ? `有 ${context.groupProgress?.missingFileCount ?? 0} 个必审文件的历史 Diff 未取得。`
    : fileRules?.promptTruncated
      ? fileRules.groupFallback
        ? '入队备用文件规则已裁剪。实际组内规则以分组审查记录为准。'
        : '任务级文件审查规则提示词达到字节上限，部分规则文字或文件关联已裁剪。'
      : fileRules?.defaultFallback && fileRules.errorCount > 0
        ? '默认文件规则不可用。回退时会使用平台审查指令。'
        : definition.id === 'terminal' && context.reviewStatus === 'PARTIAL'
          ? '已保存部分完成的审查结果，可在审查结果中查看未覆盖文件。'
          : stageWarningSummaries[definition.id] || '该阶段存在警告。';
  return {
    id: definition.id,
    title: definition.title,
    status,
    visible,
    startedAt: toIsoString(startedTimestamp),
    finishedAt: toIsoString(finishedTimestamp),
    durationMs,
    summary: stageSummary(definition.title, status),
    warningSummary: status === 'WARNING'
      ? warning
      : status === 'FAILED'
        ? stageFailureSummaries[definition.id] || '该阶段没有成功完成。'
        : null,
    suggestedAction: ['WARNING', 'FAILED'].includes(status)
      ? stageSuggestedActions[definition.id] || '请以最终 Review 状态为准。'
      : null,
    safeMetrics: buildStageSafeMetrics(definition.id, safeEvents, context),
    events: safeEvents,
    detailKind: definition.detailKind,
    details,
    subStages: definition.id === 'model-review' && !context.groupedAgent
      ? buildAgentSubStages(context?.allEvents, context?.agentSummary, context?.reviewStatus)
      : []
  };
}

function stageSummary(title, status) {
  const labels = {
    WAITING: '尚无可靠记录',
    ACTIVE: '正在执行',
    SUCCESS: '已完成',
    WARNING: '已完成但存在警告',
    FAILED: '执行失败',
    SKIPPED: '已跳过',
    CANCELLED: '已取消'
  };
  return `${title}：${labels[status] || labels.WAITING}`;
}

function safeJourneyEvent(event, timestamp) {
  const phase = normalizeEnum(event?.phase) || null;
  const hasDetail = event?.detail !== null
    && event?.detail !== undefined
    && String(event.detail).trim() !== '';
  const detail = hasDetail ? parseDetailObject(event.detail) : null;
  const defaultRuleRecord = phase === 'FILE_RULES_RESOLVED' && detail?.promptScope === 'GROUP_DEFAULT_FALLBACK';
  const defaultRuleLabel = detail?.errorCount > 0 ? '默认文件规则不可用' : '默认文件规则已准备';
  return {
    id: event?.id == null ? null : nonNegativeNumber(event.id),
    reviewKey: normalizeReviewKey(event?.reviewKey),
    phase,
    level: safeJourneyLevel(event?.level),
    createdAt: toIsoString(timestamp),
    shared: Boolean(event?.journeyShared),
    auxiliary: isAgentHeartbeatProgressEvent(event),
    safeLabel: defaultRuleRecord ? defaultRuleLabel : safePhaseLabel(phase),
    safeSummary: defaultRuleRecord
      ? `${defaultRuleLabel}。`
      : safeEventSummary(phase, Boolean(event?.journeyShared)),
    detailAvailable: !hasDetail || detail !== null
  };
}

function buildStageSafeMetrics(stageId, events, context = {}) {
  if (stageId === 'group-plan' && context.groupProgress) {
    const plan = context.groupProgress;
    return [
      safeMetric('分组数', plan.groups.length + (plan.omittedCount || 0)),
      safeMetric('补取 Diff 文件', plan.restoredFileCount),
      safeMetric('本地 Git 读取文件', plan.localGitFileCount),
      safeMetric('缺少 Diff 文件', plan.missingFileCount)
    ].filter(Boolean);
  }
  if (stageId === 'scheduling') {
    return [
      safeMetric('Review 引擎', context.identity?.engineLabel),
      safeMetric('Provider/model', providerModelLabel(context.review))
    ].filter(Boolean);
  }
  if (stageId === 'preflight') {
    const sharedCount = events.filter(event => event.shared).length;
    return [
      safeMetric('安全阶段记录', events.length),
      sharedCount > 0 ? safeMetric('本次调度共享', sharedCount) : null
    ].filter(Boolean);
  }
  if (stageId === 'model-review' && context.agentSummary) {
    const summary = context.agentSummary;
    const budgets = summary.effectiveBudgets || {};
    return [
      safeMetric('Agent Run', summary.runId == null ? null : `#${summary.runId}`),
      safeMetric('领取尝试', summary.claimAttempt == null ? null : `第 ${summary.claimAttempt} 次`),
      safeMetric('最近心跳', summary.lastHeartbeatAt),
      safeMetric('工具调用', usedLimitText(summary.toolCallCount, budgets.maxToolCalls)),
      safeMetric('证据调用', usedLimitText(summary.evidenceCallsUsed, budgets.maxEvidenceCalls)),
      safeMetric('源码返回', usedLimitText(summary.sourceBytesReturned, budgets.maxSourceBytes, ' bytes')),
      safeMetric(
        '模型回合',
        summary.terminal
          ? usedLimitText(summary.turnCount, budgets.maxTurns)
          : budgets.maxTurns == null
            ? '完成后可见'
            : `完成后可见 / ${budgets.maxTurns}`
      ),
      summary.submitAttemptCount > 0
        ? safeMetric(
            '提交尝试',
            `${summary.submitAttemptCount}${summary.maxSubmitAttempts > 0 ? ` / ${summary.maxSubmitAttempts}` : ''}`
          )
        : null,
      summary.schemaFailureCount > 0
        ? safeMetric('Schema 失败', summary.schemaFailureCount)
        : null
    ].filter(Boolean);
  }
  if (stageId === 'parse-save') {
    const findingCount = nonNegativeNumber(context.review?.findingCount);
    return [
      safeMetric('安全阶段记录', events.length),
      findingCount === null ? null : safeMetric('结构化问题', findingCount)
    ].filter(Boolean);
  }
  if (stageId === 'terminal') {
    return [
      safeMetric('Review 状态', reviewJourneyStatusLabel(context.reviewStatus)),
      safeMetric('实际引擎', context.identity?.engineLabel)
    ].filter(Boolean);
  }
  return events.length > 0 ? [safeMetric('安全阶段记录', events.length)] : [];
}

function buildStageDetails(stageId, stageEvents, context = {}) {
  if (stageId === 'scheduling' && context.groupedAgent) {
    const claim = stageEvents.findLast(event => event.phase === 'AGENT_JOB_CLAIMED');
    const attempt = parseDetailObject(claim?.detail)?.claimAttempt;
    return { claimAttempt: Number.isSafeInteger(attempt) && attempt > 0 ? attempt : null };
  }
  if (stageId === 'model-review' && ['AGENT', 'FALLBACK'].includes(context.identity?.engineKind)) {
    return {
      safeTrace: buildSafeTraceViewModel({
        reviewKey: context.review?.reviewKey,
        engineKind: context.identity?.engineKind,
        events: context.allEvents,
        agentSummary: context.agentSummary,
        agentDurationMs: context.review?.agentRunSummary?.durationMs
      })
    };
  }
  if (stageId === 'context') {
    return {
      context: buildReviewJourneyContextDetails(
        context.allEvents,
        context.review,
        context.nowMs
      ),
      ...(context.groupedAgent ? { preflight: buildReviewJourneyPreflightDetails(
        stageEvents.filter(event => stageIdForPhase(event.phase) === 'preflight'),
        context.allEvents,
        context.deterministicChecks,
        context.nowMs
      ) } : {})
    };
  }
  if (stageId === 'preflight') {
    return {
      preflight: buildReviewJourneyPreflightDetails(
        stageEvents,
        context.allEvents,
        context.deterministicChecks,
        context.nowMs
      )
    };
  }
  return null;
}

export function buildReviewJourneyContextDetails(events, review, now = Date.now()) {
  const source = Array.isArray(events) ? events : [];
  const nowMs = normalizeNow(now);
  const contextEvent = latestJourneyEvent(source, ['CONTEXT_PACK_BUILT'], nowMs);
  const fileRulesEvent = latestJourneyEvent(source, ['FILE_RULES_RESOLVED'], nowMs);
  const repositoryEvent = latestJourneyEvent(
    source,
    ['LOCAL_REPO_PREPARE_STARTED', 'LOCAL_REPO_PREPARED', 'LOCAL_REPO_PREPARE_FAILED'],
    nowMs
  );
  const retrieverEvent = latestJourneyEvent(
    source,
    ['LOCAL_CONTEXT_RETRIEVED', 'LOCAL_CONTEXT_RETRIEVE_FAILED'],
    nowMs
  );
  const reliableEvents = [contextEvent, fileRulesEvent, repositoryEvent, retrieverEvent].filter(Boolean);
  if (reliableEvents.length === 0) return null;

  const contextPayload = parseDetailObject(contextEvent?.detail);
  const fileRulesPayload = parseDetailObject(fileRulesEvent?.detail);
  const repositoryPayload = parseDetailObject(repositoryEvent?.detail);
  const retrieverPayload = parseDetailObject(retrieverEvent?.detail);
  const contextSummary = objectRecord(contextPayload?.summary);
  const contextMeta = objectRecord(contextPayload?.meta);
  const localRepository = {
    ...objectRecord(contextSummary.localRepository),
    ...objectRecord(repositoryPayload)
  };
  const localReferenceSearch = {
    ...objectRecord(contextSummary.localReferenceSearch),
    ...objectRecord(retrieverPayload)
  };
  const requestedAvailability = objectRecord(contextSummary.requestedContextAvailability);
  const budgetCutSummary = objectRecord(
    contextSummary.budgetCutSummary || contextMeta.budgetCutSummary
  );
  const budgetCutItems = arrayValue(
    arrayValue(budgetCutSummary.localReferenceCutDetails).length > 0
      ? budgetCutSummary.localReferenceCutDetails
      : budgetCutSummary.notInjectedEvidence
  );
  const ruleGapItems = arrayValue(contextSummary.ruleGapItems);
  const hasBudgetCutSummary = Object.keys(budgetCutSummary).length > 0;
  const ruleGapSummary = objectRecord(contextSummary.ruleGapSummary);
  const hasRuleGapSummary = Object.keys(ruleGapSummary).length > 0
    || Array.isArray(contextSummary.ruleGapItems);
  const refinement = safeRefinementSummary(review);
  const enabled = booleanValue(
    localRepository.enabled !== undefined
      ? localRepository.enabled
      : contextMeta.localRepositoryEnabled
  );
  const repositoryStatus = deriveRepositoryStatus(repositoryEvent, localRepository, enabled);
  const retrieverStatus = deriveRetrieverStatus(retrieverEvent, localReferenceSearch);
  const parsedDetailCount = [
    contextEvent ? contextPayload : undefined,
    fileRulesEvent ? fileRulesPayload : undefined,
    repositoryEvent ? repositoryPayload : undefined,
    retrieverEvent ? retrieverPayload : undefined
  ].filter(value => value !== undefined && value !== null).length;
  const packCount = value => Number.isSafeInteger(value) && value >= 0 ? value : null;

  return {
    hasReliableRecord: true,
    detailState: detailState(parsedDetailCount, reliableEvents.length),
    fileRules: /^[a-f0-9]{64}$/.test(fileRulesPayload?.catalogVersion || '') ? {
      catalogVersion: fileRulesPayload.catalogVersion,
      matchedCount: packCount(fileRulesPayload.matchedCount),
      fallbackCount: packCount(fileRulesPayload.fallbackCount),
      errorCount: packCount(fileRulesPayload.errorCount),
      contentUnavailableCount: packCount(fileRulesPayload.contentUnavailableCount),
      promptBytes: packCount(fileRulesPayload.promptBytes),
      promptTruncated: booleanValue(fileRulesPayload.promptTruncated),
      groupFallback: fileRulesPayload.promptScope === 'GROUP_FALLBACK',
      defaultFallback: fileRulesPayload.promptScope === 'GROUP_DEFAULT_FALLBACK',
      defaultRuleKey: /^[a-z0-9_-]{1,64}$/.test(fileRulesPayload.ruleKey || '') ? fileRulesPayload.ruleKey : null
    } : null,
    contextPack: {
      built: Boolean(contextEvent),
      changedFileCount: packCount(contextSummary.changedFileCount),
      truncated: booleanValue(
        contextSummary.truncated !== undefined
          ? contextSummary.truncated
          : contextMeta.truncated
      )
    },
    repository: {
      status: repositoryStatus,
      enabled
    },
    planner: {
      targetType: safeEnumToken(contextSummary.plannerTargetType),
      detectedLanguages: safeDisplayTokenList(contextSummary.detectedLanguages),
      signalCount: packCount(
        contextSummary.plannerSignalCount ?? contextMeta.plannerSignalCount
      ),
      signalTypeCounts: safeCountItems(contextSummary.plannerSignalTypeCounts),
      supportedSignalTypes: safeEnumList(contextSummary.retrieverSupportedSignalTypes),
      unsupportedSignalTypeCounts: safeCountItems(
        contextSummary.retrieverUnsupportedSignalTypeCounts
      )
    },
    retriever: {
      status: retrieverStatus,
      requestCount: nonNegativeNumber(
        localReferenceSearch.queryCount ?? contextMeta.localReferenceQueryCount
      ),
      matchedFileCount: nonNegativeNumber(
        localReferenceSearch.matchedFileCount ?? contextMeta.localReferenceMatchedFileCount
      ),
      includedSnippetCount: packCount(
        localReferenceSearch.includedSnippetCount ?? contextMeta.localReferenceSnippetCount
      )
    },
    requestedContext: {
      available: nonNegativeNumber(requestedAvailability.available),
      unavailable: packCount(requestedAvailability.unavailable),
      items: arrayValue(requestedAvailability.items)
        .slice(0, 16)
        .map(item => {
          const sourceItem = objectRecord(item);
          const type = safeEnumToken(sourceItem.type);
          if (!type) return null;
          return {
            type,
            available: booleanValue(sourceItem.available),
            signalCount: nonNegativeNumber(sourceItem.signalCount),
            priority: safeEnumToken(sourceItem.priority),
            reasonCode: safeEnumToken(sourceItem.reasonCode)
          };
        })
        .filter(Boolean)
    },
    budgetCuts: {
      truncated: booleanValue(budgetCutSummary.truncated),
      changedFilesExcluded: nonNegativeNumber(budgetCutSummary.changedFilesExcluded),
      sameFileSourceSnippetsRemoved: nonNegativeNumber(
        budgetCutSummary.sameFileSourceSnippetsRemoved
      ),
      localReferenceSnippetsRemoved: nonNegativeNumber(
        budgetCutSummary.localReferenceSnippetsRemoved
      ),
      notInjectedEvidenceCount: hasBudgetCutSummary ? budgetCutItems.length : null,
      matchedFileCount: hasBudgetCutSummary
        ? sumNonNegativeField(budgetCutItems, 'matchedFileCount')
        : null,
      cutSnippetCount: hasBudgetCutSummary
        ? sumNonNegativeField(budgetCutItems, 'cutSnippetCount')
        : null,
      protectedSignalTypes: safeEnumList(budgetCutSummary.protectedSignalTypes)
    },
    refinement,
    ruleGaps: {
      total: hasRuleGapSummary
        ? nonNegativeNumber(ruleGapSummary.total) ?? ruleGapItems.length
        : null,
      typeCounts: countEnumValues(ruleGapItems, 'gapType')
    }
  };
}

export function buildReviewJourneyPreflightDetails(
  stageEvents,
  allEvents,
  deterministicChecks,
  now = Date.now()
) {
  const source = (Array.isArray(stageEvents) ? stageEvents : [])
    .filter(event => preflightEventPhases.has(normalizeEnum(event?.phase)));
  const nowMs = normalizeNow(now);
  const contextEvent = latestJourneyEvent(
    Array.isArray(allEvents) ? allEvents : [],
    ['CONTEXT_PACK_BUILT'],
    nowMs
  );
  const contextPayload = parseDetailObject(contextEvent?.detail);
  const contextSecurity = objectRecord(
    objectRecord(objectRecord(contextPayload?.summary).deterministicChecks).securitySummary
  );
  const parsedEventDetails = source
    .map(event => parseDetailObject(event?.detail))
    .filter(Boolean);
  const merged = Object.assign({}, contextSecurity, ...parsedEventDetails);
  const phases = new Set(source.map(event => normalizeEnum(event?.phase)));
  let status = null;
  if (phases.has('DETERMINISTIC_PRECHECK_FAILED')) status = 'FAILED';
  else if (phases.has('DETERMINISTIC_PRECHECK_COMPLETED')) status = 'COMPLETED';
  else if (phases.has('DETERMINISTIC_PRECHECK_REUSED')) {
    status = normalizeCheckStatus(merged.status) || 'REUSED';
  } else if (phases.has('DETERMINISTIC_PRECHECK_STARTED')) status = 'RUNNING';
  const auto = source.length === 0 ? null : {
    status,
    checkType: safeEnumToken(merged.checkType),
    trigger: normalizeCheckTrigger(merged.trigger),
    freshness: normalizeFreshness(merged.freshness),
    runId: nonNegativeNumber(merged.runId),
    findingCount: merged.findingCount == null ? null : nonNegativeNumber(merged.findingCount),
    scannedFileCount: merged.scannedFileCount == null ? null : nonNegativeNumber(merged.scannedFileCount),
    addedLineCount: merged.addedLineCount == null ? null : nonNegativeNumber(merged.addedLineCount),
    durationMs: nonNegativeNumber(merged.durationMs),
    truncated: booleanValue(merged.truncated),
    shared: source.some(event => Boolean(event?.journeyShared)),
    reused: phases.has('DETERMINISTIC_PRECHECK_REUSED'),
    failOpen: status === 'FAILED',
    detailState: detailState(parsedEventDetails.length, source.length)
  };
  return {
    auto,
    taskLatest: buildTaskDeterministicCheckSummary(deterministicChecks, nowMs)
  };
}

export function buildTaskDeterministicCheckSummary(checks, now = Date.now()) {
  const latest = objectRecord(checks?.latestRun);
  if (Object.keys(latest).length === 0) return null;
  const config = objectRecord(latest.configSnapshot);
  const result = objectRecord(latest.resultSummary);
  const nowMs = normalizeNow(now);
  return {
    runId: nonNegativeNumber(latest.id),
    status: normalizeCheckStatus(latest.status),
    checkType: safeEnumToken(latest.checkType),
    trigger: normalizeCheckTrigger(config.trigger),
    freshness: normalizeFreshness(config.freshness),
    scope: safeEnumToken(config.scope),
    scannedFileCount: result.scannedFileCount == null ? null : nonNegativeNumber(result.scannedFileCount),
    addedLineCount: result.addedLineCount == null ? null : nonNegativeNumber(result.addedLineCount),
    findingCount: result.findingCount == null ? null : nonNegativeNumber(result.findingCount),
    durationMs: latest.durationMs == null ? null : nonNegativeNumber(latest.durationMs),
    truncated: booleanValue(result.truncated),
    ruleTypeCounts: safeCountMap(result.ruleTypeCounts),
    startedAt: toIsoString(parseJourneyTimestamp(latest.startedAt, nowMs)),
    finishedAt: toIsoString(parseJourneyTimestamp(latest.finishedAt, nowMs))
  };
}

export function buildOtherReviewJourneyEvents(events, now = Date.now()) {
  const nowMs = normalizeNow(now);
  return (Array.isArray(events) ? events : [])
    .filter(event => otherSafePhaseSet.has(normalizeEnum(event?.phase)))
    .map(event => ({
      event,
      timestamp: parseJourneyTimestamp(event?.createdAt, nowMs)
    }))
    .sort(compareMappedEventRecency)
    .map(item => safeJourneyEvent(item.event, item.timestamp));
}

function latestJourneyEvent(events, phases, nowMs) {
  const phaseSet = new Set(phases);
  return (Array.isArray(events) ? events : [])
    .filter(event => phaseSet.has(normalizeEnum(event?.phase)))
    .map(event => ({
      event,
      timestamp: parseJourneyTimestamp(event?.createdAt, nowMs)
    }))
    .sort(compareMappedEventRecency)
    .at(-1)?.event || null;
}

function agentGroupProgress(events, review, nowMs, scopedEvents, claimScope) {
  const final = review?.agentRunSummary?.groupProgress;
  const latest = latestJourneyEvent(events, ['AGENT_HEARTBEAT', 'AGENT_FINISHED', 'AGENT_PARTIAL', 'AGENT_FALLBACK', 'AGENT_CANCELLED', 'FAILED'], nowMs);
  const detail = parseDetailObject(latest?.detail);
  const current = detail?.groupProgress ?? (isTerminalReviewStatus(review?.status) ? final : null);
  if (!Array.isArray(current?.groups)) return null;
  const latestScope = claimScope || getLatestAgentTraceScope(scopedEvents);
  const runId = Number(review?.agentRunSummary?.runId ?? review?.agentRunId ?? latestScope?.runId);
  const passes = scopedEvents.filter(event => event.phase === 'AGENT_GROUP_PASS_PROGRESS' && event.taskId === review.taskId)
    .map(event => parseDetailObject(event.detail))
    .filter(pass => pass?.runId === runId && Number.isSafeInteger(pass.claimAttempt)
      && Number.isSafeInteger(pass.groupId) && Number.isSafeInteger(pass.passNo));
  let attempt = latestScope?.runId === runId ? latestScope.claimAttempt : 0;
  for (const pass of passes) attempt = Math.max(attempt, pass.claimAttempt);
  const byGroup = new Map();
  for (const pass of passes) {
    if (pass.claimAttempt !== attempt) continue;
    if (!byGroup.has(pass.groupId)) byGroup.set(pass.groupId, new Map());
    const groupPasses = byGroup.get(pass.groupId);
    if (!groupPasses.has(pass.passNo) || pass.revision > groupPasses.get(pass.passNo).revision) {
      groupPasses.set(pass.passNo, pass);
    }
  }
  return { ...current, runId, claimAttempt: attempt, passesByGroup: Object.fromEntries([...byGroup].map(([id, groupPasses]) => [
    id, [...groupPasses.values()].sort((left, right) => left.passNo - right.passNo)
  ])) };
}

function agentInputSummary(events, review, scope) {
  const runId = scope?.runId;
  if (runId == null) return null;
  const taskEvents = (Array.isArray(events) ? events : []).filter(event => event?.taskId === review.taskId);
  const reviewKey = normalizeReviewKey(review.reviewKey);
  const detail = taskEvents.filter(event => event.phase === 'AGENT_QUEUED')
    .filter(event => normalizeReviewKey(event.reviewKey) === reviewKey)
    .map(event => parseDetailObject(event.detail)).find(item => item?.runId === runId);
  if (!detail) return null;
  const policy = detail.dispatchAttemptId && taskEvents
    .filter(event => event.phase === 'PROJECT_POLICY_BUILD_COMPLETED')
    .filter(event => event.reviewKey == null || normalizeReviewKey(event.reviewKey) === reviewKey)
    .map(event => parseDetailObject(event.detail))
    .find(item => item?.dispatchAttemptId === detail.dispatchAttemptId && item.status === 'COMPLETED'
      && normalizeReviewKey(item.reviewKey) === reviewKey);
  const count = key => Number.isSafeInteger(detail?.[key]) && detail[key] >= 0 ? detail[key] : null;
  return {
    changedFileCount: count('changedFileCount'),
    includedFileCount: count('includedFileCount'),
    diffBytes: count('diffBytes'),
    diffMode: ['INLINE', 'TOOL_PAGED', 'LOCAL_GIT'].includes(detail?.diffMode) ? detail.diffMode : null,
    memoryCount: count('memorySelectedCount'),
    memoryBytes: count('memoryInjectedBytes'),
    policyCount: conversationInteger(policy?.injectedCount, 10_000)
  };
}

function detailState(parsedCount, recordCount) {
  if (recordCount <= 0 || parsedCount <= 0) return 'UNAVAILABLE';
  return parsedCount >= recordCount ? 'AVAILABLE' : 'PARTIAL';
}

function objectRecord(value) {
  return value && typeof value === 'object' && !Array.isArray(value) ? value : {};
}

function arrayValue(value) {
  return Array.isArray(value) ? value : [];
}

function booleanValue(value) {
  return typeof value === 'boolean' ? value : null;
}

function safeEnumToken(value) {
  const token = normalizeEnum(value);
  return /^[A-Z][A-Z0-9_]{0,79}$/.test(token) ? token : null;
}

function safeDisplayToken(value) {
  const token = cleanLabel(value);
  return token && /^[A-Za-z0-9][A-Za-z0-9+.#_-]{0,39}$/.test(token)
    ? token
    : null;
}

function safeEnumList(value) {
  return arrayValue(value).slice(0, 16).map(safeEnumToken).filter(Boolean);
}

function safeDisplayTokenList(value) {
  return arrayValue(value).slice(0, 12).map(safeDisplayToken).filter(Boolean);
}

function safeCountItems(value) {
  return arrayValue(value)
    .slice(0, 16)
    .map(item => {
      const source = objectRecord(item);
      const type = safeEnumToken(source.type);
      const count = nonNegativeNumber(source.count);
      return type && count !== null ? { type, count } : null;
    })
    .filter(Boolean);
}

function safeCountMap(value) {
  return Object.entries(objectRecord(value))
    .slice(0, 16)
    .map(([key, count]) => {
      const type = safeEnumToken(key);
      const number = nonNegativeNumber(count);
      return type && number !== null ? { type, count: number } : null;
    })
    .filter(Boolean);
}

function sumNonNegativeField(items, field) {
  return arrayValue(items).reduce((sum, item) => (
    sum + (nonNegativeNumber(objectRecord(item)[field]) ?? 0)
  ), 0);
}

function countEnumValues(items, field) {
  const counts = new Map();
  arrayValue(items).slice(0, 32).forEach(item => {
    const token = safeEnumToken(objectRecord(item)[field]);
    if (!token) return;
    counts.set(token, (counts.get(token) || 0) + 1);
  });
  return [...counts.entries()].map(([type, count]) => ({ type, count }));
}

function safeRefinementSummary(review) {
  const overlays = arrayValue(review?.findings)
    .map(finding => objectRecord(finding).refinementOverlay)
    .filter(value => value && typeof value === 'object' && !Array.isArray(value));
  return {
    total: overlays.length,
    completed: overlays.filter(item => normalizeEnum(item.status) === 'COMPLETED').length,
    failed: overlays.filter(item => normalizeEnum(item.status) === 'FAILED').length
  };
}

function deriveRepositoryStatus(event, detail, enabled) {
  const phase = normalizeEnum(event?.phase);
  if (phase === 'LOCAL_REPO_PREPARE_STARTED') return 'PREPARING';
  if (phase === 'LOCAL_REPO_PREPARED') return 'PREPARED';
  if (phase === 'LOCAL_REPO_PREPARE_FAILED') return 'UNAVAILABLE';
  const status = safeEnumToken(detail?.status);
  if (['PREPARED', 'WORKTREE_MISSING', 'UNAVAILABLE', 'DISABLED', 'FAILED'].includes(status)) {
    return status;
  }
  if (enabled === false) return 'DISABLED';
  return null;
}

function deriveRetrieverStatus(event, detail) {
  const phase = normalizeEnum(event?.phase);
  if (phase === 'LOCAL_CONTEXT_RETRIEVED') return 'COMPLETED';
  if (phase === 'LOCAL_CONTEXT_RETRIEVE_FAILED') return 'UNAVAILABLE';
  const status = safeEnumToken(detail?.status);
  return ['COMPLETED', 'SUCCESS', 'UNAVAILABLE', 'FAILED', 'SKIPPED', 'DISABLED'].includes(status)
    ? status
    : null;
}

function normalizeCheckStatus(value) {
  const status = safeEnumToken(value);
  return safeCheckStatuses.has(status) ? status : null;
}

function normalizeCheckTrigger(value) {
  const trigger = safeEnumToken(value);
  return safeCheckTriggers.has(trigger) ? trigger : null;
}

function normalizeFreshness(value) {
  const freshness = safeEnumToken(value);
  return safeFreshnessValues.has(freshness) ? freshness : null;
}

function buildAgentSubStages(events, agentSummary, reviewStatus) {
  if (!agentSummary) return [];
  const phases = new Set(
    (Array.isArray(events) ? events : []).map(event => normalizeEnum(event?.phase))
  );
  const activePhase = reviewStatus === 'RUNNING' ? agentSummary.phase : null;
  const hasOperationalPhase = agentSubStageDefinitions.some(item => phases.has(item.phase));
  if (!hasOperationalPhase) return [];
  return agentSubStageDefinitions.map(item => {
    if (item.id === 'submitting') {
      const presentation = agentSubmissionSubStage(agentSummary, reviewStatus);
      return { ...item, ...presentation };
    }
    return {
      id: item.id,
      title: item.title,
      status: activePhase === item.phase
        ? 'ACTIVE'
        : phases.has(item.phase)
          ? 'SUCCESS'
          : 'WAITING'
    };
  });
}

function agentSubmissionSubStage(agentSummary, reviewStatus) {
  switch (agentSummary?.submissionState) {
    case 'SUBMITTED':
      return { title: '提交 Review Card', status: 'SUCCESS' };
    case 'CONVERGENCE_FAILED':
      return { title: 'Review Card 输出收敛失败', status: 'FAILED' };
    case 'VALIDATION_FAILED':
      return { title: 'Review Card 校验失败', status: 'WARNING' };
    case 'SUBMITTING':
      return {
        title: '正在提交 Review Card',
        status: reviewStatus === 'RUNNING' ? 'ACTIVE' : 'WARNING'
      };
    case 'WAITING':
      return {
        title: '等待提交 Review Card',
        status: reviewStatus === 'RUNNING' ? 'ACTIVE' : 'WAITING'
      };
    default:
      return { title: '提交 Review Card', status: 'WAITING' };
  }
}

function safeAgentSummary(summary, nowMs) {
  if (!summary || typeof summary !== 'object') return null;
  const heartbeatTimestamp = parseJourneyTimestamp(summary.lastHeartbeatAt, nowMs);
  return {
    runId: nonNegativeNumber(summary.runId),
    claimAttempt: nonNegativeNumber(summary.claimAttempt),
    phase: normalizeEnum(summary.phase) || 'AGENT_ANALYZING',
    terminal: Boolean(summary.terminal),
    hasHeartbeat: Boolean(summary.hasHeartbeat) && Number.isFinite(heartbeatTimestamp),
    lastHeartbeatAt: toIsoString(heartbeatTimestamp),
    heartbeatSequence: nonNegativeNumber(summary.heartbeatSequence),
    progressMayBeDelayed: Boolean(summary.progressMayBeDelayed),
    toolCallCount: nonNegativeNumber(summary.toolCallCount) ?? 0,
    evidenceCallsUsed: nonNegativeNumber(summary.evidenceCallsUsed) ?? 0,
    sourceBytesReturned: nonNegativeNumber(summary.sourceBytesReturned) ?? 0,
    diffBytesReturned: nonNegativeNumber(summary.diffBytesReturned) ?? 0,
    turnCount: summary.terminal ? nonNegativeNumber(summary.turnCount) : null,
    submissionState: [
      'NOT_STARTED',
      'WAITING',
      'SUBMITTING',
      'VALIDATION_FAILED',
      'SUBMITTED',
      'CONVERGENCE_FAILED'
    ].includes(normalizeEnum(summary.submissionState))
      ? normalizeEnum(summary.submissionState)
      : 'NOT_STARTED',
    reviewSubmitted: Boolean(summary.reviewSubmitted),
    submitAttemptCount: boundedNonNegative(summary.submitAttemptCount, 3),
    schemaFailureCount: boundedNonNegative(summary.schemaFailureCount, 3),
    maxSubmitAttempts: boundedNonNegative(summary.maxSubmitAttempts, 3),
    lastSchemaFailures: safeAgentSchemaFailures(summary.lastSchemaFailures),
    failureChain: safeAgentFailureChain(summary.failureChain),
    failureCode: safeEnumToken(summary.failureCode),
    effectiveBudgets: safeNumberMap(summary.effectiveBudgets, agentEffectiveBudgetKeys),
    reviewBudget: {
      phase: ['DISCOVERY', 'CONVERGE', 'SUBMIT'].includes(normalizeEnum(summary.reviewBudget?.phase))
        ? normalizeEnum(summary.reviewBudget.phase)
        : '',
      evidenceCallsUsed: nonNegativeNumber(summary.reviewBudget?.evidenceCallsUsed) ?? 0,
      evidenceCallsRemaining: nonNegativeNumber(summary.reviewBudget?.evidenceCallsRemaining) ?? 0,
      sourceBytesRemaining: nonNegativeNumber(summary.reviewBudget?.sourceBytesRemaining) ?? 0,
      mustSubmit: Boolean(summary.reviewBudget?.mustSubmit)
    }
  };
}

function safeAgentSchemaFailures(value) {
  const allowed = new Set([
    'REQUIRED',
    'TYPE',
    'ENUM',
    'UNSAFE_PATH',
    'PATH_OUTSIDE_CHANGED_FILES',
    'LINE_RANGE',
    'LENGTH',
    'CARD_SHAPE'
  ]);
  return arrayValue(value).slice(0, 5).flatMap(item => {
    const reasonCode = safeEnumToken(item?.reasonCode);
    const field = String(item?.field || '').slice(0, 120);
    return reasonCode
      && allowed.has(reasonCode)
      && /^(?:\$|[A-Za-z][A-Za-z0-9]*(?:\[\d+\]|\.[A-Za-z][A-Za-z0-9]*)*)$/.test(field)
      ? [{ reasonCode, field }]
      : [];
  });
}

function safeAgentFailureChain(value) {
  return arrayValue(value).slice(0, 5).flatMap(item => {
    const code = safeEnumToken(item?.code);
    const count = boundedNonNegative(item?.count, 50);
    return code && count > 0 ? [{ code, count }] : [];
  });
}

function boundedNonNegative(value, maximum) {
  const number = nonNegativeNumber(value);
  return number === null ? 0 : Math.min(Math.floor(number), maximum);
}

function safeNumberMap(value, allowedKeys) {
  const source = value && typeof value === 'object' ? value : {};
  const allowed = new Set(allowedKeys);
  return Object.fromEntries(
    Object.entries(source)
      .filter(([key]) => allowed.has(key))
      .map(([key, item]) => [key, nonNegativeNumber(item)])
      .filter(([, item]) => item !== null)
  );
}

function safeMetric(label, value) {
  if (value === null || value === undefined || value === '') return null;
  return { label, value: String(value) };
}

function usedLimitText(usedValue, limitValue, suffix = '') {
  const used = nonNegativeNumber(usedValue);
  const limit = nonNegativeNumber(limitValue);
  if (used === null && limit === null) return null;
  return `${used ?? '-'} / ${limit ?? '-'}${suffix}`;
}

function nonNegativeNumber(value) {
  const number = Number(value);
  return Number.isFinite(number) && number >= 0 ? number : null;
}

function safePhaseLabel(phase) {
  if (safePhaseLabels[phase]) return safePhaseLabels[phase];
  const providerMatch = providerPhasePattern.exec(phase || '');
  if (providerMatch) {
    const [, provider, action] = providerMatch;
    const actionLabel = {
      REQUEST: '请求已发起',
      RESPONSE: '响应已返回',
      FAILED: '调用失败'
    }[action];
    return `${provider} ${actionLabel}`;
  }
  const parsedMatch = providerParsedPattern.exec(phase || '');
  if (parsedMatch) return `${parsedMatch[1]} 输出已解析`;
  return '高级执行记录';
}

function safeJourneyLevel(value) {
  const level = normalizeEnum(value);
  return ['INFO', 'DEBUG', 'WARN', 'WARNING', 'ERROR'].includes(level) ? level : null;
}

function safeEventSummary(phase, shared) {
  if (shared) return '本次调度共享的确定性预检记录。';
  if (phase === 'AGENT_HEARTBEAT') {
    return '用于刷新最新心跳和预算摘要，不作为独立时间轴节点。';
  }
  if (phase === 'DETERMINISTIC_PRECHECK_FAILED') {
    return '预检不可用，Review 主状态不会由该记录改写。';
  }
  if (phase === 'LOCAL_REPO_PREPARE_FAILED' || phase === 'LOCAL_CONTEXT_RETRIEVE_FAILED') {
    return '部分上下文能力不可用，本次 Review 继续使用已有证据。';
  }
  if (phase === 'AGENT_FALLBACK' || phase === 'AGENT_FALLBACK_QUEUED') {
    return 'Agent 已按既有策略显式转交 Standard Review。';
  }
  return `${safePhaseLabel(phase)}。`;
}

function parseDetailObject(detail) {
  if (detail && typeof detail === 'object' && !Array.isArray(detail)) return detail;
  try {
    const value = JSON.parse(detail);
    return value && typeof value === 'object' && !Array.isArray(value) ? value : null;
  } catch {
    return null;
  }
}

function deriveReviewTimes(review, mappedEvents, status, nowMs) {
  const eventTimestamps = mappedEvents
    .map(item => item.timestamp)
    .filter(Number.isFinite)
    .sort((left, right) => left - right);
  const reviewStarted = parseJourneyTimestamp(review?.startedAt, nowMs);
  const reviewFinished = parseJourneyTimestamp(review?.finishedAt, nowMs);
  const startedTimestamp = Number.isFinite(reviewStarted)
    ? reviewStarted
    : eventTimestamps[0] ?? null;
  const terminal = isTerminalReviewStatus(status);
  const finishedCandidate = Number.isFinite(reviewFinished)
    ? reviewFinished
    : terminal
      ? eventTimestamps[eventTimestamps.length - 1] ?? null
      : null;
  const finishedTimestamp = (
    terminal
    && Number.isFinite(finishedCandidate)
    && (!Number.isFinite(startedTimestamp) || finishedCandidate >= startedTimestamp)
  ) ? finishedCandidate : null;
  const durationMs = (
    Number.isFinite(startedTimestamp)
    && Number.isFinite(finishedTimestamp)
    && finishedTimestamp > startedTimestamp
  ) ? finishedTimestamp - startedTimestamp : null;
  return {
    startedAt: toIsoString(startedTimestamp),
    finishedAt: toIsoString(finishedTimestamp),
    durationMs
  };
}

function isTerminalReviewStatus(status) {
  return ['SUCCESS', 'PARTIAL', 'FAILED', 'CANCELLED', 'SKIPPED'].includes(status);
}

function providerLabel(review) {
  return cleanLabel(review?.provider) || cleanLabel(review?.displayName);
}

function providerModelLabel(review) {
  const provider = providerLabel(review);
  const model = cleanLabel(review?.model);
  if (provider && model && provider !== model) return `${provider} / ${model}`;
  return provider || model || 'Provider/model 未记录';
}

function parseJourneyTimestamp(value, nowMs) {
  if (!value) return null;
  const normalized = String(value).includes('T')
    ? String(value)
    : String(value).replace(' ', 'T');
  const hasExplicitTimezone = /(?:Z|[+-]\d{2}:\d{2})$/i.test(normalized);
  const timestamp = Date.parse(hasExplicitTimezone ? normalized : `${normalized}Z`);
  if (!Number.isFinite(timestamp) || timestamp > nowMs) return null;
  return timestamp;
}

function normalizeNow(value) {
  if (value instanceof Date) return value.getTime();
  const number = Number(value);
  return Number.isFinite(number) ? number : Date.now();
}

function toIsoString(timestamp) {
  return Number.isFinite(timestamp) ? new Date(timestamp).toISOString() : null;
}

function normalizeReviewKey(value) {
  return cleanLabel(value);
}

function normalizeEnum(value) {
  return cleanLabel(value)?.toUpperCase() || '';
}

function cleanLabel(value) {
  if (value === null || value === undefined) return null;
  const text = String(value).trim();
  return text || null;
}
