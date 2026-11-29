import { describe, expect, it } from 'vitest';
import { botRulesFrom, chatState, commsRulesFrom } from '../src/policies';

const policy = (botEnabled: boolean, leadBotEnabled: boolean) => ({ botEnabled, leadBotEnabled });

describe('botRulesFrom', () => {
  it('follows the policy while the owner never saved settings', () => {
    expect(botRulesFrom(policy(true, false), null, null)).toEqual({
      botEnabled: true,
      leadBotEnabled: false,
      suggestOnly: false,
      mode: 'live',
    });
    expect(botRulesFrom(policy(false, false), null, null).mode).toBe('off');
    // A GHL bridge in shadow mode keeps the bots to suggestions.
    expect(botRulesFrom(policy(true, true), null, 'shadow')).toMatchObject({
      suggestOnly: true,
      mode: 'suggest',
    });
  });

  it("uses the owner's saved switch and audience", () => {
    const saved = { mode: 'suggest' as const, families: true, leads: false };
    expect(botRulesFrom(policy(false, true), saved, null)).toEqual({
      botEnabled: true,
      leadBotEnabled: false,
      suggestOnly: true,
      mode: 'suggest',
    });
    expect(botRulesFrom(policy(true, true), { ...saved, mode: 'off' }, null)).toEqual({
      botEnabled: false,
      leadBotEnabled: false,
      suggestOnly: false,
      mode: 'off',
    });
    expect(
      botRulesFrom(policy(false, false), { mode: 'live', families: false, leads: true }, 'live'),
    ).toEqual({ botEnabled: false, leadBotEnabled: true, suggestOnly: false, mode: 'live' });
    // Live on the switch, but the bridge still in shadow: suggestions, so nothing goes out alone.
    expect(botRulesFrom(policy(false, false), { ...saved, mode: 'live' }, 'shadow').mode).toBe(
      'suggest',
    );
  });
});

describe('commsRulesFrom bot defaults', () => {
  it('never suggests from the policy alone', () => {
    expect(commsRulesFrom({}).botMode).toBe('off');
    expect(commsRulesFrom({ comms: { lead_bot_enabled: true } }).botMode).toBe('live');
    expect(commsRulesFrom({ comms: { bot_enabled: true } }).suggestOnly).toBe(false);
  });
});

describe('chatState', () => {
  const base = { held: false, suggested: 0, open: 0, bot: null, lastDirection: 'in' } as const;
  it('says who has to do what', () => {
    expect(chatState({ ...base, held: true, suggested: 2, open: 1 })).toBe('mine');
    expect(chatState({ ...base, suggested: 1, open: 1 })).toBe('suggested');
    expect(chatState({ ...base, open: 1 })).toBe('waiting');
    expect(chatState({ ...base, bot: 'answered', lastDirection: 'out' })).toBe('bot');
    expect(chatState({ ...base, bot: 'answered' })).toBe('done');
    expect(chatState({ ...base, lastDirection: 'out' })).toBe('done');
  });
});
