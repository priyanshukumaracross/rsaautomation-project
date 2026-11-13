import { z } from 'zod';
import { badRequest } from './errors.js';

/** Parses `data` with a zod schema or throws a 400 with field-level details. */
export function parse(schema, data) {
  const r = schema.safeParse(data ?? {});
  if (!r.success) {
    const details = r.error.issues.map((i) => ({ path: i.path.join('.'), message: i.message }));
    throw badRequest(details[0]?.message ? `${details[0].path ? details[0].path + ': ' : ''}${details[0].message}` : 'Invalid request', details);
  }
  return r.data;
}

export const zLatLng = z.object({ lat: z.number().min(-90).max(90), lng: z.number().min(-180).max(180) });

export const zLocation = z.object({
  line1: z.string().trim().min(2).max(300),
  line2: z.string().trim().max(300).optional().default(''),
  landmark: z.string().trim().max(200).optional().default(''),
  lat: z.number().min(-90).max(90).optional(),
  lng: z.number().min(-180).max(180).optional(),
  acc: z.string().max(80).optional(),
  city: z.string().max(80).optional(),
  state: z.string().max(80).optional(),
});

export { z };
