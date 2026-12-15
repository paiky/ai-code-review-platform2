import { useEffect, useMemo, useState } from 'react';
import {
  Alert,
  Button,
  Collapse,
  Divider,
  Drawer,
  InputNumber,
  message,
  Modal,
  Select,
  Space,
  Spin,
  Switch,
  Tag,
  Typography
} from 'antd';
import {
  PlusOutlined,
  RobotOutlined,
  ThunderboltOutlined
} from '@ant-design/icons';

import {
  fetchNotificationWebhooks,
  fetchProjectConfiguration,
  fetchReviewProfiles,
  saveProjectConfiguration
} from './projectConfigurationApi.js';
import {
  configurationFingerprint,
  normalizeProjectConfiguration,
  webhookTestMeta
} from './projectConfigurationModel.js';
import WebhookEditorModal from './WebhookEditorModal.jsx';
import { getMemorySettings } from '../reviewMemory/api.js';

const { Text, Title } = Typography;

function listItems(data) {
  return Array.isArray(data) ? data : (data?.items || []);
}

function SectionHeader({ icon, title, description }) {
  return (
    <div className="project-config-drawer-section-header">
      <span className="project-config-section-icon" aria-hidden="true">{icon}</span>
      <div>
        <Title level={5}>{title}</Title>
        {description && <Text type="secondary">{description}</Text>}
      </div>
    </div>
  );
}

