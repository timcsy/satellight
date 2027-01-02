// Atomic segment + manifest changes. Only a committed prefix is visible on reload.
export async function openArchive(name) {
  const request = (q) =>
    new Promise((ok, fail) => {
      q.onsuccess = () => ok(q.result);
      q.onerror = () => fail(q.error);
    });
  const init = indexedDB.open(name, 1);
  init.onupgradeneeded = () => {
    for (const store of ["sessions", "chunks"])
      init.result.createObjectStore(store);
  };
  const db = await request(init);
  const read = (table, key) =>
    request(db.transaction(table).objectStore(table).get(key));
  return {
    list: () =>
      request(db.transaction("sessions").objectStore("sessions").getAllKeys()),
    async load(key) {
      const meta = await read("sessions", key);
      const tx = db.transaction("chunks");
      const chunks = await request(
        tx
          .objectStore("chunks")
          .getAll(IDBKeyRange.bound([key, 0], [key, meta.count])),
      );
      if (chunks.length !== meta.count) throw Error("紀錄不完整");
      return { meta, chunks };
    },
    write(key, meta, chunk) {
      return new Promise((ok, fail) => {
        const tx = db.transaction(["sessions", "chunks"], "readwrite");
        tx.oncomplete = ok;
        tx.onabort = () => fail(tx.error);
        tx.objectStore("sessions").put(meta, key);
        if (chunk) tx.objectStore("chunks").put(chunk, [key, meta.count - 1]);
      });
    },
    remove(key) {
      return new Promise((ok, fail) => {
        const tx = db.transaction(["sessions", "chunks"], "readwrite");
        tx.oncomplete = ok;
        tx.onabort = () => fail(tx.error);
        tx.objectStore("sessions").delete(key);
        tx.objectStore("chunks").delete(
          IDBKeyRange.bound([key, 0], [key, Number.MAX_SAFE_INTEGER]),
        );
      });
    },
  };
}
