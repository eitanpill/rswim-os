/** Reading what a number on the WhatsApp Business phone app sends (coexistence): chats, echoes, contacts. */
import { describe, expect, it } from 'vitest';
import { parseMetaAppSync } from '../src';

const AT = '1765782000';
const body = (field: string, value: Record<string, unknown>) => ({
  object: 'whatsapp_business_account',
  entry: [
    {
      id: '4000001',
      changes: [{ field, value: { metadata: { phone_number_id: '3000001' }, ...value } }],
    },
  ],
});

describe('parseMetaAppSync', () => {
  it('reads the handed-over chats by person, telling the business lines from the person', () => {
    const r = parseMetaAppSync(
      body('history', {
        history: [
          {
            metadata: { phase: 0, chunk_order: 1, progress: 100 },
            threads: [
              {
                id: '972525550123',
                messages: [
                  {
                    id: 'h1',
                    from: '972525550123',
                    timestamp: AT,
                    type: 'text',
                    text: { body: 'יש מקום?' },
                  },
                  {
                    id: 'h2',
                    from: '97225550101',
                    to: '972525550123',
                    timestamp: AT,
                    type: 'text',
                    text: { body: 'כן' },
                  },
                  { id: 'h3', from: '972525550123', timestamp: AT, type: 'media_placeholder' },
                  { id: 'bad', from: 'x', timestamp: AT, type: 'text' },
                ],
              },
              {
                id: 'not-a-phone',
                messages: [{ id: 'h4', from: '972525550123', timestamp: AT, type: 'text' }],
              },
              { id: '972525550124' },
            ],
          },
          'junk',
        ],
      }),
    );
    expect(r.history).toEqual([
      {
        phoneNumberId: '3000001',
        id: 'h1',
        personE164: '+972525550123',
        fromBusiness: false,
        text: 'יש מקום?',
        at: new Date(Number(AT) * 1000),
      },
      {
        phoneNumberId: '3000001',
        id: 'h2',
        personE164: '+972525550123',
        fromBusiness: true,
        text: 'כן',
        at: new Date(Number(AT) * 1000),
      },
      {
        phoneNumberId: '3000001',
        id: 'h3',
        personE164: '+972525550123',
        fromBusiness: false,
        text: '[media_placeholder]',
        at: new Date(Number(AT) * 1000),
      },
    ]);
    expect(r.historyDeclined).toEqual([]);
  });

  it('notes a business that declined to share its chats', () => {
    const r = parseMetaAppSync(
      body('history', {
        history: [{ errors: [{ code: 2593109, title: 'History sync is turned off' }, {}] }],
      }),
    );
    expect(r.historyDeclined).toEqual(['3000001']);
    const other = parseMetaAppSync(body('history', { history: [{ errors: [{ code: 1 }] }] }));
    expect(other.historyDeclined).toEqual([]);
    const noNumber = parseMetaAppSync({
      object: 'whatsapp_business_account',
      entry: [
        { changes: [{ field: 'history', value: { history: [{ errors: [{ code: 2593109 }] }] } }] },
      ],
    });
    expect(noNumber.historyDeclined).toEqual([]);
  });

  it('reads what the owner wrote from the phone app, and the app contacts', () => {
    const echoes = parseMetaAppSync(
      body('smb_message_echoes', {
        message_echoes: [
          {
            id: 'e1',
            from: '97225550101',
            to: '972525550123',
            timestamp: AT,
            type: 'text',
            text: { body: 'נתראה מחר' },
          },
          { id: 'e2', from: '97225550101', timestamp: AT, type: 'text' },
        ],
      }),
    );
    expect(echoes.echoes).toEqual([
      {
        phoneNumberId: '3000001',
        id: 'e1',
        personE164: '+972525550123',
        fromBusiness: true,
        text: 'נתראה מחר',
        at: new Date(Number(AT) * 1000),
      },
    ]);
    const contacts = parseMetaAppSync(
      body('smb_app_state_sync', {
        state_sync: [
          {
            type: 'contact',
            action: 'add',
            contact: { phone_number: '972525550123', full_name: ' דנה כהן ' },
          },
          { type: 'contact', action: 'remove', contact: { phone_number: '972525550124' } },
          { type: 'contact', action: 'add', contact: { full_name: 'בלי טלפון' } },
          { type: 'label' },
          'junk',
        ],
      }),
    );
    expect(contacts.contacts).toEqual([
      { phoneNumberId: '3000001', phoneE164: '+972525550123', fullName: 'דנה כהן', removed: false },
      { phoneNumberId: '3000001', phoneE164: '+972525550124', fullName: null, removed: true },
    ]);
  });

  it('skips anything else', () => {
    expect(parseMetaAppSync({ object: 'page' })).toEqual({
      history: [],
      historyDeclined: [],
      echoes: [],
      contacts: [],
    });
    const r = parseMetaAppSync({
      object: 'whatsapp_business_account',
      entry: [
        {
          changes: [
            { field: 'messages', value: {} },
            { field: 'history', value: {} },
            { field: 'smb_message_echoes', value: {} },
            { field: 'smb_app_state_sync', value: {} },
          ],
        },
      ],
    });
    expect(r).toEqual({ history: [], historyDeclined: [], echoes: [], contacts: [] });
  });
});
