export const wait = async <T>(data: T, ms = 180): Promise<T> =>
  new Promise((resolve) => {
    window.setTimeout(() => resolve(data), ms);
  });
