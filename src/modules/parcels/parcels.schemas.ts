import { z } from 'zod';

export const LAND_USES = [
  'residential',
  'commercial',
  'industrial',
  'institutional',
  'agricultural',
  'recreational',
  'mixed_use',
] as const;
export const PARCEL_STATUSES = ['pending', 'verified', 'disputed'] as const;
export const OWNER_TYPES = ['individual', 'corporate', 'family', 'government'] as const;
export const TITLE_TYPES = [
  'certificate_of_occupancy',
  'governors_consent',
  'deed_of_assignment',
  'registered_conveyance',
  'customary',
] as const;
export const BUILDING_USES = [
  'residential',
  'commercial',
  'industrial',
  'institutional',
  'religious',
  'mixed_use',
  'other',
] as const;

// Bounding box of Osun State, the registry's coverage area (the study area,
// Ife Central LGA, sits inside it). Catches swapped latitude/longitude and
// coordinates typed in the wrong units before they reach the database.
export const COVERAGE = { minLng: 3.9, maxLng: 5.2, minLat: 6.9, maxLat: 8.2 };

const position = z
  .tuple([z.number(), z.number()])
  .refine(
    ([lng, lat]) =>
      lng >= COVERAGE.minLng &&
      lng <= COVERAGE.maxLng &&
      lat >= COVERAGE.minLat &&
      lat <= COVERAGE.maxLat,
    'Coordinates must be [longitude, latitude] inside Osun State',
  );

export const polygonSchema = z
  .object({
    type: z.literal('Polygon'),
    coordinates: z.array(z.array(position)).length(1, 'Parcels must have exactly one outer boundary'),
  })
  .transform((polygon) => {
    // Close the ring if the client did not repeat the first vertex.
    const ring = [...polygon.coordinates[0]!];
    const first = ring[0];
    const last = ring[ring.length - 1];
    if (first && last && (first[0] !== last[0] || first[1] !== last[1])) ring.push(first);
    return { type: 'Polygon' as const, coordinates: [ring] };
  })
  .refine((polygon) => polygon.coordinates[0]!.length >= 4, {
    message: 'A boundary needs at least three distinct corner points',
  });

export const pointSchema = z.object({
  type: z.literal('Point'),
  coordinates: position,
});

const optionalText = (max: number) =>
  z
    .string()
    .trim()
    .max(max)
    .optional()
    .transform((value) => value || undefined);

const isoDate = z.iso.date('Use the format YYYY-MM-DD');

export const ownerSchema = z.object({
  fullName: z.string().trim().min(2, 'Enter the owner’s name').max(160),
  ownerType: z.enum(OWNER_TYPES).default('individual'),
  phone: optionalText(30),
  email: z
    .union([z.email('Enter a valid email address'), z.literal('')])
    .optional()
    .transform((value) => value || undefined),
});

export const ownershipSchema = z.object({
  titleType: z.enum(TITLE_TYPES),
  titleNumber: optionalText(60),
  acquiredOn: isoDate.optional(),
});

const parcelFields = {
  planNumber: z
    .string()
    .trim()
    .min(3, 'Enter the survey plan number')
    .max(40)
    .transform((value) => value.toUpperCase()),
  title: z.string().trim().min(3, 'Give the parcel a short title').max(160),
  landUse: z.enum(LAND_USES),
  zoning: optionalText(80),
  address: z.string().trim().min(3, 'Enter the address or location').max(240),
  legalDescription: optionalText(1000),
  surveyDate: isoDate.optional(),
  boundary: polygonSchema,
};

export const createParcelSchema = z.object({
  ...parcelFields,
  owner: ownerSchema,
  ownership: ownershipSchema,
});

export const updateParcelSchema = z
  .object(parcelFields)
  .partial()
  .refine((value) => Object.keys(value).length > 0, 'Send at least one field to update');

export const transferSchema = z.object({
  owner: ownerSchema,
  ownership: ownershipSchema,
});

export const statusSchema = z.object({
  status: z.enum(PARCEL_STATUSES),
  note: optionalText(500),
});

export const buildingSchema = z.object({
  name: z.string().trim().min(2, 'Name the building').max(120),
  buildingUse: z.enum(BUILDING_USES),
  storeys: z.coerce.number().int().min(1).max(100).default(1),
  yearBuilt: z.coerce.number().int().min(1800).max(2100).optional(),
  location: pointSchema,
});

export const listQuerySchema = z.object({
  q: z.string().trim().max(100).optional(),
  landUse: z.enum(LAND_USES).optional(),
  status: z.enum(PARCEL_STATUSES).optional(),
  mine: z
    .enum(['true', 'false'])
    .optional()
    .transform((value) => value === 'true'),
  bbox: z
    .string()
    .optional()
    .transform((value, ctx) => {
      if (!value) return undefined;
      const parts = value.split(',').map(Number);
      if (parts.length !== 4 || parts.some((part) => !Number.isFinite(part))) {
        ctx.addIssue({ code: 'custom', message: 'bbox must be minLng,minLat,maxLng,maxLat' });
        return z.NEVER;
      }
      return parts as [number, number, number, number];
    }),
  limit: z.coerce.number().int().min(1).max(1000).default(500),
});

export type Polygon = z.infer<typeof polygonSchema>;
export type CreateParcelInput = z.infer<typeof createParcelSchema>;
export type UpdateParcelInput = z.infer<typeof updateParcelSchema>;
export type TransferInput = z.infer<typeof transferSchema>;
export type StatusInput = z.infer<typeof statusSchema>;
export type BuildingInput = z.infer<typeof buildingSchema>;
export type ListQuery = z.infer<typeof listQuerySchema>;
