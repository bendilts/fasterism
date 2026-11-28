// For tests: a backend that is a function, in place of `fetch`.

export interface FakeRequest {
  readonly method: string;
  /** The path with its query, as asked for: "/api/workflows/file?path=M31". */
  readonly url: string;
  readonly path: string;
  readonly query: URLSearchParams;
  readonly body: unknown;
}

/** What the backend answers: the JSON to send, and the status when it is not 200. */
export interface FakeResponse {
  readonly status?: number;
  readonly body: unknown;
}

/**
 * Puts `answer` in place of `fetch` and returns every request made, in order. An answer of undefined is a
 * 404, as for a route the backend does not have.
 */
export function fakeBackend(answer: (request: FakeRequest) => FakeResponse | undefined): FakeRequest[] {
  const requests: FakeRequest[] = [];
  globalThis.fetch = ((input: RequestInfo | URL, init?: RequestInit) => {
    const url = new URL(String(input), 'http://localhost');
    const body: unknown = typeof init?.body === 'string' ? JSON.parse(init.body) : undefined;
    const request: FakeRequest = {
      method: init?.method ?? 'GET',
      url: url.pathname + url.search,
      path: url.pathname,
      query: url.searchParams,
      body,
    };
    requests.push(request);
    const response = answer(request) ?? { status: 404, body: { error: `no such route: ${request.method} ${request.path}` } };
    return Promise.resolve(new Response(JSON.stringify(response.body), { status: response.status ?? 200 }));
  }) as typeof fetch;
  return requests;
}
