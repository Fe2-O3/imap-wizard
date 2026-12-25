import MessageFacts from './message-facts.js';

describe('MessageFacts', () => {
  it('returns the same facts for the same mailbox and UIDVALIDITY', () => {
    const facts = new MessageFacts();
    facts.for('INBOX', '1').dates.set(5, 100);
    expect(facts.for('INBOX', '1').dates.get(5)).toBe(100);
    expect(facts.for('Sent', '1').dates.size).toBe(0);
    expect(facts.for('INBOX', '2').dates.size).toBe(0);
  });

  it('remembers nothing without a UIDVALIDITY', () => {
    const facts = new MessageFacts();
    facts.for('INBOX', undefined).dates.set(5, 100);
    expect(facts.for('INBOX', undefined).dates.size).toBe(0);
  });

  it('drops the mailbox unused for longest once over the limit', () => {
    const facts = new MessageFacts(4);
    ['one', 'two', 'three'].forEach((box) => {
      facts.for(box, '1').dates.set(1, 1).set(2, 2);
    });
    expect(facts.for('three', '1').dates.size).toBe(2);
    expect(facts.for('two', '1').dates.size).toBe(2);
    expect(facts.for('one', '1').dates.size).toBe(0);
  });

  it('starts a mailbox again when it is over the limit by itself', () => {
    const facts = new MessageFacts(3);
    const inbox = facts.for('INBOX', '1');
    [1, 2, 3, 4].forEach((uid) => {
      inbox.dates.set(uid, uid);
    });
    expect(facts.for('INBOX', '1').dates.size).toBe(0);
  });
});
