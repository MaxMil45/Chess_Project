import { beforeEach, describe, expect, it } from 'vitest';
import { marksOn, useBoardMarks, withoutPlayed } from '../src/store/useBoardMarks';
import { explainConsequences } from '../src/analysis/consequences';

const BEFORE = 'r2q1rk1/pb3ppp/1p2p3/3n4/3P4/3B1N2/PP3PPP/R2Q1RK1 w - - 0 15';
const AFTER = 'r2q1rk1/pb3ppp/1p2p3/3n4/3P2P1/3B1N2/PP3P1P/R2Q1RK1 b - g3 0 15';
const risks = explainConsequences({ fen: BEFORE, playedUci: 'g2g4' }).risks;
const store = () => useBoardMarks.getState();
const on = (fen: string) => marksOn(store().topic, fen);

describe('showing a risk on the board', () => {
  beforeEach(() => {
    useBoardMarks.setState({ topic: null });
    store().open(BEFORE, 'g2g4', risks);
  });

  it('draws the main risk at once when the board shows the position after the move', () => {
    expect(on(AFTER)).toMatchObject({ risk: risks[0], preview: false });
  });

  it('leaves the board alone while the player can still try again, until a risk is picked', () => {
    expect(on(BEFORE)).toBeNull();
    store().pick(risks[0].text);
    expect(on(BEFORE)).toMatchObject({ risk: risks[0], preview: true, lastMove: ['g2', 'g4'] });
    expect(on(BEFORE)!.fen.split(' ')[0]).toBe(AFTER.split(' ')[0]);
    store().release();
    expect(on(BEFORE)).toBeNull();
  });

  it('never draws on another position', () => {
    store().pick(risks[0].text);
    expect(on('4k3/8/8/8/8/8/8/4K3 w - - 0 1')).toBeNull();
  });

  it('can be switched off', () => {
    store().pick(null);
    expect(on(AFTER)).toBeNull();
  });

  it('keeps the picked risk when the engine adds detail, and closes only its own move', () => {
    store().pick(risks[0].text);
    store().open(BEFORE, 'g2g4', [...risks]);
    expect(on(BEFORE)).not.toBeNull();
    store().close(BEFORE, 'a2a3');
    expect(on(BEFORE)).not.toBeNull();
    store().close(BEFORE, 'g2g4');
    expect(store().topic).toBeNull();
  });

  it('does not repeat the played move as an arrow when the board already marks it', () => {
    const played = { from: 'g2', to: 'g4', color: 'red' };
    const best = { from: 'a1', to: 'c1', color: 'green' };
    expect(withoutPlayed([played, best], ['g2', 'g4'])).toEqual([best]);
  });
});
