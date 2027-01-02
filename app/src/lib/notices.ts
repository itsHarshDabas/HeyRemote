// Which of HeyAgent's notices this phone still has to show. They are numbered by the time they were made.
export type Notice = { id: number; kind: string; title: string; text: string };

const FIRST_TIME_MS = 15 * 60_000; // a phone that never asked before isn't told about last week
const AT_MOST = 10;

export function fresh(all: unknown, seen: number | null, now = Date.now()): Notice[] {
  const after = seen ?? now - FIRST_TIME_MS;
  return (Array.isArray(all) ? all : [])
    .filter((n): n is Notice => typeof n?.id === 'number' && n.id > after && typeof n.title === 'string')
    .sort((a, b) => a.id - b.id)
    .slice(-AT_MOST);
}

type Line = { send(obj: unknown): boolean; onMessage(msg: any): void };

/** Ask a PC over a connection that is used for nothing else. An older HeyRemote there has none. */
export function ask(line: Line, after: number | null, patienceMs = 8000): Promise<unknown> {
  return new Promise((resolve) => {
    const timer = setTimeout(() => resolve([]), patienceMs);
    line.onMessage = (m) => {
      if (m.t !== 'notices') return;
      clearTimeout(timer);
      resolve(m.notices);
    };
    line.send({ op: 'notices', after });
  });
}
