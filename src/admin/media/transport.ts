// The one request a browser makes to the photo and video storage: PUT one part of a file to
// the signed link the API handed out. XMLHttpRequest rather than fetch, for upload progress
// events: an 8 MB part over casino Wi-Fi can take a while, and the bar should keep moving.

export interface PartResult {
  status: number;
  /** Storage's answer (XML), for the error message when it refuses. */
  text: string;
}

/** PUTs one part. Rejects with a TypeError if the connection fails. */
export function putPart({
  url,
  body,
  onProgress,
  signal,
}: {
  url: string;
  body: Blob;
  onProgress?: (loaded: number) => void;
  signal?: AbortSignal;
}): Promise<PartResult> {
  return new Promise((resolve, reject) => {
    const xhr = new XMLHttpRequest();
    xhr.open("PUT", url);
    xhr.upload.onprogress = (event) => onProgress?.(event.loaded);
    xhr.onload = () => resolve({ status: xhr.status, text: xhr.responseText });
    xhr.onerror = () => reject(new TypeError("Network error"));
    xhr.ontimeout = () => reject(new TypeError("Timed out"));
    xhr.onabort = () => reject(new DOMException("Aborted", "AbortError"));
    signal?.addEventListener("abort", () => xhr.abort(), { once: true });
    xhr.send(body);
  });
}
