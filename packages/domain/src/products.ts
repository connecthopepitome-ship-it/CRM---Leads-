/**
 * Product & Service Catalogue helpers: duplicate matching, code generation, and validation.
 */

export interface ProductCandidate {
  name?: string | null;
  key?: string | null;
  description?: string | null;
}

export interface ExistingProductItem {
  id: string;
  name: string;
  key?: string | null;
  ratePaise?: number;
  hsnSac?: string | null;
  description?: string | null;
  status?: string;
}

export interface DuplicateMatch {
  item: ExistingProductItem;
  reason: 'exact_code' | 'exact_name' | 'similar_description';
  score: number;
}

function normalizeText(s: string | null | undefined): string {
  return String(s ?? '')
    .trim()
    .toLowerCase()
    .replace(/\s+/g, ' ');
}

function bigrams(str: string): Map<string, number> {
  const map = new Map<string, number>();
  for (let i = 0; i < str.length - 1; i++) {
    const bg = str.slice(i, i + 2);
    map.set(bg, (map.get(bg) || 0) + 1);
  }
  return map;
}

/** Sorensen-Dice coefficient on character bigrams (0..1). */
export function diceSimilarity(a: string | null | undefined, b: string | null | undefined): number {
  const s1 = normalizeText(a);
  const s2 = normalizeText(b);
  if (!s1 || !s2) return 0;
  if (s1 === s2) return 1;
  if (s1.length < 2 || s2.length < 2) return s1 === s2 ? 1 : 0;

  const b1 = bigrams(s1);
  const b2 = bigrams(s2);
  let overlap = 0;
  for (const [bg, count1] of b1.entries()) {
    const count2 = b2.get(bg) || 0;
    overlap += Math.min(count1, count2);
  }
  return (2 * overlap) / (s1.length - 1 + (s2.length - 1));
}

/**
 * Find exact name/code match or fuzzy description/name match (similarity >= 0.85).
 */
export function findDuplicateProduct(
  candidate: ProductCandidate,
  existing: ExistingProductItem[],
  threshold = 0.85,
): DuplicateMatch | null {
  const candCode = normalizeText(candidate.key);
  const candName = normalizeText(candidate.name);
  const candDesc = normalizeText(candidate.description);

  if (candCode) {
    const codeMatch = existing.find((p) => normalizeText(p.key) === candCode);
    if (codeMatch) return { item: codeMatch, reason: 'exact_code', score: 1 };
  }

  if (candName) {
    const nameMatch = existing.find((p) => normalizeText(p.name) === candName);
    if (nameMatch) return { item: nameMatch, reason: 'exact_name', score: 1 };
  }

  let best: DuplicateMatch | null = null;
  for (const p of existing) {
    const pName = normalizeText(p.name);
    const pDesc = normalizeText(p.description || p.name);
    const scoreDesc = candDesc ? diceSimilarity(candDesc, pDesc) : 0;
    const scoreName = candName ? diceSimilarity(candName, pName) : 0;
    const scoreNameDesc = candDesc && pName ? diceSimilarity(candDesc, pName) : 0;
    const maxScore = Math.max(scoreDesc, scoreName, scoreNameDesc);
    if (maxScore >= threshold && (!best || maxScore > best.score)) {
      best = { item: p, reason: 'similar_description', score: maxScore };
    }
  }
  return best;
}

/** Generate next sequential code like SRV-0005. */
export function nextServiceCode(existingKeys: Array<string | null | undefined>, prefix = 'SRV-'): string {
  let maxNum = 0;
  const escaped = prefix.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  const re = new RegExp(`^${escaped}(\\d+)$`, 'i');
  for (const k of existingKeys) {
    if (!k) continue;
    const m = String(k).trim().match(re);
    if (m) {
      const n = Number(m[1]);
      if (Number.isFinite(n) && n > maxNum) maxNum = n;
    }
  }
  return `${prefix}${String(maxNum + 1).padStart(4, '0')}`;
}

export function validateProductFields(input: {
  name?: string | null;
  hsnSac?: string | null;
  ratePaise?: number | null;
  taxCategory?: string | null;
}): Record<string, string> {
  const errors: Record<string, string> = {};
  const name = String(input.name ?? '').trim();
  if (!name) {
    errors.name = 'Name is required';
  } else if (name.length > 120) {
    errors.name = 'Name must be 120 characters or fewer';
  }

  const ratePaise = Number(input.ratePaise ?? 0);
  if (!Number.isFinite(ratePaise) || ratePaise <= 0) {
    errors.ratePaise = 'Rate must be greater than 0';
  }

  const taxCat = String(input.taxCategory || 'taxable').toLowerCase();
  const hsn = String(input.hsnSac ?? '').trim();
  if (taxCat === 'taxable') {
    if (!hsn) {
      errors.hsnSac = 'HSN/SAC is required for taxable items';
    } else if (!/^\d{4,8}$/.test(hsn)) {
      errors.hsnSac = 'HSN/SAC must be 4 to 8 digits';
    }
  } else if (hsn && !/^\d{4,8}$/.test(hsn)) {
    errors.hsnSac = 'HSN/SAC must be 4 to 8 digits';
  }

  return errors;
}

