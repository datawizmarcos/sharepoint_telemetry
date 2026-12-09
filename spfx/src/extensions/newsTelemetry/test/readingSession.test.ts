import { ReadingSession } from '../tracking/readingSession';
import type { ICheckpoint } from '../core/contracts';
import { resolveConfig } from '../config';

describe('ReadingSession', () => {
  const cfg = resolveConfig({ apiBaseUrl: 'https://f.azurewebsites.net', apiResource: 'api://x', checkpointIntervalSeconds: 30, idleTimeoutSeconds: 30, minActiveSeconds: 3 })!;
  let now = 0;
  const clock = (): number => now;

  beforeEach(() => {
    jest.useFakeTimers();
    now = 1_700_000_000_000;
    jest.spyOn(document, 'hasFocus').mockReturnValue(true);
    Object.defineProperty(document, 'visibilityState', { configurable: true, get: () => 'visible' });
  });
  afterEach(() => {
    jest.useRealTimers();
    jest.restoreAllMocks();
  });

  function advance(seconds: number): void {
    for (let i = 0; i < seconds; i++) {
      now += 1000;
      jest.advanceTimersByTime(1000);
    }
  }

  it('envia checkpoints periódicos com sequência e um final ao navegar', () => {
    const sent: ICheckpoint[] = [];
    const s = new ReadingSession('c1c1c1c1-0000-4000-8000-000000000003', 'Desktop', cfg, (c) => sent.push(c), () => undefined, clock);
    s.start();
    for (let i = 0; i < 6; i++) {
      advance(10);
      document.dispatchEvent(new Event('mousemove'));
    }
    s.end('Navigation');

    expect(sent.length).toBe(3);
    expect(sent.map((c) => c.sequence)).toEqual([1, 2, 3]);
    expect(sent[2].closeReason).toBe('Navigation');
    expect(sent[2].activeSeconds).toBe(60);
    expect(sent[2].endedAtUtc).toBeDefined();
  });

  it('não envia nada se a leitura não atingiu o mínimo ativo', () => {
    const sent: ICheckpoint[] = [];
    const s = new ReadingSession('c1c1c1c1-0000-4000-8000-000000000003', 'Mobile', cfg, (c) => sent.push(c), () => undefined, clock);
    s.start();
    advance(2);
    s.end('Navigation');
    expect(sent).toEqual([]);
  });

  it('aba aberta sem interação para de acumular tempo', () => {
    const sent: ICheckpoint[] = [];
    const s = new ReadingSession('c1c1c1c1-0000-4000-8000-000000000003', 'Desktop', cfg, (c) => sent.push(c), () => undefined, clock);
    s.start();
    advance(300);
    s.end('Hidden');
    expect(sent[sent.length - 1].activeSeconds).toBe(30);
    expect(sent[sent.length - 1].elapsedSeconds).toBe(300);
  });

  it('encerra por timeout e avisa o controlador', () => {
    const sent: ICheckpoint[] = [];
    const onTimeout = jest.fn();
    const short = { ...cfg, sessionTimeoutMinutes: 5 };
    const s = new ReadingSession('c1c1c1c1-0000-4000-8000-000000000003', 'Desktop', short, (c) => sent.push(c), onTimeout, clock);
    s.start();
    advance(301);
    expect(onTimeout).toHaveBeenCalledTimes(1);
    expect(sent[sent.length - 1].closeReason).toBe('Timeout');
  });
});
