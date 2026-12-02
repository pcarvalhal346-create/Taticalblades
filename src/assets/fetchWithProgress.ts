import { AssetLoadError } from './AssetErrors';

export interface FetchProgress {
  loaded: number;
  total: number;
}

export interface FetchOptions {
  signal?: AbortSignal;
  onProgress?: (progress: FetchProgress) => void;
  /** Abort when no bytes arrive for this long. */
  stallTimeoutMs?: number;
  fetchImpl?: typeof fetch;
}

/**
 * fetch() → ArrayBuffer with streaming progress, cancellation and a stall
 * timeout, so a dead connection can never leave the loading screen up.
 */
export async function fetchWithProgress(url: string, options: FetchOptions = {}): Promise<ArrayBuffer> {
  const { signal, onProgress, stallTimeoutMs = 30_000, fetchImpl = fetch } = options;
  const controller = new AbortController();
  let timedOut = false;
  let stallTimer: ReturnType<typeof setTimeout> | undefined;

  const armStallTimer = () => {
    clearTimeout(stallTimer);
    stallTimer = setTimeout(() => {
      timedOut = true;
      controller.abort();
    }, stallTimeoutMs);
  };
  const onExternalAbort = () => controller.abort();
  if (signal?.aborted) throw new AssetLoadError('aborted', 'Loading was cancelled.');
  signal?.addEventListener('abort', onExternalAbort);

  const fail = (error: unknown): never => {
    if (timedOut) throw new AssetLoadError('timeout', 'The download stopped responding.', url);
    if (signal?.aborted) throw new AssetLoadError('aborted', 'Loading was cancelled.');
    if (error instanceof AssetLoadError) throw error;
    throw new AssetLoadError(
      'network',
      'Network error while downloading the model.',
      error instanceof Error ? error.message : String(error),
    );
  };

  try {
    armStallTimer();
    let response: Response;
    try {
      response = await fetchImpl(url, { signal: controller.signal });
    } catch (error) {
      return fail(error);
    }

    if (!response.ok) {
      if (response.status === 404) throw new AssetLoadError('not-found', 'The model file was not found.', url);
      throw new AssetLoadError('http', `The server answered with HTTP ${response.status}.`, url);
    }

    // SPA hosts (and the Vite dev server) answer unknown paths with index.html.
    if ((response.headers.get('content-type') ?? '').includes('text/html')) {
      throw new AssetLoadError('not-found', 'The model file was not found (the server returned a web page).', url);
    }

    const total = Number(response.headers.get('content-length')) || 0;
    if (!response.body) {
      try {
        const buffer = await response.arrayBuffer();
        onProgress?.({ loaded: buffer.byteLength, total: buffer.byteLength });
        return buffer;
      } catch (error) {
        return fail(error);
      }
    }

    const reader = response.body.getReader();
    const chunks: Uint8Array[] = [];
    let loaded = 0;
    onProgress?.({ loaded, total });
    try {
      for (;;) {
        const { done, value } = await reader.read();
        if (done) break;
        armStallTimer();
        chunks.push(value);
        loaded += value.byteLength;
        onProgress?.({ loaded, total });
      }
    } catch (error) {
      return fail(error);
    }

    const out = new Uint8Array(loaded);
    let offset = 0;
    for (const chunk of chunks) {
      out.set(chunk, offset);
      offset += chunk.byteLength;
    }
    return out.buffer;
  } finally {
    clearTimeout(stallTimer);
    signal?.removeEventListener('abort', onExternalAbort);
  }
}
