/** Match only an official name on the hero's selected Coupon or Deal. */
export function heroOfferIdentityName(item: any, title: string): string | undefined {
  const entityType = item?.entityType ?? 'deal';
  if (entityType !== 'coupon' && entityType !== 'deal') return undefined;
  const offer = item?.[entityType];
  if (typeof offer?.documentId !== 'string' || !offer.documentId) return undefined;

  for (const field of ['stores', 'brands'] as const) {
    const relations = offer[field];
    if (!Array.isArray(relations)) continue;
    for (const relation of relations) {
      if (typeof relation?.documentId !== 'string' || !relation.documentId) continue;
      if (typeof relation.name !== 'string') continue;
      const name = relation.name.trim();
      // Case-insensitive: editors write "Adidas KSA" for the store "adidas KSA".
      // The editor's spelling is what must survive translation unchanged.
      if (name && title.trim().toLocaleLowerCase('en') === name.toLocaleLowerCase('en')) {
        return title.trim();
      }
    }
  }
  return undefined;
}
