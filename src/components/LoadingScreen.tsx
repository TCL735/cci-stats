/** Shown while the first page's data loads. */
export function LoadingScreen() {
  return (
    <div className="flex min-h-dvh items-center justify-center bg-black" aria-busy="true">
      <p className="animate-pulse text-xl font-extrabold tracking-wide text-gold">
        CCI<span className="text-muted">.Vegas</span>
        <span className="sr-only"> is loading</span>
      </p>
    </div>
  );
}
