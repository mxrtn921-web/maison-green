// Catalogue : catégories, produits, recherche, chiffrage du panier (prix toujours recalculés côté serveur).
import { all, one } from '../db.js';

export const norm = (s) => String(s || '').normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase();

// ——— Variantes : les produits nommés « Nom — variante » (ex. « Amnesia — 5 g ») forment une seule fiche.
// Chaque variante reste un produit à part entière (prix, stock, panier, commandes inchangés).
const SEP = /\s+[—–-]\s+/;
export const baseName = (name) => { const parts = String(name || '').split(SEP); return parts.length > 1 ? parts.slice(0, -1).join(' — ').trim() : String(name || ''); };
export const variantLabel = (p) => { const parts = String(p.name || '').split(SEP); return parts.length > 1 ? parts[parts.length - 1].trim() : p.unit; };
const groupKey = (p) => `${p.category_id}|${norm(baseName(p.name))}`;
/** Regroupe les variantes : une carte par produit, avec la liste de ses formats (du moins cher au plus cher). */
export function groupVariants(rows) {
  const groups = new Map();
  for (const p of rows) { const k = groupKey(p); if (!groups.has(k)) groups.set(k, []); groups.get(k).push(p); }
  return [...groups.values()].map((list) => {
    if (list.length === 1) return list[0];
    const variants = [...list].sort((a, b) => a.price_cents - b.price_cents);
    const lead = variants.find((v) => v.stock > 0) || variants[0];
    return { ...lead, group_name: baseName(lead.name), variants, variant_count: variants.length, min_price_cents: variants[0].price_cents,
      stock: variants.reduce((s, v) => s + Math.max(0, v.stock), 0) };
  });
}

export const categories = ({ withCounts = false, includeInactive = false } = {}) =>
  all(`SELECT c.*${withCounts ? `, (SELECT COUNT(*) FROM products p WHERE p.category_id = c.id AND p.is_active = 1 AND p.deleted_at IS NULL) AS product_count` : ''}
       FROM categories c ${includeInactive ? '' : 'WHERE c.is_active = 1'} ORDER BY c.position, c.name`);

const BASE = `SELECT p.*, c.name AS category_name, c.slug AS category_slug, c.tone AS tone, c.age_restricted AS age_restricted, c.legal_notice AS legal_notice,
              (COALESCE(c.instore_only, 0) OR COALESCE(pc.instore_only, 0)) AS instore_only
              FROM products p LEFT JOIN categories c ON c.id = p.category_id LEFT JOIN categories pc ON pc.id = c.parent_id`;

/**
 * Rayon CBD : d'abord les résines, puis les fleurs, puis les fleurs à infuser, et en bas les accessoires
 * (briquets, feuilles…). Le type est lu dans la description (« Résine de CBD… », « Fleur de CBD… »).
 */
const cbdRank = (p) => {
  const d = norm(p.description || '');
  if (/resine/.test(d)) return 0;
  if (/infuser/.test(d)) return 2;
  if (/fleur/.test(d)) return 1;
  return 3;
};
function sortCbd(rows) {
  const firstIdx = new Map();
  rows.forEach((p, i) => { if (!firstIdx.has(p.category_id)) firstIdx.set(p.category_id, i); });
  const isCbd = (p) => /cbd/.test(norm(p.category_name || p.category_slug || ''));
  return rows.map((p, i) => ({ p, i, c: firstIdx.get(p.category_id), r: isCbd(p) ? cbdRank(p) : 0 }))
    .sort((a, b) => a.c - b.c || a.r - b.r || a.i - b.i).map((x) => x.p);
}

/** Slugs des sous-rayons (actifs) d'un rayon parent. */
export const subcategorySlugs = (slug) => all(`SELECT c.slug FROM categories c JOIN categories parent ON parent.id = c.parent_id
  WHERE parent.slug = ? AND c.is_active = 1`, slug).map((c) => c.slug);

