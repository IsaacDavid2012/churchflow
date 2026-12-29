export function isWhatsAppHubAdmin(user) {
  if (!user) return false;
  const role = String(user.role || '').toLowerCase();
  return role === 'admin' && user.is_whatsapp_hub_admin === true;
}

export const isIsaacAdmin = isWhatsAppHubAdmin;
