export function measureSupabase() {
  let requests = 0;
  let failures = 0;
  let duration = 0;
  let reportedBytes = 0;
  let sizedResponses = 0;
  const measuredFetch: typeof fetch = async (input, init) => {
    requests++;
    const started = performance.now();
    try {
      const response = await fetch(input, init);
      if (!response.ok) failures++;
      const length = response.headers.get('content-length');
      if (length !== null && /^\d+$/.test(length)) {
        sizedResponses++;
        reportedBytes += Number(length);
      }
      return response;
    } catch (error) {
      failures++;
      throw error;
    } finally { duration += performance.now() - started; }
  };
  return {
    fetch: measuredFetch,
    samples: () => ({
      supabaseRequests: requests, supabaseErrors: failures, supabaseTotalMs: Math.round(duration),
      ...(sizedResponses ? { supabaseKnownBytes: reportedBytes, supabaseSizedResponses: sizedResponses } : {}),
    }),
  };
}
