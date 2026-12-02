export type AssetErrorKind = 'network' | 'http' | 'not-found' | 'timeout' | 'aborted' | 'invalid-file' | 'decode';

/** Typed loading failure so the UI can show a precise message and recovery. */
export class AssetLoadError extends Error {
  constructor(
    readonly kind: AssetErrorKind,
    message: string,
    readonly detail?: string,
  ) {
    super(message);
    this.name = 'AssetLoadError';
  }

  get retryable(): boolean {
    return this.kind === 'network' || this.kind === 'timeout' || this.kind === 'http';
  }
}

export function isAbortError(error: unknown): boolean {
  return (
    (error instanceof AssetLoadError && error.kind === 'aborted') ||
    (error instanceof DOMException && error.name === 'AbortError')
  );
}
