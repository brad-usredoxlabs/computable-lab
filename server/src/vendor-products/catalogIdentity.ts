interface VendorRule {
  name: string;
  productHosts: string[];
  identityPattern: string;
  transforms?: Record<string, 'lowercase' | 'uppercase'>;
}

export function matchesHost(url: string, hosts: string[]): boolean {
  try {
    const parsed = new URL(url);
    return ['http:', 'https:'].includes(parsed.protocol) && hosts.some(host => parsed.hostname === host || parsed.hostname.endsWith(`.${host}`));
  } catch { return false; }
}
/** Identity already declared by a vendor's product URL, independent of whether
 * the downloaded specifications repeat the page's navigation/catalog header. */
export function catalogIdentity(url: string, vendors: VendorRule[]) {
  const vendor = vendors.find(rule => matchesHost(url, rule.productHosts));
  const id = vendor && new RegExp(vendor.identityPattern, 'iu').exec(new URL(url).pathname)?.groups?.productId;
  if (!vendor || !id) return {};
  const transform = vendor.transforms?.productId;
  return { vendor: vendor.name, catalog_number: transform === 'uppercase' ? id.toUpperCase() : transform === 'lowercase' ? id.toLowerCase() : id };
}
