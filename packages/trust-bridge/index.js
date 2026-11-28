import { z } from 'zod';

const signal = (type) => z.strictObject({ type: z.literal(type) });
const review = (type) => z.strictObject({ type: z.literal(type), actionId: z.uuid(), reviewExpiresAt: z.number().int() });

export const toNative = z.discriminatedUnion('type', [
  signal('READY'), signal('ACTIVITY'), signal('REVIEW'), review('APPROVE'),
]);

export const toWeb = z.discriminatedUnion('type', [
  signal('LOCK'), signal('UNLOCKED'),
  review('APPROVAL_CARD').extend({ body: z.string(), reason: z.string() }),
  z.strictObject({ type: z.literal('APPROVAL_STATUS'), message: z.string() }),
]);

export function parseMessage(schema, input) {
  if (typeof input !== 'string' || input.length > 100_000) return undefined;
  try {
    const parsed = schema.safeParse(JSON.parse(input));
    return parsed.success ? parsed.data : undefined;
  } catch {
    return undefined;
  }
}
