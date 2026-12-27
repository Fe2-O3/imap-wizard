import { uidRanges } from './uid.js';

describe('uidRanges', () => {
  it('joins consecutive UIDs and keeps gaps out', () => {
    expect(uidRanges([1, 2, 3, 7, 9, 10])).toEqual(['1:3,7,9:10']);
    expect(uidRanges([4])).toEqual(['4']);
    expect(uidRanges([])).toEqual([]);
  });

  it('takes UIDs in the order given', () => {
    expect(uidRanges([9, 3, 4])).toEqual(['9,3:4']);
  });

  it('asks for at most 5000 messages in one command', () => {
    const all = Array.from({ length: 12_000 }, (_, i) => i + 1);
    expect(uidRanges(all)).toEqual(['1:5000', '5001:10000', '10001:12000']);
  });

  it('keeps a scattered match set under 8 KB a command and loses no UID', () => {
    const odd = Array.from({ length: 3000 }, (_, i) => 1_000_001 + i * 2);
    const commands = uidRanges(odd);
    expect(commands.every((c) => c.length < 8192)).toBe(true);
    expect(commands.join(',').split(',').map(Number)).toEqual(odd);
  });
});
