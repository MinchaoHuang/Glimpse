import type {KeyframeRecord} from './keyframeRepository';

/** Pull durable pending records one at a time; no unbounded in-memory image queue. */
export class DescriptionWorker {
  private task: Promise<void> | null = null;
  private stopped = true;
  private notified = false;
  private includeFailed = false;
  constructor(private readonly deps: {
    list(): Promise<KeyframeRecord[]>;
    describe(record: KeyframeRecord, active: () => boolean): Promise<KeyframeRecord>;
    available(): boolean;
    onResult(record: KeyframeRecord): void;
    onBusy(busy: boolean): void;
    onError(error: unknown): void;
  }) {}

  get busy() { return this.task !== null; }
  get completion() { return this.task ?? Promise.resolve(); }
  stop() { this.stopped = true; }

  start(includeFailed = false): Promise<void> {
    if (this.task && this.stopped) return this.task.then(() => this.start(includeFailed));
    this.stopped = false;
    this.includeFailed ||= includeFailed;
    this.notified = true;
    if (this.task) return this.task;
    this.deps.onBusy(true);
    // Deferring ensures task is assigned before finally can clear it.
    this.task = Promise.resolve().then(() => this.drain()).catch((error: unknown) => {
      this.stopped = true;
      this.deps.onError(error);
    }).finally(() => {
      this.task = null;
      this.deps.onBusy(false);
      if (this.notified && !this.stopped && this.deps.available()) void this.start();
    });
    return this.task;
  }

  private async drain() {
    const attempted = new Set<string>();
    while (!this.stopped && this.deps.available()) {
      this.notified = false;
      const record = (await this.deps.list()).slice().reverse().find((row) =>
        !attempted.has(row.uri) && (row.description?.status === 'pending' || !row.description ||
          (this.includeFailed && row.description.status === 'failed')));
      if (this.stopped || !this.deps.available()) break;
      if (!record) {
        if (this.notified) continue;
        break;
      }
      attempted.add(record.uri);
      const result = await this.deps.describe(record, () => !this.stopped && this.deps.available());
      this.deps.onResult(result);
    }
    this.includeFailed = false;
  }
}