export default function ProjectConfigurationDrawer({
  open,
  project,
  onClose,
  onSaved,
  onDirtyChange
}) {
  const [messageApi, contextHolder] = message.useMessage();
  const [loading, setLoading] = useState(false);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState(null);
  const [draft, setDraft] = useState(null);
  const [baseline, setBaseline] = useState('');
  const [profiles, setProfiles] = useState([]);
  const [webhooks, setWebhooks] = useState([]);
  const [webhookEditorOpen, setWebhookEditorOpen] = useState(false);
  const [webhookEditorDirty, setWebhookEditorDirty] = useState(false);
  const [memoryConflict, setMemoryConflict] = useState(false);
  const [memoryLoading, setMemoryLoading] = useState(false);

  const dirty = Boolean(draft) && configurationFingerprint(draft) !== baseline;
  const initialConfig = baseline ? JSON.parse(baseline) : null;
  const autoFixDirty = draft?.autoFixEditable && initialConfig
    && draft.reviewSettings.autoFixEnabled !== initialConfig.reviewSettings.autoFixEnabled;
  const memoryDirty = Boolean(draft?.memorySettings?.schemaReady && baseline) &&
    draft.memorySettings.enabled !== initialConfig.memorySettings?.enabled;

  useEffect(() => {
    onDirtyChange?.(open && (dirty || webhookEditorDirty));
  }, [dirty, onDirtyChange, open, webhookEditorDirty]);

  useEffect(() => {
    if (!open || !project?.id) return;
    let active = true;
    setLoading(true);
    setError(null);
    setMemoryConflict(false);
    Promise.all([
      fetchProjectConfiguration(project.id),
      fetchReviewProfiles(),
      fetchNotificationWebhooks({}, { pageNo: 1, pageSize: 100 })
    ])
      .then(([configuration, profileData, webhookData]) => {
        if (!active) return;
        const normalized = normalizeProjectConfiguration(configuration);
        setDraft(normalized);
        setBaseline(configurationFingerprint(normalized));
        setProfiles(listItems(profileData));
        setWebhooks(listItems(webhookData));
      })
      .catch(err => active && setError(err.message))
      .finally(() => active && setLoading(false));
    return () => {
      active = false;
    };
  }, [open, project?.id]);

  const profileOptions = useMemo(() => {
    const current = draft?.profileCode;
    const rows = profiles.map(profile => ({
      value: profile.profileCode,
      label: profile.profileName || profile.displayName || profile.profileCode
    }));
    if (current && !rows.some(item => item.value === current)) {
      rows.unshift({ value: current, label: current });
    }
    return rows;
  }, [draft?.profileCode, profiles]);

  const updateDraft = (field, value) => setDraft(current => ({ ...current, [field]: value }));
  const updateReviewSettings = (field, value) => setDraft(current => ({
    ...current,
    reviewSettings: { ...current.reviewSettings, [field]: value }
  }));

  const requestClose = () => {
    if (saving || memoryLoading) return;
    const close = () => { onDirtyChange?.(false); onClose?.(); };
    if (!memoryDirty) { close(); return; }
    Modal.confirm({
      title: '放弃当前未保存修改？',
      content: '记忆库开关尚未保存，关闭将丢弃本次项目配置修改。',
      okText: '放弃并关闭', cancelText: '继续编辑', onOk: close
    });
  };

  const save = async () => {
    if (saving || memoryLoading || memoryConflict) return;
    setSaving(true);
    setError(null);
    try {
      const saved = await saveProjectConfiguration(project.id, {
        ...draft,
        aiReviewModels: undefined,
        autoFixEditable: undefined,
        reviewSettings: {
          ...draft.reviewSettings,
          autoFixEnabled: autoFixDirty ? draft.reviewSettings.autoFixEnabled : undefined
        },
        memorySettings: memoryDirty ? {
          enabled: draft.memorySettings.enabled,
          expectedVersion: draft.memorySettings.version
        } : undefined
      });
      const normalized = normalizeProjectConfiguration(saved);
      setDraft(normalized);
      setBaseline(configurationFingerprint(normalized));
      messageApi.success('项目配置已保存');
      onSaved?.(saved);
    } catch (err) {
      setError(err.message);
      if (err.code === 'MEMORY_VERSION_CONFLICT') setMemoryConflict(true);
    } finally {
      setSaving(false);
    }
  };

  const refreshMemorySettings = async () => {
    setMemoryLoading(true);
    try {
      const latest = await getMemorySettings(project.id);
      setDraft(current => ({ ...current, memorySettings: { ...latest, enabled: current.memorySettings.enabled } }));
      setMemoryConflict(false);
      setError(null);
    } catch (err) {
      setError(err.message);
    } finally {
      setMemoryLoading(false);
    }
  };

  return (
    <>
      {contextHolder}
      <Drawer
        open={open}
        size="min(560px, 100vw)"
        className="project-config-drawer"
        title={(
          <div className="project-config-drawer-title">
            <span>配置项目</span>
            <Text type="secondary">{project?.name || '-'} · GitLab ID {project?.gitProjectId || '-'}</Text>
          </div>
        )}
        onClose={requestClose}
        mask={{ closable: !saving && !memoryLoading }}
        keyboard={!saving && !memoryLoading}
        footer={(
          <div className="project-config-drawer-footer">
            <Button onClick={requestClose} disabled={saving}>取消</Button>
            <Button type="primary" onClick={save} loading={saving} disabled={loading || !draft || memoryConflict || memoryLoading}>
              保存项目配置
            </Button>
          </div>
        )}
      >
        <Spin spinning={loading}>
          <div className="project-config-drawer-content">
            {error && <Alert type="error" showIcon title="项目配置操作失败" description={error} closable onClose={() => setError(null)} />}
            {draft && (
              <>
                <section className="project-config-drawer-section">
                  <label className="project-config-field">
                    <Text strong>AI Review Profile</Text>
                    <Select
                      allowClear
                      showSearch
                      value={draft.profileCode || undefined}
                      options={profileOptions}
                      placeholder="当前项目未配置 Review Profile"
                      onChange={value => updateDraft('profileCode', value || null)}
                    />
                  </label>
                  <div className="project-config-switch-field">
                    <div>
                      <Text strong>记忆库</Text>
                      <Text type="secondary">Agent Review 使用已关联且匹配本次变更的资料</Text>
                    </div>
                    <Switch aria-label="项目记忆库" checked={draft.memorySettings?.enabled === true}
                      disabled={!draft.memorySettings?.schemaReady || saving || memoryConflict || memoryLoading}
                      onChange={enabled => updateDraft('memorySettings', { ...draft.memorySettings, enabled })} />
                  </div>
                  {!draft.memorySettings?.schemaReady && <Alert type="warning" title="记忆设置尚未就绪，请更新后端并完成数据库迁移。" />}
                  {memoryConflict && <Alert type="warning" title="记忆设置已变化，当前选择已保留"
                    action={<Button loading={memoryLoading} onClick={refreshMemorySettings}>读取最新记忆设置并保留选择</Button>} />}
                </section>

                <Divider />
                <section className="project-config-drawer-section">
                  <SectionHeader
                    icon={<ThunderboltOutlined />}
                    title="Review 触发"
                    description="Manual Review 始终可用，不受这里的自动触发开关影响"
                  />
                  <div className="project-config-switch-field">
                    <div><Text strong>MR 自动 Review</Text><Text type="secondary">Merge Request 创建或更新时触发</Text></div>
                    <Switch checked={draft.reviewSettings.triggerOnMr} onChange={checked => updateReviewSettings('triggerOnMr', checked)} />
                  </div>
                  <div className="project-config-switch-field">
                    <div><Text strong>PUSH 自动 Review</Text><Text type="secondary">代码推送满足条件后触发</Text></div>
                    <Switch checked={draft.reviewSettings.triggerOnPush} onChange={checked => updateReviewSettings('triggerOnPush', checked)} />
                  </div>
                  <div className="project-config-switch-field">
                    <div>
                      <Text strong>自动修复紧急风险</Text>
                      <Text type="secondary">全局与项目开关均开启后生效。开启前请确认平台 GitLab Token 能向此项目推送修复分支并创建 MR。</Text>
                    </div>
                    <Switch
                      aria-label="项目自动修复紧急风险"
                      checked={draft.reviewSettings.autoFixEnabled}
                      disabled={!draft.autoFixEditable}
                      onChange={checked => updateReviewSettings('autoFixEnabled', checked)}
                    />
                  </div>
                  {draft.reviewSettings.triggerOnPush && (
                    <Collapse
                      ghost
                      defaultActiveKey={['push-advanced']}
                      items={[{
                        key: 'push-advanced',
                        label: 'PUSH 高级条件',
                        children: (
                          <div className="project-config-form-stack">
                            <label className="project-config-field">
                              <Text strong>分支模式</Text>
                              <Select mode="tags" value={draft.reviewSettings.pushBranchPatterns} onChange={value => updateReviewSettings('pushBranchPatterns', value)} />
                            </label>
                            <div className="project-config-form-grid two-columns">
                              {[
                                ['pushMinChangedFiles', '最小文件数', 0],
                                ['pushMaxChangedFiles', '最大文件数', -1],
                                ['pushMinDiffBytes', '最小 diff 字节', 0],
                                ['pushMaxDiffBytes', '最大 diff 字节', -1],
                                ['pushMinCommitCount', '最小 commit 数', 0],
                                ['pushDebounceSeconds', '防抖秒数', 0]
                              ].map(([field, label, min]) => (
                                <label className="project-config-field" key={field}>
                                  <Text strong>{label}</Text>
                                  <InputNumber
                                    min={min}
                                    className="full-width"
                                    value={draft.reviewSettings[field]}
                                    onChange={value => updateReviewSettings(field, value ?? min)}
                                  />
                                </label>
                              ))}
                            </div>
                          </div>
                        )
                      }]}
                    />
                  )}
                </section>

                <Divider />
                <section className="project-config-drawer-section">
                  <SectionHeader
                    icon={<RobotOutlined />}
                    title="钉钉通知"
                    description="一个项目可关联多个机器人"
                  />
                  <label className="project-config-field">
                    <Text strong>通知机器人</Text>
                    <Select
                      mode="multiple"
                      allowClear
                      value={draft.webhookIds}
                      placeholder="选择钉钉机器人"
                      options={webhooks.map(webhook => {
                        const testMeta = webhookTestMeta(webhook.lastTestStatus);
                        const selected = draft.webhookIds.includes(webhook.id);
                        return {
                          value: webhook.id,
                          disabled: !webhook.enabled && !selected,
                          label: (
                            <Space size={6}>
                              <span>{webhook.name}</span>
                              <Text type="secondary">{webhook.webhookMasked}</Text>
                              <Tag color={webhook.enabled ? 'success' : 'default'}>{webhook.enabled ? '启用' : '停用'}</Tag>
                              <Tag color={testMeta.color}>{testMeta.label}</Tag>
                            </Space>
                          )
                        };
                      })}
                      onChange={value => updateDraft('webhookIds', value)}
                    />
                  </label>
                  <Button type="dashed" icon={<PlusOutlined />} onClick={() => setWebhookEditorOpen(true)}>
                    新增机器人
                  </Button>
                  {draft.webhookIds.length > 0 && (
                    <Text type="secondary">Review 完成后将通知 {draft.webhookIds.length} 个群</Text>
                  )}
                </section>
              </>
            )}
          </div>
        </Spin>
      </Drawer>

      <WebhookEditorModal
        open={webhookEditorOpen}
        onDirtyChange={setWebhookEditorDirty}
        onCancel={() => {
          if (webhookEditorDirty) {
            Modal.confirm({
              title: '放弃新机器人草稿？',
              okText: '放弃修改',
              cancelText: '继续编辑',
              onOk: () => {
                setWebhookEditorOpen(false);
                setWebhookEditorDirty(false);
              }
            });
            return;
          }
          setWebhookEditorOpen(false);
        }}
        onSaved={saved => {
          setWebhooks(current => [saved, ...current.filter(item => item.id !== saved.id)]);
          updateDraft('webhookIds', [...new Set([...(draft?.webhookIds || []), saved.id])]);
          setWebhookEditorOpen(false);
          setWebhookEditorDirty(false);
          messageApi.success('机器人已新增并选中');
        }}
      />

    </>
  );
}
