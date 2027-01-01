import path from 'node:path';

import { describe, expect, it } from 'vitest';

import { CALENDAR_ATTACHMENTS_DIR } from '../config/xdg.js';
import attachmentFolderName from './attachment-folder.js';

describe('calendar attachment folder names', () => {
  it('keeps the current INBOX folder name', () => {
    expect(attachmentFolderName('Work Account', 'INBOX', '42')).toBe(
      'Work_Account-INBOX-83ecb521-42',
    );
  });

  it('keeps distinct mailbox names in separate child folders', () => {
    const first = attachmentFolderName('Work', 'A/B', '42');
    const second = attachmentFolderName('Work', 'A_B', '42');
    expect(first).not.toBe(second);
    for (const name of [first, second]) {
      expect(
        path
          .resolve(CALENDAR_ATTACHMENTS_DIR, name)
          .startsWith(`${path.resolve(CALENDAR_ATTACHMENTS_DIR)}${path.sep}`),
      ).toBe(true);
    }
  });
});
