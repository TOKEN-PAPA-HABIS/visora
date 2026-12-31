const POLL_MS = 700;
const MAX_WAIT_MS = 2 * 60 * 1000;

/** Asks the server again and again until it has an answer. It throws after two minutes without one. */
export async function poll<Answer>(ask: () => Promise<Answer | null>): Promise<Answer> {
  const until = Date.now() + MAX_WAIT_MS;
  while (Date.now() < until) {
    const answer = await ask();
    if (answer) return answer;
    await new Promise((resolve) => setTimeout(resolve, POLL_MS));
  }
  throw new Error("There is still no answer");
}
