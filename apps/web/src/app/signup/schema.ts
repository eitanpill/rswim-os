import { z } from 'zod';
import { toE164IL } from '@rswim/contracts';

/** A new business owner's account. Messages are i18n keys under `account.signup.errors`. */
export const SignupInput = z.object({
  name: z
    .string()
    .trim()
    .min(2, 'account.signup.errors.name')
    .max(80, 'account.signup.errors.name')
    // A first and a last name: the platform's team calls the owner by it.
    .refine((v) => /\S\s+\S/.test(v), 'account.signup.errors.fullName'),
  // A way to reach the owner beside the email (Pit 2026-12-30): an Israeli phone, kept as +972...
  phone: z
    .string()
    .trim()
    .transform((v, ctx) => {
      const e164 = toE164IL(v);
      if (!e164) {
        ctx.addIssue({ code: 'custom', message: 'account.signup.errors.phone' });
        return z.NEVER;
      }
      return e164;
    }),
  email: z.string().trim().toLowerCase().email('account.signup.errors.email').max(200),
  password: z
    .string()
    .min(8, 'account.signup.errors.password')
    .max(72, 'account.signup.errors.password'),
  terms: z.literal('on', { message: 'account.signup.errors.terms' }),
});
export type SignupInput = z.infer<typeof SignupInput>;
