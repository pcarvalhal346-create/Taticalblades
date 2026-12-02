type FsDocument = Document & {
  webkitFullscreenEnabled?: boolean;
  webkitFullscreenElement?: Element | null;
  webkitExitFullscreen?: () => Promise<void> | void;
};
type FsElement = HTMLElement & { webkitRequestFullscreen?: () => Promise<void> | void };

/** Fullscreen API with WebKit fallback. iPhone Safari does not support it. */
export class FullscreenService {
  private readonly doc = document as FsDocument;

  get isSupported(): boolean {
    return !!(this.doc.fullscreenEnabled || this.doc.webkitFullscreenEnabled);
  }

  get isActive(): boolean {
    return !!(this.doc.fullscreenElement || this.doc.webkitFullscreenElement);
  }

  /** Resolves to false (never throws) when the request is refused. */
  async toggle(element: HTMLElement = document.documentElement): Promise<boolean> {
    try {
      if (this.isActive) {
        await (this.doc.exitFullscreen?.() ?? this.doc.webkitExitFullscreen?.());
        return true;
      }
      if (!this.isSupported) return false;
      const target = element as FsElement;
      await (target.requestFullscreen?.({ navigationUI: 'hide' }) ?? target.webkitRequestFullscreen?.());
      return true;
    } catch (error) {
      console.warn('[Fullscreen] request refused', error);
      return false;
    }
  }

  onChange(listener: () => void): () => void {
    document.addEventListener('fullscreenchange', listener);
    document.addEventListener('webkitfullscreenchange', listener);
    return () => {
      document.removeEventListener('fullscreenchange', listener);
      document.removeEventListener('webkitfullscreenchange', listener);
    };
  }
}
