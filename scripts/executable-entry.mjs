import { ignoreClosedPipes } from '../bin/closed-pipe.js';
import { refuseUnexpected } from '../bin/refusal.js';
import { main } from '../dist/cli/main.js';

if (process.platform === 'win32') process.env.NoDefaultCurrentDirectoryInExePath = '1';

ignoreClosedPipes();

main(process.argv.slice(2))
  .then((code) => {
    process.exitCode = code;
  })
  .catch(refuseUnexpected);
