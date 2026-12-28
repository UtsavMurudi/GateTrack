/**
 * Tiny stub resolved for `@demo-api` in non-demo builds so `dist/` never bundles
 * demo fixture data or `demoApi.ts`.
 */
export async function handleDemoRequest<T = unknown>(
  _methodRaw: string,
  _rawPath: string,
  _body?: unknown,
): Promise<T> {
  throw new Error('Demo API is only available in demo builds.');
}
