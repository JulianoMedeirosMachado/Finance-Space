import { t, language } from '../i18n';

let session: { userId: string; expire: () => void } | null = null;

export function setApiSession(value: typeof session) {
  session = value;
}

const publicPaths = new Set([
  '/auth/login',
  '/auth/register',
  '/auth/me',
  '/auth/forgot-password',
  '/auth/reset-password',
]);

export class ApiError extends Error {
  constructor(
    message: string,
    public status: number,
  ) {
    super(message);
  }
}

export async function api<T>(path: string, options: RequestInit = {}): Promise<T> {
  const current = session;
  const expired = () => new ApiError(t('Sua sessão mudou. Entre novamente.'), 401);
  if (!current && !publicPaths.has(path)) {
    throw expired();
  }
  const formData = options.body instanceof FormData;
  const response = await fetch(`/api${path}`, {
    ...options,
    credentials: 'include',
    headers: {
      ...(formData ? {} : { 'Content-Type': 'application/json' }),
      'Accept-Language': language.value,
      ...options.headers,
      ...(current ? { 'X-Expected-User': current.userId } : {}),
    },
  }).catch(() => {
    throw new ApiError(t('Não foi possível conectar ao servidor. Verifique sua conexão.'), 0);
  });
  const body = await response.json().catch(() => null);
  let result: T;
  if (current !== session) {
    throw expired();
  } else if (response.status === 401 && current) {
    current.expire();
    throw expired();
  } else if ([502, 503, 504].includes(response.status) && !body?.message) {
    throw new ApiError(
      t('O servidor está demorando para responder. Aguarde um momento e tente novamente.'),
      response.status,
    );
  } else if (body === null) {
    throw new ApiError(t('O servidor não respondeu. Verifique sua conexão.'), response.status);
  } else if (response.ok) {
    result = body as T;
  } else {
    throw new ApiError(body.message || t('Não foi possível concluir a operação.'), response.status);
  }
  return result;
}
