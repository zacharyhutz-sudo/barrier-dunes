const rawBase = import.meta.env.BASE_URL || '/';
export const baseUrl = rawBase.endsWith('/') ? rawBase : `${rawBase}/`;

const withBase = (path = '') => `${baseUrl}${String(path).replace(/^\/+/, '')}`;

export const routes = {
  home: baseUrl,
  rentals: withBase('rentals/'),
  guide: withBase('guest-guide/'),
  rules: withBase('rules-and-regulations/'),
  rulesPdf: withBase('documents/barrier-dunes-rules-2026.pdf'),
  attractions: withBase('local-attractions/'),
  areaServices: withBase('local-resources/'),
  communityResources: withBase('barrier-dunes-resources/'),
  portal: withBase('portal/'),
  admin: withBase('admin/'),
  adminLogin: withBase('admin/login/'),
};

export const assetUrl = (path) => withBase(path);

