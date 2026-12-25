import MessageFacts from './message-facts.js';

describe('MessageFacts', () => {
  it('returns the same facts for the same mailbox and UIDVALIDITY', () => {
    const facts = new MessageFacts();
    facts.for('a', 'INBOX', '1').dates.set(5, 100);
    expect(facts.for('a', 'INBOX', '1').dates.get(5)).toBe(100);
    expect(facts.for('a', 'Sent', '1').dates.size).toBe(0);
    expect(facts.for('b', 'INBOX', '1').dates.size).toBe(0);
    expect(facts.for('a', 'INBOX', '2').dates.size).toBe(0);
  });

  it('remembers nothing without a UIDVALIDITY', () => {
    const facts = new MessageFacts();
    facts.for('a', 'INBOX', undefined).dates.set(5, 100);
    expect(facts.for('a', 'INBOX', undefined).dates.size).toBe(0);
  });

  it('drops the mailbox unused for longest once over the limit', () => {
    const facts = new MessageFacts(3);
    ['one', 'two'].forEach((box) => {
      facts.for('a', box, '1').dates.set(1, 1).set(2, 2);
    });
    facts.for('a', 'one', '1');
    expect(facts.for('a', 'one', '1').dates.size + facts.for('a', 'two', '1').dates.size).toBe(2);
  });
});