/** Produits visibles côté client (actifs, catégorie active). */
export function shopProducts({ q = '', category = '' } = {}) {
  let rows = all(`${BASE} WHERE p.deleted_at IS NULL AND p.is_active = 1 AND (c.is_active = 1 OR c.id IS NULL)
                  ORDER BY c.position, p.is_featured DESC, p.name`);
  rows = sortCbd(rows);
  if (category) {
    // Un rayon parent (ex. « Alcools ») montre aussi les produits de ses sous-rayons (Whisky, Vodka…).
    const slugs = new Set([category, ...subcategorySlugs(category)]);
    rows = rows.filter((p) => slugs.has(p.category_slug));
  }
  if (q) {
    const terms = norm(q).split(/\s+/).filter(Boolean);
    rows = rows.filter((p) => { const hay = norm(`${p.name} ${p.description} ${p.category_name} ${p.origin}`); return terms.every((t) => hay.includes(t)); });
  }
  return rows;
}

export const featuredProducts = (limit = 8) =>
  all(`${BASE} WHERE p.deleted_at IS NULL AND p.is_active = 1 AND c.is_active = 1 AND p.stock > 0
       ORDER BY p.is_featured DESC, (SELECT COALESCE(SUM(quantity),0) FROM order_items oi WHERE oi.product_id = p.id) DESC LIMIT ?`, limit);

export const productBySlug = (slug) => one(`${BASE} WHERE p.slug = ? AND p.deleted_at IS NULL AND p.is_active = 1`, slug);
export const productById = (id) => one(`${BASE} WHERE p.id = ? AND p.deleted_at IS NULL`, id);
/** Autres formats du même produit (même rayon, même nom de base), du moins cher au plus cher. */
export const siblingsOf = (p) => all(`${BASE} WHERE p.deleted_at IS NULL AND p.is_active = 1 AND p.category_id IS ?`, p.category_id)
  .filter((x) => norm(baseName(x.name)) === norm(baseName(p.name))).sort((a, b) => a.price_cents - b.price_cents);

export const adminProducts = ({ q = '', category = '' } = {}) => {
  let rows = all(`${BASE} WHERE p.deleted_at IS NULL ORDER BY c.position, p.name`);
  if (category) rows = rows.filter((p) => String(p.category_id) === String(category));
  if (q) rows = rows.filter((p) => norm(p.name).includes(norm(q)));
  return rows;
};

/**
 * Chiffre un panier envoyé par le navigateur : [{ id, qty }].
 * Ne fait jamais confiance aux prix du client ; signale les produits indisponibles ou en stock insuffisant.
 */
export function quoteCart(items) {
  const lines = []; const issues = [];
  const seen = new Map();
  for (const it of Array.isArray(items) ? items.slice(0, 100) : []) {
    const id = Number(it?.id); const qty = Math.floor(Number(it?.qty));
    if (!Number.isInteger(id) || !(qty > 0)) continue;
    seen.set(id, Math.min(99, (seen.get(id) || 0) + qty));
  }
  for (const [id, wanted] of seen) {
    const p = productById(id);
    if (!p || !p.is_active) { issues.push({ id, type: 'unavailable', message: 'Un produit de votre panier n’est plus disponible et a été retiré.' }); continue; }
    if (p.instore_only) { issues.push({ id, type: 'instore', message: `${p.name} est vendu en boutique uniquement et a été retiré du panier.` }); continue; }
    if (p.stock <= 0) { issues.push({ id, type: 'out_of_stock', message: `${p.name} est en rupture de stock.` }); continue; }
    const max = Math.min(p.stock, p.max_per_order);
    const qty = Math.min(wanted, max);
    if (qty < wanted) issues.push({ id, type: 'limited', message: `${p.name} : ${max} maximum disponible${max > 1 ? 's' : ''}, quantité ajustée.` });
    lines.push({ id: p.id, slug: p.slug, name: p.name, unit: p.unit, image_url: p.image_url, tone: p.tone, category: p.category_name,
      unit_price_cents: p.price_cents, quantity: qty, max, line_total_cents: qty * p.price_cents, adult: Boolean(p.age_restricted) });
  }
  const subtotal = lines.reduce((s, l) => s + l.line_total_cents, 0);
  const count = lines.reduce((s, l) => s + l.quantity, 0);
  return { lines, issues, subtotal, count, adult: lines.some((l) => l.adult) };
}
