// Identical requests that arrive while the first is still answered share its one computation and its one answer.
// A request's identity is a key its caller builds, such as a GET's route, query, and write permission, or an action's write session and canonical JSON;
// an entry lasts only while its computation runs, so a request that arrives after it settled computes afresh,
// and forget() ends every entry at once, so a request that arrives after a write computes afresh even while an earlier computation still runs.

/** JSON of a value whose object keys are sorted at every depth, so two values that differ only in key order give the same text. */
export function canonicalJson(value: unknown): string {
  return JSON.stringify(value, (_key, item: unknown) => item && typeof item === "object" && !Array.isArray(item)
    ? Object.fromEntries(Object.entries(item).sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0)))
    : item);
}

interface Answer { status: number; headers: Record<string, any>; body: Buffer; ended: boolean; destroyed: boolean }

// A stand-in for a server response that records what a route writes to it, so the recording can be sent to every request that shares it.
function capturedResponse() {
  let status = 200;
  let headersSent = false;
  let ended = false;
  let destroyed = false;
  const headers: Record<string, any> = {};
  const chunks: Buffer[] = [];
  const bytes = (chunk: any) => Buffer.isBuffer(chunk) ? chunk : Buffer.from(typeof chunk === "string" ? chunk : chunk instanceof Uint8Array ? chunk : String(chunk));
  const capture: any = {
    get statusCode() { return status; },
    set statusCode(value: number) { status = value; },
    get headersSent() { return headersSent; },
    get writableEnded() { return ended; },
    setHeader(name: string, value: any) { headers[name] = value; return capture; },
    getHeader(name: string) { return headers[name]; },
    writeHead(statusCode: number, extra?: Record<string, any>) {
      status = statusCode;
      if (extra) Object.assign(headers, extra);
      headersSent = true;
      return capture;
    },
    write(chunk: any) {
      headersSent = true;
      chunks.push(bytes(chunk));
      return true;
    },
    end(chunk?: any) {
      if (chunk !== undefined && chunk !== null && typeof chunk !== "function") chunks.push(bytes(chunk));
      headersSent = true;
      ended = true;
      return capture;
    },
    destroy() { destroyed = true; return capture; },
    on() { return capture; },
    once() { return capture; },
    answer(): Answer { return { status, headers: { ...headers }, body: Buffer.concat(chunks), ended, destroyed }; }
  };
  return capture;
}

function replay(response: any, answer: Answer) {
  if (answer.destroyed && !answer.ended) {
    response.destroy();
    return;
  }
  response.writeHead(answer.status, answer.headers);
  response.end(answer.body);
}

/** Shares one computation among identical keys in flight, as the store read layer's shared does. */
export type SharedRunner = <T>(key: string, compute: () => Promise<T> | T) => Promise<T>;

/**
 * A table of in-flight computations keyed by a request's identity, whose entry ends when its computation settles.
 * With runner, such as one that shares through the store read layer, an answer's computation is shared through it, and forget() leaves to the runner's owner what it shares.
 */
export function sharedRequests(runner: SharedRunner | null = null) {
  const inFlight = new Map<string, Promise<any>>();

  /** The in-flight computation of key, or a new one of compute while none runs. */
  function run<T>(key: string, compute: () => Promise<T> | T): Promise<T> {
    if (runner) return runner(key, compute);
    const found = inFlight.get(key);
    if (found) return found;
    const running: Promise<T> = Promise.resolve().then(compute).finally(() => {
      if (inFlight.get(key) === running) inFlight.delete(key);
    });
    inFlight.set(key, running);
    return running;
  }

  /**
   * Answers response with the status, headers, and body that write sends to a recorded response, written once for every request of the same key in flight.
   * A failure is thrown to each request as it is, unless the route had already begun its answer, which then ends each request's connection.
   */
  async function answer(response: any, key: string, write: (recorded: any) => Promise<unknown> | unknown) {
    const outcome: { answer?: Answer; error?: unknown; begun?: boolean } = await run(key, async () => {
      const recorded = capturedResponse();
      try {
        await write(recorded);
        return { answer: recorded.answer() as Answer };
      } catch (error) {
        return { error, begun: recorded.headersSent as boolean };
      }
    });
    if (outcome.answer) {
      replay(response, outcome.answer);
      return;
    }
    if (outcome.begun) {
      response.destroy();
      return;
    }
    throw outcome.error;
  }

  return {
    run,
    answer,
    /** Stops sharing every computation in flight: the requests that already share one still get its answer, and a request that arrives afterwards computes afresh. */
    forget() { inFlight.clear(); },
    /** The number of computations in flight. */
    get size() { return inFlight.size; }
  };
}
