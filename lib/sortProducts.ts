export interface SortableProduct {
  id?: string;
  name?: string;
  jewelleryCardSortOrder?: number;
  jewelleryCardProductId?: string;
  sourceProductId?: string;
  source?: string;
  createdAt?: unknown;
  lastSyncedAt?: unknown;
}

function toMillis(val: unknown): number {
  if (!val) return 0;
  if (typeof val === "number") return Number.isFinite(val) ? val : 0;
  if (val instanceof Date) return val.getTime();
  if (typeof val === "string") {
    const parsed = Date.parse(val);
    return Number.isNaN(parsed) ? 0 : parsed;
  }
  if (typeof val === "object") {
    const obj = val as { toMillis?: () => number; seconds?: number };
    if (typeof obj.toMillis === "function") return obj.toMillis();
    if (typeof obj.seconds === "number") return obj.seconds * 1000;
  }
  return 0;
}

function getNumericJcId(p: SortableProduct): number {
  const raw = p.jewelleryCardProductId || p.sourceProductId;
  if (!raw) return 0;
  const num = Number(raw);
  return Number.isFinite(num) ? num : 0;
}

function isJewelleryCardProduct(p: SortableProduct): boolean {
  return (
    typeof p.jewelleryCardSortOrder === "number" ||
    Boolean(p.jewelleryCardProductId) ||
    Boolean(p.sourceProductId) ||
    p.source === "jewellerycard"
  );
}

/**
 * Comparator that orders products so:
 * 1. Synced JewelleryCard products with `jewelleryCardSortOrder` appear first in catalogue order (0, 1, 2...).
 * 2. Legacy JewelleryCard products without `jewelleryCardSortOrder` appear next, newest JC ID / createdAt first.
 * 3. Manually managed Firebase products appear after JewelleryCard products, newest createdAt first.
 */
export function compareProducts(a: SortableProduct, b: SortableProduct): number {
  const aHasOrder = typeof a.jewelleryCardSortOrder === "number" && Number.isFinite(a.jewelleryCardSortOrder);
  const bHasOrder = typeof b.jewelleryCardSortOrder === "number" && Number.isFinite(b.jewelleryCardSortOrder);

  if (aHasOrder && bHasOrder) {
    if (a.jewelleryCardSortOrder! !== b.jewelleryCardSortOrder!) {
      return a.jewelleryCardSortOrder! - b.jewelleryCardSortOrder!;
    }
    // Tie-breaker (e.g. after a singlePageOnly sync): newer sync/creation first, then higher JC ID
    const timeDiff = toMillis(b.lastSyncedAt || b.createdAt) - toMillis(a.lastSyncedAt || a.createdAt);
    if (timeDiff !== 0) return timeDiff;
    const idDiff = getNumericJcId(b) - getNumericJcId(a);
    if (idDiff !== 0) return idDiff;
    return (a.name || "").localeCompare(b.name || "");
  }

  if (aHasOrder !== bHasOrder) {
    return aHasOrder ? -1 : 1;
  }

  const aIsJc = isJewelleryCardProduct(a);
  const bIsJc = isJewelleryCardProduct(b);

  if (aIsJc !== bIsJc) {
    return aIsJc ? -1 : 1;
  }

  if (aIsJc && bIsJc) {
    const idDiff = getNumericJcId(b) - getNumericJcId(a);
    if (idDiff !== 0) return idDiff;
  }

  const createdDiff = toMillis(b.createdAt) - toMillis(a.createdAt);
  if (createdDiff !== 0) return createdDiff;

  return (a.name || "").localeCompare(b.name || "");
}

export function sortProducts<T extends SortableProduct>(products: T[]): T[] {
  return [...products].sort(compareProducts);
}
