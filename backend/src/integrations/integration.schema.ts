import { z } from 'zod';

export const onlineModelMessage =
  'Remova o sufixo :online do modelo na Integração IA. A busca na web não é permitida.';

export function allowsAiModel(provider: string, model: string) {
  return !(['openrouter', 'nanogpt'].includes(provider) && /:online\b/i.test(model));
}

export const aiSettingsSchema = z
  .object({
    provider: z.enum(['deepseek', 'openrouter', 'nanogpt']),
    openRouterZdr: z.boolean().optional(),
    model: z
      .string()
      .trim()
      .min(1)
      .max(150)
      .regex(/^[a-zA-Z0-9_.:/-]+$/),
    apiKey: z
      .string()
      .trim()
      .min(8)
      .max(512)
      .regex(/^[\x21-\x7e]+$/)
      .optional(),
    consent: z.literal(true),
  })
  .strict()
  .refine((input) => allowsAiModel(input.provider, input.model), {
    path: ['model'],
    message: onlineModelMessage,
  })
  .refine((input) => !input.openRouterZdr || input.provider === 'openrouter', {
    path: ['openRouterZdr'],
    message: 'A opção ZDR está disponível apenas no OpenRouter.',
  });
export type AiSettings = z.infer<typeof aiSettingsSchema>;

const actor = z.object({
  id: z.number().int().positive().max(Number.MAX_SAFE_INTEGER),
  is_bot: z.boolean().optional(),
  first_name: z.string().max(100).optional(),
});
const message = z.object({
  message_id: z.number().int(),
  from: actor.optional(),
  chat: z.object({
    id: z.number().int().min(-Number.MAX_SAFE_INTEGER).max(Number.MAX_SAFE_INTEGER),
    type: z.string().max(30),
  }),
  text: z.string().max(4096).optional(),
});
export const telegramUpdateSchema = z.object({
  update_id: z.number().int().nonnegative().max(Number.MAX_SAFE_INTEGER),
  message: message.optional(),
  callback_query: z
    .object({
      id: z.string().max(150),
      from: actor,
      message: message.optional(),
      data: z.string().max(64).optional(),
    })
    .optional(),
});
export type TelegramUpdate = z.infer<typeof telegramUpdateSchema>;
export interface BotReply {
  chatId: string;
  ownerId?: string;
  bindingVersion?: number;
  text: string;
  buttons?: { text: string; callback_data: string }[][];
}

export const entryProposalSchema = z
  .object({
    description: z.string().trim().min(1).max(250),
    nature: z.enum(['expense', 'income']).default('expense'),
    paymentType: z.enum(['regular', 'meal_allowance']).default('regular'),
    recurrence: z.enum(['none', 'monthly']).default('none'),
    day: z.number().int().min(1).max(31).nullable().default(null),
    endMonth: z
      .string()
      .regex(/^\d{4}-(0[1-9]|1[0-2])$/)
      .nullable()
      .default(null),
    amount: z.number().int().positive().max(100_000_000_000),
    date: z.iso.date(),
    month: z.string().regex(/^\d{4}-(0[1-9]|1[0-2])$/),
    accountId: z.uuid().nullable(),
    cardId: z.uuid().nullable(),
    categoryId: z.uuid().nullable(),
    personId: z.uuid().nullable().default(null),
    personMentioned: z.boolean().default(false),
    participants: z
      .array(
        z
          .object({
            personId: z.uuid().nullable(),
            isSelf: z.boolean(),
            percentage: z.number().positive().max(100).multipleOf(0.01).nullable(),
          })
          .strict(),
      )
      .max(8)
      .default([]),
    clarification: z.string().max(400).nullable(),
    installments: z.number().int().min(1).max(600).default(1),
    amountBasis: z.enum(['total', 'per_installment']).default('total'),
  })
  .strict();
export type EntryProposal = z.infer<typeof entryProposalSchema>;

export const maxTelegramEntries = 6;
export const entryResponseSchema = z.union([
  entryProposalSchema,
  z.strictObject({
    entries: z
      .array(
        entryProposalSchema.extend({
          sourceText: z.string().trim().min(1).max(1500).optional(),
        }),
      )
      .min(2)
      .max(maxTelegramEntries),
  }),
  z.strictObject({ clarification: z.string().trim().min(1).max(400) }),
]);
export type EntryResponse = z.infer<typeof entryResponseSchema>;
