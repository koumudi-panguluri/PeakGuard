import type { Brand, Sku, Warehouse } from './types';

// Fictional brands so the demo stands on its own.
export const BRANDS: Brand[] = [
  { id: 'summit', name: 'Summit Outfitters', color: '#2f7d5b' },
  { id: 'copper', name: 'Copper & Thyme Kitchen', color: '#c0662b' },
  { id: 'linen', name: 'Linen House', color: '#5b6bb5' },
];

export const SKUS: Sku[] = [
  { sku: 'SUM-TENT-2P', brand: 'summit', name: '2-person tent', cost: 140, basePrice: 299, mapPrice: 249, maxPrice: 349 },
  { sku: 'SUM-JKT-DWN', brand: 'summit', name: 'Down jacket', cost: 110, basePrice: 249, mapPrice: 199, maxPrice: 299 },
  { sku: 'SUM-BOOT-HK', brand: 'summit', name: 'Hiking boots', cost: 70, basePrice: 179, mapPrice: 139, maxPrice: 209 },
  { sku: 'CT-DUTCH-5Q', brand: 'copper', name: '5qt Dutch oven', cost: 120, basePrice: 349, mapPrice: 279, maxPrice: 399 },
  { sku: 'CT-KNIFE-8', brand: 'copper', name: "8\" chef's knife", cost: 45, basePrice: 129, mapPrice: 99, maxPrice: 149 },
  { sku: 'CT-ESPRESSO', brand: 'copper', name: 'Espresso machine', cost: 310, basePrice: 699, mapPrice: 599, maxPrice: 799 },
  { sku: 'LH-SOFA-3S', brand: 'linen', name: '3-seat sofa', cost: 900, basePrice: 2199, mapPrice: 1799, maxPrice: 2499 },
  { sku: 'LH-LAMP-BR', brand: 'linen', name: 'Brass floor lamp', cost: 95, basePrice: 289, mapPrice: 229, maxPrice: 329 },
  { sku: 'LH-RUG-8X10', brand: 'linen', name: '8x10 wool rug', cost: 320, basePrice: 899, mapPrice: 749, maxPrice: 999 },
];

export const SKU_BY_ID = new Map(SKUS.map((s) => [s.sku, s]));

export function makeWarehouses(): Warehouse[] {
  const stock = (units: number, brands: string[]) =>
    Object.fromEntries(
      SKUS.filter((s) => brands.includes(s.brand)).map((s) => [s.sku, units]),
    );
  const list: Warehouse[] = [
    { id: 'DC-NJ', region: 'east', brands: ['summit', 'copper', 'linen'], stock: stock(4000, ['summit', 'copper', 'linen']) },
    { id: 'DC-TN', region: 'central', brands: ['copper', 'linen'], stock: stock(5000, ['copper', 'linen']) },
    { id: 'DC-UT', region: 'west', brands: ['summit'], stock: stock(6000, ['summit']) },
    { id: 'DC-CA', region: 'west', brands: ['copper', 'linen'], stock: stock(3000, ['copper', 'linen']) },
  ];
  // a few stock-outs so bad routing has somewhere to go wrong
  list[3].stock['LH-SOFA-3S'] = 0;
  list[3].stock['CT-ESPRESSO'] = 0;
  list[2].stock['SUM-TENT-2P'] = 0;
  return list;
}
