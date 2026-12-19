export interface Teardowns {
  register(teardown: () => Promise<void>): void;
  run(stop: () => Promise<void>): Promise<void>;
}

export function createTeardowns(): Teardowns {
  const registered: (() => Promise<void>)[] = [];
  return {
    register(teardown) {
      registered.push(teardown);
    },
    async run(stop) {
      const failures: unknown[] = [];
      for (const teardown of registered.splice(0).reverse()) {
        try {
          await teardown();
        } catch (error) {
          failures.push(error);
        }
      }
      await stop();
      if (failures.length > 0) throw failures[0];
    },
  };
}
