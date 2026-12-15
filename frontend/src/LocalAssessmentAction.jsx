import React from 'react';
import { Button, Popover, Tooltip } from 'antd';
import codexIcon from './assets/codex-color.svg';

export function eligibleAssessmentItems(task, review, findings) {
  const snapshot = review.reviewSnapshot;
  if (!task?.localAssessment || !['SUCCESS', 'PARTIAL'].includes(review.status) || !review.reviewKey
    || !snapshot?.executionId || !snapshot.headSha || !snapshot.baseSha
    || snapshot.headSha !== task.afterSha || snapshot.baseSha !== task.beforeSha) return [];
  const counts = new Map();
  for (const { finding } of findings) counts.set(finding.fingerprint, (counts.get(finding.fingerprint) || 0) + 1);
  return findings.filter(({ finding }) => finding.fingerprint && !finding.localAssessmentUnavailable && counts.get(finding.fingerprint) === 1);
}

function selectedRanges(items) {
  const ranges = [];
  for (const index of items.map(item => item.index).sort((a, b) => a - b)) {
    const last = ranges.at(-1);
    if (last && index === last[1] + 1) last[1] = index;
    else ranges.push([index, index]);
  }
  return ranges.map(([start, end]) => start === end ? start : `${start}–${end}`).join(', ');
}

export default function LocalAssessmentAction({ task, review, finding, selected, allSelected, available }) {
  const snapshot = review.reviewSnapshot;
  const batch = selected !== undefined;
  let href;
  if (available) {
    const assessment = new URL(`/api/review-tasks/${task.id}/local-assessment`, window.location.origin);
    assessment.search = new URLSearchParams({
      reviewKey: review.reviewKey, executionId: snapshot.executionId,
      headSha: snapshot.headSha
    }).toString();
    let instructions;
    if (batch) {
      const results = new URL('code-quality-results', assessment);
      instructions = `的 ${selected.length} 条风险。请在同一会话逐条评估。\nGET ${results.href}\n`
        + `仅使用 data 中 reviewKey=${review.reviewKey} 且 reviewSnapshot.executionId=${snapshot.executionId}、headSha=${snapshot.headSha} 的结果。版本不匹配请停止。\n`
        + `取该结果原始 findings 数组下标（从 0 开始，区间含两端）：${selectedRanges(selected)}。勿按严重度重新排序。\n`
        + `将每个选中项的 fingerprint 分别作为 itemFingerprint，GET ${assessment.href}&itemFingerprint=<fingerprint> 获取原结论及回写规则。逐项使用对应指纹回写，遇版本冲突请停止，分别列出回执、失败或跳过原因。\n`;
    } else {
      assessment.searchParams.set('itemFingerprint', finding.fingerprint);
      instructions = `中的这条风险：\n${assessment.href}\n`;
    }
    const scope = task.triggerType === 'GITLAB_MR_WEBHOOK'
      ? `MR !${task.mrId}（${task.sourceBranch} → ${task.targetBranch}）`
      : `${snapshot.baseSha} → ${snapshot.headSha}`;
    const prompt = `请评估项目 ${task.projectName} 的 ${scope}${instructions}`
      + `请核对 Git remote，在原审查提交 ${snapshot.headSha} 核验，再检查当前工作区是否已修复。`
      + '若为误报或评级过高，请附证据按任务链接中的 API 说明回写；已有反馈时报告差异。'
      + `我要求修复时，请先核对本地仓库和修改分支（${task.sourceBranch || '请先确认'}）。分支不符请先确认，修改后展示 diff 和验证结果。\n`
      + '结尾请说明本次回写结果或跳过原因。若风险仍需修复且我尚未要求动手，请用一句问句说明建议的具体改动和修改分支，问我是否执行；当前分支不匹配时指出差异，修改分支未知时请我指定。';
    const params = new URLSearchParams({ prompt });
    if (task.localAssessment.originUrl) params.set('originUrl', task.localAssessment.originUrl);
    // URLSearchParams uses form encoding. Also encode spaces for desktop URI handlers.
    href = `codex://new?${params.toString().replace(/\+/g, '%20')}`;
  }
  const button = (
    <Button className="finding-codex-action" icon={<img src={codexIcon} width={18} height={18} alt="" />} disabled={!available} href={href}>
      {batch ? `在 Codex 中评估${allSelected ? '全部' : '所选'}（${selected.length}）` : '在 Codex 中评估'}
    </Button>
  );
  if (!available) {
    return <Tooltip title={batch ? '请至少选择一条可评估的问题' : '缺少可核对的审查版本或唯一的风险指纹'}><span tabIndex={0}>{button}</span></Tooltip>;
  }
  if (batch) return <Popover trigger={['hover', 'focus']} placement="bottomRight" title="将交给同一 Codex 会话"
    content={<ul className="assessment-scope">{selected.map(({ finding: item }) => <li key={item.fingerprint}>
      {item.title || '未命名问题'} · {item.feedback ? '已有反馈' : '尚未打标'}
    </li>)}</ul>}>{button}</Popover>;
  return <Popover trigger="click" placement="bottomRight" styles={{ container: { maxWidth: 300 } }}
    content="若未打开，请确认浏览器允许唤起 Codex 桌面端。若未匹配仓库，请在 Codex 中选择对应项目。">
    {button}
  </Popover>;
}
