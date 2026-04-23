export type TaskQueueSnapshot = {
  active: number;
  pending: number;
  concurrency: number;
};

type QueueEntry<T = unknown> = {
  task: () => Promise<T>;
  resolve: (value: T | PromiseLike<T>) => void;
  reject: (reason?: unknown) => void;
};

type TaskQueueOptions = {
  concurrency: number;
  onChange?: (snapshot: TaskQueueSnapshot) => void;
};

export function createTaskQueue({ concurrency, onChange }: TaskQueueOptions) {
  const safeConcurrency = Math.max(1, concurrency);
  let active = 0;
  const queue: QueueEntry[] = [];

  const emit = () => {
    onChange?.({ active, pending: queue.length, concurrency: safeConcurrency });
  };

  const runNext = () => {
    if (active >= safeConcurrency || queue.length === 0) {
      emit();
      return;
    }

    const next = queue.shift();
    if (!next) {
      emit();
      return;
    }

    active += 1;
    emit();

    next
      .task()
      .then(next.resolve, next.reject)
      .finally(() => {
        active = Math.max(0, active - 1);
        runNext();
      });
  };

  return {
    add<T>(task: () => Promise<T>) {
      return new Promise<T>((resolve, reject) => {
        queue.push({ task, resolve, reject } as QueueEntry);
        runNext();
      });
    },
    snapshot(): TaskQueueSnapshot {
      return { active, pending: queue.length, concurrency: safeConcurrency };
    },
  };
}
