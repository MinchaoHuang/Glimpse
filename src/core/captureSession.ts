import type {FrameLocation} from './location';
import {DeadlineError, withDeadline} from './deadline';
export type PhotoUpload = {byteCount: number; fileUri: string; requestId?: string | null};
export type CapturePhase = 'idle' | 'starting' | 'running' | 'stopping' | 'faulted';
export type CaptureMetadata = {requestId: string; requestedAt: number; receivedAt: number; byteCount?: number; location?: FrameLocation; sessionId?: string};
type Pending = {id: string; resolve: (photo: PhotoUpload) => void; reject: (error: Error) => void};

export type CaptureSessionDependencies = {
  startReceiver(): Promise<string>;
  metadata?(requestedAt: number): {location?: FrameLocation; sessionId?: string};
  stopReceiver(): Promise<void>;
  requestPhoto(requestId: string, receiverUrl: string): Promise<unknown>;
  discard(uri: string): Promise<void>;
  process(uri: string, metadata: CaptureMetadata, active: () => boolean): Promise<void>;
  onPhase(phase: CapturePhase): void;
  onStatus(message: string): void;
  onError(error: unknown): void;
  /** How many failed photos in a row end the run. Default 1: the first failure does. Timeouts always end it. */
  maxConsecutiveErrors?(): number;
  /** A failed photo that did not end the run; capture continues at the next interval. */
  onSkippedError?(error: unknown): void;
  intervalMs: number;
  uploadTimeoutMs?: number;
  nativeTimeoutMs?: number;
  lifecycleTimeoutMs?: number;
};

/** A single owner of receiver + request lifetime. Stop drains native work before unlocking. */
export class CaptureSession {
  phase: CapturePhase = 'idle';
  private cancelled = false;
  private nativeUnsafe = false;
  private stopMessage = 'Stopped';
  private pending: Pending | null = null;
  private ownedUri: string | null = null;
  private wake: (() => void) | null = null;
  private sequence = 0;
  private readonly id = `${Date.now()}-${Math.random().toString(36).slice(2, 10)}`;

  constructor(private readonly deps: CaptureSessionDependencies) {}

  receive(photo: PhotoUpload) {
    // Duplicate notifications must not delete a file currently being processed.
    if (photo.fileUri === this.ownedUri) return;
    if (this.pending && photo.requestId === this.pending.id && photo.byteCount <= 0) {
      this.rejectPending('Received an empty photo');
    }
    if (!this.cancelled && this.pending && photo.requestId === this.pending.id && photo.byteCount > 0) {
      this.ownedUri = photo.fileUri;
      const pending = this.pending;
      this.pending = null;
      pending.resolve(photo);
    } else {
      void this.deps.discard(photo.fileUri).catch(() => undefined);
    }
  }

  stop(message = 'Stopped') {
    if (this.phase === 'idle' || this.phase === 'faulted') return;
    this.cancelled = true;
    this.stopMessage = message;
    this.setPhase('stopping');
    this.deps.onStatus(`${message}; finishing…`);
    this.rejectPending(message);
    this.wake?.();
  }

