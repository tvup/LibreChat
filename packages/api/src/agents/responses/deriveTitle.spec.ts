import { deriveResponseTitle, requestedResponseTitle } from './foreground';

describe('deriveResponseTitle', () => {
  it('uses the first user message, skipping system messages', () => {
    expect(
      deriveResponseTitle([
        { role: 'system', content: 'You work in /tmp' },
        { role: 'user', content: '  Fix   the\nlogin bug ' },
        { role: 'user', content: 'second' },
      ]),
    ).toBe('Fix the login bug');
  });

  it('joins text parts and skips users without text', () => {
    expect(
      deriveResponseTitle([
        { role: 'user', content: [] },
        {
          role: 'user',
          content: [
            { type: 'input_text', text: 'Hello' },
            { type: 'input_text', text: 'world' },
          ] as never,
        },
      ]),
    ).toBe('Hello world');
  });

  it('truncates long text with an ellipsis', () => {
    const title = deriveResponseTitle([{ role: 'user', content: 'a'.repeat(200) }]);
    expect(title).toHaveLength(60);
    expect(title?.endsWith('…')).toBe(true);
  });

  it('returns undefined without user text', () => {
    expect(deriveResponseTitle([{ role: 'assistant', content: 'hi' }])).toBeUndefined();
  });
});

describe('requestedResponseTitle', () => {
  it('reads and tidies metadata.title', () => {
    expect(requestedResponseTitle({ metadata: { title: '  Fix\n the  bug ' } })).toBe(
      'Fix the bug',
    );
  });

  it('clips long titles to 100 characters', () => {
    const title = requestedResponseTitle({ metadata: { title: 'b'.repeat(300) } });
    expect(title).toHaveLength(100);
    expect(title?.endsWith('…')).toBe(true);
  });

  it('ignores missing, empty or non-string titles', () => {
    expect(requestedResponseTitle(undefined)).toBeUndefined();
    expect(requestedResponseTitle({})).toBeUndefined();
    expect(requestedResponseTitle({ metadata: { title: '   ' } })).toBeUndefined();
    expect(requestedResponseTitle({ metadata: { title: 42 } })).toBeUndefined();
  });
});
