/** 同一条队列里的任务按开始顺序结束，后一次不会先写回。 */
export class SerialQueue {
  private tail: Promise<void> = Promise.resolve();
  private pending = 0;

  /** 已经排上、还没结束的任务数。 */
  get size(): number {
    return this.pending;
  }

  /**
   * 等当前已经排上的任务结束，不追加任务。
   * 在任务内部等待这条队列会停住。
   */
  settled(): Promise<void> {
    return this.tail;
  }

  run<T>(job: () => Promise<T>): Promise<T> {
    this.pending += 1;
    const run = this.tail.then(job, job);
    this.tail = run.then(
      () => {
        this.pending -= 1;
      },
      () => {
        this.pending -= 1;
      },
    );
    return run;
  }
}
