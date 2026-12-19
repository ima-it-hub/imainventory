const VALID_PAGES = ['inventory', 'logistics', 'status-dashboard', 'statistics', 'team-tasks', 'transfer', 'demand-transfer', 'vente-ratee', 'drivers', 'schedule', 'qr-scan', 'assets', 'rents', 'tcr'];

const ADMIN_CREDENTIALS = {
  username: 'admin',
  password: '20199@Ima',
};

function sanitizeWorkingWarehouses(value, fallback = '') {
  const source = Array.isArray(value) ? value : (value ? [value] : []);
  const unique = [];

  for (const entry of source) {
    const name = String(entry || '').trim();
    if (!name) continue;
    if (!unique.some((existing) => existing.toLowerCase() === name.toLowerCase())) {
      unique.push(name);
    }
  }

  if (!unique.length) {
    const fallbackName = String(fallback || '').trim();
    if (fallbackName) unique.push(fallbackName);
  }

  return unique;
}

function warehousesFromUserRow(user) {
  return sanitizeWorkingWarehouses(user?.working_warehouses, user?.working_warehouse);
}

function sanitizeAllowedPages(value) {
  const list = Array.isArray(value) ? value : [];
  const unique = [];

  for (const page of list) {
    const normalized = String(page || '').trim();
    if (!normalized || !VALID_PAGES.includes(normalized)) {
      continue;
    }
    if (!unique.includes(normalized)) {
      unique.push(normalized);
    }
  }

  return unique;
}

function canAccessPage(page, allowedPages = []) {
  if (!page) return false;
  const normalizedPage = String(page).trim();
  if (!normalizedPage) return false;

  const allowed = sanitizeAllowedPages(allowedPages);
  return allowed.includes(normalizedPage);
}

function canViewTeamTask(user, task) {
  if (!user || !task) return false;
  return user.role === 'admin'
    || Number(user.id) === Number(task.assigneeUserId)
    || Number(user.id) === Number(task.createdByUserId);
}

function canCommentOnTeamTask(user, task) {
  if (!user || !task) return false;
  return user.role === 'admin'
    || Number(user.id) === Number(task.assigneeUserId)
    || Number(user.id) === Number(task.createdByUserId);
}

module.exports = {
  VALID_PAGES,
  ADMIN_CREDENTIALS,
  sanitizeAllowedPages,
  sanitizeWorkingWarehouses,
  warehousesFromUserRow,
  canAccessPage,
  canViewTeamTask,
  canCommentOnTeamTask,
};
