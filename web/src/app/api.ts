// Calls to the backend's JSON API. Every response is checked against a shared validator before use.
import { isApiError } from '@fasterism/shared/api';
import type { Validator } from '@fasterism/shared/validator';

/** The backend refused or failed a request, did not answer, or answered with something unexpected. */
export class ApiRequestError extends Error {
  override readonly name = 'ApiRequestError';
  /** The HTTP status of the backend's answer, when it gave one that says the request was refused or failed. */
  readonly status: number | undefined;
  /** What that answer said, as JSON: besides the error, whatever the route says with such a refusal. */
  readonly body: unknown;
  constructor(message: string, status?: number, body?: unknown) {
    super(message);
    this.status = status;
    this.body = body;
  }
}

async function request<T>(validator: Validator<T>, path: string, init?: RequestInit): Promise<T> {
  let response: Response;
  let data: unknown;
  try {
    response = await fetch(path, init);
    data = await response.json();
  } catch {
    throw new ApiRequestError('The backend is not answering.');
  }
  if (!response.ok) {
    throw new ApiRequestError(isApiError(data) ? data.error : `The request failed (${response.status}).`, response.status, data);
  }
  const errors = validator.getErrors(data, 'response');
  if (errors.length > 0) throw new ApiRequestError(`Unexpected answer from the backend: ${errors.join('; ')}`);
  return data as T; // sound: getErrors() found nothing wrong with it
}

export function apiGet<T>(validator: Validator<T>, path: string): Promise<T> {
  return request(validator, path);
}

export function apiPut<T>(validator: Validator<T>, path: string, body: unknown): Promise<T> {
  return request(validator, path, {
    method: 'PUT',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify(body),
  });
}

export function apiPost<T>(validator: Validator<T>, path: string, body?: unknown): Promise<T> {
  return request(validator, path, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
}

export function errorMessage(err: unknown): string {
  return err instanceof Error ? err.message : String(err);
}
