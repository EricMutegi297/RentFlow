import { z } from 'zod';

export const email = z.string().trim().email().transform((value) => value.toLowerCase());
export const nonEmpty = z.string().trim().min(1);
export const positiveMoney = z.coerce.number().positive();
export const optionalMoney = z.coerce.number().min(0).optional();
export const phone = z.string().trim().regex(/^(?:\+?254|0)?[17]\d{8}$/, 'Enter a valid Kenyan phone number.');

export function validationMessage(error: z.ZodError) {
  return error.issues[0]?.message || 'Check the submitted information.';
}

