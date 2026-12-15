import { AI_REVIEW_SETTINGS_TABS, REVIEW_MEMORY_UI_ENABLED } from './settingsNavigation.js';

export const APP_SHELL_SIDEBAR_PREFERENCE_KEY = 'ai-code-review.app-shell.sidebar-collapsed.v1';

export const APP_SHELL_BREAKPOINTS = Object.freeze({
  mobileMax: 760,
  tabletMax: 1199
});

export const SETTINGS_NAVIGATION_ROUTES = Object.freeze([
  { key: '/settings/project-targets', label: '项目配置' },
  {
    key: '/settings/ai-review/models',
    label: 'AI Review 配置',
    matchRoutes: AI_REVIEW_SETTINGS_TABS.map(tab => tab.route)
  },
  ...(REVIEW_MEMORY_UI_ENABLED ? [{
    key: '/settings/review-memory',
    label: '项目记忆库',
    matchRoutes: ['/settings/review-memory', '/settings/ai-review/memory']
  }] : []),
  { key: '/settings/global', label: '全局设置' }
]);

function routeMatches(pathname, route, exact = false) {
  if (exact) return pathname === route;
  return pathname === route || pathname.startsWith(`${route}/`);
}

export function buildAppShellNavigation() {
  return [
    { key: '/', label: '运行总览', icon: 'overview', exact: true },
    { key: '/tasks', label: '任务', icon: 'tasks' },
    {
      key: '/settings',
      label: '设置',
      icon: 'settings',
      children: SETTINGS_NAVIGATION_ROUTES.map(item => ({ ...item }))
    }
  ];
}

export function flattenAppShellNavigation(items) {
  return items.flatMap(item => item.children?.length ? item.children : [item]);
}

export function resolveAppShellSelectedKey(pathname, items) {
  const matches = flattenAppShellNavigation(items)
    .filter(item => (item.matchRoutes || [item.key]).some(route => routeMatches(pathname, route, item.exact)))
    .sort((left, right) => right.key.length - left.key.length);
  return matches[0]?.key || '';
}

export function resolveAppShellOpenKeys(selectedKey, items) {
  const parent = items.find(item => item.children?.some(child => child.key === selectedKey));
  return parent ? [parent.key] : [];
}

export function readSidebarCollapsedPreference(storage) {
  try {
    const value = storage?.getItem(APP_SHELL_SIDEBAR_PREFERENCE_KEY);
    if (value === 'true') return true;
    if (value === 'false' || value == null) return false;
  } catch {
    return false;
  }
  return false;
}

export function writeSidebarCollapsedPreference(storage, collapsed) {
  try {
    storage?.setItem(APP_SHELL_SIDEBAR_PREFERENCE_KEY, collapsed ? 'true' : 'false');
    return true;
  } catch {
    return false;
  }
}

export function resolveAppShellViewport(width) {
  if (width <= APP_SHELL_BREAKPOINTS.mobileMax) return 'mobile';
  if (width <= APP_SHELL_BREAKPOINTS.tabletMax) return 'tablet';
  return 'desktop';
}
