// The two requests a browser makes to the media host (media-host/web/upload.php), with the
// ticket the API handed out. XMLHttpRequest rather than fetch, for upload progress events:
// a 4 MB piece over casino Wi-Fi can take a while, and the bar should keep moving.

export interface UploadState {
  received?: number;
  complete?: boolean;
  error?: string;
}

export interface ChunkResult {
  status: number;
  body: UploadState;
}

/** POSTs one piece starting at `offset`. Rejects with a TypeError if the connection fails. */
export function sendChunk({
  url,
  token,
  offset,
  body,
  onProgress,
  signal,
}: {
  url: string;
  token: string;
  offset: number;
  body: Blob;
  onProgress?: (loaded: number) => void;
  signal?: AbortSignal;
}): Promise<ChunkResult> {
  return new Promise((resolve, reject) => {
    const xhr = new XMLHttpRequest();
    xhr.open("POST", `${url}?offset=${offset}`);
    xhr.setRequestHeader("X-CCI-Token", token);
    xhr.setRequestHeader("Content-Type", "application/octet-stream");
    xhr.upload.onprogress = (event) => onProgress?.(event.loaded);
    xhr.onload = () => resolve({ status: xhr.status, body: parse(xhr.responseText) });
    xhr.onerror = () => reject(new TypeError("Network error"));
    xhr.ontimeout = () => reject(new TypeError("Timed out"));
    xhr.onabort = () => reject(new DOMException("Aborted", "AbortError"));
    signal?.addEventListener("abort", () => xhr.abort(), { once: true });
    xhr.send(body);
  });
}

/** How much of the file the media host has (to resume from there). */
export async function uploadStatus(url: string, token: string): Promise<ChunkResult> {
  const response = await fetch(url, { headers: { "X-CCI-Token": token } });
  return { status: response.status, body: parse(await response.text()) };
}

function parse(text: string): UploadState {
  try {
    return JSON.parse(text) as UploadState;
  } catch {
    return {};
  }
}
