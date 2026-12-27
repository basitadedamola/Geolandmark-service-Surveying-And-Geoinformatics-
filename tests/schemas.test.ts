import { describe, expect, it } from 'vitest';
import { registerSchema } from '../src/modules/auth/auth.schemas.js';
import { createParcelSchema, listQuerySchema, polygonSchema } from '../src/modules/parcels/parcels.schemas.js';
import { maskName, maskTitleNumber } from '../src/modules/parcels/parcels.service.js';

const square = [
  [4.56, 7.48],
  [4.5603, 7.48],
  [4.5603, 7.4803],
  [4.56, 7.4803],
];

describe('polygonSchema', () => {
  it('closes an open ring', () => {
    const result = polygonSchema.parse({ type: 'Polygon', coordinates: [square] });
    expect(result.coordinates[0]).toHaveLength(5);
    expect(result.coordinates[0]![4]).toEqual(square[0]);
  });

  it('rejects fewer than three corners', () => {
    const result = polygonSchema.safeParse({ type: 'Polygon', coordinates: [square.slice(0, 2)] });
    expect(result.success).toBe(false);
  });

  it('rejects swapped latitude and longitude', () => {
    const swapped = square.map(([lng, lat]) => [lat, lng]);
    const result = polygonSchema.safeParse({ type: 'Polygon', coordinates: [swapped] });
    expect(result.success).toBe(false);
  });

  it('rejects polygons with holes', () => {
    const result = polygonSchema.safeParse({ type: 'Polygon', coordinates: [square, square] });
    expect(result.success).toBe(false);
  });
});

describe('createParcelSchema', () => {
  it('normalises the plan number to upper case', () => {
    const result = createParcelSchema.parse({
      planNumber: ' os/ifc/2023/001 ',
      title: 'Residential plot',
      landUse: 'residential',
      address: 'Lagere Road, Ile-Ife',
      boundary: { type: 'Polygon', coordinates: [square] },
      owner: { fullName: 'Ada Obi', email: '' },
      ownership: { titleType: 'certificate_of_occupancy' },
    });
    expect(result.planNumber).toBe('OS/IFC/2023/001');
    expect(result.owner.email).toBeUndefined();
    expect(result.owner.ownerType).toBe('individual');
  });
});

describe('registerSchema', () => {
  it('requires a password with letters and numbers', () => {
    const result = registerSchema.safeParse({ fullName: 'Ada Obi', email: 'a@b.co', password: 'abcdefgh' });
    expect(result.success).toBe(false);
  });

  it('lower-cases the email', () => {
    const result = registerSchema.parse({ fullName: 'Ada Obi', email: 'Ada@Example.COM', password: 'abcd1234' });
    expect(result.email).toBe('ada@example.com');
  });
});

describe('listQuerySchema', () => {
  it('parses a bounding box', () => {
    expect(listQuerySchema.parse({ bbox: '4.5,7.4,4.6,7.5' }).bbox).toEqual([4.5, 7.4, 4.6, 7.5]);
  });

  it('rejects a malformed bounding box', () => {
    expect(listQuerySchema.safeParse({ bbox: '4.5,7.4' }).success).toBe(false);
  });
});

describe('masking', () => {
  it('masks owner names', () => {
    expect(maskName('Adebayo Okonkwo')).toBe('A. O••••••');
    expect(maskName('Madonna')).toBe('M.');
    expect(maskName(null)).toBeNull();
  });

  it('masks title numbers', () => {
    expect(maskTitleNumber('OS/2103/2021')).toBe('••••2021');
    expect(maskTitleNumber('123')).toBe('••••');
  });
});
