import os from 'node:os';
import path from 'node:path';

import { xdgBase } from './xdg.js';

describe('xdgBase', () => {
  const fallback = path.join(os.homedir(), '.config');

  it('uses an absolute path from the environment', () => {
    expect(xdgBase('/custom/config', '.config')).toBe('/custom/config');
  });

  it('ignores an unset, empty or relative value, as the XDG spec requires', () => {
    expect(xdgBase(undefined, '.config')).toBe(fallback);
    expect(xdgBase('', '.config')).toBe(fallback);
    expect(xdgBase('relative/dir', '.config')).toBe(fallback);
  });
});
