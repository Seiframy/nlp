function openScanDatabase() {
  return new Promise((resolve, reject) => {
    const request = indexedDB.open('atelier-ar-scans', 1);
    request.onupgradeneeded = () => request.result.createObjectStore('captures');
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error);
  });
}

export async function saveLastScan(scan) {
  const db = await openScanDatabase();
  try {
    await new Promise((resolve, reject) => {
      const transaction = db.transaction('captures', 'readwrite');
      transaction.objectStore('captures').put(scan, 'latest');
      transaction.oncomplete = resolve;
      transaction.onerror = () => reject(transaction.error);
      transaction.onabort = () => reject(transaction.error);
    });
  } finally {
    db.close();
  }
}

export async function loadLastScan() {
  const db = await openScanDatabase();
  try {
    return await new Promise((resolve, reject) => {
      const request = db.transaction('captures').objectStore('captures').get('latest');
      request.onsuccess = () => resolve(request.result ?? null);
      request.onerror = () => reject(request.error);
    });
  } finally {
    db.close();
  }
}
