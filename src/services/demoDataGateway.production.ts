const productionDemoAccessMessage = '正式模式禁止访问演示数据，请配置并调用后端 API。';

function throwProductionDemoAccess(): never {
  throw new Error(productionDemoAccessMessage);
}

export const mockSession = {
  get currentUser() {
    return throwProductionDemoAccess();
  },
  set currentUser(_value: never) {
    throwProductionDemoAccess();
  }
};

export const stores = new Proxy([], {
  get() {
    return throwProductionDemoAccess();
  }
}) as never[];

export const users = new Proxy([], {
  get() {
    return throwProductionDemoAccess();
  }
}) as never[];

export const mockDB = new Proxy(
  {},
  {
    get() {
      return throwProductionDemoAccess();
    },
    set() {
      return throwProductionDemoAccess();
    }
  }
) as Record<string, never>;
