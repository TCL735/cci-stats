// Photos and videos picked in this browser tab, on their way to a session: each is prepared
// (prepare.ts), then uploaded (upload.ts), one at a time so a weak connection isn't split
// between several files. The Log page prepares while the form is filled in and uploads after
// Save; the Edit page uploads as soon as a file is ready.
import { useCallback, useEffect, useRef, useState } from "react";
import type { AdminMedia, MediaKind } from "../../../shared/schema";
import { adminApi, errorMessage } from "../api";
import { kindOf, type PreparedFile, PrepareError, prepareFile } from "./prepare";
import { UploadError, uploadMedia } from "./upload";

export type ItemState = "preparing" | "ready" | "uploading" | "done" | "failed";

export interface QueueItem {
  key: string;
  name: string;
  kind: MediaKind;
  state: ItemState;
  /** 0 to 1 while uploading. */
  progress: number;
  error: string | null;
  /** Can it be tried again? (Not if the file itself was refused.) */
  retryable: boolean;
  /** A local URL showing it, until it's uploaded. */
  previewUrl: string | null;
  file: PreparedFile | null;
  /** Once the API has saved it (pending, then ready). */
  mediaId: string | null;
  media: AdminMedia | null;
}

let nextKey = 0;

export function useUploadQueue({ onUploaded }: { onUploaded?: (media: AdminMedia) => void } = {}) {
  const [items, setItems] = useState<QueueItem[]>([]);
  // The source of truth, updated at once (React state catches up on the next render), so
  // work queued back to back always sees the latest state.
  const store = useRef<QueueItem[]>([]);
  const onUploadedRef = useRef(onUploaded);
  onUploadedRef.current = onUploaded;
  // Work runs one step at a time, in order.
  const chain = useRef<Promise<unknown>>(Promise.resolve());
  const controllers = useRef(new Map<string, AbortController>());

  const commit = useCallback((next: QueueItem[]) => {
    store.current = next;
    setItems(next);
  }, []);
  const update = useCallback(
    (key: string, patch: Partial<QueueItem>) =>
      commit(store.current.map((item) => (item.key === key ? { ...item, ...patch } : item))),
    [commit],
  );
  const find = useCallback((key: string) => store.current.find((item) => item.key === key), []);

  const enqueue = useCallback((work: () => Promise<unknown>) => {
    chain.current = chain.current.then(work, work);
    return chain.current;
  }, []);

  const upload = useCallback(
    (key: string, sessionId: number) =>
      enqueue(async () => {
        const item = find(key);
        if (!item?.file || item.state === "done" || item.state === "uploading") return;
        const controller = new AbortController();
        controllers.current.set(key, controller);
        update(key, { state: "uploading", progress: 0, error: null });
        try {
          const media = await uploadMedia({
            sessionId,
            file: item.file,
            mediaId: item.mediaId ?? undefined,
            onCreated: (mediaId) => update(key, { mediaId }),
            onProgress: (sent) => {
              const total = item.file?.blob.size || 1;
              update(key, { progress: Math.min(1, sent / total) });
            },
            signal: controller.signal,
          });
          update(key, { state: "done", progress: 1, media });
          onUploadedRef.current?.(media);
        } catch (error) {
          if (controller.signal.aborted) return;
          const message = error instanceof UploadError ? error.message : errorMessage(error);
          const refused = error instanceof UploadError && /didn't accept/.test(message);
          update(key, { state: "failed", error: message, retryable: !refused });
        } finally {
          controllers.current.delete(key);
        }
      }),
    [enqueue, update, find],
  );

  /** Adds picked files. With a session id, each uploads as soon as it's prepared. */
  const add = useCallback(
    (files: File[], sessionId?: number) => {
      const added = files.map((file): QueueItem => {
        const kind = kindOf(file)?.kind ?? "photo";
        return {
          key: `upload-${nextKey++}`,
          name: file.name,
          kind,
          state: "preparing",
          progress: 0,
          error: null,
          retryable: false,
          // Videos show their first frame straight away; photos once they're shrunk.
          previewUrl: kind === "video" ? URL.createObjectURL(file) : null,
          file: null,
          mediaId: null,
          media: null,
        };
      });
      commit([...store.current, ...added]);
      added.forEach((item, i) => {
        const original = files[i] as File;
        void enqueue(async () => {
          if (!find(item.key)) return; // removed while waiting
          try {
            const file = await prepareFile(original);
            const previewUrl = item.previewUrl ?? URL.createObjectURL(file.blob);
            update(item.key, { state: "ready", file, previewUrl, kind: file.kind });
          } catch (error) {
            const message =
              error instanceof PrepareError ? error.message : "This file couldn't be read.";
            update(item.key, { state: "failed", error: message, retryable: false });
            return;
          }
          if (sessionId !== undefined) void upload(item.key, sessionId);
        });
      });
    },
    [commit, enqueue, update, upload, find],
  );

  /** Uploads everything not yet uploaded (the Log page, once the session is saved). */
  const uploadAll = useCallback(
    (sessionId: number) => {
      for (const item of store.current) {
        // Still preparing is fine: its upload is queued behind the preparing.
        if (item.state === "ready" || item.state === "preparing") void upload(item.key, sessionId);
      }
      return chain.current;
    },
    [upload],
  );

  const retry = useCallback(
    (key: string, sessionId: number) => {
      update(key, { state: "ready", error: null });
      return upload(key, sessionId);
    },
    [update, upload],
  );

  /** Drops an item; one the API already saved but never finished is deleted there too. */
  const remove = useCallback(
    (key: string) => {
      const item = find(key);
      if (!item) return;
      controllers.current.get(key)?.abort();
      if (item.previewUrl) URL.revokeObjectURL(item.previewUrl);
      if (item.mediaId && item.state !== "done") {
        void adminApi.deleteMedia(item.mediaId).catch(() => undefined); // the nightly cleanup catches misses
      }
      commit(store.current.filter((other) => other.key !== key));
    },
    [commit, find],
  );

  /** Forgets finished uploads (the page shows them from the server instead). */
  const clearDone = useCallback(() => {
    for (const item of store.current) {
      if (item.state === "done" && item.previewUrl) URL.revokeObjectURL(item.previewUrl);
    }
    commit(store.current.filter((item) => item.state !== "done"));
  }, [commit]);

  /** Starts over with nothing picked (after the uploads are done). */
  const clear = useCallback(() => {
    for (const item of store.current) if (item.previewUrl) URL.revokeObjectURL(item.previewUrl);
    commit([]);
  }, [commit]);

  const busy = items.some((item) => item.state === "preparing" || item.state === "uploading");
  // Closing the tab mid-upload would lose it: ask the browser to check first.
  useEffect(() => {
    if (!busy) return;
    const warn = (event: BeforeUnloadEvent) => event.preventDefault();
    window.addEventListener("beforeunload", warn);
    return () => window.removeEventListener("beforeunload", warn);
  }, [busy]);

  useEffect(
    () => () => {
      for (const controller of controllers.current.values()) controller.abort();
      for (const item of store.current) {
        if (item.previewUrl) URL.revokeObjectURL(item.previewUrl);
      }
    },
    [],
  );

  return { items, add, uploadAll, retry, remove, clearDone, clear, busy };
}

export type UploadQueue = ReturnType<typeof useUploadQueue>;
