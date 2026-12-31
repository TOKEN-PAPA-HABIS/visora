const POLL_MS = 700;
const MAX_WAIT_MS = 2 * 60 * 1000;

/** Asks the server again and again until it has an answer. Null after two minutes without one. */
export async function poll<Answer>(ask: () => Promise<Answer | null>): Promise<Answer | null> {
  const until = Date.now() + MAX_WAIT_MS;
  while (Date.now() < until) {
    const answer = await ask();
    if (answer) return answer;
    await new Promise((resolve) => setTimeout(resolve, POLL_MS));
  }
  return null;
}
