import { useCallback, useEffect, useRef, useState } from 'react';
import { useLocation } from 'react-router-dom';
import { Alert, Button, Form, Input, message, Modal, Select, Typography } from 'antd';
import { fetchApi } from '../api.js';
import { registerSettingsNavigationGuard } from '../settingsNavigation.js';
import { saveFindingFeedback, withdrawFeedback } from './api.js';
import { MISSING_CONTEXT_TYPE_OPTIONS, REVIEW_FEEDBACK_REASON_OPTIONS, feedbackError } from './feedbackModel.js';

const emptyFeedback = { reasonType: 'OTHER', reasonText: '', missingContextTypes: [] };

export default function FalsePositiveControl({ taskId, review, finding, findingTitle, findingLocation, findingIndex, onRefresh }) {
  const location = useLocation();
  const [messageApi, contextHolder] = message.useMessage();
  const [feedback, setFeedback] = useState(finding.feedback || null);
  const [modalOpen, setModalOpen] = useState(false);
  const [loading, setLoading] = useState(false);
  const [loaded, setLoaded] = useState(false);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState(null);
  const [draft, setDraft] = useState({ ...emptyFeedback, feedbackType: 'FALSE_POSITIVE' });
  const dirty = useRef(false);
  const busy = useRef(null);
  const opened = useRef(false);
  const openSequence = useRef(0);
  const currentUrl = useRef('');
  currentUrl.current = `${location.pathname}${location.search}${location.hash}`;
  useEffect(() => { setFeedback(finding.feedback || null); }, [finding.feedback]);
  const discard = useCallback(() => {
    opened.current = false;
    openSequence.current += 1;
    dirty.current = false;
    busy.current = null;
    setModalOpen(false);
  }, []);
  const requestLeave = useCallback((next = () => {}) => {
    if (busy.current === 'save') { messageApi.info('正在保存，请等待完成后再离开。'); return; }
    if (!dirty.current) { discard(); next(); return; }
    Modal.confirm({
      title: '放弃当前未保存修改？', content: '本次填写的反馈将丢弃。',
      okText: '放弃并离开', cancelText: '继续编辑',
      onOk: () => { discard(); next(); }
    });
  }, [discard, messageApi]);
  useEffect(() => {
    if (!modalOpen && !saving) return undefined;
    return registerSettingsNavigationGuard({
      isDirty: () => dirty.current || Boolean(busy.current),
      canNavigate: () => busy.current !== 'save',
      shouldConfirmNavigation: () => true,
      currentUrl: () => currentUrl.current, discard, requestNavigation: requestLeave
    });
  }, [modalOpen, saving, discard, requestLeave, location.key]);
  useEffect(() => {
    const handler = (event) => {
      if (!dirty.current && !busy.current) return;
      event.preventDefault(); event.returnValue = '';
    };
    window.addEventListener('beforeunload', handler);
    return () => { window.removeEventListener('beforeunload', handler); openSequence.current += 1; };
  }, []);
  const readCurrent = async () => {
    const rows = await fetchApi(`/api/review-tasks/${taskId}/feedback`);
    return rows.find((row) => row.sourceType === 'AI_FINDING' && row.itemFingerprint === finding.fingerprint) || null;
  };
  const open = async (feedbackType = 'FALSE_POSITIVE') => {
    const sequence = ++openSequence.current;
    opened.current = true;
    setError(null);
    setLoaded(false);
    setLoading(true);
    setModalOpen(true);
    try {
      const current = await readCurrent();
      if (!opened.current || sequence !== openSequence.current) return;
      if (current && !feedback) {
        setFeedback(current); discard(); onRefresh?.();
        messageApi.info('该问题已有反馈，请查看反馈结果。'); return;
      }
      setFeedback(current);
      setLoaded(true);
      const sameType = current?.feedbackType === feedbackType;
      setDraft({ feedbackType, reasonType: (sameType && current.reasonType) || 'OTHER',
        reasonText: (sameType && current.reasonText) || '',
        missingContextTypes: (sameType && current.missingContextTypes) || [] });
      dirty.current = false;
    } catch (err) {
      if (opened.current && sequence === openSequence.current) setError(feedbackError(err));
    } finally {
      if (sequence === openSequence.current) setLoading(false);
    }
  };
  const change = (patch) => { setDraft((value) => ({ ...value, ...patch })); dirty.current = true; };
  const submit = async (value) => {
    if (busy.current) return;
    const like = value.feedbackType === 'USEFUL';
    busy.current = 'save'; setSaving(true); setError(null);
    try {
      const current = like ? await readCurrent() : feedback;
      if (like && current && !feedback && current.feedbackType !== 'USEFUL') {
        setFeedback(current); onRefresh?.();
        messageApi.info('该问题已有反馈，请查看反馈结果。'); return;
      }
      if (like && current?.feedbackType === 'USEFUL' && ['PENDING', 'VALID'].includes(current.status)) {
        setFeedback(current); messageApi.success('已点赞'); onRefresh?.(); return;
      }
      const saved = await saveFindingFeedback(taskId, {
        sourceType: 'AI_FINDING', itemFingerprint: finding.fingerprint,
        reviewKey: review.reviewKey, findingIndex, feedbackType: value.feedbackType,
        executionId: review.reviewSnapshot?.executionId, headSha: review.reviewSnapshot?.headSha,
        reactivate: current?.status === 'IGNORED',
        reasonType: value.reasonType, reasonText: value.reasonText.trim(),
        missingContextTypes: value.reasonType === 'CONTEXT_MISSING' ? value.missingContextTypes : [],
        suggestAsProjectRule: false
      });
      setFeedback(saved); dirty.current = false; setModalOpen(false);
      messageApi.success(like ? '已点赞' : '反馈已保存');
      opened.current = false;
      onRefresh?.();
    } catch (err) {
      if (like) messageApi.error(feedbackError(err));
      else setError(feedbackError(err));
    }
    finally { busy.current = null; setSaving(false); }
  };
  const withdraw = async () => {
    if (busy.current) return;
    busy.current = 'save';
    setSaving(true);
    try {
      setFeedback(await withdrawFeedback(feedback.id));
      messageApi.success('反馈已撤回');
      onRefresh?.();
    } catch (err) {
      messageApi.error(feedbackError(err));
    } finally {
      busy.current = null;
      setSaving(false);
    }
  };
  const activeType = feedback?.status === 'IGNORED' ? null : feedback?.feedbackType;
  const liked = activeType === 'USEFUL';
  const negativeTypes = ['FALSE_POSITIVE', 'LEVEL_TOO_HIGH', 'DUPLICATE'];
  const disliked = negativeTypes.includes(activeType);
  return (
    <>
      {contextHolder}
      <Button size="small" className="finding-feedback-vote" title={liked ? '撤回点赞' : '有帮助'} aria-label="有帮助" aria-pressed={liked}
        icon={<span aria-hidden="true">👍</span>} disabled={!finding.fingerprint || saving}
        onClick={liked ? withdraw : () => submit({ ...emptyFeedback, feedbackType: 'USEFUL' })} />
      <Button size="small" className="finding-feedback-vote" title={disliked ? '撤回点踩' : '反馈问题'} aria-label="反馈问题" aria-pressed={disliked}
        icon={<span aria-hidden="true">👎</span>} disabled={!finding.fingerprint || saving}
        onClick={disliked ? withdraw : () => open(negativeTypes.includes(feedback?.feedbackType) ? feedback.feedbackType : 'FALSE_POSITIVE')} />
      <Modal title="Finding 反馈" open={modalOpen} onCancel={() => requestLeave()} onOk={() => submit(draft)}
        confirmLoading={saving} okButtonProps={{ disabled: loading || !loaded }}
        cancelButtonProps={{ disabled: saving }} maskClosable={!saving} keyboard={!saving}
        okText={draft.reasonText.trim() ? '保存反馈' : '跳过说明并提交'} cancelText="取消">
        <div className="review-feedback-finding">
          <Typography.Text strong>{findingTitle}</Typography.Text>
          {findingLocation && <Typography.Text type="secondary">{findingLocation}</Typography.Text>}
        </div>
        <Typography.Paragraph type="secondary">
          保存反馈不会自动发布案例；修改已有反馈会使原案例失效，需重新确认。
        </Typography.Paragraph>
        {loading ? <p role="status">正在读取已有反馈…</p> : <Form layout="vertical" disabled={saving} className="memory-top-space">
          <Form.Item label="反馈类型"><Select value={draft.feedbackType} onChange={(feedbackType) => change({ feedbackType, reasonType: 'OTHER', missingContextTypes: [] })}
            options={[{value:'FALSE_POSITIVE',label:'误报'}, {value:'LEVEL_TOO_HIGH',label:'评级过高'}, {value:'DUPLICATE',label:'重复'}]} /></Form.Item>
          {draft.feedbackType === 'FALSE_POSITIVE' && <Form.Item label="误报原因"><Select aria-label="误报原因" value={draft.reasonType} options={REVIEW_FEEDBACK_REASON_OPTIONS}
            onChange={(reasonType) => change({ reasonType, missingContextTypes: reasonType === 'CONTEXT_MISSING' ? draft.missingContextTypes : [] })} /></Form.Item>}
          {draft.feedbackType === 'FALSE_POSITIVE' && draft.reasonType === 'CONTEXT_MISSING' && <Form.Item label="缺失背景"><Select aria-label="缺失背景" mode="multiple"
            value={draft.missingContextTypes} options={MISSING_CONTEXT_TYPE_OPTIONS} onChange={(missingContextTypes) => change({ missingContextTypes })} /></Form.Item>}
          <Form.Item label="说明 / 参考证据" extra="填写判断依据、参考证据或缺失背景。"><Input.TextArea aria-label="说明 / 参考证据" rows={5} maxLength={4000}
            value={draft.reasonText} onChange={(event) => change({ reasonText: event.target.value })} /></Form.Item>
        </Form>}
        {error && <Alert className="memory-top-space" type="error" title={error}
          action={!loaded && <Button disabled={saving || loading} onClick={() => open()}>重新读取反馈</Button>} />}
      </Modal>
    </>
  );
}
