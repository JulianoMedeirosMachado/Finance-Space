import { z } from 'zod';

const envelope = z.object({
  error: z.unknown().optional(),
  choices: z.array(z.object({ error: z.unknown().optional() })).nullish(),
});

const failure = z.object({
  code: z.union([z.number(), z.string()]).optional(),
  message: z.string().optional(),
  metadata: z.object({ reason: z.string().optional() }).nullish(),
});

export function openRouterErrorMessage(status: number, body: unknown) {
  const payload = envelope.safeParse(body).data;
  const error = payload?.error ?? payload?.choices?.[0]?.error;
  const details = failure.safeParse(error).data;
  const code = status >= 400 ? status : Number(details?.code);
  let message: string | undefined;
  if (status >= 400 || error != null) {
    if (code === 401) {
      message = 'Confira se a chave do OpenRouter é válida e está ativa.';
    } else if (code === 402 && details?.metadata?.reason === 'in_flight_budget_exhausted') {
      message =
        'Outras solicitações estão usando o limite do OpenRouter. Aguarde antes de tentar novamente.';
    } else if (code === 402) {
      message =
        'Créditos ou limite da chave insuficientes no OpenRouter. Confira o saldo e o limite da chave.';
    } else if (code === 403) {
      message =
        'O OpenRouter recusou a solicitação. Confira as permissões da chave e as políticas da conta.';
    } else if (code === 429) {
      message = 'Limite de solicitações do OpenRouter atingido. Aguarde antes de tentar novamente.';
    } else if (
      code === 400 ||
      code === 404 ||
      code === 422 ||
      (code === 503 &&
        /no (eligible )?(endpoints?|providers?)|routing requirements|data policy/i.test(
          details?.message ?? '',
        ))
    ) {
      message =
        'Confira o modelo do OpenRouter. Escolha um modelo disponível que aceite JSON e atenda às suas opções de privacidade.';
    } else {
      message =
        'O OpenRouter ou o provedor do modelo está indisponível. Tente novamente mais tarde.';
    }
  }
  return message;
}
