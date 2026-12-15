import React, { useEffect, useState } from 'react';
import { Alert, Button, Input, Space, Spin, Typography } from 'antd';
import { fetchApi } from './api.js';

const endpoint = '/api/code-quality-reviews/severity-policy';
const draftToken = 'severity-settings:rules';
const levels = [['MAJOR', '高风险'], ['MINOR', '中风险'], ['LOW', '低风险']];

export default function SeverityPolicySettings({ onDirty, onClean }) {
  const [saved, setSaved] = useState(null);
  const [draft, setDraft] = useState({});
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState('');
  const [conflict, setConflict] = useState(false);
  const [reload, setReload] = useState(0);
  const [notice, setNotice] = useState('');

  useEffect(() => {
    let active = true;
    fetchApi(endpoint).then(policy => {
      if (!active) return;
      setSaved(policy);
      setDraft(policy.rules);
      setError('');
    }).catch(e => { if (active) setError(e.message); });
    return () => { active = false; };
  }, [reload]);

  const changed = levels.some(([key]) => draft[key] !== saved?.rules[key]);
  const complete = levels.every(([key]) => draft[key]?.trim());
  function edit(key, value) {
    const next = { ...draft, [key]: value };
    setDraft(next);
    setNotice('');
    if (levels.some(([level]) => next[level] !== saved.rules[level])) onDirty(draftToken);
    else onClean(draftToken);
  }

  async function save() {
    setSaving(true);
    try {
      const policy = await fetchApi(endpoint, {
        method: 'PUT', body: JSON.stringify({ version: saved.version, rules: draft })
      });
      setSaved(policy);
      setDraft(policy.rules);
      setNotice('评级规则已保存');
      setError('');
      onClean(draftToken);
    } catch (e) {
      setError(e.message);
      setConflict(e.status === 409);
    } finally {
      setSaving(false);
    }
  }

  async function mergeLatest() {
    setSaving(true);
    try {
      const latest = await fetchApi(endpoint);
      const merged = { ...latest.rules };
      for (const [key] of levels) {
        if (draft[key] !== saved.rules[key]) merged[key] = draft[key];
      }
      setSaved(latest);
      setDraft(merged);
      setConflict(false);
      setError('');
      setNotice('已载入最新版本并保留本地修改，请核对后保存');
      if (levels.every(([key]) => merged[key] === latest.rules[key])) onClean(draftToken);
    } catch (e) {
      setError(e.message);
    } finally {
      setSaving(false);
    }
  }

  return (
    <section className="settings-subsection severity-policy-panel" aria-label="评级规则">
      {error && <Alert type="error" title={error} action={conflict
        ? <Button onClick={mergeLatest} loading={saving}>载入最新规则并合并</Button>
        : !saved && <Button onClick={() => setReload(n => n + 1)}>重试</Button>} />}
      {!saved && !error && <Spin />}
      {saved && <>
        <div className="severity-rule-list">
          {levels.map(([key, label]) => (
            <div key={key} className="severity-rule" data-level={key}>
              <div className="severity-rule-heading">
                <label htmlFor={`severity-${key}`}>{label} <code>{key}</code></label>
                {saved.defaultRules?.[key] && <Button size="small" aria-label={`恢复默认（${label}）`}
                  disabled={saving || draft[key] === saved.defaultRules[key]}
                  onClick={() => edit(key, saved.defaultRules[key])}>恢复默认</Button>}
              </div>
              <Input.TextArea id={`severity-${key}`} aria-label={label} value={draft[key]} maxLength={2000} disabled={saving}
                autoSize={{ minRows: 3, maxRows: 10 }} onChange={e => edit(key, e.target.value)} />
            </div>
          ))}
        </div>
        <footer className="severity-rule-footer">
          <Typography.Text type="secondary" role="status">{notice || (complete ? '规则用于约束大模型输出的问题定级' : '请填写全部三个等级的评级规则。')}</Typography.Text>
          <Space>
            <Button disabled={!changed || saving} onClick={() => {
              setDraft(saved.rules);
              onClean(draftToken);
              setNotice('');
            }}>撤销编辑</Button>
            <Button type="primary" onClick={save} loading={saving} disabled={!changed || !complete || conflict}>保存评级规则</Button>
          </Space>
        </footer>
      </>}
    </section>
  );
}
