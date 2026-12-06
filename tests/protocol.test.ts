import { describe, expect, it } from 'vitest';
import { buildPrompts, parseAgentResponse } from '@arena/agent-protocol';

describe('response parsing', () => {
  it('parses plain and fenced JSON', () => {
    expect(parseAgentResponse('{"move":"e2e4","explanation":"x"}')).toEqual({ ok: true, move: 'e2e4', explanation: 'x' });
    expect(parseAgentResponse('Sure!\n```json\n{"move":"g1f3"}\n```')).toMatchObject({ ok: true, move: 'g1f3' });
  });
  it('accepts a lone move token but never mines prose', () => {
    expect(parseAgentResponse('e2e4')).toMatchObject({ ok: true, move: 'e2e4' });
    expect(parseAgentResponse('I think e2e4 is best here')).toMatchObject({ ok: false });
    expect(parseAgentResponse('')).toMatchObject({ ok: false });
    expect(parseAgentResponse('{"move": 5}')).toMatchObject({ ok: false });
  });
  it('builds prompts with legal moves and corrections', () => {
    const p = buildPrompts({ color: 'black', fen: 'f', historySan: ['e4'], legalMovesUci: ['e7e5'], legalMovesSan: ['e5'], correction: { previousResponse: 'zz', reason: 'illegal' }, fromCustomPosition: false, customInstructions: 'play solid' });
    expect(p.prompt).toContain('e7e5');
    expect(p.prompt).toContain('rejected: illegal');
    expect(p.prompt).toContain('play solid');
    expect(p.prompt).toContain('1. e4');
  });
});
