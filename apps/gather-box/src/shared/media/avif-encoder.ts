import { MediaEncodeError } from "@latch-works/media-format";
import { AVIF_WORKER_PATH } from "../constants";
import { throwIfAborted, toError } from "../errors";
import type { AvifWorkerRequest, AvifWorkerResponse } from "./avif-worker-messages";

/** A terminated worker delivers nothing further, so there is no unsubscribe. */
interface EncoderWorker {
  postMessage(request: AvifWorkerRequest): void;
  terminate(): void;
  onResponse(listener: (response: AvifWorkerResponse) => void): void;
  onFailure(listener: (message: string) => void): void;
}

function createBrowserEncoderWorker(): EncoderWorker {
  const worker = new Worker(chrome.runtime.getURL(AVIF_WORKER_PATH), { type: "module" });

  return {
    postMessage: (request) => worker.postMessage(request),
    terminate: () => worker.terminate(),
    onResponse: (listener) =>
      worker.addEventListener("message", (event: MessageEvent<AvifWorkerResponse>) =>
        listener(event.data),
      ),
    onFailure: (listener) =>
      worker.addEventListener("error", (event) =>
        listener(event.message || "The AVIF encoder worker failed."),
      ),
  };
}

interface PendingEncode {
  resolve(buffer: ArrayBuffer): void;
  reject(error: Error): void;
  removeAbortListener(): void;
}

/**
 * The encoder's wasm heap grows to fit the largest image it has seen, about 28 MB per megapixel,
 * and wasm memory never shrinks. Only ending the worker gives it back, and the offscreen document
 * that owns the worker can stay open for as long as Chrome runs. The wait keeps one worker across
 * the pauses between a run's downloads, and between pages gathered one after another.
 */
const IDLE_WORKER_MS = 60_000;

class AvifEncoderClient {
  private worker: EncoderWorker | null = null;
  private idleTimer: ReturnType<typeof setTimeout> | undefined;
  private nextRequestId = 1;
  private readonly pending = new Map<number, PendingEncode>();

  encode(blob: Blob, signal?: AbortSignal): Promise<ArrayBuffer> {
    throwIfAborted(signal);
    const id = this.nextRequestId;
    this.nextRequestId += 1;
    const worker = this.getWorker();
    clearTimeout(this.idleTimer);

    return new Promise<ArrayBuffer>((resolve, reject) => {
      const abort = () => this.stop(new DOMException("The operation was aborted.", "AbortError"));
      signal?.addEventListener("abort", abort, { once: true });
      this.pending.set(id, {
        resolve,
        reject,
        removeAbortListener: () => signal?.removeEventListener("abort", abort),
      });

      try {
        const request: AvifWorkerRequest = { id, blob };
        worker.postMessage(request);
      } catch (error) {
        this.rejectRequest(id, toError(error));
      }
    });
  }

  private getWorker(): EncoderWorker {
    if (this.worker) {
      return this.worker;
    }

    const worker = createBrowserEncoderWorker();
    worker.onResponse(this.handleResponse);
    worker.onFailure(this.handleFailure);
    this.worker = worker;

    return worker;
  }

  private readonly handleResponse = (response: AvifWorkerResponse): void => {
    const request = this.pending.get(response.id);

    if (!request) {
      return;
    }

    this.pending.delete(response.id);
    request.removeAbortListener();
    this.releaseWorkerWhenIdle();

    if (response.ok) {
      request.resolve(response.buffer);
    } else {
      request.reject(
        response.encoderFailed
          ? new MediaEncodeError(response.message)
          : new Error(response.message),
      );
    }
  };

  private readonly handleFailure = (message: string): void => {
    this.stop(new Error(message));
  };

  private rejectRequest(id: number, error: Error): void {
    const request = this.pending.get(id);

    if (!request) {
      return;
    }

    this.pending.delete(id);
    request.removeAbortListener();
    request.reject(error);
    this.releaseWorkerWhenIdle();
  }

  private releaseWorkerWhenIdle(): void {
    clearTimeout(this.idleTimer);

    if (!this.worker || this.pending.size > 0) {
      return;
    }

    this.idleTimer = setTimeout(() => {
      this.worker?.terminate();
      this.worker = null;
    }, IDLE_WORKER_MS);
  }

  private stop(error: Error): void {
    const worker = this.worker;
    this.worker = null;
    worker?.terminate();

    for (const id of Array.from(this.pending.keys())) {
      this.rejectRequest(id, error);
    }
  }
}

const client = new AvifEncoderClient();

export function encodeStillAsAvif(blob: Blob, signal?: AbortSignal): Promise<ArrayBuffer> {
  return client.encode(blob, signal);
}
