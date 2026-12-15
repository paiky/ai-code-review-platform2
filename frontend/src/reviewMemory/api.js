function root(projectId) {
  return `/api/projects/${encodeURIComponent(projectId)}/review-memory`;
}

async function request(path, options = {}) {
  const response = await fetch(path, options);
  const body = await response.json().catch(() => null);
  if (!response.ok || !body?.success) {
    const error = new Error(body?.message || `请求失败（HTTP ${response.status}）`);
    error.status = response.status;
    error.code = body?.code;
    throw error;
  }
  return body.data;
}

export function listSources(projectId, filters, signal) {
  const query = new URLSearchParams();
  Object.entries(filters).forEach(([key, value]) => {
    if (value !== '' && value != null) query.set(key, String(value));
  });
  return request(`${root(projectId)}/sources?${query}`, { signal });
}

export function listLibrarySources(filters, signal) {
  const query = new URLSearchParams();
  Object.entries(filters).forEach(([key, value]) => {
    if (value !== '' && value != null) query.set(key, String(value));
  });
  return request(`/api/review-memory/sources?${query}`, { signal });
}

export function listSourceProjects(sourceId, filters, signal) {
  return request(`/api/review-memory/sources/${sourceId}/projects?${new URLSearchParams(filters)}`, { signal });
}

export function listMemoryProjects(filters, signal) {
  const query = new URLSearchParams();
  Object.entries(filters).forEach(([key, value]) => {
    if (value !== '' && value != null) query.set(key, String(value));
  });
  return request(`/api/review-memory/projects?${query}`, { signal });
}

export function listProjectBindings(projectId, filters, signal) {
  return request(`${root(projectId)}/bindings?${new URLSearchParams(filters)}`, { signal });
}

export function getSource(projectId, sourceId, signal) {
  return request(projectId ? `${root(projectId)}/sources/${sourceId}` : `/api/review-memory/sources/${sourceId}`, { signal });
}

export function getMemoryCapabilities(signal) {
  return request('/api/review-memory/capabilities', { signal });
}

export function getMemorySettings(projectId, signal) {
  return request(`${root(projectId)}/settings`, { signal });
}

export function getRunMemorySummary(projectId, runId, signal) {
  return request(`/api/agent-review/runs/${encodeURIComponent(runId)}/memory-summary?projectId=${encodeURIComponent(projectId)}`, { signal });
}

export function listMemoryFeedbacks(projectId, filters, signal) {
  const query = new URLSearchParams({ feedbackType: 'FALSE_POSITIVE' });
  Object.entries(filters).forEach(([key, value]) => {
    if (value !== '' && value != null) query.set(key, String(value));
  });
  return request(`${root(projectId)}/feedbacks?${query}`, { signal });
}

export function listGlobalMemoryFeedbacks(filters, signal) {
  const query = new URLSearchParams();
  Object.entries(filters).forEach(([key, value]) => {
    if (value !== '' && value != null) query.set(key, String(value));
  });
  return request(`/api/review-memory/feedbacks?${query}`, { signal });
}

export function getMemoryFeedback(projectId, feedbackId, signal) {
  return request(`${root(projectId)}/feedbacks/${feedbackId}`, { signal });
}

export function getWriteback(projectId, id, signal) {
  return request(`${root(projectId)}/writebacks/${id}`, { signal });
}

export function saveFindingFeedback(taskId, payload) {
  return request(`/api/review-tasks/${taskId}/feedback`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(payload)
  });
}

export function assessFeedback(projectId, feedbackId) {
  return request(`${root(projectId)}/feedbacks/${feedbackId}/assess`, { method: 'POST' });
}

export function reassessFeedback(projectId, feedbackId, expectedFeedbackDigest, supplement) {
  return request(`${root(projectId)}/feedbacks/${feedbackId}/reassess`, {
    method: 'POST', headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ expectedFeedbackDigest, supplement })
  });
}

export function withdrawFeedback(feedbackId) {
  return request(`/api/risk-feedback/${feedbackId}/status`, {
    method: 'PUT',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ status: 'IGNORED', adminComment: '撤回反馈' })
  });
}

export function getSourceImpact(projectId, sourceId) {
  return request(`${projectId ? root(projectId) : '/api/review-memory'}/sources/${sourceId}/impact`);
}

export function getBinding(projectId, sourceId, signal) {
  return request(`${root(projectId)}/sources/${sourceId}/binding`, { signal });
}

export function listSharedSources(filters, signal) {
  const query = new URLSearchParams();
  Object.entries(filters).forEach(([key, value]) => {
    if (value !== '' && value != null) query.set(key, String(value));
  });
  return request(`/api/review-memory/shared-sources?${query}`, { signal });
}

export function getSharedSource(sourceId, signal) {
  return request(`/api/review-memory/shared-sources/${sourceId}`, { signal });
}

export function mutateSource(projectId, suffix, method, payload) {
  return request(`${projectId ? root(projectId) : '/api/review-memory'}/${suffix}`, {
    method,
    headers: { 'Content-Type': 'application/json' },
    ...(payload == null ? {} : { body: JSON.stringify(payload) })
  });
}

export function uploadSource(projectId, file, metadata, signal) {
  const form = new FormData();
  form.append('file', file);
  form.append('metadata', JSON.stringify(metadata));
  return request(`${projectId ? root(projectId) : '/api/review-memory'}/uploads`, {
    method: 'POST',
    body: form,
    signal
  });
}

export async function downloadOriginal(projectId, source, management = false) {
  const path =
    management
      ? `/api/review-memory/sources/${source.id}/original`
      : projectId == null
      ? `/api/review-memory/shared-sources/${source.id}/original`
      : `${root(projectId)}/sources/${source.id}/original`;
  const response = await fetch(path);
  if (!response.ok) {
    const body = await response.json().catch(() => null);
    throw new Error(body?.message || '原件下载失败');
  }
  const url = URL.createObjectURL(await response.blob());
  const link = document.createElement('a');
  link.href = url;
  link.download = source.originalFilename || 'original';
  link.click();
  window.setTimeout(() => URL.revokeObjectURL(url), 1000);
}
