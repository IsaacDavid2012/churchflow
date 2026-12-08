const { ROLES, hasRole } = require('../../../shared/roles');

/**
 * Role-based PII serializer for musician records.
 * - member (and not own record): name, roles, ministry, status, serving stats ONLY
 * - leader / manager: adds phone, email
 * - admin / pastor (or own record): adds address, birthday, gender, notes, household
 */
function serializeMusician(row, viewer = null) {
  if (!row) return null;
  const role = String(viewer?.role || '').toLowerCase();
  const isOwnRecord = Boolean(viewer?.id && row.user_id && String(viewer.id) === String(row.user_id));

  const base = {
    id: row.id,
    name: row.name,
    roles: row.roles || [],
    primary_instrument: row.primary_instrument,
    can_lead_worship: row.can_lead_worship,
    ministry: row.ministry,
    active: row.active,
    status: row.status,
    created_at: row.created_at,
    last_served_date: row.last_served_date,
    total_confirmed_serves: row.total_confirmed_serves,
    ...(row.has_role !== undefined ? { has_role: row.has_role } : {}),
    ...(row.is_worship_leader !== undefined ? { is_worship_leader: row.is_worship_leader } : {}),
    ...(row.currently_assigned_as !== undefined ? { currently_assigned_as: row.currently_assigned_as } : {}),
    ...(row.availability_status !== undefined ? { availability_status: row.availability_status } : {}),
  };

  if (isOwnRecord || hasRole(role, [ROLES.ADMIN, ROLES.PASTOR])) {
    return {
      ...base,
      user_id: row.user_id,
      email: row.email,
      phone: row.phone,
      household_id: row.household_id,
      household_name: row.household_name,
      household_role: row.household_role,
      birthday: row.birthday,
      gender: row.gender,
      address: row.address,
      notes: row.notes,
    };
  }

  if (hasRole(role, [ROLES.MANAGER, ROLES.LEADER])) {
    return {
      ...base,
      email: row.email,
      phone: row.phone,
    };
  }

  return base;
}

module.exports = { serializeMusician };
