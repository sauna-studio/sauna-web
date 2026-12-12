export const bodyLimit = 128 * 1024;

export function discard(body: ReadableStream<Uint8Array> | null): void {
	void body?.cancel().catch(() => {});
}
export async function boundedBody(
	body: ReadableStream<Uint8Array> | null,
	signal: AbortSignal
): Promise<Uint8Array> {
	if (!body) return new Uint8Array();
	signal.throwIfAborted();
	const reader = body.getReader();
	const abort = () => {
		void reader.cancel().catch(() => {});
	};
	signal.addEventListener('abort', abort, { once: true });
	const chunks: Uint8Array[] = [];
	let size = 0;
	try {
		while (true) {
			const next = await reader.read();
			signal.throwIfAborted();
			if (next.done) break;
			size += next.value.byteLength;
			if (size > bodyLimit) {
				void reader.cancel().catch(() => {});
				throw new Error('bounded body');
			}
			chunks.push(next.value);
		}
	} finally {
		signal.removeEventListener('abort', abort);
		reader.releaseLock();
	}
	const result = new Uint8Array(size);
	let offset = 0;
	for (const chunk of chunks) {
		result.set(chunk, offset);
		offset += chunk.byteLength;
	}
	return result;
}