  async start() {
    if (this.phase !== 'idle') return;
    this.cancelled = false;
    this.stopMessage = 'Stopped';
    this.setPhase('starting');
    this.deps.onStatus('Starting the photo receiver…');
    let finalStatus = 'Stopped';
    let faulted = false;
    try {
      const startup = this.deps.startReceiver().then((url) => {
        if (this.cancelled && this.nativeUnsafe) void this.deps.stopReceiver().catch(() => undefined);
        return url;
      });
      const receiverUrl = await withDeadline(startup, this.deps.lifecycleTimeoutMs ?? 15_000, 'Photo receiver startup timed out. Restart the app.');
      if (this.cancelled) return;
      this.setPhase('running');
      let failures = 0;
      while (!this.cancelled) {
        const startedAt = Date.now();
        this.deps.onStatus('Capturing and transferring photo…');
        try {
          await this.captureOne(receiverUrl);
          failures = 0;
        } catch (error) {
          // captureOne only throws once the native request has settled, except on a timeout: the camera may
          // still be working then, so a timeout is never followed by another request.
          if (this.cancelled || this.nativeUnsafe || error instanceof DeadlineError
            || ++failures >= (this.deps.maxConsecutiveErrors?.() ?? 1)) throw error;
          this.deps.onSkippedError?.(error);
          this.deps.onStatus(`Photo failed: ${error instanceof Error ? error.message : String(error)}. Trying again at the next capture.`);
        }
        if (!this.cancelled) await this.pause(Math.max(0, this.deps.intervalMs - (Date.now() - startedAt)));
      }
    } catch (error) {
      faulted = this.nativeUnsafe || error instanceof DeadlineError;
      this.nativeUnsafe = faulted;
      if (!this.cancelled) {
        finalStatus = `Capture stopped: ${error instanceof Error ? error.message : String(error)}. Check the glasses connection and try again.`;
        this.deps.onError(error);
      }
    } finally {
      if (this.cancelled) finalStatus = this.stopMessage;
      faulted ||= this.nativeUnsafe;
      if (faulted) finalStatus = 'A device operation timed out. Restart the app and reconnect your glasses.';
      this.cancelled = true;
      this.rejectPending('Capture ended');
      try {
        await withDeadline(this.deps.stopReceiver(), this.deps.lifecycleTimeoutMs ?? 15_000, 'Photo receiver shutdown timed out');
      } catch (error) {
        faulted = true;
        finalStatus = `Photo receiver shutdown failed: ${String(error)}. Restart the app.`;
      }
      this.deps.onStatus(finalStatus);
      this.setPhase(faulted ? 'faulted' : 'idle');
    }
  }

  private async captureOne(receiverUrl: string) {
    const requestedAt = Date.now();
    const metadata = this.deps.metadata?.(requestedAt) ?? {};
    const requestId = `auto-${this.id}-${++this.sequence}`;
    let timeout: ReturnType<typeof setTimeout>;
    const upload = new Promise<PhotoUpload>((resolve, reject) => {
      this.pending = {id: requestId, resolve, reject};
      timeout = setTimeout(() => this.rejectPending('Timed out waiting for the requested photo'), this.deps.uploadTimeoutMs ?? 45_000);
    });
    // Attach handlers before invoking native code; synchronous throws and early rejections are covered.
    const native = Promise.resolve().then(() => {
      if (this.cancelled) throw new Error('Capture stopped');
      return withDeadline(this.deps.requestPhoto(requestId, receiverUrl), this.deps.nativeTimeoutMs ?? 60_000, 'Camera request timed out');
    }).catch((error: unknown) => {
      // The SDK has its own shorter timeout; its rejection does not prove hardware cancellation.
      const message = error instanceof Error ? error.message : String(error);
      if (error instanceof DeadlineError || /timeout|timed?\s*out|超时/i.test(message)) this.nativeUnsafe = true;
      this.rejectPending(error instanceof Error ? error.message : String(error));
      throw error;
    });
    let receivedAt = 0;
    const timedUpload = upload.then((photo) => { receivedAt = Date.now(); return photo; });
    const [photoResult, nativeResult] = await Promise.allSettled([timedUpload, native]);
    clearTimeout(timeout!);
    this.pending = null;
    try {
      if (nativeResult.status === 'rejected' && nativeResult.reason instanceof DeadlineError) throw nativeResult.reason;
      if (this.cancelled) return;
      if (nativeResult.status === 'rejected') throw nativeResult.reason;
      if (photoResult.status === 'rejected') throw photoResult.reason;
      this.deps.onStatus('Filtering and saving keyframe…');
      await this.deps.process(photoResult.value.fileUri, {requestId, requestedAt, receivedAt, byteCount: photoResult.value.byteCount, ...metadata}, () => !this.cancelled);
    } finally {
      const owned = this.ownedUri;
      this.ownedUri = null;
      if (owned) await this.deps.discard(owned);
    }
  }

  private rejectPending(message: string) {
    const pending = this.pending;
    this.pending = null;
    pending?.reject(new Error(message));
  }

  private setPhase(phase: CapturePhase) { this.phase = phase; this.deps.onPhase(phase); }

  private pause(ms: number) {
    if (ms <= 0) return Promise.resolve();
    return new Promise<void>((resolve) => {
      const finish = () => { clearTimeout(timer); this.wake = null; resolve(); };
      const timer = setTimeout(finish, ms);
      this.wake = finish;
    });
  }
}
