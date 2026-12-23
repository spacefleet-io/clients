/** A `/storage/delete` that accepts every key, for tests that do not look at the storage side of a removal. */
export const storageAccepts = async (keys: string[]) => ({ deleted: keys.length, reclaimedBytes: 0 });
